---
title: "Messages: a file in the receiver's box, delivered by its own mod"
status: current
date: 2026-12-22
area: Tasks
replaces: []
replaced_by: []
covers: [lib/mail.mjs, lib/mail-files.mjs, pi/duties.ts]
verified: 4e5801a
sources: [WA-1868, commit 05e36c9]
---
## Problem

One session tells one other session something, by name, across Claude Code and pi. Claude Code's SendMessage reaches Claude Code sessions only: under pi it finds the hidden Claude Code child, and pi never shows the message.

## Options

- A. A file per message in the receiver's box; the receiver's mod or extension looks every 2 s and delivers it. (picked)
- B. Write to Claude Code's inbox socket. Its message format is not documented, and pi has no such socket.
- C. `pi-intercom`: pi to pi only. `@ctliz/pi-intercom`: both, but AGPL, few users, and a second broker beside peers.

## Choice

`peers send` writes `~/.claude/peers-mail/<session>/new/<id>.json` (whole, then renamed). Only the receiver moves it to `told/`, once its model has it (a busy Claude Code session: when the model answers the request that holds the tool result). A crash between the two may tell it twice, never lose it.

- Busy: with the next tool result (Claude Code) or before the next request (pi). Idle: it starts a turn.
- After Escape nothing starts a turn. The message waits for the person's next prompt.
- The text names the sender and says it is not the user.
- A stop for endless exchanges: 20 messages from one session to another in 10 minutes.
- `crossSessionInbound` `refuse` or `hold` in Claude Code stops delivery. Its default hold between sessions of different permission modes does not apply.
- In Claude Code, the prompt rule on `peers send` goes only to sessions that start with this version: a changed prompt costs an open session its whole cache.

## When to switch

pi gets a session inbox of its own, or messages must reach another machine.
