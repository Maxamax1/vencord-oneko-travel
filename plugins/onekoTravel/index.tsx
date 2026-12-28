/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as DataStore from "@api/DataStore";
import { showNotification } from "@api/Notifications";
import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import { Menu, showToast } from "@webpack/common";

import { BowlState, PORTIONS } from "./bowl";
import { CatHouse, Config, Look, RoamMode } from "./cats";

const Native = VencordNative.pluginHelpers.OnekoTravel as PluginNative<typeof import("./native")>;
// Stored per client, unlike the settings
const BOWL_KEY = "OnekoTravel_bowl";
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
    playful: {
        type: OptionType.BOOLEAN,
        description: "Katzen spielen, kuscheln und putzen sich, wenn beide im selben Fenster sind",
        default: true,
        onChange: shareConfig
    },
    tintPtb: {
        type: OptionType.BOOLEAN,
        description: "Katze aus PTB/Canary sandfarben einfärben, um sie zu unterscheiden",
        default: true,
        onChange: shareConfig
    },
    ptbSize: {
        type: OptionType.SLIDER,
        description: "Größe der Katze aus PTB/Canary in Prozent, auch wenn sie zu Besuch ist",
        markers: [50, 60, 70, 80, 90, 100],
        default: 80,
        stickToMarkers: false,
        onChange: shareConfig
    }
});

const getConfig = (): Config => ({
    mode: settings.store.roaming as RoamMode,
    interval: settings.store.visitInterval,
    free: settings.store.movement === "free",
    playful: settings.store.playful
});

const getLook = (): Look => window.GLOBAL_ENV.RELEASE_CHANNEL === "stable"
    ? { tinted: false, scale: 1 }
    : { tinted: settings.store.tintPtb, scale: settings.store.ptbSize / 100 };

// Both clients share one settings file but only read it on startup, so tell the other one directly
function shareConfig() {
    const config = getConfig();
    house?.setConfig(config);
    house?.setLook(getLook());
    if (house) send({ type: "config", ...config, tintPtb: settings.store.tintPtb, ptbSize: settings.store.ptbSize });
}

function send(message: any) {
    Native.send(session, message).catch(e => logger.error("Failed to send", e));
}

function saveBowl(state: BowlState | null) {
    (state ? DataStore.set(BOWL_KEY, state) : DataStore.del(BOWL_KEY))
        .catch(e => logger.error("Failed to save the bowl", e));
}

async function restoreBowl(own: CatHouse) {
    const state = await DataStore.get<BowlState>(BOWL_KEY);
    if (state && house === own && !own.status.bowl) own.placeBowl(state);
}

function applyPeerConfig({ mode, interval, free, playful, tintPtb, ptbSize }: any) {
    if (!ROAMING.some(o => o.value === mode) || !(interval >= 1 && interval <= 60) || typeof free !== "boolean" || typeof playful !== "boolean") return;
    if (typeof tintPtb !== "boolean" || !(ptbSize >= 50 && ptbSize <= 100)) return;
    // The other client already saved this. Only update our copy, so that the settings UI and later saves are correct.
    settings.plain.roaming = mode;
    settings.plain.visitInterval = interval;
    settings.plain.movement = free ? "free" : "mouse";
    settings.plain.playful = playful;
    settings.plain.tintPtb = tintPtb;
    settings.plain.ptbSize = ptbSize;
    house?.setConfig(getConfig());
    house?.setLook(getLook());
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
        const { movement, roaming, visitInterval, playful } = settings.use(["movement", "roaming", "visitInterval", "playful"]);
        const status = house?.status;

        return (
            <>
                {status?.away && (
                    <Menu.MenuItem id="oneko-travel-home" label="Katze nach Hause rufen" action={() => house?.comeHome()} />
                )}
                {status?.linked && !status.away && (
                    <Menu.MenuItem id="oneko-travel-visit" label="Katze zu Besuch schicken" action={() => house?.visitNow()} />
                )}
                {status?.linked && !status.guest && (
                    <Menu.MenuItem id="oneko-travel-invite" label="Andere Katze einladen" action={() => house?.inviteOther()} />
                )}
                {status?.guest && (
                    <Menu.MenuItem id="oneko-travel-dismiss" label="Besuchskatze heimschicken" action={() => house?.sendGuestHome()} />
                )}
                {status && (
                    <Menu.MenuItem
                        id="oneko-travel-sleep"
                        label={status.sleeping ? "Aufwecken" : "Schlafen legen"}
                        action={() => house?.setSleeping(!status.sleeping)}
                    />
                )}
                {status && !status.bowl && (
                    <Menu.MenuItem
                        id="oneko-travel-bowl-place"
                        label="Fressnapf aufstellen"
                        action={() => {
                            const bowl = { x: 0.5, y: 0.75, portions: PORTIONS };
                            house?.placeBowl(bowl);
                            saveBowl(bowl);
                            showToast({ text: "Napf ziehen zum Verschieben, anklicken zum Füllen" });
                        }}
                    />
                )}
                {status?.bowl && (
                    <>
                        <Menu.MenuItem id="oneko-travel-bowl-fill" label="Fressnapf füllen" action={() => house?.fillBowl()} />
                        <Menu.MenuItem id="oneko-travel-bowl-remove" label="Fressnapf wegräumen" action={() => house?.removeBowl()} />
                    </>
                )}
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
                <Menu.MenuCheckboxItem
                    id="oneko-travel-playful"
                    label="Katzen spielen miteinander"
                    checked={playful}
                    action={() => { settings.store.playful = !playful; }}
                />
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
        house = new CatHouse(getConfig(), getLook(), send, saveBowl);
        restoreBowl(house).catch(e => logger.error("Failed to restore the bowl", e));
        listen(house).catch(e => logger.error("Link failed", e));
    },

    stop() {
        house?.destroy();
        house = null;
        Native.disconnect(session);
    }
});
