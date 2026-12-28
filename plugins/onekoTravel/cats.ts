/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Sprite table and idle behaviour are based on oneko.js by adryd (MIT): https://github.com/adryd325/oneko.js

import { Bowl, BowlState } from "./bowl";
import { Play, PlayKind, PLAYS } from "./play";

const SPRITE_URL = "https://raw.githubusercontent.com/adryd325/oneko.js/14bab15a755d0e35cd4ae19c931d96d306f99f42/oneko.gif";
const TICK_MS = 100;
const WALK_SPEED = 10;
const STROLL_SPEED = 6;
const TRAVEL_SPEED = 24;
const HUNGRY_SPEED = 12;
/** Ticks a cat needs for one portion */
const MEAL_TICKS = 60;
const OUTSIDE = 20;
const FOLLOW_DELAY_MS = 600;
/** Cats that chase the mouse only play once it rests this long */
const MOUSE_REST_MS = 3000;
/** Two cats in one window sit left and right of the mouse */
const SPREAD = 40;

const SPRITES: Record<string, [number, number][]> = {
    idle: [[-3, -3]],
    alert: [[-7, -3]],
    scratchSelf: [[-5, 0], [-6, 0], [-7, 0]],
    scratchWallN: [[0, 0], [0, -1]],
    scratchWallS: [[-7, -1], [-6, -2]],
    scratchWallE: [[-2, -2], [-2, -3]],
    scratchWallW: [[-4, 0], [-4, -1]],
    tired: [[-3, -2]],
    sleeping: [[-2, 0], [-2, -1]],
    N: [[-1, -2], [-1, -3]],
    NE: [[0, -2], [0, -3]],
    E: [[-3, 0], [-3, -1]],
    SE: [[-5, -1], [-5, -2]],
    S: [[-6, -3], [-7, -2]],
    SW: [[-5, -3], [-6, -1]],
    W: [[-4, -2], [-4, -3]],
    NW: [[-1, 0], [-1, -1]]
};

export type RoamMode = "off" | "visits" | "follow";
export interface Config {
    mode: RoamMode;
    /** average minutes between two visits */
    interval: number;
    /** walk around on their own instead of chasing the mouse */
    free: boolean;
    /** play with the other cat when both are in the same window */
    playful: boolean;
}

/** Belongs to the cat, so it takes this along when visiting */
export interface Look {
    tinted: boolean;
    /** 1 is the original size */
    scale: number;
}

type Edge = "left" | "right" | "top" | "bottom";
interface Point { x: number; y: number; }
interface Geometry { x: number; y: number; w: number; h: number; }

const OPPOSITE: Record<Edge, Edge> = { left: "right", right: "left", top: "bottom", bottom: "top" };
const isEdge = (e: any): e is Edge => typeof e === "string" && Object.hasOwn(OPPOSITE, e);
const isNum = (n: any): n is number => typeof n === "number" && Number.isFinite(n);
const between = (min: number, max: number) => min + Math.random() * (max - min);
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, Math.max(min, max)));

export class Cat {
    el = document.createElement("div");
    x = 32;
    y = 32;
    private frameCount = 0;
    private idleTime = 0;
    private idleAnimation: string | null = null;
    private idleFrame = 0;
    private sleepFrame = 0;
    /** Cats are usually a bit peckish when they arrive somewhere */
    hungryAt = Date.now() + between(0.5, 2) * 60_000;
    private mealTicks = 0;
    private strollTarget: Point | null = null;
    private restUntil = 0;
    private exit: { target: Point; done(): void; } | null = null;

    constructor(id: string, look: Look) {
        this.el.id = id;
        this.el.ariaHidden = "true";
        Object.assign(this.el.style, {
            width: "32px",
            height: "32px",
            position: "fixed",
            pointerEvents: "none",
            imageRendering: "pixelated",
            zIndex: "2147483647",
            backgroundImage: `url(${SPRITE_URL})`
        });
        this.setLook(look);
        this.sprite("idle", 0);
        this.render();
        document.body.appendChild(this.el);
    }

    setLook({ tinted, scale }: Look) {
        this.el.style.transform = scale === 1 ? "" : `scale(${scale})`;
        this.el.style.filter = tinted ? "sepia(1) saturate(5) hue-rotate(-15deg) brightness(.9)" : "";
    }

    setVisible(visible: boolean) {
        this.el.style.display = visible ? "" : "none";
    }

    /** Appear just outside of the given edge; tick() then walks it in */
    enter(edge: Edge, along: number) {
        this.exit = null;
        this.resetIdle();
        this.idleTime = 0;
        this.strollTarget = null;
        Object.assign(this, edgePoint(edge, along));
        this.setVisible(true);
        this.render();
    }

    leave(edge: Edge, done: () => void) {
        this.exit = {
            target: edgePoint(edge, edge === "left" || edge === "right" ? this.y : this.x),
            done
        };
        if (document.hidden) this.finishExit();
    }

    get leaving() {
        return this.exit !== null;
    }

    cancelExit() {
        this.exit = null;
    }

    /** Nobody sees the walk in a hidden window (and timers are throttled there), so skip it */
    finishExit() {
        const { exit } = this;
        if (!exit) return;
        this.exit = null;
        Object.assign(this, exit.target);
        exit.done();
    }

    get inside() {
        return this.x >= 16 && this.y >= 16 && this.x <= innerWidth - 16 && this.y <= innerHeight - 16;
    }

    /** One step towards target, true once it is reached */
    walk(target: Point, speed: number) {
        this.resetIdle();
        this.idleTime = 0;
        this.strollTarget = null;
        return this.moveTo(target, speed);
    }

    pose(name: string, frame = 0) {
        this.resetIdle();
        this.sprite(name, frame);
    }

    /** Go to the bowl and eat a portion if hungry. Returns whether the cat is busy with that. */
    eat(bowl: Bowl | null, side: "left" | "right") {
        if (!bowl?.portions || Date.now() < this.hungryAt || this.exit || !this.inside) {
            this.mealTicks = 0;
            return false;
        }

        const target = { x: bowl.x + (side === "left" ? -30 : 30), y: bowl.y - 5 };
        if (!this.walk(target, HUNGRY_SPEED)) return true;

        // Head down, looking up every now and then
        if (this.mealTicks % 14 < 11) this.pose(side === "left" ? "E" : "W", 1);
        else this.pose("idle");

        if (++this.mealTicks >= MEAL_TICKS) {
            this.mealTicks = 0;
            this.hungryAt = Date.now() + between(3, 8) * 60_000;
            bowl.takePortion();
        }
        return true;
    }

    sleep() {
        const frame = this.sleepFrame++;
        this.resetIdle();
        this.sleepFrame = frame + 1;
        if (frame < 8) this.sprite("tired", 0);
        else this.sprite("sleeping", Math.floor(frame / 4));
    }

    tick(mouse: Point | null, offsetX: number, free: boolean, asleep: boolean) {
        this.frameCount++;

        if (this.exit) {
            this.resetIdle();
            this.idleTime = 0;
            if (this.moveTo(this.exit.target, TRAVEL_SPEED)) this.finishExit();
            return;
        }

        if (!this.inside) {
            // Just arrived, or the window was made smaller
            this.moveTo({ x: clamp(this.x, 60, innerWidth - 60), y: clamp(this.y, 60, innerHeight - 60) }, WALK_SPEED);
            return;
        }

        if (asleep) return this.sleep();
        this.sleepFrame = 0;

        if (free) return this.stroll();
        this.strollTarget = null;

        const target = mouse && {
            x: clamp(mouse.x + offsetX, 16, innerWidth - 16),
            y: clamp(mouse.y, 16, innerHeight - 16)
        };
        if (!target || Math.hypot(target.x - this.x, target.y - this.y) < (offsetX ? 24 : 48)) {
            this.idle();
            return;
        }

        this.resetIdle();
        if (this.idleTime > 1) {
            this.sprite("alert", 0);
            this.idleTime = Math.min(this.idleTime, 7) - 1;
            return;
        }
        this.moveTo(target, WALK_SPEED);
    }

    /** Walk to some place, rest there for a while, repeat */
    private stroll() {
        if (this.strollTarget) {
            this.resetIdle();
            this.idleTime = 0;
            // The window may have been made smaller on the way
            this.strollTarget.x = clamp(this.strollTarget.x, 16, innerWidth - 16);
            this.strollTarget.y = clamp(this.strollTarget.y, 16, innerHeight - 16);
            if (this.moveTo(this.strollTarget, STROLL_SPEED)) {
                this.strollTarget = null;
                this.restUntil = Date.now() + 3000 + Math.random() * 17_000;
            }
            return;
        }
        // Never wake a sleeping cat
        if (Date.now() < this.restUntil || this.idleAnimation !== null) return this.idle(40);

        const target = {
            x: 16 + Math.random() * (innerWidth - 32),
            y: 16 + Math.random() * (innerHeight - 32)
        };
        // Sometimes go right to a wall, where cats like to scratch
        if (Math.random() < 0.3) {
            if (Math.random() < 0.5) target.x = Math.random() < 0.5 ? 16 : innerWidth - 16;
            else target.y = Math.random() < 0.5 ? 16 : innerHeight - 16;
        }
        this.strollTarget = target;
    }

    remove() {
        this.exit = null;
        this.el.remove();
    }

    private moveTo(target: Point, speed: number) {
        const dx = target.x - this.x;
        const dy = target.y - this.y;
        const distance = Math.hypot(dx, dy);
        if (distance > 0) {
            const direction = (dy / distance < -0.5 ? "N" : dy / distance > 0.5 ? "S" : "")
                + (dx / distance < -0.5 ? "W" : dx / distance > 0.5 ? "E" : "");
            this.sprite(direction, this.frameCount);
            const step = Math.min(speed, distance) / distance;
            this.x += dx * step;
            this.y += dy * step;
            this.render();
        }
        return distance <= speed;
    }

    /** @param rarity an idle animation starts every n-th tick on average */
    private idle(rarity = 200) {
        this.idleTime++;
        if (this.idleTime > 10 && this.idleAnimation === null && Math.floor(Math.random() * rarity) === 0) {
            const options = ["sleeping", "scratchSelf"];
            if (this.x < 32) options.push("scratchWallW");
            if (this.y < 32) options.push("scratchWallN");
            if (this.x > innerWidth - 32) options.push("scratchWallE");
            if (this.y > innerHeight - 32) options.push("scratchWallS");
            this.idleAnimation = options[Math.floor(Math.random() * options.length)];
        }

        if (this.idleAnimation === null) {
            this.sprite("idle", 0);
            return;
        }
        if (this.idleAnimation === "sleeping") {
            if (this.idleFrame < 8) this.sprite("tired", 0);
            else this.sprite("sleeping", Math.floor(this.idleFrame / 4));
            if (this.idleFrame > 192) return this.resetIdle();
        } else {
            this.sprite(this.idleAnimation, this.idleFrame);
            if (this.idleFrame > 9) return this.resetIdle();
        }
        this.idleFrame++;
    }

    private resetIdle() {
        this.idleAnimation = null;
        this.idleFrame = 0;
        this.sleepFrame = 0;
    }

    private sprite(name: string, frame: number) {
        const set = SPRITES[name];
        const [x, y] = set[frame % set.length];
        this.el.style.backgroundPosition = `${x * 32}px ${y * 32}px`;
    }

    private render() {
        this.el.style.left = `${this.x - 16}px`;
        this.el.style.top = `${this.y - 16}px`;
    }
}

function edgePoint(edge: Edge, along: number): Point {
    switch (edge) {
        case "left": return { x: -OUTSIDE, y: clamp(along, 16, innerHeight - 16) };
        case "right": return { x: innerWidth + OUTSIDE, y: clamp(along, 16, innerHeight - 16) };
        case "top": return { x: clamp(along, 16, innerWidth - 16), y: -OUTSIDE };
        case "bottom": return { x: clamp(along, 16, innerWidth - 16), y: innerHeight + OUTSIDE };
    }
}

const ownGeometry = (): Geometry => ({ x: screenX, y: screenY, w: innerWidth, h: innerHeight });

/**
 * Every client owns exactly one cat and is the only one deciding where it goes.
 * The other client merely hosts it as a guest. If the link breaks, the guest vanishes
 * there and reappears at home, so a cat can neither be lost nor duplicated.
 */
export class CatHouse {
    private readonly home: Cat;
    private guest: Cat | null = null;
    private state: "home" | "leaving" | "away" = "home";
    private recalled = false;
    private linked = false;
    private peer: Geometry | null = null;
    private sentGeometry = "";
    private mouse: Point | null = null;
    private mouseSentAt = 0;
    private mouseMovedAt = 0;
    /** Since when the mouse is in the other client, null if it was last seen here */
    private mouseAwaySince: number | null = null;
    private nextVisit = 0;
    private returnAt = 0;
    /** A visit requested by the user, regardless of the mode */
    private sentUntil = 0;
    /** Called home by the user: do not follow the mouse again before it was here */
    private held = false;
    private sleeping = false;
    private play: Play | null = null;
    private nextPlay = 0;
    private bowl: Bowl | null = null;
    private readonly timer: ReturnType<typeof setInterval>;

    constructor(
        private config: Config,
        private look: Look,
        private readonly send: (message: any) => void,
        private readonly saveBowl: (state: BowlState | null) => void
    ) {
        this.home = new Cat("oneko-home", look);
        this.planVisit();
        document.addEventListener("mousemove", this.onMouseMove);
        document.addEventListener("visibilitychange", this.onVisibility);
        this.timer = setInterval(this.tick, TICK_MS);
    }

    destroy() {
        clearInterval(this.timer);
        document.removeEventListener("mousemove", this.onMouseMove);
        document.removeEventListener("visibilitychange", this.onVisibility);
        this.home.remove();
        this.guest?.remove();
        this.guest = null;
        this.bowl?.remove();
        this.bowl = null;
    }

    setConfig(config: Config) {
        this.config = config;
        this.planVisit();
        this.decide();
    }

    get status() {
        return {
            linked: this.linked,
            away: this.state !== "home",
            guest: this.guest !== null,
            sleeping: this.sleeping,
            bowl: this.bowl !== null
        };
    }

    visitNow() {
        if (!this.linked) return;
        this.held = false;
        this.sentUntil = Date.now() + between(1, 3) * 60_000;
        this.decide();
    }

    comeHome() {
        this.sentUntil = 0;
        this.returnAt = 0;
        this.held = true;
        this.decide();
    }

    /** The cat of the other client decides for itself, so ask it nicely */
    inviteOther() {
        this.send({ type: "invite" });
    }

    sendGuestHome() {
        this.send({ type: "dismiss" });
    }

    /** Affects all cats in this window. A sleeping cat does not leave on its own. */
    setSleeping(sleeping: boolean) {
        this.sleeping = sleeping;
        this.play = null;
        this.planVisit();
    }

    /** Put up a bowl. Every client has its own one. */
    placeBowl(state: Partial<BowlState> = {}) {
        this.bowl?.remove();
        this.bowl = new Bowl(state, this.saveBowl, () => {
            this.home.hungryAt = 0;
            if (this.guest) this.guest.hungryAt = 0;
        });
    }

    fillBowl() {
        this.bowl?.fill();
    }

    removeBowl() {
        this.bowl?.remove();
        this.bowl = null;
        this.saveBowl(null);
    }

    startPlay(kind: PlayKind) {
        if (this.guest) this.play = new Play(kind, this.home, this.guest);
    }

    setLook(look: Look) {
        this.look = look;
        this.home.setLook(look);
    }

    /** Messages come from another process, so check everything that is used */
    handle(msg: any) {
        switch (msg?.type) {
            case "up":
                this.linked = true;
                this.sentGeometry = "";
                this.shareGeometry();
                break;
            case "down":
                this.linked = false;
                this.sentUntil = 0;
                this.peer = null;
                this.mouseAwaySince = null;
                this.guest?.remove();
                this.guest = null;
                this.home.cancelExit();
                if (this.state === "away") this.home.enter("left", innerHeight / 2);
                this.arrivedHome();
                break;
            case "geometry":
                if (isNum(msg.x) && isNum(msg.y) && isNum(msg.w) && isNum(msg.h))
                    this.peer = { x: msg.x, y: msg.y, w: msg.w, h: msg.h };
                break;
            case "mouse":
                this.mouseAwaySince ??= Date.now();
                this.decide();
                break;
            case "visit":
                if (!isEdge(msg.edge) || !isNum(msg.along)) break;
                this.guest?.remove();
                this.guest = new Cat("oneko-guest", {
                    tinted: msg.tinted === true,
                    scale: isNum(msg.scale) ? clamp(msg.scale, 0.5, 1) : 1
                });
                this.guest.enter(msg.edge, this.fromScreen(msg.edge, msg.along));
                this.play = null;
                this.nextPlay = Date.now() + between(5, 10) * 1000;
                break;
            case "invite":
                this.visitNow();
                break;
            case "dismiss":
                this.comeHome();
                break;
            case "recall":
                if (this.guest) this.walkOut(this.guest, "back", () => {
                    this.guest?.remove();
                    this.guest = null;
                });
                break;
            case "back":
                if (this.state !== "away" || !isEdge(msg.edge) || !isNum(msg.along)) break;
                this.home.enter(msg.edge, this.fromScreen(msg.edge, msg.along));
                this.arrivedHome();
                break;
        }
    }

    private decide() {
        const now = Date.now();
        const { mode } = this.config;
        const isHome = this.state === "home";
        const roams = !(isHome && this.sleeping) && (
            mode === "follow"
                ? !this.held && this.mouseAwaySince !== null && now - this.mouseAwaySince >= FOLLOW_DELAY_MS
                : mode === "visits" && (isHome ? now >= this.nextVisit : now < this.returnAt)
        );
        const wantsAway = this.linked && (now < this.sentUntil || roams);

        if (wantsAway && this.state === "home" && this.peer) {
            this.state = "leaving";
            // One to three minutes, but never longer than the pause between visits
            this.returnAt = this.sentUntil || now + Math.min(between(1, 3), this.config.interval) * 60_000;
            this.walkOut(this.home, "visit", () => {
                this.state = "away";
                this.home.setVisible(false);
            });
        } else if (!wantsAway && this.state === "leaving") {
            this.home.cancelExit();
            this.arrivedHome();
        } else if (!wantsAway && this.state === "away" && !this.recalled) {
            this.recalled = true;
            this.send({ type: "recall" });
        }
    }

    private arrivedHome() {
        this.state = "home";
        this.recalled = false;
        this.sentUntil = 0;
        this.planVisit();
    }

    private planVisit() {
        this.nextVisit = Date.now() + this.config.interval * (0.5 + Math.random()) * 60_000;
    }

    private walkOut(cat: Cat, type: "visit" | "back", gone: () => void) {
        if (cat.leaving) return;
        const edge = this.edgeTowardsPeer();
        cat.leave(edge, () => {
            const along = edge === "left" || edge === "right" ? screenY + cat.y : screenX + cat.x;
            gone();
            this.send({ type, edge: OPPOSITE[edge], along, ...this.look });
        });
    }

    private edgeTowardsPeer(): Edge {
        const { peer } = this;
        if (!peer) return "right";
        const own = ownGeometry();
        const dx = (peer.x + peer.w / 2 - own.x - own.w / 2) / (peer.w + own.w);
        const dy = (peer.y + peer.h / 2 - own.y - own.h / 2) / (peer.h + own.h);
        if (Math.abs(dy) > Math.abs(dx)) return dy > 0 ? "bottom" : "top";
        return dx < 0 ? "left" : "right";
    }

    private fromScreen(edge: Edge, along: number) {
        return along - (edge === "left" || edge === "right" ? screenY : screenX);
    }

    private shareGeometry() {
        // Minimized windows report bogus positions
        if (!this.linked || (document.hidden && this.sentGeometry)) return;
        const geometry = ownGeometry();
        const key = JSON.stringify(geometry);
        if (key === this.sentGeometry) return;
        this.sentGeometry = key;
        this.send({ type: "geometry", ...geometry });
    }

    private onMouseMove = (e: MouseEvent) => {
        this.mouse = { x: e.clientX, y: e.clientY };
        this.mouseAwaySince = null;
        this.held = false;
        const now = Date.now();
        this.mouseMovedAt = now;
        if (!this.config.free) this.play = null;
        if (this.linked && now - this.mouseSentAt > 250) {
            this.mouseSentAt = now;
            this.send({ type: "mouse" });
        }
    };

    private onVisibility = () => {
        if (!document.hidden) return;
        this.home.finishExit();
        this.guest?.finishExit();
    };

    /** Returns whether both cats were taken care of */
    private playTogether() {
        const { home, guest } = this;
        if (!this.config.playful || this.sleeping || !guest || this.state !== "home" || guest.leaving || !guest.inside || !home.inside) {
            this.play = null;
            return false;
        }

        const now = Date.now();
        if (!this.play) {
            if (now < this.nextPlay || (!this.config.free && now - this.mouseMovedAt < MOUSE_REST_MS)) return false;
            this.startPlay(PLAYS[Math.floor(Math.random() * PLAYS.length)]);
        }
        if (this.play?.tick()) {
            this.play = null;
            this.nextPlay = now + between(15, 40) * 1000;
        }
        return true;
    }

    private tick = () => {
        this.shareGeometry();
        this.decide();
        if (document.hidden) return;

        // Food is more important than playing or the mouse
        const homeEats = !this.sleeping && this.state !== "away" && this.home.eat(this.bowl, "left");
        const guestEats = !this.sleeping && !!this.guest?.eat(this.bowl, "right");
        if (homeEats || guestEats) this.play = null;
        else if (this.playTogether()) return;

        const { free } = this.config;
        const spread = this.guest && this.state !== "away" ? SPREAD : 0;
        if (this.state !== "away" && !homeEats) this.home.tick(this.mouse, -spread, free, this.sleeping);
        if (!guestEats) this.guest?.tick(this.mouse, spread, free, this.sleeping);
    };
}
