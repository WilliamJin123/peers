// What a session owes the others while it runs, as the Claude Code mod does (hooks/register.tsx): its state for the
// views, the notes and messages others left for it, its next task from the work queue, and the coord store's lease.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { setState } from "../lib/hook.mjs";
import { boxOf, MAIL_MS, mailText } from "../lib/mail.mjs";
import { mailbox } from "../lib/mail-files.mjs";
import { mayTake, promptOf } from "../lib/queue.mjs";
import { CLI } from "./server.ts";

export const MAIL_TYPE = "peers-message";
const NOTES_MS = 30_000;
const QUEUE_MS = 15_000;
const COORD_MS = 60_000; // the store's lease is at least 3 of these
const NOTICE_MS = 7 * 864e5;
const ASKS = /^ask|question/i; // a question tool: the turn waits on the person

const json = (path: string): any => {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return null;
	}
};

/** id: this session's peers id, "" while it owns none (a subagent, or between two sessions). */
export const duties = (pi: ExtensionAPI, home: string, id: () => string) => {
	const claims = `${home}/.claude/peers-claims`;
	const cli = async (...args: string[]) => {
		const r = await pi.exec("node", [CLI, ...args], { timeout: 15_000, cwd: home });
		return JSON.parse(r.stdout.trim().split("\n").pop() || "null");
	};
	const state = (s: { status?: "busy" | "idle"; waitingFor?: string | null; mail?: true; cwd?: string }) => {
		try {
			if (id()) setState(home, process.pid, s);
		} catch {} // the views show less; the turn goes on
	};

	pi.on("agent_start", async () => state({ status: "busy", waitingFor: null }));
	pi.on("agent_settled", async () => state({ status: "idle", waitingFor: null }));
	pi.on("ui_prompt_start", async (e, ctx) => {
		// "custom" is also a panel the person opened (/peers-view, /btw).
		if (e.kind !== "custom" && !ctx.isIdle()) state({ waitingFor: e.title ?? "an answer" });
	});
	pi.on("ui_prompt_end", async (_e, ctx) => {
		if (!ctx.isIdle()) state({ waitingFor: null });
	});
	pi.on("tool_execution_start", async (e) => {
		if (ASKS.test(e.toolName)) state({ waitingFor: "a question" });
	});
	pi.on("tool_execution_end", async (e) => {
		if (ASKS.test(e.toolName)) state({ waitingFor: null });
	});

	// A co-holder closed its part of a task held here, or someone sent a `peers notice`: each is told once, as a
	// message of its own: in a tool's output the model reads it as that command's text. Two small files are read; the CLI
	// runs only when one of them holds something new.
	pi.on("tool_result", async () => void notes().catch(() => {}));
	let notesAt = 0;
	const notes = async () => {
		const now = Date.now();
		if (!id() || now - notesAt < NOTES_MS) return;
		notesAt = now;
		const path = `${home}/.claude/peers-run/told/${id()}.json`;
		const told: string[] = json(path) ?? [];
		const claim = json(`${claims}/${id()}.json`);
		const held = [claim?.ticket, ...(claim?.also ?? []).map((a: any) => a.ticket)].filter(Boolean);
		const fresh =
			(json(`${claims}/notices.json`) ?? []).some((n: any) => n.at > now - NOTICE_MS && !told.includes(`notice:${n.id}`)) ||
			held.some((t) => (json(`${claims}/closing/${encodeURIComponent(t)}.json`) ?? []).some((x: any) => x.session !== id() && !told.includes(`${t}:${x.session}:${x.at}`)));
		if (!fresh) return;
		const list = ((await cli("notes", "--json")) as { key: string; text: string }[]).filter((n) => !told.includes(n.key));
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, JSON.stringify([...told, ...list.map((n) => n.key)].slice(-200)));
		if (list.length) pi.sendMessage({ customType: "peers", content: list.map((n) => n.text).join("\n"), display: true }, { deliverAs: "steer" });
	};

	// Messages from other sessions (`peers send`): a busy session reads one after its current tool calls, an idle one
	// starts a turn. A message is told once it is in the transcript: one that Escape threw out of pi's queue goes again.
	const mail = mailbox(home);
	const sent = new Map<string, number>();
	let running = false; // a run of the model: without one, a pi that is not idle is compacting or summarizing
	const messages = async (ctx: ExtensionContext) => {
		if (!id() || !existsSync(boxOf(home, id()))) return;
		const unread = mail.unread(id());
		if (!unread.length) return;
		const branch = ctx.sessionManager.getBranch() as any[];
		const there = new Set(branch.filter((e) => e.type === "custom_message" && e.customType === MAIL_TYPE).flatMap((e) => e.details?.messages ?? []).map((m: any) => m.id));
		const told = unread.filter((m) => there.has(m.id)).map((m) => m.id);
		if (told.length) mail.tell(id(), told);
		const idle = ctx.isIdle();
		// /compact or a /tree summary: a send now starts a turn in the middle of it. Read from pi each time, not kept from
		// its events: a /tree summary that fails or is cancelled has none, and a kept hold would never end.
		if (!idle && !running) return;
		// The person pressed Escape: nothing starts a turn before they write again.
		if (idle && branch.findLast((e) => e.type === "message")?.message?.stopReason === "aborted") return;
		const due = unread.filter((m) => !there.has(m.id) && (!sent.has(m.id) || (idle && !ctx.hasPendingMessages() && Date.now() - sent.get(m.id)! > 10_000)));
		if (!due.length) return;
		for (const m of due) sent.set(m.id, Date.now());
		// In one: pi takes queued messages into a run one request at a time.
		pi.sendMessage({ customType: MAIL_TYPE, content: due.map(mailText).join("\n\n"), display: true, details: { messages: due } }, { deliverAs: "steer", triggerTurn: true });
	};

	// Held or thrown-out messages go in with the run's first request, in order.
	pi.on("agent_settled", async () => {
		running = false;
		sent.clear();
	});
	pi.on("agent_start", async (_e, ctx) => {
		running = true;
		void messages(ctx).catch(() => {});
	});

	// The work queue: idle, quiet, no task held, an empty box, and an item for this session. The CLI takes it under the lock
	// and checks the quiet time again.
	let busy = false;
	const deliver = async (ctx: ExtensionContext) => {
		if (busy || !id() || !ctx.isIdle() || ctx.hasPendingMessages()) return;
		const claim = json(`${claims}/${id()}.json`);
		const untold = claim?.queued && !claim.queued.told;
		if (claim?.ticket && !untold) return;
		if (!untold) {
			const lanes = json(`${claims}/serve/${id()}.json`)?.lanes ?? null;
			if (!(json(`${claims}/queue.json`)?.items ?? []).some((i: any) => mayTake(i, pi.getSessionName() ?? null, lanes))) return;
		}
		if (ctx.ui.getEditorText().trim()) return;
		busy = true;
		try {
			const got = await cli("next", "--auto", "--json");
			if (!got?.id) return;
			// After a reload: a delivery whose prompt entered is only marked.
			const entered = got.again && ctx.sessionManager.getBranch().some((e) => JSON.stringify(e).includes(got.id));
			// The person began a turn meanwhile: the next round tells it.
			if (!entered && (!ctx.isIdle() || ctx.ui.getEditorText().trim())) return;
			if (!entered) pi.sendUserMessage(promptOf(got));
			await pi.exec("node", [CLI, "next", "--told", got.id], { timeout: 15_000, cwd: home });
		} finally {
			busy = false;
		}
	};

	let timers: NodeJS.Timeout[] = [];
	const every = (ms: number, fn: () => Promise<unknown>) => {
		const t = setInterval(() => void fn().catch(() => {}), ms);
		t.unref();
		timers.push(t);
	};
	return {
		start(ctx: ExtensionContext) {
			state({ status: ctx.isIdle() ? "idle" : "busy", waitingFor: null, mail: true, cwd: ctx.cwd });
			every(MAIL_MS, () => messages(ctx));
			every(QUEUE_MS, () => deliver(ctx));
			every(COORD_MS, async () => id() && json(`${home}/.claude/peers/config.json`)?.coord && pi.exec("node", [CLI, "coord", "kick"], { timeout: 15_000, cwd: home }));
		},
		stop() {
			for (const t of timers) clearInterval(t);
			timers = [];
		},
	};
};
