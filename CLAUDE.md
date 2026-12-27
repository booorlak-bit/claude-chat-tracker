# Chat Tracker

A local page that shows every Claude Code chat of the Claude desktop app: state, plan progress, which chat started which, and what waits for the person. Its Projects view puts the person's Notion projects beside the chats that work on them. Its Report view shows what every chat got done, day by day.

Read before you change anything:

- `docs/HOW-IT-WORKS.md`: the parts, the data, the rules of the page, known issues.
- `docs/SETUP.md`: how it is installed and run.
- `docs/LINK.md`: the phone link, a read-only live copy of the board on claude.ai. When the person asks for it, follow **For Claude** there.
- `docs/MOVE.md`: how to take it to another account or Mac.

## Rules

- **Look:** use Collider UI parts (`src/parts`) and the `--kit-*` values only. No new colors, shadows or curves.
- **Words:** every word on the page is in `src/words.ts`, in English and Russian. Change both.
- **Data shape:** `src/types.ts` and `bridge/chat-tracker/types/index.d.ts` describe the same data. Change both.
- **Privacy:** `.data/` holds real chats and Notion projects. Never commit, deploy, print or quote it. The only place they may go is the person's own private artifact, through `hooks/cloud.ts`, which masks keys first. Sample chats for the demo go in `src/demo.ts` and are made up.
- **Notion:** the Tracker only reads it. Never add a call that writes there, and never put a person's database link in the code: it lives in `.data/sources.json`.
- **Pictures:** `shots.mjs` opens links from chats by itself. Keep `mayOpen` in `hooks/previews.ts` strict: a link that may do something when opened, or that carries a key, is never opened.
- **Real chats:** don't archive or delete the person's chats to test a button.

## This folder may be the Tracker chat

The mod runs inside a chat opened in this folder, and it keeps the board live. If you are that chat, stay open: archiving it stops the board. `/tracker` prints the board's address.

## Commands

```bash
npm run dev:demo      # the page with sample chats, http://localhost:3485
npm run typecheck
npm run build         # what http://localhost:3484 serves
npm run build:cloud   # the page for the phone, into dist-cloud/
npm test              # history.mjs and shots.mjs; one test opens a Chromium
claude plugin validate .
claude plugin test bridge/chat-tracker
```

After a change to the mod, ask the person to type `/reload-plugins` in the Tracker chat. You cannot do it for them.
