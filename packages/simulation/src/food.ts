import { Circle } from "@timohausmann/quadtree-ts";
import { World, friction } from "./world.ts";

export const foodSpeedFactor = 10;

export interface FoodOptions {
    id: string;
    x: number;
    y: number;
    mass: number;
    color: string;
    vel?: { x: number; y: number };
}

export interface SerializedFood {
    id: string;
    x: number;
    y: number;
    mass: number;
    color: string;
    vel: { x: number; y: number };
}

export class Food extends Circle {
    #mass: number = 0;

    world: World;
    id: string;
    color: string;
    vel: { x: number; y: number };
    was?: { x: number; y: number; r: number };

    constructor(world: World, options: FoodOptions) {
        super({
            x: options.x ?? 0,
            y: options.y ?? 0,
            r: 0,
        });

        this.world = world;
        this.id = options.id;
        this.mass = options.mass ?? 0;
        this.color = options.color;
        this.vel = {
            x: options?.vel?.x ?? 0,
            y: options?.vel?.y ?? 0,
        };
    }

    // Map circle radius to the variable "mass"
    get mass() {
        return this.#mass;
    }
    set mass(value) {
        this.#mass = value;
        this.r = Math.max(10, value);
    }

    update(delta: number) {
        this.tickPhysics(delta);
    }

    tickPhysics(delta: number) {
        this.x += this.vel.x * delta * foodSpeedFactor;
        this.y += this.vel.y * delta * foodSpeedFactor;

        this.vel.x *= Math.pow(friction, delta);
        this.vel.y *= Math.pow(friction, delta);

        // Prevents the food from breaching the world's borders
        this.x = Math.max(0, Math.min(this.world.width, this.x));
        this.y = Math.max(0, Math.min(this.world.height, this.y));
    }

    addToQuadtree() {
        this.world.quadtree.insert(this);
    }

    remove() {
        return this.world.removeFood(this.id);
    }

    // Serialize the data for sending
    serialize(): SerializedFood {
        return {
            id: this.id,
            x: this.x,
            y: this.y,
            mass: this.mass,
            color: this.color,
            vel: this.vel,
        };
    }
}
