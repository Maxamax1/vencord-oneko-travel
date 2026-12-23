/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { IpcMainInvokeEvent } from "electron";
import { connect as netConnect, createServer, Server, Socket } from "net";
import { userInfo } from "os";

// Purely local link between two Discord clients of the same Windows user.
// Whoever comes first owns the pipe, the other one connects to it.
const PIPE = `\\\\.\\pipe\\vencord-oneko-travel-${userInfo().username}`;
const HELLO = "oneko-travel-1";
const MAX_LINE = 4096;
const RETRY_MS = 2000;

let session = 0;
let socket: Socket | null = null;
let server: Server | null = null;
let retryTimer: NodeJS.Timeout | undefined;
let queue: any[] = [];
let waiter: ((events: any[] | null) => void) | null = null;

function push(event: any) {
    if (queue.length < 500) queue.push(event);
    if (waiter) {
        waiter(queue);
        waiter = null;
        queue = [];
    }
}

function teardown() {
    clearTimeout(retryTimer);
    const oldSocket = socket;
    socket = null;
    oldSocket?.destroy();
    server?.close();
    server = null;
    queue = [];
    waiter?.(null);
    waiter = null;
}

function retry(id: number, ms = RETRY_MS) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => id === session && join(id), ms);
}

function adopt(s: Socket, id: number) {
    socket = s;
    let buffer = "";
    let ready = false;

    s.setEncoding("utf8");
    s.on("data", chunk => {
        if (socket !== s) return;
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        if (buffer.length > MAX_LINE) return s.destroy();

        for (const line of lines) {
            let msg: any;
            try {
                msg = JSON.parse(line);
            } catch {
                return s.destroy();
            }
            if (!ready) {
                if (msg !== HELLO) return s.destroy();
                ready = true;
                push({ type: "up" });
            } else if (msg && typeof msg === "object" && msg.type !== "up" && msg.type !== "down") {
                push(msg);
            }
        }
    });
    s.on("error", () => { });
    s.on("close", () => {
        if (socket !== s) return;
        socket = null;
        if (ready) push({ type: "down" });
        if (!server) retry(id, ready ? 200 : RETRY_MS);
    });
    s.write(JSON.stringify(HELLO) + "\n");
}

function join(id: number) {
    const s = netConnect(PIPE);
    const onError = (e: NodeJS.ErrnoException) => {
        if (id !== session) return;
        if (e.code === "ENOENT") host(id);
        else retry(id);
    };
    s.once("error", onError);
    s.once("connect", () => {
        s.off("error", onError);
        if (id !== session) return s.destroy();
        adopt(s, id);
    });
}

function host(id: number) {
    const srv = createServer(s => {
        if (id !== session || socket) {
            s.on("error", () => { });
            s.destroy();
        } else {
            adopt(s, id);
        }
    });
    server = srv;
    srv.on("error", () => {
        if (server !== srv) return;
        server = null;
        // Both clients started at the same time and the other one won
        retry(id, 200);
    });
    srv.listen(PIPE);
}

export function connect(_: IpcMainInvokeEvent): number {
    teardown();
    const id = ++session;
    if (process.platform === "win32") join(id);
    return id;
}

export function disconnect(_: IpcMainInvokeEvent, id: number) {
    if (id !== session) return;
    session++;
    teardown();
}

/** Resolves with the next batch of events, or null once this session is over */
export function poll(_: IpcMainInvokeEvent, id: number): Promise<any[] | null> | any[] | null {
    if (id !== session) return null;
    if (queue.length) {
        const events = queue;
        queue = [];
        return events;
    }
    return new Promise(resolve => { waiter = resolve; });
}

export function send(_: IpcMainInvokeEvent, id: number, message: object) {
    if (id !== session || !socket) return;
    const line = JSON.stringify(message);
    if (line.length < MAX_LINE) socket.write(line + "\n");
}
