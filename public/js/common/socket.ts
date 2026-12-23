import type { SerializedFood } from "./food";
import type { SerializedPlayer } from "./player";
import type { SerializedVirus } from "./virus";
import type { SerializedWorld } from "./world";

/**
 * Events sent from the client to the be handled by the server
 */
export interface ServerEventsMap {
    join: (username: string) => void;
    direct_cells: (data: Record<string, { x: number; y: number; speedMultiplier: number }>) => void;
    eject: () => void;
    split: () => void;
}

/**
 * Events sent from the server to be handled by the client
 */
export interface ClientEventsMap {
    init: (data: SerializedWorld) => void;
    death: () => void;

    despawn_player: (id: string) => void;
    despawn_food: (id: string) => void;
    despawn_virus: (id: string) => void;

    // remove_player: (id: string) => void;
    // remove_food: (id: string) => void;
    // remove_virus: (id: string) => void;

    spawn_player: (data: SerializedPlayer) => void;
    spawn_food: (data: SerializedFood) => void;
    spawn_virus: (data: SerializedVirus) => void;

    tick_self: (data: SerializedPlayer) => void;
    tick_player: (data: SerializedPlayer) => void;
    tick_food: (data: SerializedFood) => void;
    tick_virus: (data: SerializedVirus) => void;
}
