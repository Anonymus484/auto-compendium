import { MODULE_ID, ACTOR, SCENE, KINDS, COPY_COLOR, VIEWED_COLOR, PLAYER_VIEW_COLOR, PLAYERS_COLOR, KEEP_COLOR, ownershipIcon, folderOwnershipIcon, OWNERSHIP_CLASS } from "./config.js";
import { getPack, loadIndex, keptFolder, ensureWorldFolder, restore, migrate, pruneWorldFolders, archivable, archiveSource, verifyInPack } from "./archive.js";
import { isCopy, playerOptions, writeBack } from "./transient.js";

const ARCHIVED = "auto-compendium-archived";
const TINT = "auto-compendium-tint";
const ICON_STYLE ="flex: 0 0 auto; margin: 0 0.25rem;";
const CORNER_STYLE = "position: absolute; top: 0.25rem; right: 0.25rem; text-shadow: 0 0 4px black;";
const LEFT_CORNER_STYLE = "position: absolute; top: 0.25rem; left: 0.25rem; text-shadow: 0 0 4px black;";
const archiveTip = kind => `Nur im ${kind.label}. Änderungen landen direkt im Archiv.`;
const keepTip = kind => `Nicht archivieren: ${kind.plural} in diesem Ordner und seinen Unterordnern bleiben in der Welt.`;
const copyTip = kind => `Temporäre Kopie aus dem ${kind.label}. Wird beim Szenenwechsel zurückgeschrieben und gelöscht.`;
const VIEWED_TIP = "Temporäre Kopie aus dem NPC-Archiv, nur für eine angesehene Szene, nicht für die aktive. Wird beim Szenenwechsel zurückgeschrieben und gelöscht.";
const PLAYER_VIEW_TIP = "Temporäre Kopie aus dem NPC-Archiv, nur für eine Szene, die ein Spieler ansieht (weder aktiv noch vom GM angesehen). Wird beim Szenenwechsel zurückgeschrieben und gelöscht.";
const COPY_TIPS = { [VIEWED_COLOR]: VIEWED_TIP, [PLAYER_VIEW_COLOR]: PLAYER_VIEW_TIP };
const PLAYERS_TIP = "Spielern gezeigt: Die Kopie bleibt dauerhaft in der Welt. Zurückgeschrieben wird nach „Spielern nicht zeigen“.";
const playersFlag = doc => !!doc?.getFlag(MODULE_ID, "players");

function sceneActors() {
	const tokensOf = ids => new Set([...ids].flatMap(id => game.scenes.get(id)?.tokens.map(token => token.actorId) ?? []));
	const active = game.scenes.active?.id;
	const gm = new Set([canvas?.scene?.id]);
	const player = new Set();
	for (const user of game.users) if (user.active) (user.isGM ? gm : player).add(user.viewedScene);
	for (const id of [active, ...gm]) player.delete(id);
	gm.delete(active);
	return { active: tokensOf([active]), gm: tokensOf(gm), player: tokensOf(player) };
}

function copyColor(kind, doc, actors) {
	if (kind !== ACTOR || actors.active.has(doc.id)) return COPY_COLOR;
	return actors.player.has(doc.id) && !actors.gm.has(doc.id) ? PLAYER_VIEW_COLOR : VIEWED_COLOR;
}

const directoryClass = kind => foundry.applications.sidebar.tabs[`${kind.documentName}Directory`];
const kindOfApp = app => KINDS.find(kind => app instanceof directoryClass(kind));
const worldOf = kind => game.collections.get(kind.documentName);

function archiveShown(pack, kind) {
	return pack.index.filter(entry => {
		const doc = worldOf(kind).get(entry._id);
		return !doc || (isCopy(doc) && !doc.folder);
	});
}

const virtualFolders = pack => pack.folders.filter(folder => !game.folders.has(folder.id));

function icon(cls, tooltip, corner = false, color = null) {
	const i = document.createElement("span");
	i.className = `fa-solid ${cls} fa-fw`;
	i.style.cssText = corner ? CORNER_STYLE : ICON_STYLE;
	if (color) i.style.color = color;
	i.dataset.tooltip = tooltip;
	return i;
}

function addOwnership(li, ownership, kind) {
	const found = ownershipIcon(ownership);
	if (li.querySelector(`.${OWNERSHIP_CLASS}`)) return;
	const i = icon(found.cls, found.tooltip);
	i.classList.add(OWNERSHIP_CLASS);
	if (kind === SCENE) i.style.cssText = LEFT_CORNER_STYLE;
	if (found.colors) paint(i, found.colors);
	const name = li.querySelector(":scope > .entry-name");
	if (kind === SCENE || !name) li.append(i);
	else name.after(i);
}

function folderItem(app, folder, kind) {
	const li = document.createElement("li");
	li.className = `directory-item folder flexcol ${ARCHIVED}`;
	li.draggable = true;
	li.classList.toggle("expanded", folder.uuid in game.folders._expanded);
	Object.assign(li.dataset, { folderId: folder.id, uuid: folder.uuid, folderDepth: folder.depth });
	const header = document.createElement("header");
	header.className = "folder-header";
	header.dataset.action = "toggleFolder";
	if (folder.color) header.style.backgroundColor = folder.color.css;
	const open = document.createElement("i");
	open.className = "fa-solid fa-box-open fa-fw";
	open.inert = true;
	open.dataset.tooltip = `Ordner nur im ${kind.label}.`;
	const name = document.createElement("span");
	name.className = "folder-name ellipsis";
	name.textContent = folder.name;
	header.append(open, name);
	header.append(createButton(CONFIG[kind.documentName].sidebarIcon, createLabel(kind), () => createDocument(kind, folder.id)));
	if (canNest(folder, kind)) {
		header.append(createButton(CONFIG.Folder.sidebarIcon, CREATE_LABEL, () => createSubfolder(folder.id, kind)));
	}
	const list = document.createElement("ol");
	list.className = "subdirectory plain";
	if (folder.color) list.style.borderLeftColor = folder.color.css;
	li.append(header, list);
	li.addEventListener("dragstart", event => {
		if (event.target !== li) return;
		event.stopPropagation();
		event.dataTransfer.setData("text/plain", JSON.stringify(folder.toDragData()));
	});
	for (const type of ["dragenter", "dragleave"]) li.addEventListener(type, event => app._onDragHighlight(event));
	return li;
}

function entryItem(pack, entry, kind) {
	const li = document.createElement("li");
	li.className = kind === SCENE ? `directory-item entry document scene ${ARCHIVED}` : `directory-item entry document flexrow ${ARCHIVED}`;
	li.dataset.archiveId = entry._id;
	li.draggable = true;
	li.style.opacity = "0.6";
	const src = kind === SCENE ? entry.thumb : entry.img;
	if (src) {
		const img = document.createElement("img");
		img.className = "thumbnail";
		img.src = src;
		img.alt = entry.name;
		img.loading = "lazy";
		li.append(img);
	}
	const name = document.createElement("a");
	name.className = kind === SCENE ? "entry-name" : "entry-name ellipsis";
	name.textContent = entry.name;
	li.append(name, icon("fa-box-archive", archiveTip(kind), kind === SCENE));
	addOwnership(li, entry.ownership, kind);
	li.addEventListener("click", async () => (await pack.getDocument(entry._id))?.sheet.render(true));
	li.addEventListener("dragstart", event => {
		event.stopPropagation();
		event.dataTransfer.setData("text/plain", JSON.stringify({ type: kind.documentName, uuid: `Compendium.${pack.collection}.${kind.documentName}.${entry._id}` }));
	});
	return li;
}

const menuRoots = new WeakSet();

function archiveEntryOptions(kind) {
	const idOf = li => li.closest("[data-archive-id]").dataset.archiveId;
	const indexOf = li => getPack(kind)?.index.get(idOf(li));
	const load = li => getPack(kind)?.getDocument(idOf(li));
	const popout = (src, actor) => new foundry.applications.apps.ImagePopout({ src, uuid: actor.uuid, window: { title: actor.name } }).render({ force: true });
	const sceneOptions = [{
		label: "SCENE.View",
		icon: "fa-solid fa-eye",
		onClick: async (event, li) => (await load(li))?.view()
	}, {
		label: "SCENE.Activate",
		icon: "fa-solid fa-bullseye",
		onClick: async (event, li) => (await load(li))?.activate()
	}, {
		label: "SCENE.ToggleNav",
		icon: "fa-solid fa-compass",
		onClick: async (event, li) => {
			const scene = await load(li);
			await scene?.update({ navigation: !scene.navigation });
		}
	}, ...playerOptions(idOf, li => (indexOf(li) ? !!indexOf(li).flags?.[MODULE_ID]?.players : null))];
	const edit = {
		label: "SIDEBAR.Edit",
		icon: "fa-solid fa-edit",
		onClick: async (event, li) => (await load(li))?.sheet.render(true)
	};
	const actorOptions = [{
		label: "SIDEBAR.CharArt",
		icon: "fa-solid fa-image",
		visible: li => !!indexOf(li)?.img,
		onClick: async (event, li) => {
			const actor = await load(li);
			if (actor) popout(actor.img, actor);
		}
	}, {
		label: "SIDEBAR.TokenArt",
		icon: "fa-solid fa-image",
		onClick: async (event, li) => {
			const actor = await load(li);
			if (actor) popout(actor.prototypeToken.texture.src, actor);
		}
	}, {
		label: "OWNERSHIP.Configure",
		icon: "fa-solid fa-user-lock",
		onClick: async (event, li) => new foundry.applications.apps.DocumentOwnershipConfig({
			document: await load(li),
			position: { top: Math.min(li.offsetTop, window.innerHeight - 350), left: window.innerWidth - 720 }
		}).render({ force: true })
	}];
	return [...(kind === SCENE ? sceneOptions : []), edit, ...(kind === ACTOR ? actorOptions : []), {
		label: "SIDEBAR.Export",
		icon: "fa-solid fa-file-export",
		onClick: async (event, li) => (await load(li))?.exportToJSON()
	}, {
		label: "SIDEBAR.Import",
		icon: "fa-solid fa-file-import",
		onClick: async (event, li) => (await load(li))?.importFromJSONDialog()
	}, {
		label: "FOLDER.Clear",
		icon: "fa-solid fa-folder",
		visible: li => !!indexOf(li)?.folder,
		onClick: (event, li) => moveEntry(getPack(kind), idOf(li), null, kind)
	}, {
		label: "SIDEBAR.Delete",
		icon: "fa-solid fa-trash",
		onClick: async (event, li) => (await load(li))?.deleteDialog()
	}, {
		label: "SIDEBAR.Duplicate",
		icon: "fa-regular fa-copy",
		onClick: async (event, li) => {
			const doc = await load(li);
			const name = game.i18n.format("DOCUMENT.CopyOf", { name: doc._source.name });
			const data = kind === SCENE ? { name, [`flags.${MODULE_ID}.fog`]: [] } : { name };
			return doc.clone(data, { save: true, addSource: true, discardInvalidEmbedded: true });
		}
	}, {
		label: "Zurück in die Welt",
		icon: "fa-solid fa-arrow-right-from-bracket",
		onClick: (event, li) => restore(kind, [idOf(li)])
	}];
}

function tint(folder, color) {
	const i = folder.querySelector(":scope > .folder-header > i");
	if (!i) return;
	const colors = new Set(i.dataset.tint?.split(" ")).add(color);
	colors.delete("");
	i.dataset.tint = [...colors].join(" ");
	paint(i, [...colors]);
}

function paint(i, colors) {
	if (colors.length === 1) {
		i.style.color = colors[0];
		return;
	}
	i.style.color = "";
	i.style.setProperty("--auto-compendium-tint", `linear-gradient(90deg, ${colors.join(", ")})`);
	i.classList.add(TINT);
}

function addFolderOwnership(kind, pack, root) {
	const ownershipOf = li => (li.dataset.entryId ? worldOf(kind).get(li.dataset.entryId)?._source.ownership : pack?.index.get(li.dataset.archiveId)?.ownership);
	for (const li of root.querySelectorAll(".directory-item.folder[data-folder-id]")) {
		const header = li.querySelector(":scope > .folder-header");
		if (!header || header.querySelector(`.${OWNERSHIP_CLASS}`)) continue;
		const found = folderOwnershipIcon([...li.querySelectorAll(".directory-item.entry")].map(ownershipOf).filter(Boolean));
		if (!found) continue;
		const i = icon(found.cls, found.tooltip);
		i.classList.add(OWNERSHIP_CLASS);
		if (found.colors) paint(i, found.colors);
		header.querySelector(":scope > .folder-name")?.after(i);
	}
}

function insertFolder(list, li) {
	list.insertBefore(li, list.querySelector(":scope > .entry"));
}

const TRANSIENT_FOLDER = "auto-compendium-transient";
const rootCopy = (kind, id) => {
	const doc = worldOf(kind).get(id);
	return isCopy(doc) && !doc.folder;
};

function groupCopies(kind, html) {
	const root = html.querySelector('[data-application-part="directory"]');
	if (!root || root.querySelector(`[data-folder-id="${TRANSIENT_FOLDER}"]`)) return;
	const copies = [...root.querySelectorAll(":scope > .directory-item.entry[data-entry-id]")].filter(li => rootCopy(kind, li.dataset.entryId));
	if (!copies.length) return;
	const li = document.createElement("li");
	li.className = "directory-item folder flexcol";
	li.classList.toggle("expanded", TRANSIENT_FOLDER in game.folders._expanded);
	Object.assign(li.dataset, { folderId: TRANSIENT_FOLDER, uuid: TRANSIENT_FOLDER, folderDepth: 1 });
	const header = document.createElement("header");
	header.className = "folder-header";
	header.dataset.action = "toggleFolder";
	const clock = icon("fa-clock", "Temporäre Kopien für die aktuelle Szene. Verschwinden beim Szenenwechsel.", false, COPY_COLOR);
	clock.style.margin = "0 0.25rem 0 0";
	const name = document.createElement("span");
	name.className = "folder-name ellipsis";
	name.style.color = COPY_COLOR;
	name.textContent = "Temporär";
	header.append(clock, name);
	const list = document.createElement("ol");
	list.className = "subdirectory plain";
	list.append(...copies);
	li.append(header, list);
	insertFolder(root, li);
}

async function decorate(kind, app, html, context, options) {
	if (!options.parts?.includes("directory")) return;
	if (!game.user.isGM) return groupCopies(kind, html);
	const pack = getPack(kind);
	await loadIndex(kind);
	html.querySelectorAll(`.${ARCHIVED}`).forEach(li => li.remove());
	for (const li of html.querySelectorAll(".directory-item.folder[data-folder-id]")) {
		if (game.folders.get(li.dataset.folderId)?.getFlag(MODULE_ID, "keep")) {
			li.querySelector(":scope > .folder-header .folder-name")?.after(icon("fa-thumbtack", keepTip(kind), false, KEEP_COLOR));
		}
	}
	for (const li of html.querySelectorAll(".directory-item.folder[data-folder-id]")) {
		if (!game.folders.get(li.dataset.folderId)?.getFlag(MODULE_ID, "keep")) continue;
		const marked = [li, ...li.querySelectorAll(".directory-item.folder")];
		for (let folder = li.parentElement.closest(".directory-item.folder"); folder; folder = folder.parentElement.closest(".directory-item.folder")) marked.push(folder);
		for (const folder of marked) tint(folder, KEEP_COLOR);
	}
	const actors = sceneActors();
	for (const li of html.querySelectorAll(".directory-item.entry[data-entry-id]")) {
		const doc = worldOf(kind).get(li.dataset.entryId);
		if (isCopy(doc) && !li.querySelector(".fa-clock, .fa-users")) {
			const players = playersFlag(doc);
			const color = copyColor(kind, doc, actors);
			const tip = COPY_TIPS[color] ?? copyTip(kind);
			li.querySelector(".entry-name")?.after(icon(players ? "fa-users" : "fa-clock", players ? PLAYERS_TIP : tip, kind === SCENE, players ? PLAYERS_COLOR : color));
		}
		if (doc) addOwnership(li, doc._source.ownership, kind);
	}
	const root = html.querySelector('[data-application-part="directory"]');
	if (!pack || !root) {
		if (root) addFolderOwnership(kind, null, root);
		return;
	}
	const lists = new Map();
	const listOf = id => id && (lists.get(id) ?? root.querySelector(`.directory-item.folder[data-folder-id="${id}"] > .subdirectory`));
	const folders = virtualFolders(pack).sort((a, b) => a.depth - b.depth || a.name.localeCompare(b.name, game.i18n.lang));
	for (const folder of folders) {
		const li = folderItem(app, folder, kind);
		insertFolder(listOf(folder.folder?.id) || root, li);
		lists.set(folder.id, li.querySelector(".subdirectory"));
	}
	const entries = archiveShown(pack, kind).sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
	for (const entry of entries) {
		const list = listOf(entry.folder) || root;
		const copy = root.querySelector(`.directory-item.entry[data-entry-id="${entry._id}"]`);
		if (copy) list.append(copy);
		else if (!worldOf(kind).has(entry._id)) list.append(entryItem(pack, entry, kind));
	}
	for (const li of root.querySelectorAll(".directory-item.entry[data-entry-id]")) {
		const doc = worldOf(kind).get(li.dataset.entryId);
		if (!isCopy(doc)) continue;
		const color = copyColor(kind, doc, actors);
		for (let folder = li.parentElement.closest(".directory-item.folder"); folder; folder = folder.parentElement.closest(".directory-item.folder")) tint(folder, color);
	}
	addFolderOwnership(kind, pack, root);
	if (!menuRoots.has(root)) {
		menuRoots.add(root);
		new foundry.applications.ux.ContextMenu.implementation(root, ".directory-item[data-archive-id]", archiveEntryOptions(kind), { fixed: true, jQuery: false });
	}
	const query = html.querySelector('input[type="search"]')?.value;
	if (query) {
		const SearchFilter = foundry.applications.ux.SearchFilter;
		app._onSearchFilter(null, query, new RegExp(RegExp.escape(SearchFilter.cleanQuery(query)), "i"), root);
	}
}

function matchFolder(pack, id, folderIds, autoExpandIds, autoExpand = true) {
	for (let folder = game.folders.get(id) ?? pack.folders.get(id); folder; folder = folder.folder) {
		if (autoExpand) autoExpandIds.add(folder.id);
		folderIds.add(folder.id);
		autoExpand = true;
	}
}

function wrapSearch(kind) {
	const proto = directoryClass(kind).prototype;
	const cleanQuery = name => foundry.applications.ux.SearchFilter.cleanQuery(name);
	const archive = () => (game.user.isGM ? getPack(kind) : null);

	const matchFolders = proto._matchSearchFolders;
	proto._matchSearchFolders = function (query, folderIds, autoExpandIds, options = {}) {
		matchFolders.call(this, query, folderIds, autoExpandIds, options);
		const pack = archive();
		if (!pack) return;
		for (const folder of virtualFolders(pack)) {
			if (query.test(cleanQuery(folder.name))) matchFolder(pack, folder.id, folderIds, autoExpandIds, false);
		}
	};

	const matchEntries = proto._matchSearchEntries;
	proto._matchSearchEntries = function (query, entryIds, folderIds, autoExpandIds, options = {}) {
		const matchedFolderIds = new Set(folderIds);
		matchEntries.call(this, query, entryIds, folderIds, autoExpandIds, options);
		if (!game.user.isGM && [...entryIds].some(id => rootCopy(kind, id))) {
			folderIds.add(TRANSIENT_FOLDER);
			autoExpandIds.add(TRANSIENT_FOLDER);
		}
		const pack = archive();
		if (!pack) return;
		for (const entry of archiveShown(pack, kind)) {
			if (matchedFolderIds.has(entry.folder)) entryIds.add(entry._id);
			if (!query.test(cleanQuery(entry.name))) continue;
			entryIds.add(entry._id);
			matchFolder(pack, entry.folder, folderIds, autoExpandIds);
		}
	};

	const matchEntry = proto._onMatchSearchEntry;
	proto._onMatchSearchEntry = function (query, entryIds, element, options) {
		const id = element.dataset.archiveId;
		if (!id) return matchEntry.call(this, query, entryIds, element, options);
		element.style.display = !query || entryIds.has(id) ? "flex" : "none";
	};
}

const folderDoc = (pack, id) => game.folders.get(id) ?? pack.folders.get(id);

async function ensurePackFolder(pack, id) {
	const folder = game.folders.get(id);
	if (!folder || pack.folders.has(id)) return;
	if (folder.depth > pack.maxFolderDepth) throw new Error(`Ordner ${folder.name} liegt zu tief für das Archiv`);
	await pack.importFolders([folder]);
}

async function moveEntry(pack, id, folderId, kind) {
	if (folderId && keptFolder(folderId)) return restore(kind, [id], { folderId });
	let stored = await pack.getDocument(id);
	if (!stored && isCopy(worldOf(kind).get(id))) {
		await writeBack(worldOf(kind).get(id));
		stored = await pack.getDocument(id);
	}
	if (!stored) return ui.notifications.warn(`${kind.label}: Kein Archiv-Eintrag für diese ID, nichts verschoben.`);
	await ensurePackFolder(pack, folderId);
	if (stored._source.folder !== folderId) await stored.update({ folder: folderId });
	const copy = worldOf(kind).get(id);
	const worldFolder = game.folders.has(folderId) ? folderId : null;
	if (isCopy(copy) && copy._source.folder !== worldFolder) await copy.update({ folder: worldFolder });
	await pruneWorldFolders(kind);
}

function height(pack, id) {
	const children = [...game.folders, ...pack.folders].filter(f => f.type === pack.documentName && f._source.folder === id);
	return children.length ? 1 + Math.max(...children.map(f => height(pack, f.id))) : 0;
}

async function moveFolder(pack, id, parentId, kind) {
	for (let folder = folderDoc(pack, parentId); folder; folder = folder.folder) {
		if (folder.id === id) return;
	}
	const depth = (folderDoc(pack, parentId)?.depth ?? 0) + 1 + height(pack, id);
	if (depth > pack.maxFolderDepth) throw new Error(`Das Archiv erlaubt höchstens ${pack.maxFolderDepth} Ordnerebenen`);
	const world = game.folders.get(id);
	const stored = pack.folders.get(id);
	if (stored) {
		await ensurePackFolder(pack, parentId);
		if (stored._source.folder !== parentId) await stored.update({ folder: parentId });
	}
	if (world) {
		await ensureWorldFolder(pack, parentId);
		if (world._source.folder !== parentId) await world.update({ folder: parentId });
	}
	await pruneWorldFolders(kind);
}

async function archiveInto(pack, id, folderId) {
	await ensureWorldFolder(pack, folderId);
	const scene = game.scenes.get(id);
	if (scene._source.folder !== folderId) await scene.update({ folder: folderId });
	await migrate(SCENE, { dryRun: false, ids: [id] });
}

async function importInto(pack, source, id, folderId) {
	if (pack.index.has(id) || game.scenes.has(id)) {
		ui.notifications.warn(`${SCENE.label}: Eine Szene mit der ID ${id} gibt es schon im Archiv oder in der Welt.`);
		return;
	}
	const doc = await source.getDocument(id);
	if (!doc) return;
	await ensurePackFolder(pack, folderId);
	const data = await archiveSource(SCENE, { ...doc.toObject(), folder: folderId, navigation: false });
	await Scene.implementation.createDocuments([data], { pack: pack.collection, keepId: true });
	if (!(await verifyInPack(pack, [data])).length) throw new Error("Gegenprobe im Archiv fehlgeschlagen");
	ui.notifications.info(`${SCENE.label}: ${doc.name} aus ${source.title} ins Archiv übernommen.`);
}

function wrapDrop(kind) {
	const proto = directoryClass(kind).prototype;
	const original = proto._onDrop;
	proto._onDrop = async function (event) {
		const pack = game.user.isGM ? getPack(kind) : null;
		const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
		if (!pack || !data.uuid) return original.call(this, event);
		this.element.querySelectorAll(".droptarget").forEach(el => el.classList.remove("droptarget"));
		const target = event.target.closest(".directory-item");
		const closestId = target?.closest(".directory-item.folder")?.dataset.folderId ?? null;
		const { collection, id } = foundry.utils.parseUuid(data.uuid) ?? {};
		try {
			if (data.type === "Folder" && (collection === pack || collection === game.folders) && pack.folders.has(id)) {
				const besideId = target?.dataset.folderId && !target.classList.contains("expanded") ? target.dataset.folderId : null;
				return await moveFolder(pack, id, besideId ? (folderDoc(pack, besideId)?.folder?.id ?? null) : closestId, kind);
			}
			const world = worldOf(kind);
			if (data.type === kind.documentName && (collection === pack || (collection === world && isCopy(world.get(id))))) {
				return await moveEntry(pack, id, closestId, kind);
			}
			if (kind === SCENE && data.type === "Scene") {
				const keep = !!closestId && keptFolder(closestId);
				if (collection instanceof foundry.documents.collections.CompendiumCollection && collection !== pack) {
					if (!keep) return await importInto(pack, collection, id, closestId);
					if (pack.index.has(id)) return ui.notifications.warn(`${kind.label}: Diese Szene liegt schon im Archiv; „Zurück in die Welt“ holt sie.`);
				}
				const archiveOnly = closestId && !game.folders.has(closestId) && pack.folders.has(closestId);
				if (collection === world && world.has(id) && archiveOnly && !keep) return await archiveInto(pack, id, closestId);
			}
			if (closestId && !game.folders.has(closestId)) await ensureWorldFolder(pack, closestId);
		} catch (err) {
			console.error("auto-compendium | Verschieben fehlgeschlagen", err);
			ui.notifications.error(`${kind.label}: Verschieben fehlgeschlagen (${err.message}).`);
			return;
		}
		const result = await original.call(this, event);
		await pruneWorldFolders(kind);
		return result;
	};
}

const confirm = (kind, content) => foundry.applications.api.DialogV2.confirm({ window: { title: kind.label }, content: `<p>${content}</p>` });

async function setKeep(folder, keep, kind) {
	if (!keep) {
		await folder.unsetFlag(MODULE_ID, "keep");
		const report = await migrate(kind, { folderId: folder.id, quiet: true });
		const count = (report?.actors ?? report?.scenes)?.length;
		if (count && await confirm(kind, `${count} ${kind.noun} in diesem Ordner oder seinen Unterordnern können ins Archiv. Jetzt einziehen?`)) {
			await migrate(kind, { dryRun: false, folderId: folder.id });
		}
		await pruneWorldFolders(kind);
		return;
	}
	await folder.setFlag(MODULE_ID, "keep", true);
	const pack = getPack(kind);
	if (!pack) return;
	await loadIndex(kind);
	const tree = folderTree(kind, folder.id);
	const ids = pack.index.filter(entry => tree.has(entry.folder)).map(entry => entry._id);
	if (!ids.length) return;
	if (await confirm(kind, `${ids.length} ${kind.noun} aus dem Archiv liegen in diesem Ordner oder seinen Unterordnern. Zurück in die Welt holen?`)) {
		await restore(kind, ids);
	}
}

const ARCHIVE_FOLDER_OPTIONS = new Set(["FOLDER.Edit", "FOLDER.Remove", "FOLDER.Delete", "OWNERSHIP.Configure"]);
const CREATE_LABEL = "Unterordner im Archiv erstellen";
const isVirtual = header => !!header.closest(".directory-item")?.classList.contains(ARCHIVED);
const canNest = (folder, kind) => folder.depth < (getPack(kind)?.maxFolderDepth ?? 0);

const createLabel = kind => (kind === SCENE ? "Szene im Archiv erstellen" : "Actor im Archiv erstellen");
const ARCHIVE_LABEL = "Ab ins Archiv";

function createSubfolder(id, kind) {
	const pack = getPack(kind);
	if (pack) Folder.implementation.createDialog({ folder: id, type: kind.documentName }, { pack: pack.collection });
}

function createDocument(kind, id) {
	const pack = getPack(kind);
	if (pack) CONFIG[kind.documentName].documentClass.createDialog({ folder: id }, { pack: pack.collection });
}

function createButton(iconClass, label, onClick) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = `create-button icon icon-plus ${iconClass}`;
	button.dataset.tooltip = "";
	button.ariaLabel = label;
	button.addEventListener("click", event => {
		event.stopPropagation();
		onClick();
	});
	return button;
}

const OwnershipConfig = foundry.applications.apps.DocumentOwnershipConfig;

class FolderOwnershipConfig extends OwnershipConfig {
	static DEFAULT_OPTIONS = { form: { handler: FolderOwnershipConfig.#onSubmit } };

	async _onRender(context, options) {
		await super._onRender(context, options);
		if (this.form.elements.recursive) return;
		const group = document.createElement("div");
		group.className = "form-group";
		group.innerHTML = `<label>Unterordner einschließen</label><input type="checkbox" name="recursive">`;
		this.form.querySelector("footer")?.before(group);
	}

	static async #onSubmit(event, form, formData) {
		const { recursive, ...object } = formData.object;
		const { NOCHANGE, DEFAULT } = CONST.DOCUMENT_META_OWNERSHIP_LEVELS;
		const levels = Object.entries(object).filter(([, level]) => level !== NOCHANGE);
		if (!levels.length) return;
		const folder = this.document;
		const kind = KINDS.find(k => k.documentName === folder.type);
		const pack = getPack(kind);
		const world = worldOf(kind);
		await loadIndex(kind);
		const ids = recursive ? folderTree(kind, folder.id) : new Set([folder.id]);
		const change = doc => {
			const ownership = foundry.utils.deepClone(doc._source.ownership);
			for (const [user, level] of levels) {
				if (level === DEFAULT) delete ownership[user];
				else ownership[user] = level;
			}
			return { _id: doc.id, ownership: _replace(ownership) };
		};
		const worldDocs = world.filter(doc => ids.has(doc._source.folder) || (isCopy(doc) && ids.has(pack?.index.get(doc.id)?.folder)));
		const archivedIds = pack?.index.filter(e => ids.has(e.folder) && !world.has(e._id)).map(e => e._id) ?? [];
		const archived = archivedIds.length ? await pack.getDocuments({ _id__in: archivedIds }) : [];
		const cls = CONFIG[kind.documentName].documentClass;
		if (worldDocs.length) await cls.updateDocuments(worldDocs.map(change));
		if (archived.length) await cls.updateDocuments(archived.map(change), { pack: pack.collection });
	}
}

function addAllUsersRow(app) {
	const doc = app.document;
	const type = doc.documentName === "Folder" ? doc.type : doc.documentName;
	if (!KINDS.some(kind => kind.documentName === type) || app.form.querySelector("[data-all-users]")) return;
	const users = () => [...app.form.querySelectorAll("li.form-group select")].filter(select => game.users.has(select.name)
		&& (!select.closest("li").classList.contains("gm") || !app.form.classList.contains("no-gm")));
	const template = users()[0];
	const anchor = app.form.querySelector('select[name="default"]')?.closest("li");
	if (!template || !anchor) return;
	const select = document.createElement("select");
	select.dataset.allUsers = "";
	select.append(new Option("—", ""), ...[...template.options].map(option => new Option(option.text, option.value)));
	select.addEventListener("change", () => {
		if (select.value === "") return;
		for (const user of users()) user.value = select.value;
	});
	const row = document.createElement("li");
	row.className = "form-group";
	const label = document.createElement("label");
	label.textContent = "Alle Benutzer";
	const fields = document.createElement("div");
	fields.className = "form-fields";
	fields.append(select);
	row.append(label, fields);
	anchor.after(row);
}

function folderTree(kind, folderId) {
	const folders = [...game.folders.filter(f => f.type === kind.documentName), ...(getPack(kind)?.folders ?? [])];
	const ids = new Set([folderId]);
	for (let size = 0; size !== ids.size;) {
		size = ids.size;
		for (const f of folders) if (ids.has(f._source.folder)) ids.add(f.id);
	}
	return ids;
}

function folderOptions(app, options) {
	const kind = kindOfApp(app);
	if (!kind) return;
	for (const option of options) {
		if (option.label === "OWNERSHIP.Configure") {
			option.onClick = async (event, header) => {
				const li = header.closest(".directory-item");
				return new FolderOwnershipConfig({
					document: await fromUuid(li.dataset.uuid),
					position: { top: Math.min(li.offsetTop, window.innerHeight - 350), left: window.innerWidth - 720 }
				}).render({ force: true });
			};
		}
		if (ARCHIVE_FOLDER_OPTIONS.has(option.label)) continue;
		const visible = option.visible;
		option.visible = li => !isVirtual(li) && (typeof visible === "function" ? visible(li) : (visible ?? true));
	}
	const archiveFolderOf = li => getPack(kind)?.folders.get(li.closest(".directory-item")?.dataset.folderId);
	options.unshift({
		label: createLabel(kind),
		icon: CONFIG[kind.documentName].sidebarIcon,
		visible: li => game.user.isGM && isVirtual(li),
		onClick: (event, li) => createDocument(kind, archiveFolderOf(li).id)
	}, {
		label: CREATE_LABEL,
		icon: "fa-solid fa-folder-plus",
		visible: li => game.user.isGM && isVirtual(li) && canNest(archiveFolderOf(li), kind),
		onClick: (event, li) => createSubfolder(archiveFolderOf(li).id, kind)
	});
	const folderOf = li => game.folders.get(li.closest(".directory-item")?.dataset.folderId);
	for (const keep of [true, false]) {
		options.push({
			label: keep ? "Nicht archivieren" : "Wieder archivieren",
			icon: "fa-solid fa-thumbtack",
			visible: li => game.user.isGM && (folderOf(li) ? !!folderOf(li).getFlag(MODULE_ID, "keep") !== keep : keep && isVirtual(li)),
			onClick: async (event, li) => {
				const id = li.closest(".directory-item").dataset.folderId;
				if (!game.folders.has(id)) await ensureWorldFolder(getPack(kind), id);
				return setKeep(game.folders.get(id), keep, kind);
			}
		});
	}
	options.push({
		label: ARCHIVE_LABEL,
		icon: "fa-solid fa-box-archive",
		visible: li => game.user.isGM && !!folderOf(li) && !keptFolder(folderOf(li).id),
		onClick: (event, li) => migrate(kind, { dryRun: false, folderId: folderOf(li).id })
	});
	if (kind !== SCENE) return;
	for (const on of [true, false]) {
		options.push({
			label: on ? "Navigation an (alle)" : "Navigation aus (alle)",
			icon: on ? "fa-solid fa-compass" : "fa-regular fa-compass",
			visible: () => game.user.isGM,
			onClick: (event, li) => setFolderNavigation(li.closest(".directory-item").dataset.folderId, on)
		});
	}
}

async function setFolderNavigation(folderId, on) {
	const pack = getPack(SCENE);
	await loadIndex(SCENE);
	const ids = folderTree(SCENE, folderId);
	const changed = scene => scene.navigation !== on;
	const world = game.scenes.filter(s => changed(s) && (ids.has(s._source.folder) || (isCopy(s) && ids.has(pack?.index.get(s.id)?.folder))));
	const archived = (pack?.index.filter(e => ids.has(e.folder) && !game.scenes.has(e._id) && changed(e)) ?? []);
	if (world.length) await Scene.implementation.updateDocuments(world.map(s => ({ _id: s.id, navigation: on })));
	if (archived.length) await Scene.implementation.updateDocuments(archived.map(e => ({ _id: e._id, navigation: on })), { pack: pack.collection });
	ui.notifications.info(`${SCENE.label}: Navigation bei ${world.length + archived.length} Szene(n) ${on ? "an" : "aus"}geschaltet.`);
}

function entryOptions(app, options) {
	const kind = kindOfApp(app);
	if (!kind) return;
	const idOf = li => li.closest("[data-entry-id]")?.dataset.entryId;
	options.push({
		label: ARCHIVE_LABEL,
		icon: "fa-solid fa-box-archive",
		visible: li => game.user.isGM && archivable(worldOf(kind).get(idOf(li)), kind),
		onClick: (event, li) => migrate(kind, { dryRun: false, ids: [idOf(li)] })
	});
	if (kind !== SCENE) return;
	options.push(...playerOptions(idOf, li => {
		const scene = game.scenes.get(idOf(li));
		return isCopy(scene) || playersFlag(scene) ? playersFlag(scene) : null;
	}));
}

function folderSelectOptions(pack) {
	const archiveOnly = new Set(virtualFolders(pack).map(f => f.id));
	const all = [...game.folders.filter(f => f.type === pack.documentName), ...virtualFolders(pack)];
	const options = [];
	const walk = (parentId, depth) => {
		const children = all.filter(f => (f._source.folder ?? null) === parentId).sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
		for (const folder of children) {
			const suffix = archiveOnly.has(folder.id) ? " (Archiv)" : "";
			options.push({ id: folder.id, name: `${"─".repeat(depth)} ${folder.name}${suffix}`.trim() });
			walk(folder.id, depth + 1);
		}
	};
	walk(null, 0);
	return options;
}

function wrapCreateDialog(kind) {
	const type = kind.documentName;
	const cls = CONFIG[type].documentClass;
	const original = cls.createDialog;
	cls.createDialog = function (data = {}, createOptions = {}, options = {}, ...rest) {
		const pack = game.user.isGM && !createOptions?.pack ? getPack(kind) : null;
		if (pack && !options.folders) options = { ...options, folders: folderSelectOptions(pack) };
		return original.call(this, data, createOptions, options, ...rest);
	};
	Hooks.on(`preCreate${type}`, (doc, data, options) => {
		const pack = doc.pack ? null : getPack(kind);
		const folderId = doc._source.folder;
		if (!pack || !folderId || game.folders.has(folderId) || !pack.folders.has(folderId)) return;
		doc.updateSource({ folder: null, [`flags.${MODULE_ID}.folder`]: folderId });
	});
	Hooks.on(`create${type}`, async (doc, options, userId) => {
		const folderId = doc.getFlag(MODULE_ID, "folder");
		if (doc.pack || !folderId || userId !== game.user.id) return;
		await ensureWorldFolder(getPack(kind), folderId);
		await doc.update({ folder: folderId, [`flags.${MODULE_ID}.folder`]: _del });
	});
}

export function registerDirectory() {
	const style = document.createElement("style");
	style.textContent = `.directory li.folder.${ARCHIVED}:not(.expanded) > .folder-header > i::before { content: "\\f187"; }
		.${TINT} { text-shadow: none; filter: drop-shadow(0 0 1px #111); }
		.${TINT}::before { background: var(--auto-compendium-tint); -webkit-background-clip: text; background-clip: text; color: transparent; text-shadow: none; }`;
	document.head.append(style);
	Hooks.on("getFolderContextOptions", folderOptions);
	Hooks.on("renderDocumentOwnershipConfig", app => {
		if (game.user.isGM) addAllUsersRow(app);
	});
	for (const kind of KINDS) {
		wrapCreateDialog(kind);
		Hooks.on(`get${kind.documentName}ContextOptions`, entryOptions);
		wrapSearch(kind);
		wrapDrop(kind);
		Hooks.on(`render${kind.documentName}Directory`, (...args) => decorate(kind, ...args).catch(err => console.error(`auto-compendium | Tab ${kind.tab} nicht ergänzt`, err)));
		const refresh = foundry.utils.debounce(() => ui[kind.tab]?.render(), 100);
		for (const doc of [kind.documentName, "Folder"]) {
			for (const action of ["create", "update", "delete"]) {
				Hooks.on(`${action}${doc}`, document => {
					if (game.user.isGM && document.pack && document.pack === getPack(kind)?.collection) refresh();
				});
			}
		}
	}
	const refreshActors = foundry.utils.debounce(() => game.user.isGM && ui.actors?.render(), 100);
	Hooks.on("updateScene", (scene, changes) => {
		if ("active" in changes) refreshActors();
	});
	for (const action of ["create", "delete"]) Hooks.on(`${action}Token`, refreshActors);
	Hooks.on("canvasReady", refreshActors);
	Hooks.on("userConnected", refreshActors);
	game.socket.on("userActivity", (userId, activity = {}) => {
		if ("sceneId" in activity) refreshActors();
	});
}
