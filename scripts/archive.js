import { MODULE_ID, PACK_NAME, ACTOR, SCENE, KINDS, isActiveGM } from "./config.js";
import { toArchive, fromArchive, restoreFog } from "./scene-data.js";
import { withPaths, linkedArchiveDocs } from "./image-paths.js";

const PACK_FOLDER = "Auto-Archive";

export const getPack = (kind = ACTOR) => game.packs.get(`world.${kind.packName}`);

const pendingIndex = new Map();
export function loadIndex(kind = ACTOR) {
	const pack = getPack(kind);
	if (!pack) return Promise.resolve(null);
	if (!pendingIndex.has(pack)) {
		pendingIndex.set(pack, pack.getIndex({ fields: kind.indexFields }).finally(() => pendingIndex.delete(pack)));
	}
	return pendingIndex.get(pack);
}
const isArchive = collection => KINDS.some(kind => getPack(kind)?.collection === collection);

export async function ensurePack(kind = ACTOR) {
	const existing = getPack(kind);
	if (existing) return existing;
	const pack = await foundry.documents.collections.CompendiumCollection.createCompendium({
		name: kind.packName,
		label: kind.label,
		type: kind.documentName,
		ownership: { PLAYER: "NONE", TRUSTED: "NONE", ASSISTANT: "OWNER" }
	});
	await placePack(pack);
	return pack;
}

export async function placePack(pack) {
	if (!pack || !isActiveGM()) return;
	let folder = game.folders.find(f => f.type === "Compendium" && f.name === PACK_FOLDER && !f.folder);
	folder ??= await Folder.implementation.create({ name: PACK_FOLDER, type: "Compendium" });
	if (pack.folder?.id !== folder.id) await pack.setFolder(folder);
}

function hideOptions(options, labels, test) {
	for (const option of options) {
		if (!labels.includes(option.label)) continue;
		const visible = option.visible;
		option.visible = li => !test(li) && (typeof visible === "function" ? visible(li) : (visible ?? true));
	}
}

export function registerPackGuard() {
	Hooks.on("getFolderContextOptions", (app, options) => {
		if (!(app instanceof foundry.applications.sidebar.tabs.CompendiumDirectory)) return;
		hideOptions(options, ["FOLDER.Remove", "FOLDER.Delete"], header => {
			const folder = game.folders.get(header.closest(".directory-item")?.dataset.folderId);
			return folder?.type === "Compendium" && folder.name === PACK_FOLDER && !folder.folder;
		});
	});
	Hooks.on("renderCompendiumDirectory", (app, html) => {
		const folder = game.folders.find(f => f.type === "Compendium" && f.name === PACK_FOLDER && !f.folder);
		const li = folder && html.querySelector(`.directory-item.folder[data-folder-id="${folder.id}"]`);
		if (li) li.hidden = true;
	});
	Hooks.on("getCompendiumContextOptions", (app, options) => {
		hideOptions(options, ["COMPENDIUM.Delete.Option", "OWNERSHIP.Configure", "COMPENDIUM.ToggleLocked.Lock",
			"COMPENDIUM.ImportAll.Option", "FOLDER.Clear"], li => isArchive(li.dataset.pack));
	});
}

export const archiveSource = async (kind, source) => withPaths(kind, kind === SCENE ? await toArchive(source) : source);

function partyMemberIds() {
	const ids = new Set();
	for (const party of game.actors.filter(a => a.type === "party")) {
		for (const m of party.system?.details?.members ?? []) {
			const id = foundry.utils.parseUuid(m.uuid)?.id;
			if (id) ids.add(id);
		}
	}
	return ids;
}

export function neededSceneIds({ players = true } = {}) {
	const ids = new Set([game.scenes.active?.id, canvas?.scene?.id]);
	for (const user of game.users) if (user.active) ids.add(user.viewedScene);
	for (const combat of game.combats) ids.add(combat._source.scene);
	if (players) for (const scene of game.scenes) if (scene.getFlag(MODULE_ID, "players")) ids.add(scene.id);
	ids.delete(null);
	ids.delete(undefined);
	return ids;
}

export function neededActorIds() {
	const ids = new Set();
	for (const id of neededSceneIds({ players: false })) {
		for (const token of game.scenes.get(id)?.tokens ?? []) if (token.actorId) ids.add(token.actorId);
	}
	return ids;
}

export const neededIds = kind => (kind === SCENE ? neededSceneIds() : neededActorIds());

export function keptFolder(id) {
	const archived = id => KINDS.map(kind => getPack(kind)?.folders.get(id)).find(Boolean);
	for (let folder = game.folders.get(id) ?? archived(id); folder; folder = folder.folder) {
		if (game.folders.get(folder.id)?.getFlag(MODULE_ID, "keep")) return true;
	}
	return false;
}

export async function ensureWorldFolder(pack, id) {
	const chain = [];
	for (let folder = pack.folders.get(id); folder && !game.folders.has(folder.id); folder = folder.folder) chain.unshift(folder);
	for (const folder of chain) await Folder.implementation.create(folder.toObject(), { keepId: true });
}

export async function pruneWorldFolders(kind = ACTOR) {
	const pack = getPack(kind);
	if (!pack || !isActiveGM()) return [];
	const folders = game.folders.filter(f => f.type === kind.documentName);
	const needed = new Set();
	const mark = folder => {
		for (let f = folder; f && !needed.has(f.id); f = f.folder) needed.add(f.id);
	};
	for (const doc of game.collections.get(kind.documentName)) if (doc.folder && !doc.getFlag(MODULE_ID, "transient")) mark(doc.folder);
	for (const folder of folders) if (!pack.folders.has(folder.id) || keptFolder(folder.id)) mark(folder);
	const prune = folders.filter(f => !needed.has(f.id)).sort((a, b) => b.depth - a.depth);
	for (const folder of prune) {
		const archived = pack.folders.get(folder.id);
		if (folder.uuid in game.folders._expanded) game.folders._expanded[archived.uuid] = true;
		await folder.delete();
	}
	return prune.map(f => f.name);
}

function skipReason(kind, actor, members, packIndex) {
	if (actor.getFlag(MODULE_ID, "transient")) return "temporäre Kopie";
	if (actor.folder && keptFolder(actor.folder.id)) return "Ordner bleibt in der Welt";
	if (kind === SCENE) return packIndex?.has(actor.id) ? "ID schon im Archiv" : null;
	if (actor.type === "party") return "Party";
	if (members.has(actor.id)) return "Party-Mitglied";
	if (game.users.some(u => !u.isGM && actor.testUserPermission(u, "OWNER"))) return "Spieler-Besitzer";
	if (packIndex?.has(actor.id)) return "ID schon im Archiv";
	return null;
}

function linkRewriter({ documentName: type, packName }) {
	const link = new RegExp(`@UUID\\[${type}\\.([A-Za-z0-9]{16})(?=[\\].])|@${type}\\[([A-Za-z0-9]{16})\\]`, "g");
	return (text, ids) => text.replace(link, (match, uuidId, legacyId) => {
		const id = uuidId ?? legacyId;
		if (!ids.has(id)) return match;
		const uuid = `@UUID[Compendium.world.${packName}.${type}.${id}`;
		return legacyId ? `${uuid}]` : uuid;
	});
}

function linkRestorer({ documentName: type, packName }) {
	const link = new RegExp(`@UUID\\[Compendium\\.world\\.${packName}\\.${type}\\.([A-Za-z0-9]{16})(?=[\\].])`, "g");
	return (text, ids) => text.replace(link, (match, id) => (ids.has(id) ? `@UUID[${type}.${id}` : match));
}

function* withEmbedded(doc) {
	yield doc;
	for (const field of Object.values(doc.constructor.metadata.embedded ?? {})) {
		const child = doc[field];
		if (!child) continue;
		if (child instanceof foundry.abstract.Document) yield* withEmbedded(child);
		else for (const c of child) yield* withEmbedded(c);
	}
}

function linkChanges(doc, ids, rewrite) {
	const own = doc.toObject();
	for (const field of Object.values(doc.constructor.metadata.embedded ?? {})) delete own[field];
	const changes = {};
	for (const [key, value] of Object.entries(foundry.utils.flattenObject(own))) {
		if (typeof value === "string") {
			const next = rewrite(value, ids);
			if (next !== value) changes[key] = next;
		} else if (value && typeof value === "object") {
			const json = JSON.stringify(value);
			const next = rewrite(json, ids);
			if (next !== json) changes[key] = JSON.parse(next);
		}
	}
	return changes;
}

function docLinks(top, ids, rewrite) {
	const hits = [];
	for (const doc of withEmbedded(top)) {
		const changes = linkChanges(doc, ids, rewrite);
		if (!foundry.utils.isEmpty(changes)) hits.push({ doc, changes });
	}
	return hits;
}

async function findArchiveLinks(kind, ids, rewrite, exclude) {
	return (await linkedArchiveDocs(kind, ids, exclude)).flatMap(top => docLinks(top, ids, rewrite));
}

function findLinks(ids, exclude, rewrite, documentName = "Actor") {
	const hits = [];
	for (const [name, collection] of game.collections.entries()) {
		if (name === "FogExploration") continue;
		for (const top of collection) {
			if (name === documentName && exclude.has(top.id)) continue;
			hits.push(...docLinks(top, ids, rewrite));
		}
	}
	return hits;
}

export function sameContent(doc, source) {
	if (!doc || doc.name !== source.name) return false;
	return Object.values(doc.constructor.metadata.embedded ?? {}).every(field => {
		const child = doc[field];
		if (!child || child instanceof foundry.abstract.Document || !Array.isArray(source[field])) return true;
		return child.size === source[field].length;
	});
}

export async function verifyInPack(pack, sources) {
	const stored = await pack.getDocuments({ _id__in: sources.map(s => s._id) });
	const byId = new Map(stored.map(d => [d.id, d]));
	return sources.filter(s => sameContent(byId.get(s._id), s)).map(s => s._id);
}

export function archivable(doc, kind = ACTOR) {
	const pack = getPack(kind);
	return !!doc && !skipReason(kind, doc, partyMemberIds(), pack ? new Set(pack.index.keys()) : null);
}

export const migrateNpcs = options => migrate(ACTOR, options);
export const migrateScenes = options => migrate(SCENE, options);

export async function migrate(kind, { dryRun = true, folderId = null, ids: only = null, quiet = false } = {}) {
	if (!isActiveGM()) {
		ui.notifications.warn(`${kind.label}: Nur der aktive GM darf einziehen.`);
		return null;
	}
	const pack = getPack(kind);
	const packIndex = pack ? (await loadIndex(kind)).contents.reduce((s, e) => s.add(e._id), new Set()) : null;
	const members = partyMemberIds();
	const needed = neededIds(kind);
	const cls = CONFIG[kind.documentName].documentClass;
	const rewrite = linkRewriter(kind);

	const candidates = [];
	const skipped = [];
	const inFolder = actor => {
		for (let folder = actor.folder; folder; folder = folder.folder) if (folder.id === folderId) return true;
		return false;
	};
	for (const actor of game.collections.get(kind.documentName)) {
		if (folderId && !inFolder(actor)) continue;
		if (only && !only.includes(actor.id)) continue;
		const reason = skipReason(kind, actor, members, packIndex);
		if (reason) skipped.push({ name: actor.name, id: actor.id, reason });
		else candidates.push(actor);
	}
	const ids = new Set(candidates.map(a => a.id));
	const removed = new Set(candidates.filter(a => !needed.has(a.id)).map(a => a.id));
	const links = ids.size ? [...findLinks(ids, removed, rewrite, kind.documentName), ...await findArchiveLinks(kind, ids, rewrite)] : [];

	const report = {
		dryRun,
		[kind === SCENE ? "scenes" : "actors"]: candidates.map(a => ({ name: a.name, id: a.id, folder: a.folder?.name ?? "", staysAsCopy: !removed.has(a.id) })),
		skipped,
		links: links.map(({ doc, changes }) => ({ uuid: doc.uuid, fields: Object.keys(changes).join(", ") }))
	};
	console.log(`${MODULE_ID} | Einzug${dryRun ? " (Probelauf)" : ""}:`, report);
	if (dryRun) {
		if (!quiet) ui.notifications.info(`${kind.label} (Probelauf): ${candidates.length} ${kind.noun} einziehbar, ${links.length} Dokument(e) mit Links, ${skipped.length} übersprungen. Details in der Konsole (F12).`);
		return report;
	}
	if (!candidates.length) {
		await pruneWorldFolders(kind);
		return report;
	}

	const sources = [];
	const changed = [];
	try {
		const target = await ensurePack(kind);
		const folders = [...new Set(candidates.map(a => a.folder).filter(Boolean))];
		const missing = folders.filter(f => !target.folders.has(f.id));
		if (missing.length) await target.importFolders(missing);

		for (const a of candidates) {
			const source = await archiveSource(kind, a.toObject());
			if (kind === SCENE) source.navigation = false;
			sources.push(JSON.parse(rewrite(JSON.stringify(source), ids)));
		}
		await cls.createDocuments(sources, { pack: target.collection, keepId: true });
		const verified = await verifyInPack(target, sources);
		if (verified.length !== sources.length) {
			throw new Error(`Gegenprobe: nur ${verified.length} von ${sources.length} korrekt im Archiv`);
		}

		const copies = candidates.filter(a => !removed.has(a.id)).map(a => ({ _id: a.id, [`flags.${MODULE_ID}.transient`]: true, ...(kind === SCENE ? { navigation: false } : {}) }));
		if (copies.length) await cls.updateDocuments(copies);
		for (const { doc, changes } of links) {
			await doc.update(changes);
			changed.push(doc);
		}
		await cls.deleteDocuments(verified.filter(id => removed.has(id)));
	} catch (err) {
		console.error(`${MODULE_ID} | Einzug abgebrochen`, err);
		const doubled = await rollbackMigrate(kind, ids, sources, changed);
		const names = doubled.map(id => game.collections.get(kind.documentName).get(id)?.name ?? id);
		if (doubled.length) console.error(`${MODULE_ID} | In Welt und Archiv zugleich:`, doubled);
		ui.notifications.error(`${kind.label}: Einzug abgebrochen (${err.message}). In der Welt wurde nichts gelöscht. `
			+ (doubled.length ? `Zurücknehmen fehlgeschlagen, in Welt und Archiv zugleich: ${names.join(", ")}. Details in der Konsole (F12).` : "Das Archiv ist wieder wie vorher."));
		return report;
	}
	await pruneWorldFolders(kind);

	ui.notifications.info(`${kind.label}: ${candidates.length} ${kind.noun} eingezogen (${ids.size - removed.size} davon bleiben als Kopie in der Welt), Links in ${links.length} Dokument(en) umgeschrieben.`);
	return report;
}

async function rollbackMigrate(kind, ids, sources, changed) {
	const pack = getPack(kind);
	const world = game.collections.get(kind.documentName);
	const doubled = () => [...ids].filter(id => world.has(id) && pack?.index.has(id));
	const back = new Set(doubled());
	if (!back.size) return [];
	try {
		const restoreLinks = linkRestorer(kind);
		for (const doc of changed) {
			const changes = linkChanges(doc, back, restoreLinks);
			if (!foundry.utils.isEmpty(changes)) await doc.update(changes);
		}
		const updates = [...back].map(id => {
			const doc = world.get(id);
			const update = { _id: id };
			if (doc.getFlag(MODULE_ID, "transient")) update[`flags.${MODULE_ID}.transient`] = _del;
			const thumb = kind === SCENE ? sources.find(s => s._id === id)?.thumb : null;
			if (thumb && thumb !== doc.thumb) update.thumb = thumb;
			return update;
		}).filter(update => Object.keys(update).length > 1);
		const cls = CONFIG[kind.documentName].documentClass;
		if (updates.length) await cls.updateDocuments(updates);
		await cls.deleteDocuments([...back], { pack: pack.collection });
	} catch (err) {
		console.error(`${MODULE_ID} | Einzug nicht zurückgenommen`, err);
	}
	return doubled();
}

export const restoreNpcs = (ids, options) => restore(ACTOR, ids, options);
export const restoreScenes = (ids, options) => restore(SCENE, ids, options);

export async function restore(kind, ids, { folderId } = {}) {
	if (!isActiveGM()) {
		ui.notifications.warn(`${kind.label}: Nur der aktive GM darf zurückholen.`);
		return [];
	}
	const pack = getPack(kind);
	if (!pack || !ids.length) return [];
	const idSet = new Set(ids);
	const world = game.collections.get(kind.documentName);
	const cls = CONFIG[kind.documentName].documentClass;
	const restoreLinks = linkRestorer(kind);
	try {
		const stored = await pack.getDocuments({ _id__in: ids });
		const create = [];
		const unflag = [];
		const fog = [];
		for (const doc of stored) {
			const target = folderId === undefined ? doc._source.folder : folderId;
			if (target) await ensureWorldFolder(pack, target);
			if (world.has(doc.id)) {
				unflag.push({ _id: doc.id, folder: target ?? null, [`flags.${MODULE_ID}.transient`]: _del });
				continue;
			}
			const data = JSON.parse(restoreLinks(JSON.stringify(doc.toObject()), idSet));
			if (kind === SCENE) fog.push(...fromArchive(data));
			data.folder = target ?? null;
			create.push(data);
		}
		if (create.length) await cls.createDocuments(create, { keepId: true });
		if (unflag.length) await cls.updateDocuments(unflag);
		await restoreFog(fog);

		const verified = stored.filter(doc => {
			const current = world.get(doc.id);
			if (!current || current.getFlag(MODULE_ID, "transient")) return false;
			if (unflag.some(u => u._id === doc.id)) return true;
			return sameContent(current, doc.toObject());
		}).map(doc => doc.id);
		if (verified.length !== stored.length) {
			throw new Error(`Gegenprobe: nur ${verified.length} von ${stored.length} korrekt in der Welt`);
		}

		for (const { doc, changes } of findLinks(idSet, new Set(), restoreLinks)) await doc.update(changes);
		for (const { doc, changes } of await findArchiveLinks(kind, idSet, restoreLinks, idSet)) await doc.update(changes);
		await cls.deleteDocuments(verified, { pack: pack.collection });
		await pruneWorldFolders(kind);
		ui.notifications.info(`${kind.label}: ${verified.length} ${kind.noun} zurück in die Welt geholt.`);
		return verified;
	} catch (err) {
		console.error(`${MODULE_ID} | Zurückholen abgebrochen`, err);
		ui.notifications.error(`${kind.label}: Zurückholen abgebrochen (${err.message}). Im Archiv wurde nichts gelöscht.`);
		return [];
	}
}
