/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Cat } from "./cats";

export const PLAYS = ["chase", "nap", "groom"] as const;
export type PlayKind = typeof PLAYS[number];

const CHASER_SPEED = 13;
const RUNNER_SPEED = 11;
const MEET_SPEED = 12;
const CATCH_DISTANCE = 28;

const distance = (a: { x: number; y: number; }, b: { x: number; y: number; }) => Math.hypot(a.x - b.x, a.y - b.y);
const randomPoint = () => ({
    x: 32 + Math.random() * Math.max(0, innerWidth - 64),
    y: 32 + Math.random() * Math.max(0, innerHeight - 64)
});

function showHeart(cat: Cat) {
    const heart = document.createElement("div");
    heart.className = "oneko-heart";
    heart.textContent = "❤";
    heart.ariaHidden = "true";
    Object.assign(heart.style, {
        position: "fixed",
        left: `${cat.x - 6}px`,
        top: `${cat.y - 30}px`,
        color: "#f0506e",
        fontSize: "14px",
        lineHeight: "1",
        pointerEvents: "none",
        zIndex: "2147483647"
    });
    document.body.appendChild(heart);
    heart.animate(
        [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-24px)" }],
        { duration: 1400, easing: "ease-out" }
    ).onfinish = () => heart.remove();
}

/** Something two cats in the same window do together. Steers both of them until tick() returns true. */
export class Play {
    /** Ticks since the actual activity started */
    private age = 0;
    private readonly length: number;
    private runner: Cat;
    private chaser: Cat;
    private runTarget = randomPoint();
    private pause = 0;
    private together = false;

    constructor(readonly kind: PlayKind, private readonly a: Cat, private readonly b: Cat) {
        const [min, max] = { chase: [100, 160], nap: [150, 300], groom: [60, 90] }[kind];
        this.length = min + Math.random() * (max - min);
        [this.runner, this.chaser] = Math.random() < 0.5 ? [a, b] : [b, a];
    }

    tick(): boolean {
        if (this.kind === "chase") this.chase();
        else if (!this.together) {
            this.together = this.meet();
            return false;
        } else if (this.kind === "nap") {
            this.a.sleep();
            this.b.sleep();
        } else this.groom();

        return ++this.age > this.length;
    }

    private chase() {
        if (this.runner.walk(this.runTarget, RUNNER_SPEED)) {
            // Run to wherever the other one is not
            this.runTarget = Array.from({ length: 6 }, randomPoint)
                .reduce((best, p) => distance(p, this.chaser) > distance(best, this.chaser) ? p : best);
        }

        if (this.pause > 0) {
            this.pause--;
            this.chaser.pose("alert");
            return;
        }
        this.chaser.walk(this.runner, CHASER_SPEED);
        if (distance(this.runner, this.chaser) < CATCH_DISTANCE) {
            [this.runner, this.chaser] = [this.chaser, this.runner];
            this.runTarget = randomPoint();
            this.pause = 8;
        }
    }

    /** Sit down side by side, halfway between both */
    private meet() {
        const [left, right] = this.a.x <= this.b.x ? [this.a, this.b] : [this.b, this.a];
        const x = Math.max(40, Math.min((left.x + right.x) / 2, innerWidth - 40));
        const y = Math.max(24, Math.min((left.y + right.y) / 2, innerHeight - 24));
        const leftThere = left.walk({ x: x - 15, y }, MEET_SPEED);
        const rightThere = right.walk({ x: x + 15, y }, MEET_SPEED);
        if (leftThere) left.pose("idle");
        if (rightThere) right.pose("idle");
        return leftThere && rightThere;
    }

    private groom() {
        const firstHalf = this.age < this.length / 2;
        const [active, relaxed] = firstHalf ? [this.a, this.b] : [this.b, this.a];
        active.pose("scratchSelf", this.age);
        relaxed.pose("idle");
        if (this.age % 15 === 5) showHeart(relaxed);
    }
}
