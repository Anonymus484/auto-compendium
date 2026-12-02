import { MODULE_ID, ACTOR, SCENE, kindOf, isActiveGM } from "./config.js";
import { getPack, loadIndex, neededIds, verifyInPack, pruneWorldFolders, archiveSource } from "./archive.js";
import { fromArchive, restoreFog } from "./scene-data.js";

const WRITE_DELAY = 1000;
const LEAVE_DELAY = 30000;
const timers = new Map();
const queues = new Map();

export const isCopy = doc => !!doc?.getFlag(MODULE_ID, "transient") && !doc.isToken && !doc.pack;

async function archiveData(doc, stored) {
	const data = doc.toObject();
	delete data.flags?.[MODULE_ID]?.transient;
	if (foundry.utils.isEmpty(data.flags?.[MODULE_ID])) delete data.flags?.[MODULE_ID];
	data.folder = stored?.folder?.id ?? null;
	data.sort = stored?.sort ?? 0;
	return archiveSource(kindOf(doc.documentName), data);
}

const comparable = data => JSON.stringify(data, (key, value) => (key === "_stats" ? undefined : value));

export function writeBack(actor) {
	clearTimeout(timers.get(actor.id));
	timers.delete(actor.id);
	const run = async () => {
		if (!isCopy(actor)) return null;
		const pack = getPack(kindOf(actor.documentName));
		if (!pack) throw new Error("Archiv fehlt");
		const stored = await pack.getDocument(actor.id);
		const data = await archiveData(actor, stored);
		if (stored && comparable(stored.toObject()) === comparable(data)) return data;
		const backup = stored?.toObject();
		if (stored) await stored.delete();
		try {
			await actor.constructor.createDocuments([data], { pack: pack.collection, keepId: true });
		} catch (err) {
			if (backup) await actor.constructor.createDocuments([backup], { pack: pack.collection, keepId: true }).catch(() => {});
			throw err;
		}
		return data;
	};
	const next = (queues.get(actor.id) ?? Promise.resolve()).catch(() => {}).then(run);
	queues.set(actor.id, next);
	return next;
}

function scheduleWriteBack(actor) {
	if (!isActiveGM() || !isCopy(actor)) return;
	clearTimeout(timers.get(actor.id));
	timers.set(actor.id, setTimeout(() => writeBack(actor).catch(err => {
		console.error(`${MODULE_ID} | Zurückschreiben von ${actor.name} fehlgeschlagen`, err);
		ui.notifications.error(`NPC-Archiv: ${actor.name} konnte nicht ins Archiv geschrieben werden (${err.message}). Die Kopie bleibt in der Welt.`);
	}), WRITE_DELAY));
}

function rootActor(doc) {
	let parent = doc.parent;
	while (parent && !(parent instanceof Actor)) parent = parent.parent;
	return parent;
}

let serial = Promise.resolve();
const serialized = fn => (...args) => {
	const next = serial.then(() => fn(...args));
	serial = next.catch(() => {});
	return next;
};

const materializeIds = serialized(async (ids, { dryRun = false, kind = ACTOR } = {}) => {
	const pack = getPack(kind);
	if (!pack) return [];
	const world = game.collections.get(kind.documentName);
	const index = await loadIndex(kind);
	const missing = [...new Set(ids)].filter(id => id && !world.has(id) && index.has(id));
	if (dryRun || !missing.length) return missing;
	const docs = await pack.getDocuments({ _id__in: missing });
	const fog = [];
	const data = docs.map(doc => {
		const source = doc.toObject();
		if (kind === SCENE) fog.push(...fromArchive(source));
		if (source.folder && !game.folders.has(source.folder)) source.folder = null;
		foundry.utils.setProperty(source, `flags.${MODULE_ID}.transient`, true);
		return source;
	});
	await CONFIG[kind.documentName].documentClass.createDocuments(data, { keepId: true });
	await restoreFog(fog);
	return missing;
});

export function materializeScene(scene = canvas.scene, { dryRun = false } = {}) {
	if (!scene) return Promise.resolve([]);
	return materializeIds(scene.tokens.map(t => t.actorId), { dryRun });
}

export const cleanupCopies = serialized(async ({ dryRun = false } = {}) => {
	const names = [];
	for (const kind of [SCENE, ACTOR]) names.push(...await cleanupKind(kind, dryRun));
	return names;
});

async function cleanupKind(kind, dryRun) {
	const needed = neededIds(kind);
	const stale = game.collections.get(kind.documentName).filter(doc => isCopy(doc) && !needed.has(doc.id));
	if (dryRun || !stale.length) return stale.map(doc => doc.name);
	const written = [];
	for (const doc of stale) {
		try {
			const data = await writeBack(doc);
			if (data) written.push(data);
		} catch (err) {
			console.error(`${MODULE_ID} | ${doc.name} nicht zurückgeschrieben, Kopie bleibt`, err);
		}
	}
	const pack = getPack(kind);
	const verified = pack ? await verifyInPack(pack, written) : [];
	if (verified.length < stale.length) {
		ui.notifications.warn(`${kind.label}: ${stale.length - verified.length} Kopie(n) nicht gegengeprüft, sie bleiben in der Welt. Details in der Konsole (F12).`);
	}
	const now = neededIds(kind);
	const remove = verified.filter(id => !now.has(id));
	if (remove.length) {
		await CONFIG[kind.documentName].documentClass.deleteDocuments(remove);
		await pruneWorldFolders(kind);
	}
	return stale.filter(doc => remove.includes(doc.id)).map(doc => doc.name);
}

export async function setPlayers(id, on) {
	if (!game.user.isGM) return;
	const flag = { [`flags.${MODULE_ID}.players`]: on ? true : _del };
	const target = game.scenes.get(id) ?? await getPack(SCENE)?.getDocument(id);
	if (!target) return;
	await target.update(on ? { navigation: true, ...flag } : flag);
	if (!on) {
		if (isActiveGM()) await cleanupCopies();
		return;
	}
	await materializeIds([id], { kind: SCENE });
	const scene = game.scenes.get(id);
	if (scene && !game.users.some(u => !u.isGM && scene.testUserPermission(u, "LIMITED"))) {
		ui.notifications.warn(`${SCENE.label}: Kein Spieler darf ${scene.name} sehen. Freigeben: „Edit“ an der Kopie, Reiter „Basics“, „Permissions“ auf „All Players“.`);
	}
}

export const playerOptions = (idOf, shown) => [true, false].map(on => ({
	label: on ? "Spielern zeigen" : "Spielern nicht zeigen",
	icon: on ? "fa-solid fa-users" : "fa-solid fa-users-slash",
	visible: li => game.user.isGM && shown(li) === !on,
	onClick: (event, li) => setPlayers(idOf(li), on)
}));

async function prepareScene(scene) {
	if (!isActiveGM()) return;
	try {
		await materializeScene(scene);
	} catch (err) {
		console.error(`${MODULE_ID} | Kopien für ${scene.name} nicht angelegt`, err);
		ui.notifications.error(`NPC-Archiv: Kopien für ${scene.name} nicht angelegt (${err.message}).`);
	}
}

function wrapScene() {
	const proto = CONFIG.Scene.documentClass.prototype;
	for (const method of ["activate", "view"]) {
		const original = proto[method];
		proto[method] = async function (...args) {
			if (this.pack && this.pack === getPack(SCENE)?.collection) {
				if (!game.user.isGM) return null;
				await materializeIds([this.id], { kind: SCENE });
				return game.scenes.get(this.id)?.[method](...args) ?? null;
			}
			await prepareScene(this);
			return original.apply(this, args);
		};
	}
}

function wrapDrop() {
	const proto = CONFIG.Canvas.layers.tokens.layerClass.prototype;
	const original = proto._onDropActorData;
	proto._onDropActorData = async function (event, data) {
		const pack = getPack();
		const parsed = data?.uuid ? foundry.utils.parseUuid(data.uuid) : null;
		if (isActiveGM() && pack && parsed?.collection === pack && parsed.id) {
			await materializeIds([parsed.id]);
			if (game.actors.has(parsed.id)) data = { ...data, uuid: `Actor.${parsed.id}` };
		}
		return original.call(this, event, data);
	};
}

export function registerTransient() {
	wrapScene();
	wrapDrop();
	Hooks.on("updateActor", actor => scheduleWriteBack(actor));
	for (const type of ["Item", "ActiveEffect"]) {
		for (const action of ["create", "update", "delete"]) {
			Hooks.on(`${action}${type}`, doc => scheduleWriteBack(rootActor(doc)));
		}
	}
	Hooks.on("deleteActor", actor => {
		if (actor.pack) return;
		clearTimeout(timers.get(actor.id));
		timers.delete(actor.id);
	});
	Hooks.on("canvasReady", () => {
		if (isActiveGM()) cleanupCopies().catch(err => console.error(`${MODULE_ID} | Aufräumen fehlgeschlagen`, err));
	});
	const viewed = new Map();
	let queue = Promise.resolve();
	game.socket.on("userActivity", (userId, activity = {}) => {
		if (!("sceneId" in activity) || userId === game.user.id || viewed.get(userId) === activity.sceneId) return;
		viewed.set(userId, activity.sceneId);
		if (!isActiveGM()) return;
		queue = queue.then(async () => {
			const scene = game.scenes.get(activity.sceneId);
			if (scene) await prepareScene(scene);
			await cleanupCopies();
		}).catch(err => console.error(`${MODULE_ID} | Aufräumen fehlgeschlagen`, err));
	});
	Hooks.on("userConnected", (user, connected) => {
		if (connected || user.isSelf) return;
		viewed.delete(user.id);
		setTimeout(() => {
			if (!isActiveGM() || user.active) return;
			queue = queue.then(() => cleanupCopies()).catch(err => console.error(`${MODULE_ID} | Aufräumen fehlgeschlagen`, err));
		}, LEAVE_DELAY);
	});
	const redraw = foundry.utils.debounce(() => canvas.draw(), 100);
	Hooks.on("createActor", (actor, options, userId) => {
		if (userId !== game.user.id && isCopy(actor) && canvas.scene?.tokens.some(t => t.actorId === actor.id)) redraw();
	});
}

export async function prepareOnReady() {
	if (!isActiveGM()) return;
	const pack = getPack(SCENE);
	if (pack) {
		await loadIndex(SCENE);
		await materializeIds(pack.index.filter(e => e.flags?.[MODULE_ID]?.players).map(e => e._id), { kind: SCENE });
	}
	const viewed = game.users.filter(u => u.active && !u.isSelf).map(u => game.scenes.get(u.viewedScene));
	const scenes = new Set([game.scenes.active, canvas?.scene, ...viewed].filter(Boolean));
	let redraw = false;
	for (const scene of scenes) {
		const created = await materializeScene(scene);
		if (created.length && scene === canvas.scene) redraw = true;
	}
	if (redraw) await canvas.draw();
}
