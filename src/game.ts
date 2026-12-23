import { v4 as randomUUID } from "uuid";
import ticker from "../public/js/common/ticker.ts";
import World, { tps } from "../public/js/common/world.ts";
import Player, { minEjectMass, ejectAmount, minSplitMass } from "../public/js/common/player.ts";
import type { IO } from "./index.ts";

const randomInt = (min = 0, max = 1) => Math.floor(Math.random() * (max - min + 1) + min);

const foodAmount = 1000;
const virusAmount = 20;
const world = new World({
    width: 10000,
    height: 10000,
});

generateFood(foodAmount);
generateVirus(virusAmount);

// Simple change-detection caches so we only emit tick_* events when
// an entity's serialized state has actually changed since the last
// time we sent it over the wire.
const lastPlayerSnapshots = new Map<string, string>();
const lastFoodSnapshots = new Map<string, string>();
const lastVirusSnapshots = new Map<string, string>();

export function init(io: IO) {
    console.log("game init");

    io.on("connection", (socket) => {
        console.log("a user connected");

        socket.data.player = null;

        socket.emit("init", world.serialize());

        socket.on("join", (name) => {
            if (typeof name !== "string") return;
            if (socket.data.player) return;

            let player = world.getOrCreatePlayer({
                id: socket.id,
                name: name,
                color: generateColor(),
                cells: [
                    {
                        id: randomUUID(),
                        x: randomInt(0, world.width),
                        y: randomInt(0, world.height),
                        mass: 20,
                    },
                ],
            });

            player.socket = socket;
            socket.data.player = player;

            let serializedPlayer = player.serialize();

            // Notify other players that a new player has spawned and
            // send the initial state back to the joining player.
            socket.broadcast.emit("spawn_player", serializedPlayer);
            socket.emit("tick_self", serializedPlayer);
        });

        socket.on("direct_cells", (data) => {
            if (!socket.data.player) return;

            for (let cell of socket.data.player.cells) {
                if (cell.id in data) {
                    cell.dir.x = data[cell.id].x;
                    cell.dir.y = data[cell.id].y;
                    cell.speedMultiplier = data[cell.id].speedMultiplier;
                }
            }
        });

        socket.on("eject", () => {
            if (!socket.data.player) return;
            for (let cell of socket.data.player.cells) {
                if (cell.mass >= minEjectMass + ejectAmount) {
                    let food = world.getOrCreateFood({
                        id: randomUUID(),
                        x: cell.x + cell.dir.x * cell.r,
                        y: cell.y + cell.dir.y * cell.r,
                        color: socket.data.player.color,
                        mass: ejectAmount,
                        vel: {
                            x: cell.dir.x * 10,
                            y: cell.dir.y * 10,
                        },
                    });
                    // Inform all clients about the newly spawned food piece
                    io.emit("spawn_food", food.serialize());

                    cell.mass -= ejectAmount;
                }
            }
        });

        socket.on("split", () => {
            if (!socket.data.player) return;

            let hasSplit = false;
            for (let cell of Array.from(socket.data.player.cells)) {
                if (cell.mass >= minSplitMass) {
                    socket.data.player.addCell({
                        id: randomUUID(),
                        x: cell.x + cell.dir.x * cell.r,
                        y: cell.y + cell.dir.y * cell.r,
                        mass: cell.mass / 2,
                        dir: {
                            x: cell.dir.x,
                            y: cell.dir.y,
                        },
                        vel: {
                            x: cell.dir.x * 15,
                            y: cell.dir.y * 15,
                        },
                    });
                    cell.mass /= 2;
                    hasSplit = true;
                }
            }

            // Broadcast the updated player state if any cells actually split
            if (hasSplit && socket.data.player) {
                const serializedPlayer = socket.data.player.serialize();
                // Send precise state to the owner
                socket.emit("tick_self", serializedPlayer);
                // And a generic update for all other players
                socket.broadcast.emit("tick_player", serializedPlayer);
            }
        });

        socket.on("disconnect", () => {
            if (!socket.data.player) return;

            world.removePlayer(socket.data.player.id);
            socket.data.player = null;
        });
    });

    world.on("remove_food", (food) => {
        // Despawn food for all clients when it is removed server-side
        io.emit("despawn_food", food.id);
        // Clear cached snapshot so a future entity with the same id
        // (if ever reused) will be treated as new.
        lastFoodSnapshots.delete(food.id);
    });
    world.on("remove_virus", (virus) => {
        // Despawn virus for all clients when it is removed server-side
        io.emit("despawn_virus", virus.id);
        lastVirusSnapshots.delete(virus.id);
    });
    world.on("remove_player", (player: Player) => {
        if (!player.socket) return;

        // Inform everyone except the removed player that this player
        // should no longer be rendered.
        player.socket.broadcast.emit("despawn_player", player.id);
        player.socket.emit("death");
        lastPlayerSnapshots.delete(player.id);
    });

    ticker(tps, (delta) => {
        // Build the quadtree
        world.buildQuadtree();

        // Tick objects
        world.update(delta);

        // Add new foods
        if (foodAmount - world.foods.length > 0) {
            for (let food of generateFood()) {
                io.emit("spawn_food", food.serialize());
            }
        }

        // Add new viruses
        if (virusAmount - world.viruses.length > 0) {
            for (let virus of generateVirus()) {
                io.emit("spawn_virus", virus.serialize());
            }
        }

        // Send per-entity tick updates so clients can update their
        // local representations of all entities, but only if that
        // entity's serialized state has changed since the last tick.
        for (let player of world.players) {
            const serializedPlayer = player.serialize();
            const snapshot = JSON.stringify(serializedPlayer);
            const prevSnapshot = lastPlayerSnapshots.get(player.id);

            // Initialize cache for newly-seen players but avoid
            // sending an immediate tick_*; their initial state is
            // already communicated via spawn_player / tick_self.
            if (prevSnapshot === undefined) {
                lastPlayerSnapshots.set(player.id, snapshot);
                continue;
            }

            if (snapshot === prevSnapshot) continue;
            lastPlayerSnapshots.set(player.id, snapshot);

            if (player.socket) {
                // Precise state for the owning player
                player.socket.volatile.emit("tick_self", serializedPlayer);
                // Generic state for everyone else
                player.socket.broadcast.volatile.emit("tick_player", serializedPlayer);
            } else {
                io.volatile.emit("tick_player", serializedPlayer);
            }
        }

        for (let food of world.foods) {
            const serializedFood = food.serialize();
            const snapshot = JSON.stringify(serializedFood);
            const prevSnapshot = lastFoodSnapshots.get(food.id);

            if (prevSnapshot === undefined) {
                lastFoodSnapshots.set(food.id, snapshot);
                continue;
            }

            if (snapshot === prevSnapshot) continue;
            lastFoodSnapshots.set(food.id, snapshot);

            io.volatile.emit("tick_food", serializedFood);
        }

        for (let virus of world.viruses) {
            const serializedVirus = virus.serialize();
            const snapshot = JSON.stringify(serializedVirus);
            const prevSnapshot = lastVirusSnapshots.get(virus.id);

            if (prevSnapshot === undefined) {
                lastVirusSnapshots.set(virus.id, snapshot);
                continue;
            }

            if (snapshot === prevSnapshot) continue;
            lastVirusSnapshots.set(virus.id, snapshot);

            io.volatile.emit("tick_virus", serializedVirus);
        }
    });
}

function generateFood(amount = 1) {
    let foods = [];

    for (let i = 0; i < amount; i++) {
        foods.push(
            world.getOrCreateFood({
                id: randomUUID(),
                x: randomInt(0, world.width),
                y: randomInt(0, world.height),
                color: generateColor(),
                mass: 7,
            }),
        );
    }

    return foods;
}

function generateVirus(amount = 1) {
    let viruses = [];

    for (let i = 0; i < amount; i++) {
        viruses.push(
            world.getOrCreateVirus({
                id: randomUUID(),
                x: randomInt(0, world.width),
                y: randomInt(0, world.height),
            }),
        );
    }

    return viruses;
}

function generateColor() {
    let color = [255, randomInt(36, 255), 36]
        .map((value) => ({ value, sort: Math.random() }))
        .sort((a, b) => a.sort - b.sort)
        .map(({ value }) => value);

    return color.reduce((str, c) => (str += c.toString(16).padStart(2, "0")), "#");
}
