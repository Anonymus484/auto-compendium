import { MODULE_ID } from "./config.js";

const fogClass = () => CONFIG.FogExploration.documentClass;
const thumbDir = () => `worlds/${game.world.id}/${MODULE_ID}`;

async function keepThumb(source) {
	if (!source.thumb?.startsWith(`worlds/${game.world.id}/assets/scenes/`)) return;
	const FilePicker = foundry.applications.apps.FilePicker.implementation;
	const response = await fetch(foundry.utils.getRoute(source.thumb));
	if (!response.ok) return;
	const file = new File([await response.blob()], source.thumb.split("?")[0].split("/").pop());
	await FilePicker.createDirectory("data", thumbDir()).catch(() => {});
	const result = await FilePicker.upload("data", thumbDir(), file, {}, { notify: false });
	if (result?.path) source.thumb = result.path;
}

export async function toArchive(source) {
	source.active = false;
	await keepThumb(source);
	const cls = fogClass();
	const fog = (await cls.database.get(cls, { query: { scene: source._id } })).map(doc => doc.toObject());
	if (fog.length) foundry.utils.setProperty(source, `flags.${MODULE_ID}.fog`, fog);
	else if (source.flags?.[MODULE_ID]) delete source.flags[MODULE_ID].fog;
	return source;
}

export function fromArchive(source) {
	source.active = false;
	const fog = source.flags?.[MODULE_ID]?.fog ?? [];
	if (source.flags?.[MODULE_ID]) {
		delete source.flags[MODULE_ID].fog;
		if (foundry.utils.isEmpty(source.flags[MODULE_ID])) delete source.flags[MODULE_ID];
	}
	return fog;
}

export async function restoreFog(fog) {
	if (!fog.length) return;
	try {
		await fogClass().createDocuments(fog, { keepId: true });
	} catch (err) {
		console.error(`${MODULE_ID} | Fog nicht wiederhergestellt`, err);
		ui.notifications.warn(`Szenen-Archiv: Fog of War nicht wiederhergestellt (${err.message}).`);
	}
}
