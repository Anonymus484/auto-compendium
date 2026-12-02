# Auto Compendium

Foundry-VTT-Modul (Foundry 14, getestet mit pf2e). Es hält NPCs und Szenen in je einem Welt-Compendium („NPC-Archiv“, „Szenen-Archiv“) und legt nur für gebrauchte Szenen und deren Tokens temporäre Welt-Kopien an. Die Welt lädt dadurch beim Login schneller.

## Installation

Manifest-URL in Foundry unter *Module installieren* eintragen:

```
https://github.com/Anonymus484/auto-compendium/releases/latest/download/module.json
```

## Verhalten

- **Einzug:** NPCs ohne Spieler-Besitzer (außer Party und Mitgliedern) und Szenen wandern ins Archiv. Links (`@UUID[Actor.<id>]`, `@Actor[<id>]`, entsprechend für Szenen) zeigen danach aufs Archiv.
- **Kopien:** Für die aktive, jede angesehene und jede Szene mit Kampf legt der aktive GM Welt-Kopien mit derselben ID an, ebenso für deren NPC-Tokens.
- **Zurückschreiben:** Änderungen an NPC-Kopien landen sofort im Archiv, Szenen-Kopien beim Aufräumen.
- **Aufräumen:** Beim Szenenwechsel, beim Laden und 30 s nachdem ein Benutzer gegangen ist, schreibt der GM nicht mehr gebrauchte Kopien zurück, prüft sie im Archiv gegen und löscht sie erst dann in der Welt.
- **Tabs:** Actors- und Scenes-Tab zeigen Archiv-Einträge für GMs gemischt mit der Welt (Kiste = nur im Archiv, Uhr = Kopie).
- **Ordner „Nicht archivieren“:** Kontextmenü am Ordner; NPCs und Szenen darin bleiben in der Welt.

## Einstellung

**Automatik** (Welt, Standard aus): steuert nur den Einzug beim Laden. Ohne sie zieht nur „Ab ins Archiv“ im Kontextmenü oder die API ein. Kopien, Zurückschreiben und Aufräumen laufen immer.

## API

```js
const api = game.modules.get("auto-compendium").api;
await api.migrateNpcs();                 // Probelauf; { dryRun: false } zieht ein
await api.migrateScenes();
await api.restoreNpcs(["<id>"]);         // zurück in die Welt (restoreScenes für Szenen)
await api.materializeScene(canvas.scene); // handelt sofort; { dryRun: true } meldet nur
await api.cleanupCopies();               // handelt sofort; { dryRun: true } meldet nur
await api.imagePaths({ type: "Scene" }); // Bildpfade aus dem Index, ohne Dokumente zu laden
await api.indexImagePaths();             // Bildpfade und Link-Ziele einmalig nachfüllen
```

## Grenzen

- Nur der aktive GM legt Kopien an und räumt auf. Ohne GM sind Tokens ohne Actor ausgegraut und markiert.
- Geht der letzte GM, bleiben die Kopien bis zum nächsten Laden eines GMs in der Welt.
- Nackte UUIDs (Chat-Flags, `speaker.actor`) werden nicht umgeschrieben; sie wirken wieder, sobald eine Kopie existiert.

## Mitwirkende

Mitentwickelt mit [Claude](https://claude.com/claude-code) (Anthropic).
