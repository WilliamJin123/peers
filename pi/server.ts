// The `peers view` server, for the band and the view: one event stream, and JSON reads.
import { spawn } from "node:child_process";
import { type ClientRequest, get } from "node:http";
import { fileURLToPath } from "node:url";

export const PORT = Number(process.env.PEERS_VIEW_PORT) || 6421;
export const CLI = fileURLToPath(new URL("../bin/peers.mjs", import.meta.url));
const RETRY_MS = 10_000;

/** undefined: unchanged (204); null: not found. Rejects with no server. */
export const getJson = (path: string) =>
	new Promise<any>((ok, no) => {
		const req = get({ host: "127.0.0.1", port: PORT, path, agent: false }, (res) => {
			let b = "";
			res.setEncoding("utf8");
			res.on("data", (d) => (b += d));
			res.on("error", no);
			res.on("end", () => {
				try {
					ok(res.statusCode === 204 ? undefined : res.statusCode === 200 ? JSON.parse(b) : null);
				} catch (e) {
					no(e);
				}
			});
		});
		req.on("error", no);
		req.setTimeout(5_000, () => req.destroy(new Error("timeout")));
	});

/** Starts the server when none answers, and replaces one older than this code. */
export const startServer = () => spawn("node", [CLI, "view", "--no-open"], { stdio: "ignore", detached: true, windowsHide: true }).on("error", () => {}).unref();

export const later = (fn: () => void, ms: number) => {
	const t = setTimeout(fn, ms);
	t.unref();
	return t;
};

export interface Listener {
	/** Something changed: read again. */
	changed(): void;
	/** The server is gone; the stream looks for it every 10 s. */
	down(): void;
}
/** /events?sig=1 sends one line per change. */
export class Feed {
	private readonly listeners = new Set<Listener>();
	private stream?: ClientRequest;
	private retry?: NodeJS.Timeout;
	private on = false;

	start() {
		if (this.on) return;
		this.on = true;
		this.listen();
	}
	stop() {
		this.on = false;
		clearTimeout(this.retry);
		this.stream?.destroy();
		this.stream = undefined;
	}
	add(l: Listener) {
		this.listeners.add(l);
		return () => void this.listeners.delete(l);
	}
	private listen() {
		let over = false;
		const again = () => {
			if (over || !this.on) return;
			over = true;
			for (const l of this.listeners) l.down();
			this.retry = later(() => this.listen(), RETRY_MS);
		};
		const req = get({ host: "127.0.0.1", port: PORT, path: "/events?sig=1", agent: false }, (res) => {
			res.on("data", () => {
				for (const l of this.listeners) l.changed();
			});
			res.on("end", again);
			res.on("error", again);
		});
		req.on("socket", (s) => s.unref());
		req.on("error", again);
		this.stream = req;
	}
}
