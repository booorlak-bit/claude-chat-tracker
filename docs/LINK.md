# See the board on your phone

http://localhost:3484 opens only on the Mac that runs the Tracker. The phone link is a live copy of the board on claude.ai. Its owner can open it on any phone or computer, signed in to Claude.

## Make the link

You need the Tracker running on the Mac first: [SETUP.md](SETUP.md).

1. In the Tracker chat, the one where you type `/tracker`, ask:

   > Make my phone link, as docs/LINK.md says.

2. Open the link Claude gives you on your phone, signed in to the same Claude account. To keep it at hand, add it to the Home Screen from the browser's Share menu.

`/tracker` shows the link again whenever you need it.

If Claude says it can't make artifacts, your plan or your organization may have them turned off. Then the board works on the Mac only.

### For Claude: how to make it

If `.data/cloud.json` is there, the link exists already: give the person its `url` and stop. If the file has only a `slug`, look the link up, add it as `url`, and stop. Otherwise:

1. Run `npm run build:cloud`. The page goes to `dist-cloud/`.
2. Publish everything in `dist-cloud/` as one new private artifact with the title **Tracker**. Keep the paths of the files as they are in that folder.
3. Declare the `db` capability for it with one rule: path `""`, read `owner`, write `owner`. Don't share the artifact.
4. Write `.data/cloud.json`: `{"slug": "<the artifact's slug>", "url": "<its claude.ai link>"}`. The mod starts sending by itself.
5. After about 30 seconds read the document `board/main` in the artifact's database. If it is there, give the person the link. If not, see [When something is off](#when-something-is-off).

## What it is

The page is a Claude artifact with a small database. The mod copies the board into that database, and the page shows every change as it comes, without a reload.

- **Who sees it:** only its owner, signed in to the Claude account that made it. The database has its own rule on top: only the owner reads and writes it. Don't share the artifact: it holds the last replies of your chats.
- **What it shows:** the same topics, cards, tree, preview, projects and report as on the Mac. The report goes back 31 days here.
- **What it can't do:** it is read-only. Open, Split view, Track, Archive and Delete, and changing a chat's project or the Notion database, stay on the Mac's own page.
- **When it updates:** within about 20 seconds of a change, while the Mac is awake, the Claude app is open, and the chat with the mod is open. Otherwise it says "Not updating" and keeps the last state.

## What leaves the Mac

For each chat: its title, state, group, folder, plan, latest reply, your last message, last result and report, its artifacts, and the English translation of each text. The report adds, for each day: what each chat was asked, what came of it, the summary, and links to artifacts and pull requests. If a Notion database is connected, its projects go too: titles, statuses, summaries, dates, owners' names, and the titles and links of their tasks and documents. The pictures under the replies and beside the artifacts go too, and no text in a picture is masked. Texts are cut to the same length as on the Mac's page. Whole transcripts and other files are not sent.

Before anything is sent, the mod cuts out keys, tokens, passwords and the secret part of sign-in links. It uses Claude Code's own rules plus the list `SECRETS` in `bridge/chat-tracker/hooks/cloud.ts`. No such list catches everything, so don't rely on it for a chat that must not leave the Mac.

## Update the page

After `git pull` or a change in `src/`, ask in the Tracker chat:

> Build the cloud page and update my Tracker artifact from dist-cloud.

The data stays.

## Turn it off

Delete `.data/cloud.json`, and the mod stops sending. To remove what was already sent, delete the artifact on claude.ai: its database goes with it.

## How it works

The mod reads `.data/cloud.json` before each send, so nothing has to restart. Git ignores the file: each person has their own page.

`bridge/chat-tracker/hooks/cloud.ts` runs after each refresh of the board:

- It sends at most every 15 seconds, and only what changed. With no change it sends the board once a minute, so the page can tell live data from old.
- The list of chats is one document, `board/main`. The detail of each chat is a document in `chats`. A chat that is gone from the list is deleted there too.
- The projects are one document, `board/projects`. If they are too long for it, finished tasks and documents are left out.
- Each day of the report is a document in `days`, at most three per send. A day too long for one document (256 KiB) goes without what was asked, and then without the closing messages.
- If two chats run the mod, one of them sends. It keeps a lease in `.data/cloud.lease.json`, and the other takes over a minute after the first one stops.
- If a write is refused, the mod reads the versions again and waits longer each time, up to 10 minutes.

The page's side is `src/cloud.ts`. It is the same app as the local page, built with `--mode cloud`.

## When something is off

| You see | Do this |
| --- | --- |
| "Waiting for the first update from the mod…" | Check that `.data/cloud.json` has the artifact's slug, and that the board on http://localhost:3484 is live |
| "Not updating" | Wake the Mac and open the Claude app with the chat that runs the mod |
| "Can't reach the data" | Reload the page. If it stays, check that you are signed in to the account that owns the artifact |
| The local board is live, the link is not | Another chat may hold the lease: wait a minute. After refused writes the mod waits up to 10 minutes |
