import { MODULE_ID, KINDS, isActiveGM } from "./config.js";
import { migrateNpcs, migrateScenes, restoreNpcs, restoreScenes, ensurePack, placePack, registerPackGuard } from "./archive.js";
import { registerTransient, materializeScene, cleanupCopies, prepareOnReady } from "./transient.js";
import { registerDirectory } from "./directory.js";
import { registerNavigation } from "./navigation.js";
import { registerMissing } from "./missing.js";
import { registerImagePaths, imagePaths, indexImagePaths } from "./image-paths.js";

Hooks.once("init", () => {
	game.settings.register(MODULE_ID, "automatic", {
		name: "Automatik",
		hint: "An: Der aktive GM zieht beim Laden neue NPCs und Szenen ins Archiv ein. Aus: Einzug nur über „Ab ins Archiv“ oder die API. Kopien anlegen und aufräumen läuft immer.",
		scope: "world",
		config: true,
		type: Boolean,
		default: false
	});
	game.modules.get(MODULE_ID).api = { migrateNpcs, migrateScenes, restoreNpcs, restoreScenes, materializeScene, cleanupCopies, imagePaths, indexImagePaths };
});

Hooks.once("setup", registerTransient);
Hooks.once("setup", registerDirectory);
Hooks.once("setup", registerNavigation);
Hooks.once("setup", registerPackGuard);
Hooks.once("setup", registerMissing);
Hooks.once("setup", registerImagePaths);

Hooks.once("ready", async () => {
	if (isActiveGM()) {
		for (const kind of KINDS) {
			await ensurePack(kind).then(placePack).catch(err => console.error(`${MODULE_ID} | ${kind.label} nicht angelegt oder nicht in Auto-Archive einsortiert`, err));
		}
	}
	await prepareOnReady().catch(err => {
		console.error(`${MODULE_ID} | Kopien beim Laden nicht angelegt`, err);
		ui.notifications.error(`Auto Compendium: Kopien beim Laden nicht angelegt (${err.message}). Details in der Konsole (F12).`);
	});
	if (game.settings.get(MODULE_ID, "automatic") && isActiveGM()) {
		await migrateScenes({ dryRun: false });
		await migrateNpcs({ dryRun: false });
	}
});
