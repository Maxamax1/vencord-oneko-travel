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
import { Menu } from "@webpack/common";

import { CatHouse, Config, RoamMode } from "./cats";

const Native = VencordNative.pluginHelpers.OnekoTravel as PluginNative<typeof import("./native")>;
const logger = new Logger("OnekoTravel");

let house: CatHouse | null = null;
let session = 0;

const ROAMING = [
    { label: "Nein, jede Katze bleibt zu Hause", value: "off" },
    { label: "Ja, ab und zu auf Besuch", value: "visits", default: true },
    { label: "Ja, sie folgt der Maus ins andere Discord", value: "follow" }
] as const;
const MOVEMENT = [
    { label: "Jagt der Maus hinterher", value: "mouse", default: true },
    { label: "Läuft frei herum", value: "free" }
] as const;
const INTERVALS = [1, 5, 10, 20, 30, 60];

const settings = definePluginSettings({
    movement: {
        type: OptionType.SELECT,
        description: "Wie bewegen sich die Katzen im Fenster?",
        options: MOVEMENT,
        onChange: shareConfig
    },
    roaming: {
        type: OptionType.SELECT,
        description: "Darf die Katze ins andere Discord wandern?",
        options: ROAMING,
        onChange: shareConfig
    },
    visitInterval: {
        type: OptionType.SLIDER,
        description: "Bei \"auf Besuch\": durchschnittliche Minuten zwischen zwei Besuchen",
        markers: INTERVALS,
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
    interval: settings.store.visitInterval,
    free: settings.store.movement === "free"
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

function applyPeerConfig({ mode, interval, free }: any) {
    if (!ROAMING.some(o => o.value === mode) || !(interval >= 1 && interval <= 60) || typeof free !== "boolean") return;
    // The other client already saved this. Only update our copy, so that the settings UI and later saves are correct.
    settings.plain.roaming = mode;
    settings.plain.visitInterval = interval;
    settings.plain.movement = free ? "free" : "mouse";
    house?.setConfig(getConfig());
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
                if (event.type === "config") applyPeerConfig(event);
                else own.handle(event);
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

    toolboxActions() {
        const { movement, roaming, visitInterval } = settings.use(["movement", "roaming", "visitInterval"]);

        return (
            <>
                <Menu.MenuItem id="oneko-travel-movement" label="Bewegung">
                    {MOVEMENT.map(({ label, value }) => (
                        <Menu.MenuRadioItem
                            group="oneko-travel-movement"
                            key={value}
                            id={`oneko-travel-movement-${value}`}
                            label={label}
                            checked={movement === value}
                            action={() => { settings.store.movement = value; }}
                        />
                    ))}
                </Menu.MenuItem>
                <Menu.MenuItem id="oneko-travel-roaming" label="Ins andere Discord wandern">
                    {ROAMING.map(({ label, value }) => (
                        <Menu.MenuRadioItem
                            group="oneko-travel-roaming"
                            key={value}
                            id={`oneko-travel-roaming-${value}`}
                            label={label}
                            checked={roaming === value}
                            action={() => { settings.store.roaming = value; }}
                        />
                    ))}
                </Menu.MenuItem>
                {roaming === "visits" && (
                    <Menu.MenuItem id="oneko-travel-interval" label="Besuch etwa alle">
                        {INTERVALS.map(minutes => (
                            <Menu.MenuRadioItem
                                group="oneko-travel-interval"
                                key={minutes}
                                id={`oneko-travel-interval-${minutes}`}
                                label={minutes === 1 ? "1 Minute" : `${minutes} Minuten`}
                                checked={visitInterval === minutes}
                                action={() => { settings.store.visitInterval = minutes; }}
                            />
                        ))}
                    </Menu.MenuItem>
                )}
            </>
        );
    },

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
