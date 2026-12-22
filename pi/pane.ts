// /peers-view: every session's edits, live, as Claude Code's pane and `peers tui`: the list, a box per session, one
// file's document or diff. The rows are theirs (lib/rows.mjs); this draws them, and takes the keys and the mouse.
// A column at the right in a wide terminal, the whole screen in a narrow one or after `w`.
import type { ExtensionUIContext, Theme } from "@earendil-works/pi-coding-agent";
import { type Component, HStack, isViewportTUI, matchesKey, type OverlayHandle, truncateToWidth, type TUI, type TuiMouseEvent, visibleWidth } from "@earendil-works/pi-tui";
import { diffRows, docRows } from "../lib/diff-rows.mjs";
import { boxCols, boxes, boxWindow, cast, fileHead, HELP, helpRows, listRows, onlyQuery } from "../lib/rows.mjs";
import { paint, paintRow, type Row, tint } from "./paint.ts";
import { type Feed, getJson, later, PORT, startServer } from "./server.ts";

type File = { root: string; rel: string; mode: "doc" | "diff" };
type Body = File & { mtime: number; lines?: unknown[]; hunks?: unknown[] };
type Box = { id: string; color: string; wait: boolean; head: Row[]; body: Row[] };
/** What stays from one opening to the next. */
export interface Kept {
	flip: string[];
	view: "list" | "boxes";
	full: boolean;
	only: string[];
}
/** `sideFrom`: columns from which the view goes to the side. `sideWidth`: its share there, in percent. */
export interface Size {
	sideFrom: number;
	sideWidth: number;
}

const FRAME = 3; // two borders and the keys
const READ_MS = 400; // changes that come together are one read
const AGE_MS = 10_000; // the ages move with no event; also the net for a missed one
const WHEEL = 3;
const LAYOUT = Symbol.for("@earendil-works/pi-tui/layout-node");
const is = (data: string, ...keys: string[]) => keys.some((k) => data === k || matchesKey(data, k as Parameters<typeof matchesKey>[1]));

class Pane implements Component {
	leave = () => {};
	private on = true;
	private ix: any = { sig: "", repos: [] };
	private file: File | null = null;
	private body: Body | null = null;
	private sel: string | null = null;
	private pick = 0;
	private top = 0; // the first line shown; in the boxes, the first line of boxes
	private follow = true; // the window goes to the selection; the wheel lets go of it
	private anchor = ""; // the list's first row: it stays first while sessions move, and after a file
	private lift = false; // the selection goes to the first line, once
	private help = false;
	private readonly scrolled: Record<string, number> = {};
	private lines: { s: string; row?: Row }[] = [];
	private grid = { n: 1, tall: 1, bw: 1, from: 0, shown: [] as Box[][] };
	private built = "";
	private version = 0;
	private loading = false;
	private again = false;
	private started = false;
	private soon?: NodeJS.Timeout;
	private readonly clock: NodeJS.Timeout;
	private readonly unfollow: () => void;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly kept: Kept,
		private readonly size: Size,
		feed: Feed,
		private readonly close: () => void,
	) {
		this.unfollow = feed.add({ changed: () => (this.soon ??= later(() => this.load(), READ_MS)), down: () => this.load() });
		this.clock = setInterval(() => this.load(), AGE_MS);
		this.clock.unref();
		this.load();
	}

	/** pi sets it when the keys go to the chat or come back. */
	get focused() {
		return this.on;
	}
	set focused(on: boolean) {
		if (this.on === on) return;
		this.on = on;
		this.changed();
	}

	// ---- place
	get atSide() {
		return !this.kept.full && this.tui.terminal.columns >= this.size.sideFrom;
	}
	get width() {
		const { columns } = this.tui.terminal;
		return this.atSide ? Math.floor((columns * this.size.sideWidth) / 100) : columns;
	}
	get height() {
		return this.tui.terminal.rows;
	}
	private get room() {
		return Math.max(3, this.height - FRAME);
	}

	// ---- data
	private changed() {
		this.version++;
		this.tui.requestRender();
	}
	/** The index, then the open file when its time moved. One at a time; a change during a read reads once more. */
	load() {
		clearTimeout(this.soon);
		this.soon = undefined;
		if (this.loading) return void (this.again = true);
		this.loading = true;
		this.read()
			.catch(() => {
				if (!this.started) startServer();
				this.started = true;
				this.ix = { ...this.ix, sig: "", error: `No peers view server on 127.0.0.1:${PORT}. Starting one…` };
				this.soon ??= later(() => this.load(), 1500);
			})
			.finally(() => {
				this.loading = false;
				this.changed();
				if (this.again) this.load();
				this.again = false;
			});
	}
	private async read() {
		const next = await getJson(`/api/index?sig=${this.ix.sig}${onlyQuery(this.kept.only)}`);
		if (next) this.ix = next;
		const f = this.file;
		if (!f) return;
		const mtime = this.entry(f)?.mtime ?? 0;
		const b = this.body;
		if (b && b.root === f.root && b.rel === f.rel && b.mode === f.mode && b.mtime === mtime) return;
		const q = `?root=${encodeURIComponent(f.root)}&rel=${encodeURIComponent(f.rel)}`;
		const got: Body = { ...f, mtime };
		if (mtime && f.mode === "doc") got.lines = (await getJson(`/api/doc${q}`))?.lines ?? [];
		else if (mtime) got.hunks = (await getJson(`/api/hunks${q}`)) ?? [];
		if (this.file === f) this.body = got; // a key may have moved on while this loaded
	}
	private entry(f: File) {
		return this.ix.repos.find((r: any) => r.root === f.root)?.files.find((x: any) => x.rel === f.rel);
	}
	filter() {
		this.ix = { ...this.ix, sig: "" }; // answer whole, not 204
		this.load();
	}
	/** The list, on that session, open. */
	show(id: string) {
		this.kept.view = "list";
		this.kept.flip = this.kept.flip.filter((x) => x !== `s:${id}`);
		this.file = null;
		this.help = false;
		this.sel = `s:${id}`;
		this.follow = true;
		this.lift = true;
		this.changed();
	}
	private openFile(f: File | null) {
		this.file = f;
		this.body = null;
		this.top = 0;
		this.load();
		this.changed();
	}

	// ---- rows
	private get inBoxes() {
		return !this.file && !this.help && this.kept.view === "boxes";
	}
	private rows(width: number): Row[] {
		const now = Date.now();
		if (this.help) {
			const own = this.file
				? [["g G", "top, end"]]
				: this.kept.view === "boxes"
					? [["← →", "pick a box"], ["shift ↑ ↓", "scroll the box"], ["v", "the list"]]
					: [["← →", "fold, open"], ["v", "a box per session"]];
			return helpRows(this.file ? HELP.file : HELP.list, [...own, ["w", "whole screen, or the side"], ["tab", "to the chat; a click comes back"], ["q esc", "back, close"]]);
		}
		if (!this.file) return listRows(this.ix, { flip: this.kept.flip }, now, width) as Row[];
		const { col, nameOf } = cast(this.ix);
		const say = (s: string): Row[] => [{ key: "say", spans: [{ s, dim: true }] }];
		if (!this.entry(this.file)) return say(this.ix.sig ? "Committed or reverted: nothing uncommitted in this file now." : "Loading…");
		if (!this.body) return say("Loading…");
		if (this.file.mode === "doc") return docRows(this.body.lines ?? [], col, nameOf, now);
		return this.body.hunks?.length ? diffRows(this.body.hunks, this.file.rel, col, nameOf, this.entry(this.file).size, now) : say("No text diff (binary, empty or mode only).");
	}
	/** The chat streams while this is open: lines are built again only when something here changed. */
	private build(width: number) {
		const key = `${this.version}:${width}`;
		if (key === this.built) return;
		this.built = key;
		const rows = this.rows(width);
		const press = !this.file && !this.help ? rows.filter((r) => r.press) : [];
		if (this.ix.sig && press.length && !press.some((r) => r.key === this.sel)) this.sel = press[0].key;
		this.lines = rows.flatMap((row) => paintRow(this.theme, row, width, !!row.press && row.key === this.sel && this.focused).map((s) => ({ s, row })));
	}
	private get folds() {
		return this.lines.filter((l, i) => l.row?.press && this.lines[i - 1]?.row !== l.row).map((l) => l.row as Row);
	}

	// ---- keys
	handleInput(data: string) {
		if (is(data, "tab")) return this.atSide ? this.leave() : undefined;
		if (is(data, "?", "shift+?")) this.flipHelp();
		else if (is(data, "w")) this.kept.full = !this.kept.full;
		else if (is(data, "escape", "q", "ctrl+c")) {
			if (this.help) this.flipHelp();
			else if (this.file && is(data, "escape")) this.openFile(null);
			else return this.close();
		} else if (this.help) this.scrollKey(data);
		else if (this.file) this.fileKey(this.file, data);
		else if (is(data, "v")) {
			this.kept.view = this.kept.view === "boxes" ? "list" : "boxes";
			this.top = 0;
			this.follow = true;
		} else if (this.kept.view === "boxes") this.boxKey(data);
		else this.listKey(data);
		this.changed();
	}
	private flipHelp() {
		this.help = !this.help;
		this.top = 0;
		this.follow = !this.help;
	}
	private scrollKey(data: string) {
		const page = this.room - 1;
		if (is(data, "down", "j")) this.top += 1;
		else if (is(data, "up", "k")) this.top -= 1;
		else if (is(data, "pageDown", "space", " ")) this.top += page;
		else if (is(data, "pageUp")) this.top -= page;
		else if (is(data, "G", "shift+g", "end")) this.top = Number.MAX_SAFE_INTEGER;
		else if (is(data, "g", "home")) this.top = 0;
	}
	private fileKey(f: File, data: string) {
		if (is(data, "b", "left")) this.openFile(null);
		else if (is(data, "d")) f.mode !== "doc" && this.openFile({ ...f, mode: "doc" });
		else if (is(data, "f")) f.mode !== "diff" && this.openFile({ ...f, mode: "diff" });
		else this.scrollKey(data);
	}
	private listKey(data: string) {
		const rows = this.folds;
		const at = rows.findIndex((r) => r.key === this.sel);
		const go = (i: number) => {
			this.sel = rows[Math.max(0, Math.min(rows.length - 1, i))]?.key ?? null;
			this.follow = true;
		};
		if (is(data, "down", "j")) return go(at + 1);
		if (is(data, "up", "k")) return go(at - 1);
		if (is(data, "pageDown", "space", " ")) return go(at + 10);
		if (is(data, "pageUp")) return go(at - 10);
		if (is(data, "G", "shift+g", "end")) return go(rows.length - 1);
		if (is(data, "g", "home")) return go(0);
		const row = rows[at];
		if (!row?.press) return;
		const shut = row.spans[0]?.s.startsWith("▶");
		if (is(data, "enter", "return") || ("fold" in row.press && ((is(data, "right") && shut) || (is(data, "left") && !shut)))) this.act(row);
	}
	private act(row: Row) {
		if (!row.press) return;
		if ("open" in row.press) return this.openFile(row.press.open);
		const id = row.press.fold;
		const { flip } = this.kept;
		this.kept.flip = flip.includes(id) ? flip.filter((x) => x !== id) : [...flip.slice(-200), id];
	}
	private boxKey(data: string) {
		const all = this.all();
		const { n, tall } = this.grid;
		const go = (i: number) => {
			this.pick = Math.max(0, Math.min(all.length - 1, i));
			this.follow = true;
		};
		if (is(data, "shift+down")) return this.scrollBox(all[this.pick], 1);
		if (is(data, "shift+up")) return this.scrollBox(all[this.pick], -1);
		if (is(data, "pageDown", "space", " ")) return this.scrollBox(all[this.pick], tall - 6);
		if (is(data, "pageUp")) return this.scrollBox(all[this.pick], 6 - tall);
		if (is(data, "right", "l")) return go(this.pick + 1);
		if (is(data, "left", "h")) return go(this.pick - 1);
		if (is(data, "down", "j")) return go(this.pick + n);
		if (is(data, "up", "k")) return go(this.pick - n);
		if (is(data, "enter", "return") && all[this.pick]) this.show(all[this.pick].id);
	}

	// ---- mouse (pi's fullscreen mode). A drag stays pi's, so text here can be selected.
	handleMouse(e: TuiMouseEvent) {
		if (e.type === "wheel") {
			const by = Math.sign(e.wheelDelta ?? 0) * Math.max(1, Math.min(WHEEL, Math.abs(e.wheelDelta ?? 0)));
			const box = this.inBoxes ? this.boxAt(e.x - 2, e.y - 1) : undefined;
			if (box) this.scrollBox(box.box, by);
			else if (!this.inBoxes) this.top += by;
			this.anchor = this.lines[Math.max(0, this.top)]?.row?.key ?? this.anchor;
			this.follow = false;
			this.changed();
			return { handled: true };
		}
		if (e.type !== "click" || e.button !== "left") return undefined;
		if (this.inBoxes) {
			const hit = this.boxAt(e.x - 2, e.y - 1);
			if (hit?.name) this.show(hit.box.id);
			else if (hit) this.pick = this.all().findIndex((b) => b.id === hit.box.id);
		} else {
			const row = this.lines[this.top + e.y - 1]?.row;
			if (e.y > 0 && e.y <= this.room && row?.press && !this.help && !this.file) {
				this.sel = row.key;
				this.act(row);
			}
		}
		this.changed();
		return { focus: true };
	}

	// ---- boxes
	private all(): Box[] {
		return boxes(this.ix, Date.now(), this.grid.bw - 4) as Box[];
	}
	private scrollBox(b: Box | undefined, by: number) {
		if (b) this.scrolled[b.id] = Math.max(0, Math.min(this.win(b).max, (this.scrolled[b.id] ?? 0) + by));
	}
	private win(b: Box) {
		return boxWindow(b, this.grid.tall - 2, this.scrolled[b.id] ?? 0, this.grid.bw - 4) as { rows: Row[]; max: number };
	}
	private boxAt(x: number, y: number) {
		const { tall, bw, shown } = this.grid;
		const box = shown[Math.floor(y / tall)]?.[Math.floor(x / bw)];
		return box && y >= 0 && x >= 0 ? { box, name: y % tall === 1 } : undefined;
	}
	private boxLines(width: number): string[] {
		const n = boxCols(width);
		this.grid.n = n;
		this.grid.bw = Math.floor(width / n);
		const all = this.all();
		if (!all.length) return [this.theme.fg("dim", this.ix.error ?? (this.ix.sig ? "No live sessions." : "Loading…"))];
		this.pick = Math.min(this.pick, all.length - 1);
		const lines: Box[][] = [];
		for (let i = 0; i < all.length; i += n) lines.push(all.slice(i, i + n));
		// One height for every box: half the room, or all of it for one line of boxes or a small screen.
		const half = Math.floor(this.room / 2);
		this.grid.tall = lines.length <= 1 || half < 10 ? this.room : half;
		const fit = Math.max(1, Math.floor(this.room / this.grid.tall));
		const at = Math.floor(this.pick / n);
		if (this.follow) this.top = Math.max(at - fit + 1, Math.min(this.top, at));
		this.top = Math.max(0, Math.min(this.top, lines.length - fit));
		this.grid.shown = lines.slice(this.top, this.top + fit);
		return this.grid.shown.flatMap((line) => {
			const drawn = line.map((b) => this.box(b, all[this.pick]?.id === b.id && this.focused));
			return Array.from({ length: this.grid.tall }, (_, i) => drawn.map((d) => d[i]).join(""));
		});
	}
	private box(b: Box, on: boolean): string[] {
		const { bw, tall } = this.grid;
		const edge = (s: string) => (on || b.wait ? tint(b.color, on ? `\x1b[1m${s}\x1b[22m` : s) : this.theme.fg("borderMuted", s));
		const [a, h, c, v, d, e] = on ? ["┏", "━", "┓", "┃", "┗", "┛"] : ["╭", "─", "╮", "│", "╰", "╯"];
		const inner = this.win(b).rows.flatMap((r) => (r.spans.length ? paintRow(this.theme, r, bw - 4) : [""]));
		return [
			edge(a + h.repeat(bw - 2) + c),
			...Array.from({ length: tall - 2 }, (_, i) => `${edge(v)} ${truncateToWidth(inner[i] ?? "", bw - 4, "…", true)} ${edge(v)}`),
			edge(d + h.repeat(bw - 2) + e),
		];
	}

	// ---- draw
	render(width: number): string[] {
		try {
			return this.draw(width);
		} catch (err) {
			// A throw in a render ends pi.
			return [this.theme.fg("error", truncateToWidth(`peers: the view failed (${String((err as Error)?.message ?? err)}). q closes it.`, width, "…"))];
		}
	}
	private draw(width: number): string[] {
		const { theme } = this;
		const inner = width - 4;
		const border = (s: string) => theme.fg(this.focused ? "border" : "borderMuted", s);
		const line = (s: string) => `${border("│")} ${truncateToWidth(s, inner, "…", true)} ${border("│")}`;
		let body: string[];
		let place = "";
		if (this.inBoxes) body = this.boxLines(inner);
		else {
			this.build(inner);
			if (this.follow && !this.file) {
				const first = this.lines.findIndex((l) => l.row?.key === this.sel);
				const last = this.lines.findLastIndex((l) => l.row?.key === this.sel);
				if (first >= 0 && this.lift) this.top = first;
				else if (first >= 0) this.top = Math.max(last - this.room + 1, Math.min(this.top, first <= 1 ? 0 : first));
			}
			else if (!this.file && !this.help) {
				const at = this.lines.findIndex((l) => l.row?.key === this.anchor);
				if (at >= 0 && this.lines[this.top]?.row?.key !== this.anchor) this.top = at;
			}
			if (this.ix.sig) this.lift = false;
			const end = Math.max(0, this.lines.length - this.room);
			this.top = Math.max(0, Math.min(this.top, end));
			if (!this.file && !this.help) this.anchor = this.lines[this.top]?.row?.key ?? "";
			body = this.lines.slice(this.top, this.top + this.room).map((l) => l.s);
			if (end) place = `${Math.round((100 * this.top) / end)}%`;
		}
		while (body.length < this.room) body.push("");
		const head = this.file && !this.help ? (fileHead(this.ix, this.file).spans as Row["spans"]).map((x) => paint(theme, x)).join("") : theme.fg("text", this.help ? "keys" : "peers");
		const title = truncateToWidth(head, Math.max(0, width - 6), "…");
		const rule = "─".repeat(Math.max(0, width - 5 - visibleWidth(title)));
		return [`${border("╭─ ")}${title}${border(` ${rule}╮`)}`, ...body.map(line), line(theme.fg("dim", this.hint(place))), border(`╰${"─".repeat(width - 2)}╯`)];
	}
	private hint(place: string) {
		if (!this.focused) return "a click comes back · /peers-view closes";
		const keys = this.help
			? ["esc back"]
			: this.file
				? [this.file.mode === "doc" ? "f diff" : "d document", "↑↓ scroll", "esc back"]
				: this.kept.view === "boxes"
					? ["v list", "←→↑↓ pick", "enter opens", "esc close"]
					: ["v boxes", "↑↓ move", "enter opens", "esc close"];
		return [...keys, ...(this.atSide ? ["tab chat"] : []), ...(this.help ? [] : ["? keys"]), ...(place ? [place] : [])].join(" · ");
	}
	invalidate() {
		this.built = "";
	}
	dispose() {
		clearInterval(this.clock);
		clearTimeout(this.soon);
		this.unfollow();
	}
}

/** In fullscreen pi, puts the chat in a left column while the view is at the side. Returns the undo. */
const makeRoom = (tui: TUI, pane: Pane): (() => void) => {
	const roots = () => (tui as unknown as { getMountedRoots?(): Component[] }).getMountedRoots?.() ?? [];
	const [root] = roots();
	if (!isViewportTUI(tui) || !root || !(LAYOUT in root)) return () => {};
	// One blank line as wide as the view sets the column's width.
	const column: Component = { render: () => [" ".repeat(pane.width)], invalidate() {} };
	const split = new HStack([
		{ component: root, basis: 0, grow: 1 },
		{ component: column, shrink: 0, visible: () => pane.atSide },
	]);
	tui.setLayoutRoot(split);
	return () => {
		if (roots()[0] === split) tui.setLayoutRoot(root);
	};
};

export interface OpenPane {
	/** Takes the keys; at: a session's id, to show it in the list. */
	focus(at?: string): void;
	close(): void;
	/** Reads again for the words now in `kept.only`. */
	filter(): void;
}
export const openPane = (ui: ExtensionUIContext, kept: Kept, size: Size, feed: Feed, closed: () => void, at?: string): OpenPane => {
	let handle: OverlayHandle | undefined;
	let pane!: Pane;
	let close = () => {};
	// Getters: pi reads the place on every frame, so a resize or `w` moves the view.
	const place = {
		anchor: "top-right" as const,
		get width() {
			return pane.width;
		},
		get maxHeight() {
			return pane.height;
		},
	};
	ui.custom<void>(
		(tui, theme, _keys, done) => {
			close = () => done();
			pane = new Pane(tui, theme, kept, size, feed, close);
			pane.leave = () => handle?.unfocus();
			if (at) pane.show(at);
			const giveBack = makeRoom(tui, pane);
			const dispose = pane.dispose.bind(pane);
			pane.dispose = () => {
				dispose();
				giveBack();
				closed();
			};
			return pane;
		},
		{ overlay: true, overlayOptions: () => place, onHandle: (h) => (handle = h) },
	).catch((e) => ui.notify(`peers: ${(e as Error)?.message ?? e}`, "error"));
	return {
		focus: (id) => {
			if (id) pane.show(id);
			handle?.focus();
		},
		close: () => close(),
		filter: () => pane.filter(),
	};
};
