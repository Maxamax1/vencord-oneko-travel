// A stand-in for a Discord client: native.ts in the main process, the cats in the renderer
const { app, BrowserWindow, ipcMain } = require("electron");
const { join } = require("path");
const native = require(process.env.CAT_NATIVE);

app.setPath("userData", process.env.CAT_PROFILE);
for (const name in native) ipcMain.handle("native:" + name, native[name]);

app.whenReady().then(() => {
    const win = new BrowserWindow({
        x: Number(process.env.CAT_X), y: Number(process.env.CAT_Y), width: 500, height: 400,
        frame: false, show: false, backgroundColor: "#313338",
        webPreferences: { nodeIntegration: true, contextIsolation: false }
    });
    // The real mouse must not disturb the test, simulated input still arrives
    win.setIgnoreMouseEvents(true);
    ipcMain.handle("minimize", () => win.minimize());
    ipcMain.handle("restore", () => win.showInactive());
    win.loadFile(join(__dirname, "page.html"));
    win.showInactive();
});
