# Vencord + OnekoTravel

Inoffizieller Build von [Vencord](https://github.com/Vendicated/Vencord) mit dem Plugin **OnekoTravel**:
Jede Discord-Instanz hat ihre eigene Katze, die optional die andere Instanz besuchen kann (nur Windows).
Die Katzen jagen der Maus hinterher oder laufen frei herum. Umstellen lässt sich das in den Plugin-Einstellungen oder direkt in der VencordToolbox.
Treffen sich beide Katzen, spielen sie Fangen, schlafen nebeneinander oder putzen sich.
Pro Discord lässt sich ein Fressnapf aufstellen: ziehen zum Verschieben, anklicken zum Füllen.

## Ablauf

Alle zwei Stunden und bei jeder Plugin-Änderung prüft [die Pipeline](.github/workflows/build.yml), ob es etwas Neues gibt:

1. Der neueste Vencord-Commit wird in `vencord.version` festgehalten.
2. Vencord wird mit allen Plugins aus `plugins/` geprüft und gebaut. Parallel testet `test/` die Katzen mit zwei echten Electron-Instanzen (lokal: `cd test`, `npm ci`, `npm test`).
3. Nur wenn das klappt, erscheint ein neues Release. Sonst bleibt der letzte funktionierende Build aktiv.

Der eingebaute Vencord-Updater holt sich neue Builds aus diesem Repo.

## Installation

Vencord muss bereits installiert sein. Dann [install.ps1](install.ps1) ausführen und Discord neu starten.
Der offizielle Vencord-Installer ("Repair") stellt das originale Vencord wieder her.

Bei Problemen bitte nicht den Vencord-Support fragen, er hilft bei eigenen Builds nicht.

## Lizenz

GPL-3.0-or-later wie Vencord. Katzen-Sprites und Laufverhalten basieren auf [oneko.js](https://github.com/adryd325/oneko.js) (MIT).
