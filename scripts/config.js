export const MODULE_ID = "auto-compendium";
export const PACK_NAME = "npc-archiv";

export const ACTOR = { documentName: "Actor", packName: PACK_NAME, label: "NPC-Archiv", noun: "NPC(s)", plural: "NPCs", tab: "actors", indexFields: ["folder", "ownership"] };
export const SCENE = { documentName: "Scene", packName: "szenen-archiv", label: "Szenen-Archiv", noun: "Szene(n)", plural: "Szenen", tab: "scenes", indexFields: ["folder", "thumb", "navigation", "navOrder", "navName", "ownership", `flags.${MODULE_ID}.players`] };
export const KINDS = [ACTOR, SCENE];
export const COPY_COLOR = "#4caf50";
export const VIEWED_COLOR = "#ff7043";
export const PLAYER_VIEW_COLOR = "#ec407a";
export const PLAYERS_COLOR = "#42a5f5";
export const KEEP_COLOR = "#1e88e5";
const LEVEL_COLORS = { LIMITED: "#ffb300", OBSERVER: "#26c6da", OWNER: "#ab47bc" };
const LEVELS = () => CONST.DOCUMENT_OWNERSHIP_LEVELS;
const keyOf = level => Object.keys(LEVELS()).find(key => LEVELS()[key] === level);
const levelName = level => game.i18n.localize(`OWNERSHIP.${keyOf(level)}`);
const players = () => game.users.filter(user => !user.isGM);
export const playerLevel = (ownership = {}) => Math.max(LEVELS().NONE, ...players().map(user => ownership[user.id] ?? ownership.default ?? LEVELS().NONE));
const visible = ownership => playerLevel(ownership) >= LEVELS().LIMITED;
export function ownershipIcon(ownership = {}) {
	const LEVELS = CONST.DOCUMENT_OWNERSHIP_LEVELS;
	if (!visible(ownership)) return { cls: "fa-eye-slash", tooltip: "Spieler-Rechte: keine" };
	const lines = [];
	if ((ownership.default ?? LEVELS.NONE) >= LEVELS.LIMITED) lines.push(`${game.i18n.localize("OWNERSHIP.DEFAULT")}: ${levelName(ownership.default)}`);
	for (const user of players()) {
		if (user.id in ownership && ownership[user.id] >= LEVELS.LIMITED) lines.push(`${user.name}: ${levelName(ownership[user.id])}`);
	}
	return { cls: "fa-eye", tooltip: `Spieler-Rechte: ${lines.join(" · ")}`, colors: [LEVEL_COLORS[keyOf(playerLevel(ownership))]] };
}
export function folderOwnershipIcon(ownerships) {
	const LEVELS = CONST.DOCUMENT_OWNERSHIP_LEVELS;
	const total = ownerships.length;
	const counts = new Map();
	for (const level of ownerships.map(playerLevel).filter(level => level >= LEVELS.LIMITED).sort((a, b) => a - b)) counts.set(level, (counts.get(level) ?? 0) + 1);
	const shown = [...counts.values()].reduce((sum, n) => sum + n, 0);
	if (!total) return null;
	if (!shown) return { cls: "fa-eye-slash", tooltip: `Für Spieler sichtbar: keiner von ${total} Einträgen` };
	const levels = [...counts].map(([level, n]) => `${levelName(level)} ${n}`).join(", ");
	const colors = [...counts.keys()].map(level => LEVEL_COLORS[keyOf(level)]);
	if (shown === total) return { cls: "fa-eye", tooltip: `Für Spieler sichtbar: alle ${total} Einträge (${levels})`, colors };
	return { cls: "fa-question", tooltip: `Für Spieler sichtbar: ${shown} von ${total} Einträgen (${levels})`, colors };
}
export const OWNERSHIP_CLASS = "auto-compendium-ownership";
export const kindOf = documentName => KINDS.find(kind => kind.documentName === documentName);

export const isActiveGM = () => game.user === game.users.activeGM;
