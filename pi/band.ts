// The other sessions, above pi's editor: a row each, cut with … at the edge, never wrapped (lib/rows.mjs bandRows).
// No server: no band. A click on a name opens the view on that session (pi/pane.ts); a click elsewhere, or /peers, folds
// the band to one line and back; the last choice is kept for new sessions (STATE). Row count: "bandRows" in
// ~/.claude/peers/config.json; "band": false there hides it, as in Claude Code.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { configSync } from "../lib/io.mjs";
import { bandMarked, openAt, others } from "../lib/rows.mjs";
import { paint, type Span } from "./paint.ts";
import { type Feed, getJson, later } from "./server.ts";

const KEY = "peers";
const READ_MS = 2_000; // one read of the state per this long at most
const AGE_MS = 30_000; // the ages move with no event
const MODES = ["rows", "line", "off"] as const;
type Mode = (typeof MODES)[number];

const STATE = `${homedir()}/.claude/peers/pi-band`;
const kept = (): Mode => {
	try {
		const m = readFileSync(STATE, "utf8").trim() as Mode;
		return MODES.includes(m) ? m : "rows";
	} catch {
		return "rows";
	}
};

export const band = (pi: ExtensionAPI, feed: Feed, open: (id: string) => void) => {
	let ctx: ExtensionContext | undefined;
	let me = "";
	let mode: Mode = "rows";
	let max = 5;
	let list: ReturnType<typeof others> = [];
	let draw: (() => void) | undefined;
	let failed = false;
	let shown: Span[][] = [];
	let reading: NodeJS.Timeout | undefined;
	let stop = () => {};

	const set = (m: Mode) => {
		mode = m;
		try {
			mkdirSync(dirname(STATE), { recursive: true });
			writeFileSync(STATE, m);
		} catch {} // not kept: this session still has it
		place();
	};
	// The widget stands only while there is something to show: an empty one still takes a row.
	const place = () => {
		if (!ctx) return;
		if (mode === "off" || !list.length) {
			if (draw) ctx.ui.setWidget(KEY, undefined);
			draw = undefined;
		} else if (draw) draw();
		else
			ctx.ui.setWidget(KEY, (tui, theme) => {
				draw = () => tui.requestRender();
				return {
					// A throw in a render ends pi: the band goes away instead, and says so once.
					render: (width: number) => {
						try {
							shown = bandMarked(list, { now: Date.now(), width: width - 1, max, wide: mode === "rows" });
							return shown.map((r) => ` ${r.map((x) => paint(theme, x)).join("")}`);
						} catch (err) {
							if (!failed) ctx?.ui.notify(`peers: the band stopped (${String((err as Error)?.message ?? err).slice(0, 120)})`, "warning");
							failed = true;
							return [];
						}
					},
					// Fullscreen mode only: in regular mode the terminal has the mouse.
					handleMouse: (e: TuiMouseEvent) => {
						if (e.type !== "click" || e.button !== "left") return undefined;
						const id = openAt(shown[e.y] ?? [], e.x - 1);
						if (id === undefined) set(mode === "rows" ? "line" : "rows");
						else open(id);
						return { handled: true };
					},
					invalidate() {},
				};
			});
	};
	const read = async () => {
		const c = configSync(homedir()) as { band?: boolean; bandRows?: number };
		max = Math.max(1, Math.min(9, Number(c.bandRows) || 5));
		const ix = c.band === false ? null : await getJson("/api/index").catch(() => undefined);
		if (!ctx || ix === undefined) return; // half an answer: the next event reads again
		list = ix ? others(ix, me) : [];
		place();
	};

	pi.registerCommand("peers", {
		description: "Fold the other sessions to one line, or open them; off hides them. The big view: /peers-view",
		getArgumentCompletions: (p) => MODES.filter((m) => m.startsWith(p)).map((m) => ({ value: m, label: m })),
		handler: async (args, c) => {
			const want = args.trim() as Mode;
			set(MODES.includes(want) ? want : mode === "rows" ? "line" : "rows");
			if (mode === "off" || !list.length) c.ui.notify(mode === "off" ? "peers: hidden. /peers shows it again" : "peers: no other session has open files or a task", "info");
		},
	});

	return {
		show(c: ExtensionContext, id: string) {
			ctx = c;
			me = id;
			mode = kept();
			const off = feed.add({
				changed: () => {
					reading ??= later(() => {
						reading = undefined;
						void read();
					}, list.length ? READ_MS : 0);
				},
				down: () => {
					list = [];
					place();
				},
			});
			const age = setInterval(() => draw?.(), AGE_MS);
			age.unref();
			stop = () => {
				off();
				clearInterval(age);
				clearTimeout(reading);
				reading = undefined;
			};
		},
		hide() {
			stop();
			stop = () => {};
			if (draw) ctx?.ui.setWidget(KEY, undefined);
			ctx = undefined;
			draw = undefined;
			list = [];
		},
	};
};
