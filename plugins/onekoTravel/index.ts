/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { showNotification } from "@api/Notifications";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType, PluginNative } from "@utils/types";

import { CatHouse, Config, RoamMode } from "./cats";

const Native = VencordNative.pluginHelpers.OnekoTravel as PluginNative<typeof import("./native")>;
const logger = new Logger("OnekoTravel");

let house: CatHouse | null = null;
let session = 0;

const settings = definePluginSettings({
    roaming: {
        type: OptionType.SELECT,
        description: "Darf die Katze ins andere Discord wandern?",
        options: [
            { label: "Nein, jede Katze bleibt zu Hause", value: "off" },
            { label: "Ja, ab und zu auf Besuch", value: "visits", default: true },
            { label: "Ja, sie folgt der Maus ins andere Discord", value: "follow" }
        ],
        onChange: shareConfig
    },
    visitInterval: {
        type: OptionType.SLIDER,
        description: "Bei \"auf Besuch\": durchschnittliche Minuten zwischen zwei Besuchen",
        markers: [1, 5, 10, 20, 30, 60],
        default: 10,
        stickToMarkers: true,
        onChange: shareConfig
    },
    tintPtb: {
        type: OptionType.BOOLEAN,
        description: "Katze aus PTB/Canary sandfarben einfärben, um sie zu unterscheiden",
        default: true,
        onChange: () => house?.setTint(isTinted())
    }
});

const getConfig = (): Config => ({
    mode: settings.store.roaming as RoamMode,
    interval: settings.store.visitInterval
});

const isTinted = () => settings.store.tintPtb && window.GLOBAL_ENV.RELEASE_CHANNEL !== "stable";

// Both clients share one settings file but only read it on startup, so tell the other one directly
function shareConfig() {
    const config = getConfig();
    house?.setConfig(config);
    if (house) send({ type: "config", ...config });
}

function send(message: any) {
    Native.send(session, message).catch(e => logger.error("Failed to send", e));
}

async function listen(own: CatHouse) {
    const id = await Native.connect();
    if (house !== own) return Native.disconnect(id);
    session = id;

    while (house === own) {
        const events = await Native.poll(id);
        if (!events || house !== own) return;
        for (const event of events) {
            try {
                if (event.type === "config") {
                    if (["off", "visits", "follow"].includes(event.mode) && event.interval >= 1 && event.interval <= 60)
                        own.setConfig({ mode: event.mode, interval: event.interval });
                } else {
                    own.handle(event);
                }
            } catch (e) {
                logger.error("Failed to handle", event, e);
            }
        }
    }
}

export default definePlugin({
    name: "OnekoTravel",
    description: "Eine Katze pro Discord, die optional das andere Discord besuchen kann (ersetzt oneko)",
    tags: ["Fun", "Appearance"],
    authors: [{ name: "Local", id: 0n }],
    settings,

    start() {
        if (isPluginEnabled("oneko")) {
            showNotification({
                title: "OnekoTravel",
                body: "Bitte das normale oneko-Plugin deaktivieren, sonst hast du eine Katze zu viel."
            });
        }
        house = new CatHouse(getConfig(), isTinted(), send);
        listen(house).catch(e => logger.error("Link failed", e));
    },

    stop() {
        house?.destroy();
        house = null;
        Native.disconnect(session);
    }
});
