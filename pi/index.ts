// peers for pi: this pi session is a peer. Its bash, edit, write and read calls take the hook agents' path
// (lib/hook.mjs `handle`, adapter lib/agents/pi.mjs), in process. Load: pi settings.json "extensions".
// Subagents (tintinweb/pi-subagents) load extensions too and run in this process: the first session owns the
// peer id, and a subagent's edits count as its owner's, as in Claude Code.
import "./fresh.ts";
import { homedir } from "node:os";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import { RULES } from "../lib/core.mjs";
import { handle } from "../lib/hook.mjs";
import { configSync } from "../lib/io.mjs";
import { fromText, previewText, SEND_RULE } from "../lib/mail.mjs";
import { terms } from "../lib/rows.mjs";
import { band } from "./band.ts";
import { duties, MAIL_TYPE } from "./duties.ts";
import { type Kept, type OpenPane, openPane, type Size } from "./pane.ts";
import { Feed } from "./server.ts";

const TOOLS = new Set(["bash", "edit", "write", "read"]);
const SIZE: Size = { sideFrom: 130, sideWidth: 50 }; // "piView" in ~/.claude/peers/config.json changes it
const g = globalThis as { __peersPiOwner?: string };

type Part = { type: string; id?: string; text?: string };
type Entry = { type?: string; message?: { role?: string; content?: unknown } };

// The edit's title: the last text the model wrote before this call, back to the user's message.
// The model's one line before a group of edits often sits in an earlier message, ahead of a read.
const said = (ctx: ExtensionContext, callId: string) => {
	const branch = ctx.sessionManager.getBranch() as Entry[];
	for (let i = branch.length - 1; i >= 0; i--) {
		const m = branch[i]?.type === "message" ? branch[i].message : undefined;
		if (m?.role === "user") return "";
		if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
		let text = "";
		for (const p of m.content as Part[]) {
			if (p.type === "toolCall" && p.id === callId) break;
			if (p.type === "text" && p.text?.trim()) text = p.text;
		}
		if (text) return text;
	}
	return "";
};

export default function peers(pi: ExtensionAPI) {
	const home = homedir();
	let id = "";
	let owner = false;
	let warned = false;
	const mem = { seen: new Map(), told: new Map(), notes: new Map() };
	const feed = new Feed();
	const work = duties(pi, home, () => (owner && id ? `pi_${id}` : ""));

	// The big view. Not awaited: at the side, the chat keeps taking input.
	const kept: Kept = { flip: [], view: "list", full: false, only: [] };
	let ui: ExtensionContext["ui"] | undefined;
	let pane: OpenPane | undefined;
	const view = (at?: string) => {
		if (pane) pane.focus(at);
		else if (ui) pane = openPane(ui, kept, { ...SIZE, ...(configSync(home) as { piView?: Partial<Size> }).piView }, feed, () => (pane = undefined), at);
	};
	pi.registerCommand("peers-view", {
		description: "Open or close the live view of every session's edits. Words show only the repos they match",
		handler: async (args, ctx) => {
			if (ctx.mode !== "tui") return ctx.ui.notify("/peers-view needs the terminal UI.", "warning");
			const words = args.trim().split(/\s+/).filter(Boolean);
			if (pane && !words.length) return pane.close();
			kept.only = terms(words, ctx.cwd, home);
			pane?.filter();
			view();
		},
	});
	const row = band(pi, feed, view);
	// A message from another session: who sent it and how it starts; expanded, the whole text.
	pi.registerMessageRenderer(MAIL_TYPE, (message, { expanded, outputPad }, theme) => {
		const list = (message.details as { messages?: { name: string | null; by: string; text: string }[] } | undefined)?.messages;
		if (!list?.length) return undefined;
		const clean = (s: string) => s.replace(/\t/g, "  ").replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "");
		const box = new Box(outputPad, 0, (t) => theme.bg("customMessageBg", t));
		for (const m of list) {
			const head = `Message from ${fromText(m)}`;
			const rest = expanded ? `\n${m.text}` : previewText(m, 300).slice(head.length);
			box.addChild(new Text(theme.fg("customMessageLabel", `\x1b[1m${clean(head)}\x1b[22m`) + clean(rest), 0, 0));
		}
		return box;
	});
	const send = async (ctx: ExtensionContext | undefined, e: Record<string, unknown>) => {
		try {
			return (await handle("pi", { session_id: owner ? id : (g.__peersPiOwner ?? id), session_name: owner ? pi.getSessionName() : undefined, ...e }, { home, pid: process.pid, mem })) as { out: { block?: boolean; reason?: string; context?: string }; whole?: unknown[]; since?: number };
		} catch (err) {
			// peers never stops a tool: say it once, then run without it.
			if (!warned && ctx?.hasUI) ctx.ui.notify(`peers: ${String((err as Error)?.message ?? err).slice(0, 200)}`, "warning");
			warned = true;
			return { out: {} };
		}
	};

	pi.on("session_start", async (_e, ctx) => {
		id = ctx.sessionManager.getSessionId();
		// Any extension may listen: this session's shell commands report the files they change (pi-harness /rewind does).
		pi.events.emit("file-changes:on", { session: id });
		owner = !g.__peersPiOwner || g.__peersPiOwner === id;
		if (!owner) return;
		g.__peersPiOwner = id;
		// `peers` in pi's shell: the CLI reads PEERS_SESSION first (bash gets process.env).
		process.env.PEERS_SESSION = `pi_${id}`;
		await send(ctx, { hook_event_name: "start", cwd: ctx.cwd });
		work.start(ctx);
		if (!ctx.hasUI) return;
		ui = ctx.ui;
		row.show(ctx, `pi_${id}`);
		feed.start();
	});
	// /name: the other sessions show the new one.
	pi.on("session_info_changed", async (_e, ctx) => {
		if (owner) await send(ctx, { hook_event_name: "start", cwd: ctx.cwd });
	});

	// A reload keeps the session; /new, /resume, /fork and quit end it.
	pi.on("session_shutdown", async (e) => {
		if (owner) {
			pane?.close();
			ui = undefined;
			row.hide();
			feed.stop();
			work.stop();
		}
		if (!owner || e.reason === "reload") return;
		await send(undefined, { hook_event_name: "end" });
		g.__peersPiOwner = undefined;
		delete process.env.PEERS_SESSION;
	});

	// One fixed section: a prompt that changes each turn costs the bridge a full uncached import.
	pi.on("before_agent_start", async (e) => {
		e.systemPromptOptions.sections ??= {};
		e.systemPromptOptions.sections.peers = `${RULES} ${SEND_RULE}`;
	});

	pi.on("tool_call", async (e, ctx) => {
		if (!TOOLS.has(e.toolName)) return;
		const r = await send(ctx, { hook_event_name: "pre", cwd: ctx.cwd, tool_use_id: e.toolCallId, tool_name: e.toolName, tool_input: e.input, title: said(ctx, e.toolCallId) });
		if (r.out.block) return { block: true, reason: r.out.reason };
	});

	pi.on("tool_result", async (e, ctx) => {
		if (!TOOLS.has(e.toolName)) return;
		const r = await send(ctx, { hook_event_name: "post", cwd: ctx.cwd, tool_use_id: e.toolCallId, tool_name: e.toolName, tool_input: e.input, is_error: e.isError });
		if (r.whole) pi.events.emit("file-changes", { session: id, callId: e.parentToolCallId ?? e.toolCallId, part: e.toolCallId, since: r.since, files: r.whole });
		if (r.out.context) return { content: [...e.content, { type: "text" as const, text: r.out.context }] };
	});
}
