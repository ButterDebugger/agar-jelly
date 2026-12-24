import { getMouseX, getMouseY, isKeyPressed } from "./inputs.ts";
import {} from "./start.ts";
import Camera from "./camera.ts";
import {
    World,
    type Player,
    type SerializedWorld,
    type SerializedPlayer,
    type SerializedFood,
    type SerializedVirus,
    type ClientEventsMap,
    type ServerEventsMap,
} from "@agar-jelly/simulation";
import { io, Socket } from "socket.io-client";
import { runAnimation } from "@debutter/helper";

export const canvas = <HTMLCanvasElement>document.querySelector("canvas");
if (!canvas) throw new Error("Canvas not found");

export const ctx = <CanvasRenderingContext2D>canvas.getContext("2d");
if (!ctx) throw new Error("Context not found");

export const socket: Socket<ClientEventsMap, ServerEventsMap> = io();

let yourself: Player | null = null;
let world: World | null = null;
let camera: Camera | null = null;

export let debug = false;

socket.once("init", (data: SerializedWorld) => {
    console.log("init");

    world = new World({
        width: data.width,
        height: data.height,
    });

    camera = new Camera(world);

    // TODO: set a random camera offset

    for (let playerData of data.players) {
        world.getOrCreatePlayer(playerData);
    }

    for (let foodData of data.foods) {
        world.getOrCreateFood(foodData);
    }

    for (let virusData of data.viruses) {
        world.getOrCreateVirus(virusData);
    }

    // Register event handlers
    window.addEventListener("resize", resizeCanvas);
    resizeCanvas();
    window.addEventListener("wheel", mouseWheel);
    window.addEventListener("keypress", keyDown);

    // Render the scene
    let lastTime = performance.now();

    runAnimation(() => {
        if (!world || !camera || !yourself) return true;

        const now = performance.now();
        const delta = (now - lastTime) / 1000;
        lastTime = now;

        // Build the quadtree
        world.buildQuadtree();

        // Render elements
        camera.render(delta);

        // // Tick objects
        // world.tickPhysics(delta);

        if (yourself !== null) updatePlayer();

        return true;
    });
});

// Receive authoritative updates for the local player
socket.on("tick_self", (playerData: SerializedPlayer) => {
    if (!world) {
        console.warn("'tick_self' event received before initialization");
        return;
    }

    yourself = world.getOrCreatePlayer(playerData);
});

// A new player has spawned in the world
socket.on("spawn_player", (playerData: SerializedPlayer) => {
    if (!world) {
        console.warn("'spawn_player' event received before initialization");
        return;
    }

    world.getOrCreatePlayer(playerData);
});

// Tick updates for other players
socket.on("tick_player", (playerData: SerializedPlayer) => {
    if (!world) {
        console.warn("'tick_player' event received before initialization");
        return;
    }

    world.getOrCreatePlayer(playerData);
});

// A single food has spawned
socket.on("spawn_food", (foodData: SerializedFood) => {
    if (!world) {
        console.warn("'spawn_food' event received before initialization");
        return;
    }

    world.getOrCreateFood(foodData);
});

// A single virus has spawned
socket.on("spawn_virus", (virusData: SerializedVirus) => {
    if (!world) {
        console.warn("'spawn_virus' event received before initialization");
        return;
    }

    world.getOrCreateVirus(virusData);
});

// Despawn entities when the server tells us they should be removed
socket.on("despawn_player", (id: string) => {
    if (!world) {
        console.warn("'despawn_player' event received before initialization");
        return;
    }

    world.removePlayer(id);
});

socket.on("death", () => {
    window.location.reload(); // TODO: put up death screen and not reload
});

socket.on("despawn_food", (id: string) => {
    if (!world) {
        console.warn("'despawn_food' event received before initialization");
        return;
    }

    world.removeFood(id);
});

socket.on("despawn_virus", (id: string) => {
    if (!world) {
        console.warn("'despawn_virus' event received before initialization");
        return;
    }

    world.removeVirus(id);
});

// Tick updates for foods and viruses
socket.on("tick_food", (foodData: SerializedFood) => {
    if (!world) {
        console.warn("'tick_food' event received before initialization");
        return;
    }

    world.getOrCreateFood(foodData);
});

socket.on("tick_virus", (virusData: SerializedVirus) => {
    if (!world) {
        console.warn("'tick_virus' event received before initialization");
        return;
    }

    world.getOrCreateVirus(virusData);
});

function updatePlayer() {
    if (!yourself || !camera) {
        console.warn("'updatePlayer' called before initialization");
        return;
    }

    // Set the direction
    let cellDirectionData: Record<string, { x: number; y: number; speedMultiplier: number }> = {};
    let cellChanged = false;

    // [FIXME] this does not take the camera zoom into account
    let mouse = {
        y: getMouseY() + camera.offsetY,
        x: getMouseX() + camera.offsetX,
    };

    // Calculate the center based on the average cell position
    let center = { x: 0, y: 0 };

    for (let cell of yourself.cells) {
        // Use the rendered position to match the camera
        let x = cell.was?.x ?? cell.x;
        let y = cell.was?.y ?? cell.y;

        center.x += x;
        center.y += y;

        // Calculate the angle
        let angle = Math.atan2(y - mouse.y, x - mouse.x);
        let dir = {
            x: Math.cos(angle),
            y: Math.sin(angle),
        };

        // calculate the distance
        let dist = Math.sqrt(Math.pow(x - mouse.x, 2) + Math.pow(y - mouse.y, 2));

        // Normalize the direction vector
        let length = Math.sqrt(dir.x * dir.x + dir.y * dir.y);
        dir.x *= -1 / length;
        dir.y *= -1 / length;

        let speedMultiplier = Math.min(dist / cell.r, 1);

        // Check if the direction is not different
        if (
            !(
                cell.dir.x === dir.x &&
                cell.dir.y === dir.y &&
                cell.speedMultiplier === speedMultiplier
            )
        ) {
            cellDirectionData[cell.id] = {
                x: dir.x,
                y: dir.y,
                speedMultiplier: speedMultiplier,
            };
            cellChanged = true;
        }

        cell.dir.x = dir.x;
        cell.dir.y = dir.y;
        cell.speedMultiplier = speedMultiplier;
    }

    center.x /= yourself.cells.length;
    center.y /= yourself.cells.length;

    // Update the camera
    camera.offsetX = center.x - canvas.width / 2;
    camera.offsetY = center.y - canvas.height / 2;

    if (cellChanged) socket.emit("direct_cells", cellDirectionData);
}

function resizeCanvas() {
    if (!camera) {
        console.warn("'resizeCanvas' called before initialization");
        return;
    }

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    camera.setDimensions(canvas.width, canvas.height);
}

function keyDown() {
    if (isKeyPressed("KeyW")) {
        socket.emit("eject");
    }
    if (isKeyPressed("Space")) {
        socket.emit("split");
    }
    if (isKeyPressed("KeyD")) {
        debug = !debug;
    }
}

function mouseWheel({ ctrlKey, deltaY }: WheelEvent) {
    if (!camera) {
        console.warn("'mouseWheel' called before initialization");
        return;
    }

    if (ctrlKey) return;

    if (deltaY < 0) {
        console.log("out");
        camera.zoom *= 0.9;
    } else {
        console.log("in");
        camera.zoom *= 1.1;
    }
    // game.camera.scrollZoom = constrain(game.camera.scrollZoom, 0, 9000);
}
