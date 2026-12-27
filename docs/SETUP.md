# Set up the Tracker

This guide puts the Tracker on your Mac and connects it to your chats in the Claude desktop app.

The Tracker has two halves:

- **The page and its server** live in this repository. You clone it and build it once.
- **The mod** `chat-tracker` runs inside one Claude chat. It reads your chats, writes what it read for the page, starts the page's server and runs the page's buttons through the app.

## What you need

- A Mac with the **Claude desktop app** and its **Code** tab.
- **Node 22** or newer. Check with `node -v`, or get it from https://nodejs.org. The mod finds it by itself: Homebrew, nvm, fnm and Volta work too.
- **git**.
- The `claude` command in your terminal. It installs the mod. If your terminal doesn't know it, install [Claude Code](https://code.claude.com/docs).
- **Google Chrome**, or another Chromium, if you want pictures of the sites and artifacts your chats point at. The Tracker opens it without a window and with an empty profile.

## 1. Clone and build

```bash
git clone https://github.com/booorlak-bit/claude-chat-tracker.git ~/chat-tracker
```

```bash
cd ~/chat-tracker && npm install && npm run build
```

You can clone it into any folder: put its path instead of `~/chat-tracker` in every command below. Keep it out of iCloud, which may take files of `node_modules` off the Mac.

## 2. Install the mod

Run this inside the Tracker folder:

```bash
cd ~/chat-tracker && claude plugin install chat-tracker --marketplace ~/chat-tracker --scope local
```

- `--marketplace ~/chat-tracker` installs the mod from your clone. The repository holds the list for it in `.claude-plugin/marketplace.json`.
- `--scope local` turns the mod on only for chats whose folder is `~/chat-tracker`. Your other chats don't load it.

Why only one chat: every chat that loads the mod reads all your chats every 5 seconds. One chat is enough to keep the board live.

## 3. Start the Tracker chat

1. In the Claude desktop app, open the **Code** tab and start a new chat in the folder `~/chat-tracker`.
2. Type `/tracker`. It answers with the link, http://localhost:3484, or says what is still missing.
3. Open the link in the Browser pane beside the chat, or in any browser on this Mac.

Leave that chat in the sidebar. It can sit idle, but don't archive or delete it: the board stays live only while it is open. When no data has come for 45 seconds, the page says so.

## 4. See it on your phone

In the Tracker chat, ask:

> Make my phone link, as docs/LINK.md says.

Claude gives you a private link that only you can open. [LINK.md](LINK.md) says what it shows and what is sent there.

## Which chats it shows

- **All chats:** every chat in the Code tab's sidebar, from any folder, up to the latest 100. A chat you archive drops off the board.
- **Tracked:** chats in your sidebar group **Projects**, plus any chat you add. To change the group, edit `DEFAULT_GROUP` in `src/data.ts` and run `npm run build`.
- **Add a chat:** use **+ Add a chat** on the left, or **Track** in a chat's preview.
- **Groups:** the groups on the left are your sidebar groups. Move a chat between groups in the app's sidebar and the Tracker follows.

Each card reads the chat's own task list, its wrap-up and its last messages. A chat that never kept a task list shows "No task list".

## Connect your projects from Notion

The Tracker can show a projects database from Notion beside your chats.

1. In the Claude app, connect **Notion** in the connector settings, if it is not connected yet.
2. In Notion, open the database with your projects and copy its link.
3. On the page, press **+ Connect Notion** at the bottom of the left column, paste the link and press **Connect**.

In a few seconds **Projects** on the left holds your projects. What you get:

- **A card per project:** its status, summary, dates and tasks done, with the overdue ones counted. Its chats are under it.
- **An open project:** its tasks by status, what its chats got done lately, and its documents, each a link to Notion.
- **Which chat belongs where:** a chat that changed a project's pages in Notion goes there by itself. A Claude model places the others by their titles and results. To correct one, open the chat and pick its project in the list under its title, or open the project and press **Add a chat**.

Any database works: the Tracker finds the status, owner, dates, summary and tasks by the type and the name of each column. Tasks have to be a relation whose name says so, such as "Tasks".

The key at the top right says when Notion was last read. It opens the list of databases, up to 5, where you can sync now, add one or disconnect one. The Tracker never changes anything in Notion.

## Other apps

| Where the chat runs | What the Tracker does |
| --- | --- |
| Claude desktop app, Code tab, on this Mac | Everything: status, task list steps, replies, results and all buttons. |
| A cloud session listed in the Code tab's sidebar | Its status and buttons. Steps and replies show only when its transcript is on this Mac. |
| Claude Code in a terminal, VS Code or JetBrains | It shows the chat only if the desktop app lists it in the Code tab's sidebar. |
| claude.ai in a browser or on a phone | Not shown. |

The mod itself needs the desktop app. It uses the app's own tools to list, open, archive and delete chats, and the terminal `claude` doesn't have them.

The page opens in any browser on this Mac. Other devices can't reach it, because the server listens on 127.0.0.1 only. For them there is the phone link: [LINK.md](LINK.md).

## Update

```bash
cd ~/chat-tracker && git pull && npm run build
```

Then type `/reload-plugins` in the Tracker chat. The mod is read from your clone, so a pull and a reload are all it takes.

## The demo

The demo shows made-up chats, and its buttons only explain that it is a demo. Your own chats are not in it. Try it on your Mac with `npm run dev:demo`.

## Remove it

1. Archive the Tracker chat.
2. Run `cd ~/chat-tracker && claude plugin uninstall chat-tracker --scope local`, then `claude plugin marketplace remove chat-tracker`.
3. Delete the folder `~/chat-tracker`. The collected report is in it, in `.data/`.
4. If you made a phone link, delete the artifact **Tracker** on claude.ai: its data goes with it.

## When something is off

| What you see | What to do |
| --- | --- |
| The page doesn't open | Open the Tracker chat and type `/tracker`. It starts the server again. |
| The page says "Not updating" | The mod is not running. Open the Tracker chat and type `/tracker`. If nothing changes, type `/reload-plugins`. |
| The Tracker chat doesn't know `/tracker` | The mod is not loaded in that chat. Type `/reload-plugins` there. This happens when the chat was started before the mod was installed. |
| You moved the folder | Run `claude plugin marketplace remove chat-tracker`, and install the mod again from the new folder (step 2). |
| It shows old chats or another folder's data | Another server already holds port 3484, so this one stands by. Close the other Tracker chat, or stop that server. |
| No chats at all | Type `/tracker` in the Tracker chat: it says what is missing. The chat has to run in the Claude desktop app, not in a terminal. |
| "Notion did not sync" | Open the key at the top right: it says why. Usually Notion is not connected in the Claude app, or the link is not a database's. The projects from the last good read stay on the page. |
| Archive or Delete does nothing | The app asks for your approval in its own card first. Look in the Tracker chat. |
