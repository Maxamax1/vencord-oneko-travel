import { CatHouse, Config } from "../plugins/onekoTravel/cats";

const { ipcRenderer } = (window as any).require("electron");
const native = (method: string, ...args: any[]) => ipcRenderer.invoke("native:" + method, ...args);
const config: Config = { mode: "off", interval: 10, free: false, playful: false };

let session = 0;
const house = new CatHouse(config, { tinted: false, scale: 1 }, message => native("send", session, message), state => { (window as any).savedBowl = state; });

Object.assign(window, {
    house,
    ipc: ipcRenderer,
    configure: (changes: Partial<Config>) => house.setConfig(Object.assign(config, changes))
});

(async () => {
    session = await native("connect");
    (window as any).ready = true;
    for (;;) {
        const events = await native("poll", session);
        if (!events) return;
        events.forEach((e: any) => house.handle(e));
    }
})();
