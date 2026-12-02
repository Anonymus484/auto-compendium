import { MODULE_ID, ACTOR, KINDS } from "./config.js";
import { getPack } from "./archive.js";

const FLAG = "imagePaths";
const LINKS = "links";
const EMBEDDED = { levels: "background.src", tiles: "texture.src", tokens: "texture.src" };
const LINK = new RegExp(`@UUID\\[(?:Compendium\\.world\\.(?:${KINDS.map(k => k.packName).join("|")})\\.)?(Actor|Scene)\\.([A-Za-z0-9]{16})|@(Actor|Scene)\\[([A-Za-z0-9]{16})\\]`, "g");

function pathsOf(kind, source) {
	const paths = [];
	const add = (property, path) => path && paths.push([property, path]);
	if (kind === ACTOR) {
		add("img", source.img);
		add("prototypeToken.texture.src", source.prototypeToken?.texture?.src);
		return paths;
	}
	add("thumb", source.thumb);
	for (const [field, key] of Object.entries(EMBEDDED)) {
		for (const child of source[field] ?? []) add(`${field}.${child._id}.${key}`, foundry.utils.getProperty(child, key));
	}
	return paths;
}

function linksOf(source) {
	const text = JSON.stringify(source, (key, value) => (key === MODULE_ID ? undefined : value));
	const targets = new Set();
	for (const m of text.matchAll(LINK)) targets.add(`${m[1] ?? m[3]}.${m[2] ?? m[4]}`);
	return [...targets].sort();
}

const flagsOf = (kind, source) => ({ [FLAG]: pathsOf(kind, source), [LINKS]: linksOf(source) });
const differs = (doc, flags) => Object.entries(flags).some(([key, value]) => JSON.stringify(doc.getFlag(MODULE_ID, key)) !== JSON.stringify(value));
const flagUpdate = flags => Object.fromEntries(Object.entries(flags).map(([key, value]) => [`flags.${MODULE_ID}.${key}`, value]));

export function withPaths(kind, source) {
	for (const [key, value] of Object.entries(flagsOf(kind, source))) foundry.utils.setProperty(source, `flags.${MODULE_ID}.${key}`, value);
	return source;
}

const archiveKind = doc => KINDS.find(kind => doc?.pack && doc.pack === getPack(kind)?.collection);

async function refresh(kind, doc) {
	const flags = flagsOf(kind, doc.toObject());
	if (!differs(doc, flags)) return false;
	await doc.update(flagUpdate(flags));
	return true;
}

function embeddedTypes(documentName, types = new Set()) {
	for (const type of Object.keys(CONFIG[documentName]?.documentClass.metadata.embedded ?? {})) {
		if (types.has(type)) continue;
		types.add(type);
		embeddedTypes(type, types);
	}
	return types;
}

export async function linkedArchiveDocs(kind, ids, exclude = new Set()) {
	const targets = [...ids].map(id => `${kind.documentName}.${id}`);
	const docs = [];
	for (const archive of KINDS) {
		const pack = getPack(archive);
		if (!pack) continue;
		const cls = pack.documentClass;
		const entries = await cls.database.get(cls, { query: {}, index: true, indexFields: ["_id", `flags.${MODULE_ID}.${LINKS}`], pack: pack.collection }, game.user);
		const hits = entries.filter(entry => {
			if (archive === kind && exclude.has(entry._id)) return false;
			const links = entry.flags?.[MODULE_ID]?.[LINKS];
			return !links || targets.some(target => links.includes(target));
		}).map(entry => entry._id);
		const missing = entries.filter(entry => !entry.flags?.[MODULE_ID]?.[LINKS]).length;
		if (missing) console.warn(`${MODULE_ID} | ${archive.label}: ${missing} Dokument(e) ohne Link-Flag, nachfüllen mit api.indexImagePaths({ dryRun: false })`);
		if (hits.length) docs.push(...await pack.getDocuments({ _id__in: hits }));
	}
	return docs;
}

export function registerImagePaths() {
	const timers = new Map();
	const schedule = (doc, userId) => {
		const kind = archiveKind(doc);
		if (!kind || userId !== game.user.id) return;
		clearTimeout(timers.get(doc.uuid));
		timers.set(doc.uuid, setTimeout(() => {
			timers.delete(doc.uuid);
			refresh(kind, doc).catch(err => console.error(`${MODULE_ID} | Bildpfade von ${doc.name} nicht nachgezogen`, err));
		}, 200));
	};
	const top = doc => {
		while (doc?.parent) doc = doc.parent;
		return doc;
	};
	const types = new Set();
	for (const kind of KINDS) {
		Hooks.on(`create${kind.documentName}`, (doc, options, userId) => schedule(doc, userId));
		Hooks.on(`update${kind.documentName}`, (doc, changes, options, userId) => schedule(doc, userId));
		embeddedTypes(kind.documentName, types);
	}
	for (const type of types) {
		for (const action of ["create", "update", "delete"]) {
			Hooks.on(`${action}${type}`, (doc, ...args) => schedule(top(doc), args.at(-1)));
		}
	}
}

export async function imagePaths({ type } = {}) {
	const list = [];
	for (const kind of KINDS.filter(k => !type || k.documentName === type)) {
		const pack = getPack(kind);
		if (!pack) continue;
		const cls = pack.documentClass;
		const entries = await cls.database.get(cls, { query: {}, index: true, indexFields: ["_id", `flags.${MODULE_ID}.${FLAG}`], pack: pack.collection }, game.user);
		let missing = 0;
		for (const entry of entries) {
			const paths = entry.flags?.[MODULE_ID]?.[FLAG];
			if (!paths) missing++;
			else for (const [property, path] of paths) list.push({ docId: entry._id, uuid: pack.getUuid(entry._id), property, path });
		}
		if (missing) console.warn(`${MODULE_ID} | ${kind.label}: ${missing} Dokument(e) ohne Bildpfade, nachfüllen mit api.indexImagePaths({ dryRun: false })`);
	}
	return list;
}

export async function indexImagePaths({ dryRun = true } = {}) {
	if (!game.user.isGM) return null;
	const report = { dryRun };
	for (const kind of KINDS) {
		const pack = getPack(kind);
		if (!pack) continue;
		const docs = await pack.getDocuments();
		const updates = docs.map(doc => ({ doc, flags: flagsOf(kind, doc.toObject()) }))
			.filter(({ doc, flags }) => differs(doc, flags))
			.map(({ doc, flags }) => ({ _id: doc.id, ...flagUpdate(flags) }));
		if (!dryRun && updates.length) await pack.documentClass.updateDocuments(updates, { pack: pack.collection });
		report[kind.documentName] = { total: docs.length, updated: updates.length };
	}
	console.log(`${MODULE_ID} | Bildpfade und Links:`, report);
	return report;
}
