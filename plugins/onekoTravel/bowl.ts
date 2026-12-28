/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

const WIDTH = 36;
const HEIGHT = 22;
const DRAG_THRESHOLD = 4;
export const PORTIONS = 4;

/** What is remembered between restarts. The position is relative to the window size. */
export interface BowlState {
    x: number;
    y: number;
    portions: number;
}

const fraction = (n: any, fallback: number) => typeof n === "number" && n >= 0 && n <= 1 ? n : fallback;

/** Pixel art on an 18x11 grid. The heap of food shrinks with every portion. */
function draw(portions: number) {
    const heap = [[7, 1, 4], [5, 2, 8], [4, 3, 10], [3, 4, 12]].slice(PORTIONS - portions);
    const rects = [
        ...heap.flatMap(([x, y, w]) => [[x - 1, y, w + 2, 1, "#3b2314"], [x, y, w, 1, "#a5673f"]]),
        ...(heap.length ? [[heap[0][0], heap[0][1] - 1, heap[0][2], 1, "#3b2314"]] : []),
        [0, 5, 18, 1, "#000"], [0, 6, 18, 4, "#000"], [1, 10, 16, 1, "#000"],
        [1, 6, 16, 1, "#ff8a80"], [1, 7, 16, 2, "#e5484d"], [2, 9, 14, 1, "#b4282d"],
        // A little fish
        [6, 7, 4, 2, "#fff"], [11, 7, 1, 2, "#fff"], [10, 7, 1, 1, "#fff"]
    ].map(([x, y, w, h, fill]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 11" shape-rendering="crispEdges">${rects.join("")}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** Click to fill, drag to move */
export class Bowl {
    private readonly el = document.createElement("div");
    private state: BowlState;
    private drag: { offsetX: number; offsetY: number; startX: number; startY: number; moved: boolean; } | null = null;

    constructor(state: Partial<BowlState>, private readonly onChange: (state: BowlState) => void, private readonly onFill: () => void) {
        const portions = Math.floor(Number(state.portions));
        this.state = {
            x: fraction(state.x, 0.5),
            y: fraction(state.y, 0.75),
            portions: portions >= 0 && portions <= PORTIONS ? portions : 0
        };

        this.el.id = "oneko-bowl";
        this.el.title = "Klicken: füllen, Ziehen: verschieben";
        Object.assign(this.el.style, {
            position: "fixed",
            width: `${WIDTH}px`,
            height: `${HEIGHT}px`,
            backgroundSize: "100% 100%",
            imageRendering: "pixelated",
            cursor: "grab",
            touchAction: "none",
            // Above the chat, but below menus and dialogs
            zIndex: "100"
        });
        this.el.addEventListener("pointerdown", this.onDown);
        this.el.addEventListener("pointermove", this.onMove);
        this.el.addEventListener("pointerup", this.onUp);
        this.el.addEventListener("pointercancel", this.onCancel);
        window.addEventListener("resize", this.render);
        this.render();
        document.body.appendChild(this.el);
    }

    /** Center of the bowl. Leaves enough space for a cat on either side. */
    get x() {
        return Math.max(56, Math.min(this.state.x * innerWidth, innerWidth - 56));
    }

    get y() {
        return Math.max(24, Math.min(this.state.y * innerHeight, innerHeight - 24));
    }

    get portions() {
        return this.state.portions;
    }

    fill() {
        this.update({ portions: PORTIONS });
        this.onFill();
    }

    takePortion() {
        this.update({ portions: Math.max(0, this.state.portions - 1) });
    }

    remove() {
        window.removeEventListener("resize", this.render);
        this.el.remove();
    }

    private update(changes: Partial<BowlState>) {
        Object.assign(this.state, changes);
        this.render();
        this.onChange({ ...this.state });
    }

    private render = () => {
        this.el.style.left = `${this.x - WIDTH / 2}px`;
        this.el.style.top = `${this.y - HEIGHT / 2}px`;
        this.el.style.backgroundImage = draw(this.state.portions);
    };

    private onDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        this.el.setPointerCapture(e.pointerId);
        this.drag = { offsetX: this.x - e.clientX, offsetY: this.y - e.clientY, startX: e.clientX, startY: e.clientY, moved: false };
    };

    private onMove = (e: PointerEvent) => {
        const { drag } = this;
        if (!drag) return;
        drag.moved ||= Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD;
        if (!drag.moved) return;
        this.el.style.cursor = "grabbing";
        // Only remembered once it is dropped
        this.state.x = Math.max(0, Math.min((e.clientX + drag.offsetX) / innerWidth, 1));
        this.state.y = Math.max(0, Math.min((e.clientY + drag.offsetY) / innerHeight, 1));
        this.render();
    };

    private onUp = () => {
        const { drag } = this;
        this.onCancel();
        if (!drag) return;
        if (drag.moved) this.update({});
        else this.fill();
    };

    private onCancel = () => {
        this.drag = null;
        this.el.style.cursor = "grab";
    };
}
