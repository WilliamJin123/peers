// peers for pi: this pi session is a peer. Its bash, edit and write calls take the hook agents' path
// (lib/hook.mjs `handle`, adapter lib/agents/pi.mjs), in process. Load: pi settings.json "extensions".
// Subagents (tintinweb/pi-subagents) load extensions too and run in this process: the first session owns the
// peer id, and a subagent's edits count as its owner's, as in Claude Code.
import "./fresh.ts";
import { homedir } from "node:os";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { RULES } from "../lib/core.mjs";
import { handle } from "../lib/hook.mjs";
import { band } from "./band.ts";

const TOOLS = new Set(["bash", "edit", "write"]);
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
	const row = band(pi);
	const send = async (ctx: ExtensionContext | undefined, e: Record<string, unknown>) => {
		try {
			return (await handle("pi", { session_id: owner ? id : (g.__peersPiOwner ?? id), session_name: owner ? pi.getSessionName() : undefined, ...e }, { home, pid: process.pid })) as { out: { block?: boolean; reason?: string; context?: string } };
		} catch (err) {
			// peers never stops a tool: say it once, then run without it.
			if (!warned && ctx?.hasUI) ctx.ui.notify(`peers: ${String((err as Error)?.message ?? err).slice(0, 200)}`, "warning");
			warned = true;
			return { out: {} };
		}
	};

	pi.on("session_start", async (_e, ctx) => {
		id = ctx.sessionManager.getSessionId();
		owner = !g.__peersPiOwner || g.__peersPiOwner === id;
		if (!owner) return;
		g.__peersPiOwner = id;
		// `peers` in pi's shell: the CLI reads PEERS_SESSION first (bash gets process.env).
		process.env.PEERS_SESSION = `pi_${id}`;
		await send(ctx, { hook_event_name: "start", cwd: ctx.cwd });
		if (ctx.hasUI) row.show(ctx, `pi_${id}`);
	});
	// /name: the other sessions show the new one.
	pi.on("session_info_changed", async (_e, ctx) => {
		if (owner) await send(ctx, { hook_event_name: "start", cwd: ctx.cwd });
	});

	// A reload keeps the session; /new, /resume, /fork and quit end it.
	pi.on("session_shutdown", async (e) => {
		if (owner) row.hide();
		if (!owner || e.reason === "reload") return;
		await send(undefined, { hook_event_name: "end" });
		g.__peersPiOwner = undefined;
		delete process.env.PEERS_SESSION;
	});

	// One fixed section: a prompt that changes each turn costs the bridge a full uncached import.
	pi.on("before_agent_start", async (e) => {
		e.systemPromptOptions.sections ??= {};
		e.systemPromptOptions.sections.peers = RULES;
	});

	pi.on("tool_call", async (e, ctx) => {
		if (!TOOLS.has(e.toolName)) return;
		const r = await send(ctx, { hook_event_name: "pre", cwd: ctx.cwd, tool_use_id: e.toolCallId, tool_name: e.toolName, tool_input: e.input, title: said(ctx, e.toolCallId) });
		if (r.out.block) return { block: true, reason: r.out.reason };
	});

	pi.on("tool_result", async (e, ctx) => {
		if (!TOOLS.has(e.toolName)) return;
		const r = await send(ctx, { hook_event_name: "post", cwd: ctx.cwd, tool_use_id: e.toolCallId, tool_name: e.toolName, tool_input: e.input });
		if (r.out.context) return { content: [...e.content, { type: "text" as const, text: r.out.context }] };
	});
}
