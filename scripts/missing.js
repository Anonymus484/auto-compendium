import { MODULE_ID } from "./config.js";

const NAME = `${MODULE_ID}-missing`;
const COLOR = 0xe03030;
const GLYPH = "\uf071";
const TIP = "Actor fehlt, auf GM warten";

const missing = token => !token.document.actor;

function marker(token) {
	const size = Math.max(12, Math.round(Math.min(token.w, token.h) * 0.25));
	const style = foundry.canvas.containers.PreciseText.getTextStyle({
		fontFamily: "Font Awesome 7 Pro",
		fontWeight: "900",
		fontSize: size,
		fill: COLOR,
		stroke: 0x000000,
		strokeThickness: Math.max(2, Math.round(size / 8))
	});
	const text = new foundry.canvas.containers.PreciseText(GLYPH, style);
	text.name = NAME;
	text.eventMode = "none";
	text.anchor.set(0.5, 0.5);
	text.position.set(token.w / 2, token.h / 2);
	return text;
}

const grey = new WeakMap();
function setGrey(token, on) {
	const mesh = token.mesh;
	if (!mesh) return;
	const filter = grey.get(mesh);
	if (on && !filter) {
		const created = new PIXI.ColorMatrixFilter();
		created.desaturate();
		grey.set(mesh, created);
		mesh.filters = [...(mesh.filters ?? []), created];
	} else if (!on && filter) {
		grey.delete(mesh);
		mesh.filters = mesh.filters?.filter(f => f !== filter) ?? null;
	}
}

function refresh(token) {
	const existing = token.getChildByName(NAME);
	const absent = missing(token);
	setGrey(token, absent);
	if (!absent) {
		existing?.destroy();
		return;
	}
	if (existing) return;
	token.addChild(marker(token));
}

let anchor;
function showTip(token) {
	anchor ??= Object.assign(document.createElement("div"), { style: "position: fixed; pointer-events: none;" });
	if (!anchor.isConnected) document.body.append(anchor);
	const topLeft = canvas.clientCoordinatesFromCanvas({ x: token.x, y: token.y });
	const bottomRight = canvas.clientCoordinatesFromCanvas({ x: token.x + token.w, y: token.y + token.h });
	Object.assign(anchor.style, {
		left: `${topLeft.x}px`,
		top: `${topLeft.y}px`,
		width: `${bottomRight.x - topLeft.x}px`,
		height: `${bottomRight.y - topLeft.y}px`
	});
	game.tooltip.activate(anchor, { text: TIP, direction: "UP" });
}

function hideTip() {
	if (anchor && game.tooltip.element === anchor) game.tooltip.deactivate();
}

export function registerMissing() {
	Hooks.on("refreshToken", refresh);
	Hooks.on("hoverToken", (token, hovered) => (hovered && missing(token) ? showTip(token) : hideTip()));
	Hooks.on("canvasPan", hideTip);
	Hooks.on("canvasTearDown", hideTip);
}
