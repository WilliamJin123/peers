// Import this first. pi's /reload loads each .ts again, but Node keeps every .mjs it once imported, so a reload after
// an update would run new pi/*.ts on old lib/*.mjs. This puts the newest change time of lib/ on each lib URL:
// changed code loads again, unchanged code stays shared (subagents load extensions too).
import { readdirSync, statSync } from "node:fs";
import * as mod from "node:module";
import { fileURLToPath } from "node:url";

const LIB = new URL("../lib/", import.meta.url).href;
type Resolve = (s: string, c: unknown) => { url: string };
type Hooks = { registerHooks?: (h: { resolve: (s: string, c: unknown, next: Resolve) => { url: string } }) => { deregister(): void } };

const newest = (dir: string): number =>
	Math.max(0, ...readdirSync(dir, { withFileTypes: true }).map((d) => (d.isDirectory() ? (d.name === "vendor" ? 0 : newest(`${dir}/${d.name}`)) : d.name.endsWith(".mjs") ? statSync(`${dir}/${d.name}`).mtimeMs : 0)));

const g = globalThis as { __peersFresh?: { deregister(): void } };
g.__peersFresh?.deregister();
g.__peersFresh = undefined;
try {
	const v = newest(fileURLToPath(LIB));
	// No registerHooks (Node before 22.15, Bun): lib changes then need a restart of pi.
	g.__peersFresh = (mod as unknown as Hooks).registerHooks?.({
		resolve: (s, c, next) => {
			const r = next(s, c);
			return r.url.startsWith(LIB) && !r.url.includes("?") ? { ...r, url: `${r.url}?v=${v}` } : r;
		},
	});
} catch {}
