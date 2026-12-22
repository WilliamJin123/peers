// lib/rows.mjs spans as terminal text.
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

export type Span = { s: string; color?: string; bg?: string; bold?: boolean; dim?: boolean; strike?: boolean; under?: boolean; hit?: boolean; open?: string };
export type Press = { fold: string } | { open: { root: string; rel: string; mode: "doc" | "diff" } };
export type Row = { key: string; spans: Span[]; press?: Press; indent?: number; fill?: string };

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(";");
export const tint = (hex: string, s: string) => `\x1b[38;2;${rgb(hex)}m${s}\x1b[39m`;

/** A file's own control characters never reach the terminal. */
const clean = (s: string) => s.replace(/\t/g, "  ").replace(/[\x00-\x1f\x7f-\x9f]/g, "");

export const paint = (theme: Theme, x: Span, lit = false) => {
	let s = clean(x.s);
	if (x.color) s = tint(x.color, s);
	else if (x.dim) s = theme.fg("dim", s);
	if (x.bold) s = `\x1b[1m${s}\x1b[22m`;
	if (x.under) s = `\x1b[4m${s}\x1b[24m`;
	if (x.strike) s = `\x1b[9m${s}\x1b[29m`;
	if (lit) s = `\x1b[7m${s}\x1b[27m`;
	else if (x.bg) s = `\x1b[48;2;${rgb(x.bg)}m${s}\x1b[49m`;
	return s;
};

/** A row as lines of at most `width` cells; a wrapped line keeps the indent. on: the ring, on its name spans alone. */
export const paintRow = (theme: Theme, row: Row, width: number, on = false): string[] => {
	const pad = " ".repeat(Math.min(row.indent ?? 0, Math.max(0, width - 8)));
	const room = Math.max(1, width - pad.length);
	const named = row.spans.some((x) => x.hit);
	const text = row.spans.map((x) => paint(theme, x, on && (!named || x.hit))).join("");
	return wrapTextWithAnsi(text, room).map((l) => {
		const fill = row.fill ? paint(theme, { s: " ".repeat(Math.max(0, room - visibleWidth(l))), bg: row.fill }) : "";
		return pad + l + fill;
	});
};
