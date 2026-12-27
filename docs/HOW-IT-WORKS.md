# How the Tracker works

This document is for whoever continues the work, a person or a Claude chat. It covers how the parts fit together, the rules the page follows, how to change things, and what is still open. It describes the code as of December 27, 2026.

To install it, read [SETUP.md](SETUP.md). To see the board on your phone, read [LINK.md](LINK.md). To take it to another account or Mac, read [MOVE.md](MOVE.md).

## In short

The Claude desktop app runs many chats at once. The Tracker is one local page that shows all of them: what each chat is doing, how far its plan has got, which chat started which, and what waits for you. It can put the person's projects from Notion beside those chats. Its second view is a report: what every chat got done, day by day.

It has three parts:

| Part | Where | What it does |
| --- | --- | --- |
| The mod | `bridge/chat-tracker` | Runs inside one Claude chat. The only part that can talk to the app. |
| The server | `server.mjs` | A small Node server on this Mac. Hands the data to the page and queues what the page asks. |
| The page | `src/` | A React app. Draws the board and never talks to the app itself. |

They exchange files in `.data/`, not calls. That is why the page keeps showing the last known state when the mod stops.

The same page can also be a private claude.ai artifact, which its owner opens from any browser. The mod copies the board there. How that works is in [LINK.md](LINK.md).

## The path of the data

```
Claude app ──► mod ──► .data/snapshot.json ──► server.mjs ──► page
                ▲                                   │
                └──────── .data/actions/*.json ◄────┘
```

1. Every 5 seconds the mod asks the app for the list of chats, up to 100. The app leaves out the chat that asks, so the mod adds its own chat to the list.
2. For each chat it reads two files on this Mac: the app's own record of the chat, and the end of the chat's transcript. It skips a file that has not changed.
3. It writes everything to `.data/snapshot.json`: at once when something changed, otherwise at least every 10 seconds.
4. The page asks the server for the snapshot every 2 seconds.
5. When the snapshot is older than 45 seconds, the page says "Not updating".

### Where each thing on a card comes from

| On the page | Source |
| --- | --- |
| Title, state, group, PR, folder, last activity | The app's `list_sessions` tool |
| Which chat started which | `nestedUnder` from `list_sessions`, else `parentSessionId` |
| Steps and progress | The chat's `update_plan` calls in its transcript, replayed in order |
| Result and the question for you | The chat's last `wrap_up` call |
| Latest reply, your last message | The transcript |
| Status summary, last report, artifacts | The app's record of the chat |
| Pictures under the reply | The links and images in it, opened by `shots.mjs` |

The files the mod reads:

- App records: `~/Library/Application Support/Claude/claude-code-sessions/*/*/local_*.json`
- Transcripts: `~/.claude/projects/<folder>/<id>.jsonl`

Nobody promises that these formats stay the same. If an app update changes them, steps and replies disappear from the cards first, while titles and states still work. The code to look at is `parseDesk` and `parseTranscript` in `register.tsx`.

### English for every chat

A chat can be held in any language, and the board still reads in English. This is `hooks/english.ts`:

1. After each read of the chats, the mod looks for texts with Cyrillic in them: titles, plans, replies, results, questions, artifact titles. For another script, extend `FOREIGN`.
2. It asks a small Claude model (`MODEL`, Haiku) to translate them, in batches of about 4,000 characters. This uses the plan or key of the chat that runs the mod.
3. It keeps each translation in `.data/translations.json`, so a text is translated once. One that nobody needed for 30 days is dropped.
4. The snapshot carries both: a title has `enTitle`, a chat's detail has `en`. The original is never replaced.

The latest reply of a chat that is still working changes all the time, so it is translated once it has stood for 20 seconds. If the model fails, the text stays as the chat wrote it, and the mod tries again later.

On the page, `inEnglish` in `src/data.ts` puts the English in when the page's language is EN. **Show original** in the preview brings the chat's own words back. In RU the page shows what each chat wrote.

### The report

**Report**, at the top of the left column, shows what every chat got done on each day, ready to copy into a message. It is made in three steps:

1. **Collect** (`history.mjs`). Once a minute the mod runs this script with the list of chats, the archived ones too. It reads each transcript from where it stopped last time and writes the pieces of work it finds to `.data/history.json`. A piece of work is a turn's `wrap_up` recap, or its closing message if it had none.
2. **Sum up** (`hooks/report.ts`). A Claude model (`MODEL`, Sonnet) turns one chat's day into 1 to 4 lines and what was still open, in English and in Russian. It does this once per chat and day, and again when that day gained work. Today is summed up again every 15 minutes at most. The summaries are kept in `.data/summaries.json`.
3. **Put together.** The mod joins both with the translations into `.data/report.json`, which the page reads through `/api/report`.

What to know about it:

- It goes back as far as the transcripts on this Mac do, and keeps 60 days.
- The days are the Mac's local ones.
- A chat started as a copy of another holds the other's past too. That work is counted once, for the older chat.
- Work stays in the report after its chat is archived or deleted.
- Chats of another Claude account on the same Mac are left out, unless they were collected before you changed accounts. [MOVE.md](MOVE.md#another-claude-account) says how to start clean.
- The summaries are written by a model, so read a day before you send it. The right column has each update in the chat's own words, with its time.

**Copy report** copies the open day as plain text, in the page's language, with links to the artifacts and pull requests of that day. If a group is picked on the left, it copies only that group.

### Pictures of what a reply points at

Under the latest reply stand pictures of the Claude artifacts, sites and images it names, and small ones beside the chat's artifacts. This is `hooks/previews.ts` and `shots.mjs`:

1. **Find.** `refsOf` takes the links and image paths out of the reply, and the images the chat sent with it: 6 at most.
2. **Fetch.** An artifact's files come through the Claude connection of the chat that runs the mod, so a private artifact has a picture too. It has to be the person's own.
3. **Take.** The mod runs `shots.mjs`, which opens each thing in a Chromium without a window, 1280 by 800, and writes `.data/shots/<id>.jpg`. The browser's profile is empty and is deleted afterwards: it is signed in nowhere.
4. **Show.** `.data/shots/index.json` says which picture belongs to what. The snapshot carries the ids, and the page gets the files from `/api/shot/<id>`.

What to know about it:

- A new picture is taken when a new reply names the thing, and for an artifact or a file only if it changed.
- `mayOpen` decides which links are opened. Never: links with a key or a token, links that look like they do something (sign in, confirm, unsubscribe), addresses inside the network, and sites that show a stranger only a sign-in page, such as GitHub and Notion. Those stay plain links.
- What has no picture is not shown under the reply. `why` in `index.json` says what went wrong. After 3 tries the mod waits for the next reply.
- A deck shows its cover, and a canvas the part around its first board. Their own page works only on claude.ai, so `coverPage` in `shots.mjs` draws their content.
- An artifact is drawn without its database and connectors, so one that lives off them may look empty.
- It needs a Chromium: one that Playwright or Puppeteer installed, or Google Chrome, Edge or Brave in Applications. `TRACKER_BROWSER` names another. Without one, the page works as before, without pictures.

### Projects from Notion

**Projects** on the left is the sidebar group of that name until a Notion database is connected. Then it is the list of projects, with their chats.

1. **Connect.** The page posts the database's link to `/api/sources`, and the server keeps it in `.data/sources.json`. It takes links to Notion only, 5 at most.
2. **Read** (`hooks/notion.ts`). The mod reads the databases through the person's own Notion connector, every 5 minutes and when **Sync now** touches `.data/sync.json`. It uses three tools, and all of them only read: `notion-fetch` for the columns, `notion-query-data-sources` for the rows, `notion-get-users` for names.
3. **Match** (`hooks/projects.ts`). For each chat, the first that applies:
   - the project the person picked, kept in `placed` in `.data/prefs.json`;
   - the project whose pages the chat changed in Notion, at least 3 times and twice as often as any other project's. `history.mjs` counts those changes into `.data/pages.json`;
   - the project a Claude model (`MODEL`, Sonnet) picked by the chat's title, group, folder and last results. Its answers are kept in `.data/links.json`, and a chat is asked about again only if its title, its group or the list of projects changed.
4. **Show.** The mod writes `.data/projects.json`, and the page reads it through `/api/projects`.

What to know about it:

- No column name is fixed. `shapeOf` finds the status, owner, dates, summary and tasks by type and name, in English and Russian.
- A status falls into one of five stages: to do, going, stuck, done, dropped. Notion's own status groups decide, and the words tell apart what a group mixes, such as Paused in "In progress".
- Overdue means the due date has passed and the task is not over.
- If a read fails, the last good projects stay, and the page says what Notion answered.
- At most 100 projects of a database are read, the newest first.

### Buttons

Open, Split view, Archive and Delete go the other way:

1. The page posts `{kind, session}` to `/api/action`, and the server writes a file in `.data/actions/`.
2. The mod checks that folder every second. It moves the file to `.data/done/` first, so an action runs once even if two chats run the mod.
3. The mod calls the app's own tool and writes the answer to `.data/results/`.
4. The page asks for the answer every half second. It waits up to 30 seconds, or 3 minutes for Archive and Delete.

An action older than 90 seconds is dropped, so nothing runs late when the mod comes back. Delete also goes through the app's own approval card.

## Files

```
CLAUDE.md                      Rules for a Claude chat that works in this folder
README.md                      What it is, and where to read more
docs/                          Setup, moving, and this document
.claude-plugin/marketplace.json   Lets `claude plugin install` find the mod in this folder

bridge/chat-tracker/
  hooks/register.tsx           The mod: reads the chats, runs the buttons, keeps the server up
  hooks/cloud.ts               Copies the board to the phone's page
  hooks/english.ts             Translates the chats to English
  hooks/report.ts              Keeps the report: collects, sums up, writes
  hooks/notion.ts              Reads a projects database from Notion
  hooks/previews.ts            Finds what the replies point at, and has pictures taken
  hooks/projects.ts            Keeps the projects, and finds out which chat works on which
  hooks/places.ts              Finds the Tracker's folder, the home folder and Node
  hooks/shared.ts              What the parts of the mod share
  types/index.d.ts             The shape of the data it writes
  tests/                       Its tests

server.mjs                     The server, no dependencies
history.mjs                    Reads the transcripts for the report and the projects, no dependencies
shots.mjs                      Takes the pictures, no dependencies
tests/                         Tests of history.mjs and shots.mjs

src/
  App.tsx                      The page: topics, cards, tree, preview, dialogs
  app.css                      The page's layout
  data.ts                      Reading data, sending actions, and all the rules below
  Projects.tsx                 The Projects view
  projects-data.ts             Reading the projects, their order, progress and overdue tasks
  Report.tsx                   The Report view
  days.ts                      Reading the report, its order and its plain-text copy
  nav.tsx                      A row of the left column
  state-pill.tsx               A chat's state in a word
  types.ts                     The same data shape, for the page
  words.ts                     Every word on the page, in English and Russian
  previews.tsx                 The pictures under a reply and beside the artifacts
  prose.tsx                    Draws the chat's replies (bold, lists, links)
  demo.ts                      The made-up chats of the public demo
  demo-shots/                  The pictures in it
  cloud.ts                     Where the phone's page gets its data
  parts/                       Parts copied from Collider UI

.data/                         Your real chats and projects, ignored by git and Vercel
```

`src/types.ts` and `bridge/chat-tracker/types/index.d.ts` describe the same data. Change both together.

## The rules of the page

They are in `src/data.ts`, and those for projects in `src/projects-data.ts`.

**State of a chat** (`lookOf`). The first line that fits wins:

1. The app says it needs input: **Needs you**
2. The app says it failed: **Failed**
3. It is working: **Working**
4. It has a reply you have not read: **New reply**
5. Its last turn asked you something: **Needs you**
6. It wrapped up its work: **Done**
7. Otherwise: **Idle**

The topic **Needs you** on the left counts failed chats too.

**Order** (`treeOf`). Needs you, Failed, New reply, Working, Idle, Done; newest first within each.

**Tree** (`treeOf`):

- A chat stands under the chat it was started from, at any depth.
- A family stands where its most pressing member would. If a sub-chat needs you, its parent moves up with it.
- If the filter hides the parent, the chat hangs under the nearest ancestor that is visible. If there is none, the card says "from …".

**Tracked** (`isTracked`). Chats in the sidebar group named in `DEFAULT_GROUP` ("Projects"), plus chats you added, minus chats you removed. The choice is kept in `.data/prefs.json`.

**Projects** (`sortProjects`). Going, Stuck, To do, Done, Dropped; within each, the project with the most chats first. The left column leaves out what is done or dropped.

## Safety

- The server listens on 127.0.0.1 only. No other device can reach it.
- It answers only its own address and accepts changes only from its own page, so another site open in the browser cannot archive or delete your chats.
- `.data/` holds real chats. `.gitignore` and `.vercelignore` keep it out of GitHub and Vercel. Keep both lines.
- The phone's page is the one way real chats leave this Mac, and only if `.data/cloud.json` is there. Only its owner can open it, and keys and tokens are cut out first: [LINK.md](LINK.md).
- Links in replies are opened by themselves to take pictures, so `mayOpen` in `hooks/previews.ts` lets through only plain public pages and this Mac's own local servers.
- Notion is only read. The database's link stays in `.data/sources.json`, not in the code.
- Translation, the report and matching chats to projects send texts to Claude, under the same account the chats run on. No other service gets them.
- The public demo is a separate build with chats from `src/demo.ts`. Its buttons only say that it is a demo.

## The look

The page is built from [Collider UI](https://collider-ui.vercel.app), a design system for AI products. Its source is https://github.com/booorlak-bit/Collider, under the MIT license; its copyright lines are in `src/parts/COLLIDER-LICENSE`. Keep that file.

- Use Collider parts and the `--kit-*` values from `src/parts/kit/kit.css`. Don't invent colors, shadows or curves.
- `kit`, `plan`, `step-states` and `undo-window` are plain copies. Only `step-states.tsx` differs from its source: it exports `Mark`, which draws one step.
- To take a new part, copy its folder from `src/parts/` in Collider.
- The lines of the tree follow Collider's Parallel agents: 1.5px, `#484848`, a 9px corner.
- Page classes start with `tr-`. `tr-rail` is the left column, so don't reuse that name.

## Change something

| You want to | Go to |
| --- | --- |
| Change a word | `src/words.ts`, both languages |
| Change how chats are translated | `SYSTEM` and `MODEL` in `hooks/english.ts`, then delete `.data/translations.json` |
| Change how the report is written | `SYSTEM` and `MODEL` in `hooks/report.ts`, then delete `.data/summaries.json` |
| Change what counts as a piece of work | `history.mjs`, then delete `.data/history.state.json` |
| Change how chats are matched to projects | `SYSTEM`, `MODEL` and `SURE` in `hooks/projects.ts`, then delete `.data/links.json` |
| Change which Notion column means what | `shapeOf` and `STAGES` in `hooks/notion.ts` |
| Change which links get a picture | `mayOpen` in `hooks/previews.ts`, then delete `.data/shots` |
| Track another group by default | `DEFAULT_GROUP` in `src/data.ts` |
| Change what counts as "Needs you", or the order | `lookOf` and `RANK` in `src/data.ts` |
| Change the tree or its lines | `treeOf` in `src/data.ts`, `.tr-node` in `src/app.css` |
| Show a new fact about a chat | `register.tsx`, then both type files, then `App.tsx`, then `demo.ts` |
| Add a button | `KINDS` in `server.mjs`, `KINDS` and `perform` in `register.tsx`, `ActionKind` in the types, then `App.tsx` |
| Change the port | `PORT` in `server.mjs` and in `register.tsx`, and the proxy in `vite.config.ts` |

To see a change without real chats, run `npm run dev:demo` and open http://localhost:3485.

After a change:

```bash
npm run typecheck && npm run build
```

If you changed the mod, check it too:

```bash
claude plugin validate . && claude plugin test bridge/chat-tracker
```

If you changed `history.mjs`:

```bash
npm test
```

Then type `/reload-plugins` in the Tracker chat to load the new mod. A change to the page alone needs only the build and a page reload.

The page on the phone doesn't update by itself: see [LINK.md](LINK.md#update-the-page).

## Where the mod finds things

`hooks/places.ts` finds them as the Tracker chat starts, so nothing is set by hand:

- **The Tracker's folder** is the one the mod lies in. A copy of the mod alone looks in `~/chat-tracker`.
- **Node** is looked for at `/opt/homebrew/bin/node` and `/usr/local/bin/node`, then through the person's own shell, which knows nvm, fnm, Volta and others. It has to be 22 or newer.

If the folder, Node or the built page is missing, `/tracker` says so and what to do.

## Known issues

- **Buttons don't work under `npm run dev`.** The server refuses changes from port 3485 with a 403. Reading works. Test buttons on http://localhost:3484 after a build.
- **Only Notion can be connected.** Another source needs its own reader that returns the same `Project` shape as `readProjects` in `hooks/notion.ts`.
- **`.data/done` and `.data/results` are never cleaned.** The files are tiny, and it is safe to delete them.
- **A long chat can't scroll on a phone in Collider's own `Dialog`** with `kind="panel"`: its row grows past the window. The Tracker fixes it in `src/app.css` (`.kit-dialog[open]`). Collider still has it, so keep that line when you copy `kit` again.
- **It works on a Mac only.** The paths to the app's files are Mac paths.
- **There are few tests.** They cover the mod and `history.mjs`, and the page has none.

## Why it is built this way

- **A page, not a panel in the app.** The first two versions, a static HTML board and a panel drawn by the mod, looked generic. The page can use real Collider parts.
- **Files between the parts.** The page cannot call the app, and files survive a restart of either side.
- **One chat runs the mod.** Every chat with the mod reads all the others every 5 seconds, so it is on only for chats in this folder.
