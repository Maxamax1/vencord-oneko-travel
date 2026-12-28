import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import electron from "electron";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";

const root = import.meta.dirname;
const out = join(root, ".out");
const processes = new Set();
let failed = false;

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
const nativeFile = join(out, "native.cjs");
await Promise.all([
    build({ entryPoints: [join(root, "page.ts")], bundle: true, outfile: join(out, "page.js") }),
    build({ entryPoints: [join(root, "../plugins/onekoTravel/native.ts")], platform: "node", format: "cjs", outfile: nativeFile })
]);

/**
 * Every group gets its own pipe, so that groups run in parallel and never meet a real Discord.
 * Their windows are staggered: Chromium treats a completely covered window as hidden, and cats skip the walk there.
 */
function pair(group, x, y) {
    const source = readFileSync(nativeFile, "utf8");
    const isolated = source.replace("vencord-oneko-travel-", `oneko-test-${process.pid}-${group}-`);
    if (isolated === source) throw new Error("Pipe name not found in native.ts");
    const native = join(out, `native-${group}.cjs`);
    writeFileSync(native, isolated);
    return {
        launchA: () => launch(native, `${group}-a`, x, y),
        launchB: () => launch(native, `${group}-b`, x + 520, y)
    };
}

const freePort = () => new Promise(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        server.close(() => resolve(port));
    });
});

async function launch(native, name, x, y) {
    const port = await freePort();
    const child = spawn(electron, [join(root, "main.cjs"), `--remote-debugging-port=${port}`], {
        env: { ...process.env, CAT_NATIVE: native, CAT_PROFILE: join(out, name), CAT_X: String(x), CAT_Y: String(y) },
        stdio: "ignore"
    });
    processes.add(child);

    for (const end = Date.now() + 30_000; Date.now() < end;) {
        try {
            const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
            const [page] = await browser.pages();
            await page.waitForFunction("window.ready", { timeout: 5000 });
            return {
                page,
                kill: () => child.kill(),
                do: (fn, ...args) => page.evaluate(fn, ...args),
                configure: changes => page.evaluate(c => configure(c), changes),
                mouse: (mx, my) => page.mouse.move(mx, my),
                state: () => page.evaluate(() => ({
                    ...house.status,
                    state: house.state,
                    homeVisible: house.home.el.style.display !== "none",
                    guests: document.querySelectorAll("#oneko-guest").length,
                    play: house.play?.kind,
                    settled: !!house.guest?.inside && house.home.inside,
                    distance: house.guest ? Math.hypot(house.guest.x - house.home.x, house.guest.y - house.home.y) : null
                }))
            };
        } catch {
            await sleep(200);
        }
    }
    throw new Error(`${name} did not start`);
}

function report(ok, name, detail = "") {
    console.log(ok ? "PASS" : "FAIL", name, detail);
    if (!ok) failed = true;
}

async function eventually(name, check, timeout = 15_000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        // A page that is just reloading cannot answer
        if (await check().catch(() => false)) return report(true, name, `${Date.now() - start}ms`);
        await sleep(80);
    }
    report(false, name);
}

const visiting = (from, to) => async () => {
    const [a, b] = [await from.state(), await to.state()];
    return a.state === "away" && !a.homeVisible && b.guests === 1;
};
const allHome = (...clients) => async () => {
    const states = await Promise.all(clients.map(c => c.state()));
    return states.every(s => s.state === "home" && s.homeVisible && s.guests === 0);
};
const linked = (...clients) => async () => (await Promise.all(clients.map(c => c.state()))).every(s => s.linked);
const dueNow = client => client.do(() => { house.nextVisit = 0; });

async function travel() {
    const { launchA, launchB } = pair("travel", 0, 20);
    let [a, b] = await Promise.all([launchA(), launchB()]);
    await eventually("simultaneous start links", linked(a, b));

    await b.mouse(250, 200);
    await sleep(1500);
    report(await allHome(a, b)(), "off: everybody stays home");

    await Promise.all([a.configure({ mode: "follow" }), b.configure({ mode: "follow" })]);
    await b.mouse(300, 250);
    await eventually("follow: cat follows the mouse", visiting(a, b));
    await a.mouse(200, 200);
    await eventually("follow: both follow it back", visiting(b, a), 25_000);
    await Promise.all([a.configure({ mode: "off" }), b.configure({ mode: "off" })]);
    await eventually("off: calls visitors back", allHome(a, b));

    await a.configure({ mode: "visits" });
    await dueNow(a);
    await eventually("visits: starts", visiting(a, b));
    await a.do(() => { house.returnAt = 0; });
    await eventually("visits: ends", allHome(a, b));

    await a.do(() => ipc.invoke("minimize"));
    await sleep(700);
    await dueNow(a);
    await eventually("minimized client still sends its cat", visiting(a, b));
    await a.do(() => ipc.invoke("restore"));

    await b.page.reload();
    await eventually("host reload: cat is back and link is up", async () => await linked(a, b)() && await allHome(a, b)());
    await dueNow(a);
    await eventually("visit after reload", visiting(a, b));

    b.kill();
    await eventually("host killed: cat is back", async () => !(await a.state()).linked && await allHome(a)());
    b = await launchB();
    await eventually("host restarted: link is up", linked(a, b));
    await dueNow(a);
    await eventually("visit after restart", visiting(a, b));
    a.kill();
    await eventually("owner killed: guest is gone", allHome(b));
    a = await launchA();
    await eventually("owner restarted: link is up", linked(a, b));
}

async function commands() {
    const { launchA, launchB } = pair("commands", 60, 100);
    const [a, b] = await Promise.all([launchA(), launchB()]);
    await eventually("commands: linked", linked(a, b));

    report(await a.do(() => !document.hidden), "window is visible, so the walk is tested as well");
    await a.do(() => house.visitNow());
    await eventually("send own cat, even with roaming off", visiting(a, b));
    await a.do(() => house.comeHome());
    await eventually("call own cat home", allHome(a, b));

    await b.do(() => house.inviteOther());
    await eventually("invite the other cat", visiting(a, b));
    await b.do(() => house.sendGuestHome());
    await eventually("send the guest home", allHome(a, b));

    await a.do(() => house.visitNow());
    await eventually("visit that will time out", visiting(a, b));
    await a.do(() => { house.sentUntil = 1; house.returnAt = 1; });
    await eventually("requested visit ends on its own", allHome(a, b));

    await a.configure({ mode: "follow" });
    await b.mouse(250, 200);
    await eventually("follow before calling home", visiting(a, b));
    await a.do(() => house.comeHome());
    await eventually("follow: comes home when called", allHome(a, b));
    await b.mouse(260, 210);
    await sleep(1500);
    report(await allHome(a, b)(), "follow: stays home after being called");

    await a.configure({ mode: "visits", free: true });
    await a.do(() => { house.setSleeping(true); house.nextVisit = 0; });
    const before = await a.do(() => [house.home.x, house.home.y].join());
    await sleep(2500);
    report(await allHome(a, b)() && before === await a.do(() => [house.home.x, house.home.y].join()), "sleeping cat stays where it is");
    await a.do(() => { house.setSleeping(false); house.nextVisit = 0; });
    await eventually("awake cat visits again", visiting(a, b));
}

async function behaviour() {
    const { launchA, launchB } = pair("behaviour", 120, 180);
    const [a, b] = await Promise.all([launchA(), launchB()]);
    await eventually("behaviour: linked", linked(a, b));

    await a.mouse(250, 200);
    await a.configure({ free: true });
    await a.do(() => {
        window.rests = 0;
        setInterval(() => {
            const cat = house.home;
            if (cat.restUntil > Date.now() + 1000) {
                cat.restUntil = Date.now() + 1000;
                window.rests++;
            }
        }, 100);
    });
    const seen = [];
    for (let i = 0; i < 15; i++) {
        await sleep(1000);
        seen.push(await a.do(() => [Math.round(house.home.x), Math.round(house.home.y)]));
    }
    const inside = seen.every(([x, y]) => x >= 16 && y >= 16 && x <= 484 && y <= 384);
    const places = new Set(seen.map(String)).size;
    report(inside && places > 5 && await a.do(() => window.rests) > 0, "free: strolls and rests inside the window", `${places} places`);
    await a.configure({ free: false });
    await eventually("chases the mouse again", () => a.do(() => Math.hypot(house.home.x - 250, house.home.y - 200) < 60));

    await a.do(() => {
        house.setLook({ tinted: true, scale: 0.8 });
        house.visitNow();
    });
    await eventually("both cats in one window", async () => await visiting(a, b)() && (await b.state()).settled);
    const widths = await b.do(() => [house.home, house.guest].map(cat => Math.round(cat.el.getBoundingClientRect().width)));
    report(widths.join() === "32,26", "guest keeps its own size", widths.join(" / "));
    await b.configure({ playful: true });
    await b.do(() => { house.nextPlay = 0; });
    await eventually("play starts on its own", async () => !!(await b.state()).play);
    await b.mouse(100, 100);
    report(!(await b.state()).play, "moving the mouse interrupts play");
    await b.configure({ free: true });

    await b.do(() => {
        house.startPlay("chase");
        window.swaps = 0;
        let last = house.play.runner;
        const timer = setInterval(() => {
            if (house.play?.kind !== "chase") return clearInterval(timer);
            if (house.play.runner !== last) window.swaps++;
            last = house.play.runner;
        }, 50);
    });
    await eventually("chase: cats catch each other", () => b.do(() => window.swaps > 0), 20_000);

    await b.do(() => house.startPlay("nap"));
    await eventually("nap: side by side", async () => {
        const { distance } = await b.state();
        return await b.do(() => house.play?.together && house.home.sleepFrame > 8 && house.guest.sleepFrame > 8) && distance > 25 && distance < 36;
    });
    await b.do(() => { house.play.length = 0; });
    await eventually("play ends", async () => !(await b.state()).play);

    await b.do(() => house.startPlay("groom"));
    await eventually("groom: shows a heart", () => b.do(() => !!document.querySelector(".oneko-heart")));
    await b.page.screenshot({ path: join(out, "groom.png") });
    await eventually("groom: hearts vanish", () => b.do(() => !house.play && !document.querySelector(".oneko-heart")));

    await b.do(() => house.startPlay("nap"));
    await a.do(() => house.comeHome());
    await eventually("guest can leave while playing", async () => await allHome(a, b)() && !(await b.state()).play);
}

async function feeding() {
    const { launchA, launchB } = pair("feeding", 180, 260);
    const [a, b] = await Promise.all([launchA(), launchB()]);
    await eventually("feeding: linked", linked(a, b));
    const saved = () => b.do(() => window.savedBowl);
    const center = () => b.do(() => [house.bowl.x, house.bowl.y]);

    await b.do(() => house.placeBowl({ x: 0.5, y: 0.75, portions: 0 }));
    const [x, y] = await center();
    await b.page.mouse.move(x, y);
    await b.page.mouse.down();
    await b.page.mouse.move(x - 60, y - 50, { steps: 5 });
    await b.page.mouse.up();
    const moved = await center();
    const state = await saved();
    report(moved.join() === [x - 60, y - 50].join() && state.portions === 0 && Math.abs(state.x * 500 - moved[0]) < 1, "bowl: dragging moves it and does not fill it", moved.join("/"));

    await a.do(() => house.visitNow());
    await eventually("feeding: both cats in one window", async () => (await b.state()).settled);
    await b.do(() => { house.home.hungryAt = house.guest.hungryAt = Infinity; });
    await b.configure({ playful: true });
    await b.do(() => house.startPlay("chase"));

    await b.page.mouse.click(...moved);
    report((await saved()).portions === 4, "bowl: clicking fills it");
    await eventually("both cats eat, one on each side", () => b.do(() => {
        const { bowl, home, guest } = house;
        return !house.play && home.mealTicks > 5 && guest.mealTicks > 5 && home.x < bowl.x && guest.x > bowl.x;
    }));
    // Moving the mouse must not lure them away
    await b.mouse(20, 20);
    await sleep(300);
    await b.page.screenshot({ path: join(out, "bowl.png") });
    await eventually("each of them eats one portion", async () => (await saved()).portions === 2);
    await sleep(500);
    report(await b.do(() => !house.home.mealTicks && !house.guest.mealTicks), "full cats stop eating");

    await b.do(() => { house.bowl.takePortion(); house.home.hungryAt = house.guest.hungryAt = 0; });
    await eventually("last portion is eaten", async () => (await saved()).portions === 0);
    await sleep(300);
    report(await b.do(() => !house.home.mealTicks && !house.guest.mealTicks), "empty bowl is ignored");

    await b.do(() => { house.setSleeping(true); house.fillBowl(); });
    await sleep(1000);
    report(await b.do(() => !house.home.mealTicks && house.home.sleepFrame > 5), "sleeping cat does not eat");
    await b.do(() => { house.setSleeping(false); });
    await eventually("feeding: guest is eating again", () => b.do(() => house.guest.mealTicks > 5));
    await a.do(() => house.comeHome());
    await eventually("guest can leave while eating", allHome(a, b));

    await b.do(() => house.placeBowl({ x: 0, y: 1, portions: 3 }));
    const [cornerX, cornerY] = await center();
    report(cornerX >= 46 && cornerY <= 384, "bowl in the corner stays reachable", `${cornerX}/${cornerY}`);
    await b.do(() => house.removeBowl());
    report(await saved() === null && await b.do(() => !document.querySelector("#oneko-bowl")), "bowl can be removed");
}

try {
    await Promise.all([travel(), commands(), behaviour(), feeding()]);
} catch (e) {
    console.error(e);
    failed = true;
}
for (const child of processes) child.kill();
await sleep(500);
process.exit(failed ? 1 : 0);
