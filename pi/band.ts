// The other sessions, above pi's editor: a row each, cut with … at the edge, never wrapped (lib/rows.mjs bandRows).
// It reads the `peers view` server: /events?sig=1 says when anything changed, /api/index has the state.
// No server: no band, and it looks again every 10 s. A click on it or /peers folds it to one line and back; the last
// choice is kept for new sessions (STATE). Row count: "bandRows" in ~/.claude/peers/config.json; "band": false there
// hides it, as in Claude Code.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { get, type ClientRequest } from "node:http";
import { homedir } from "node:os";
import { dirname } from "node:path";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { bandMarked, others } from "../lib/rows.mjs";

const PORT = Number(process.env.PEERS_VIEW_PORT) || 6421;
const KEY = "peers";
const RETRY_MS = 10_000;
const READ_MS = 2_000; // one read of the state per this long at most
const AGE_MS = 30_000; // the ages move with no event
const MODES = ["rows", "line", "off"] as const;
type Mode = (typeof MODES)[number];
type Span = { s: string; color?: string; bold?: boolean; dim?: boolean };

const STATE = `${homedir()}/.claude/peers/pi-band`;
const kept = (): Mode => {
	try {
		const m = readFileSync(STATE, "utf8").trim() as Mode;
		return MODES.includes(m) ? m : "rows";
	} catch {
		return "rows";
	}
};
const conf = (): { band?: boolean; bandRows?: number } => {
	try {
		return JSON.parse(readFileSync(`${homedir()}/.claude/peers/config.json`, "utf8"));
	} catch {
		return {};
	}
};
const paint = (theme: Theme, x: Span) => {
	const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt((x.color ?? "").slice(i, i + 2), 16));
	const s = x.color ? `\x1b[38;2;${r};${g};${b}m${x.s}\x1b[39m` : x.dim ? theme.fg("dim", x.s) : x.s;
	return x.bold ? theme.bold(s) : s;
};

export const band = (pi: ExtensionAPI) => {
	let ctx: ExtensionContext | undefined;
	let me = "";
	let mode: Mode = "rows";
	let max = 5;
	let list: ReturnType<typeof others> = [];
	let draw: (() => void) | undefined;
	let failed = false;
	let stream: ClientRequest | undefined;
	let timers: NodeJS.Timeout[] = [];
	let reading: NodeJS.Timeout | undefined;

	const set = (m: Mode) => {
		mode = m;
		try {
			mkdirSync(dirname(STATE), { recursive: true });
			writeFileSync(STATE, m);
		} catch {} // not kept: this session still has it
		place();
	};
	const later = (fn: () => void, ms: number) => {
		const t = setTimeout(fn, ms);
		t.unref();
		return t;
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
							return bandMarked(list, { now: Date.now(), width: width - 1, max, wide: mode === "rows" }).map((r: Span[]) => ` ${r.map((x) => paint(theme, x)).join("")}`);
						} catch (err) {
							if (!failed) ctx?.ui.notify(`peers: the band stopped (${String((err as Error)?.message ?? err).slice(0, 120)})`, "warning");
							failed = true;
							return [];
						}
					},
					// Fullscreen mode only: in regular mode the terminal has the mouse.
					handleMouse: (e: TuiMouseEvent) => {
						if (e.type !== "click" || e.button !== "left") return undefined;
						set(mode === "rows" ? "line" : "rows");
						return { handled: true };
					},
					invalidate() {},
				};
			});
	};
	const read = () => {
		reading = undefined;
		const c = conf();
		max = Math.max(1, Math.min(9, Number(c.bandRows) || 5));
		if (c.band === false) {
			list = [];
			return place();
		}
		const req = get({ host: "127.0.0.1", port: PORT, path: "/api/index", agent: false }, (res) => {
			let b = "";
			res.setEncoding("utf8");
			res.on("data", (d) => (b += d));
			res.on("end", () => {
				try {
					list = others(JSON.parse(b), me);
				} catch {
					return; // half an answer: the next event reads again
				}
				place();
			});
		});
		req.on("error", () => {});
		req.setTimeout(5_000, () => req.destroy());
	};
	const listen = () => {
		let over = false;
		const again = () => {
			if (over || !ctx) return;
			over = true;
			list = [];
			place();
			timers.push(later(listen, RETRY_MS));
		};
		const req = get({ host: "127.0.0.1", port: PORT, path: "/events?sig=1", agent: false }, (res) => {
			res.on("data", () => (reading ??= later(read, list.length ? READ_MS : 0)));
			res.on("end", again);
			res.on("error", again);
		});
		req.on("socket", (s) => s.unref());
		req.on("error", again);
		stream = req;
	};

	pi.registerCommand("peers", {
		description: "Fold the other sessions to one line, or open them; off hides them",
		getArgumentCompletions: (p) => MODES.filter((m) => m.startsWith(p)).map((m) => ({ value: m, label: m })),
		handler: async (args, c) => {
			const want = args.trim() as Mode;
			set(MODES.includes(want) ? want : mode === "rows" ? "line" : "rows");
			if (mode === "off" || !list.length) c.ui.notify(mode === "off" ? "peers: hidden. /peers shows it again" : "peers: no other session has open files or a task", "info");
		},
	});

	return {
		show(c: ExtensionContext, id: string) {
			if (stream) this.hide();
			ctx = c;
			me = id;
			mode = kept();
			listen();
			const age = setInterval(() => draw?.(), AGE_MS);
			age.unref();
			timers.push(age);
		},
		hide() {
			for (const t of timers) clearTimeout(t);
			timers = [];
			if (reading) clearTimeout(reading);
			reading = undefined;
			const c = ctx;
			ctx = undefined;
			stream?.destroy();
			stream = undefined;
			if (draw) c?.ui.setWidget(KEY, undefined);
			draw = undefined;
			list = [];
		},
	};
};
