import { MODULE_ID, SCENE, COPY_COLOR, PLAYERS_COLOR, ownershipIcon, OWNERSHIP_CLASS } from "./config.js";
import { getPack, loadIndex, restore } from "./archive.js";
import { isCopy, playerOptions } from "./transient.js";

const ARCHIVE_TIP = "Nur im Szenen-Archiv. Ein Klick holt eine Kopie in die Welt.";
const COPY_TIP = "Temporäre Kopie aus dem Szenen-Archiv. Wird beim Szenenwechsel zurückgeschrieben und gelöscht.";
const PLAYERS_TIP = "Spielern gezeigt: Die Kopie bleibt dauerhaft in der Welt. Zurückgeschrieben wird nach „Spielern nicht zeigen“.";
const playersFlag = doc => !!doc?.getFlag(MODULE_ID, "players");

const navigationClass = () => foundry.applications.ui.SceneNavigation;
const archiveOf = () => (game.user.isGM ? getPack(SCENE) : null);
const navArchived = pack => pack.index.filter(entry => entry.navigation && !game.scenes.has(entry._id));

function addIcon(li, cls, tooltip, color = null) {
	let icons = li.querySelector(":scope > .icons");
	if (!icons) {
		icons = document.createElement("span");
		icons.className = "icons flexrow";
		li.append(icons);
	}
	const i = document.createElement("i");
	i.className = `icon fa-solid ${cls}`;
	i.dataset.tooltip = "";
	i.ariaLabel = tooltip;
	if (color) i.style.color = color;
	icons.append(i);
	return i;
}

function addOwnership(li, ownership) {
	const found = ownershipIcon(ownership);
	if (found.cls === "fa-eye-slash" && li.querySelector(".fa-eye-slash")) return;
	if (!li.querySelector(`.${OWNERSHIP_CLASS}`)) addIcon(li, found.cls, found.tooltip, found.colors?.[0]).classList.add(OWNERSHIP_CLASS);
}

function entryItem(pack, entry) {
	const li = document.createElement("li");
	li.className = "ui-control flexrow scene";
	li.dataset.archiveId = entry._id;
	li.style.opacity = "0.6";
	if (entry.navName) {
		li.dataset.tooltip = "";
		li.ariaLabel = entry.name;
	}
	const name = document.createElement("span");
	name.className = "ellipsis";
	name.textContent = entry.navName || entry.name;
	li.append(name);
	addIcon(li, "fa-box-archive", ARCHIVE_TIP);
	addOwnership(li, entry.ownership);
	li.addEventListener("click", async () => (await pack.getDocument(entry._id))?.view());
	return li;
}

async function decorate(app, html) {
	if (!game.user.isGM) return;
	for (const li of html.querySelectorAll(".scene[data-scene-id]:not([data-level-id])")) {
		const scene = game.scenes.get(li.dataset.sceneId);
		if (scene) addOwnership(li, scene._source.ownership);
		if (!isCopy(scene) || li.querySelector(".fa-clock, .fa-users")) continue;
		if (playersFlag(scene)) addIcon(li, "fa-users", PLAYERS_TIP, PLAYERS_COLOR);
		else addIcon(li, "fa-clock", COPY_TIP, COPY_COLOR);
	}
	const pack = archiveOf();
	if (!pack) return;
	await loadIndex(SCENE);
	html.querySelectorAll("[data-archive-id]").forEach(li => li.remove());
	const list = html.querySelector("#scene-navigation-inactive");
	if (!list) return;
	const order = li => game.scenes.get(li.dataset.sceneId)?.navOrder ?? 0;
	const entries = navArchived(pack).sort((a, b) => (a.navOrder ?? 0) - (b.navOrder ?? 0));
	for (const entry of entries) {
		const next = [...list.querySelectorAll(":scope > [data-scene-id]")].find(li => order(li) > (entry.navOrder ?? 0));
		list.insertBefore(entryItem(pack, entry), next ?? null);
	}
}

function wrapContext() {
	const proto = navigationClass().prototype;
	const original = proto._prepareContext;
	proto._prepareContext = async function (options) {
		const context = await original.call(this, options);
		const pack = archiveOf();
		if (pack && !context.canExpand) {
			await loadIndex(SCENE);
			context.canExpand = navArchived(pack).length;
		}
		return context;
	};
}

function navOptions(app, options) {
	if (!(app instanceof navigationClass())) return;
	const idOf = li => li.dataset.archiveId;
	const load = li => getPack(SCENE)?.getDocument(idOf(li));
	for (const option of options) {
		const visible = option.visible;
		option.visible = li => !idOf(li) && (typeof visible === "function" ? visible(li) : (visible ?? true));
	}
	const archived = li => !!idOf(li);
	options.push({
		label: "SCENE.View",
		icon: "fa-solid fa-eye",
		visible: archived,
		onClick: async (event, li) => (await load(li))?.view()
	}, {
		label: "SCENE.Activate",
		icon: "fa-solid fa-bullseye",
		visible: archived,
		onClick: async (event, li) => (await load(li))?.activate()
	}, {
		label: "SIDEBAR.Edit",
		icon: "fa-solid fa-edit",
		visible: archived,
		onClick: async (event, li) => (await load(li))?.sheet.render(true)
	}, {
		label: "SCENE.ToggleNav",
		icon: "fa-solid fa-compass",
		visible: archived,
		onClick: async (event, li) => (await load(li))?.update({ navigation: false })
	}, ...playerOptions(li => idOf(li) ?? li.dataset.sceneId, li => {
		if (idOf(li)) return !!getPack(SCENE)?.index.get(idOf(li))?.flags?.[MODULE_ID]?.players;
		const scene = game.scenes.get(li.dataset.sceneId);
		return isCopy(scene) || playersFlag(scene) ? playersFlag(scene) : null;
	}), {
		label: "Zurück in die Welt",
		icon: "fa-solid fa-arrow-right-from-bracket",
		visible: archived,
		onClick: (event, li) => restore(SCENE, [idOf(li)])
	});
}

export function registerNavigation() {
	wrapContext();
	Hooks.on("getSceneContextOptions", navOptions);
	Hooks.on("renderSceneNavigation", (app, html) => decorate(app, html).catch(err => console.error("auto-compendium | Navigation nicht ergänzt", err)));
	const refresh = foundry.utils.debounce(() => ui.nav?.render(), 100);
	for (const action of ["create", "update", "delete"]) {
		Hooks.on(`${action}Scene`, scene => {
			if (game.user.isGM && scene.pack && scene.pack === getPack(SCENE)?.collection) refresh();
		});
	}
}
