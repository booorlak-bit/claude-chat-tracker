# Chat Tracker

A live board of every Claude Code chat you run in the Claude desktop app. It shows what each chat is doing, how far its plan has got, and what waits for you. You can open the same board on your phone.

![The board with sample chats](docs/board.jpg)

**Try it first:** the [demo](https://chat-tracker-rho.vercel.app) shows made-up chats, with nothing to install.

Your chats stay yours: everyone runs their own copy on their own Mac, and it shows only their chats.

## Install

You need a Mac with the Claude desktop app, [Node 22 or newer](https://nodejs.org), git, and the `claude` command in Terminal. It does not work on Windows or Linux.

1. In Terminal:

   ```bash
   git clone https://github.com/booorlak-bit/claude-chat-tracker.git ~/chat-tracker
   ```

   ```bash
   cd ~/chat-tracker && npm install && npm run build
   ```

   ```bash
   cd ~/chat-tracker && claude plugin install chat-tracker --marketplace ~/chat-tracker --scope local
   ```

2. In the Claude app, open the **Code** tab and start a new chat in the folder `~/chat-tracker`.
3. Type `/tracker` there and open http://localhost:3484.

Keep that chat in the sidebar: it keeps the board live. If something is missing, `/tracker` says what to do. The full guide is [docs/SETUP.md](docs/SETUP.md).

## On your phone

In the same chat, ask:

> Make my phone link, as docs/LINK.md says.

<img src="docs/phone.jpg" alt="The same board on a phone" width="300">

Claude makes a private page on claude.ai and gives you its link. Open it on your phone, signed in to the same Claude account, and you see your chats live, about 20 seconds behind the Mac. Nobody else can open it. The Mac has to be awake with the Claude app open.

The link only shows the board: to answer a chat, use Claude itself. What is sent there is listed in [docs/LINK.md](docs/LINK.md).

## What it shows

- **Topics:** Tracked, Needs you, New replies, Working, All chats, and your sidebar groups.
- **Cards:** one per chat. Each card has its status, the line that matters now (the question for you, the step in hand, or the result), and a mark for each step of its task list.
- **Tree:** a chat started from another stands under it, joined by a line, at any depth.
- **Preview:** the plan, the question that waits for you, the latest reply, the result, your last message and the artifacts. Under the reply stand pictures of what it points at: Claude artifacts, sites and images.
- **Projects:** your projects database from Notion, with the chats that work on each project. It only reads Notion, and only if you connect it.
- **Report:** for each day, what every chat got done in a few lines, ready to copy into a message.
- **Actions, on the Mac:** open a chat, open it in split view, track it, archive it with undo, or delete it. The app asks for your approval before it deletes.
- **Languages:** the page is in English or Russian. In English, a chat held in Russian is translated too.

## What it costs and what it sends

- **Your Claude plan:** the report, the translation and matching chats to projects ask a Claude model, so they use a little of your own limits.
- **Your data:** the board lives on your Mac in `.data/`, and the page answers only on this Mac. Chat texts go to Claude for the report and the translation, under your account. Notion is read only if you connect it. The phone link is off until you ask for it.
- **Pictures:** the Tracker opens the public links from your chats' replies in a browser without a window, with an empty profile, to take their pictures.

## Read more

| Read | When you want to |
| --- | --- |
| [docs/SETUP.md](docs/SETUP.md) | Install it, connect your chats and Notion, and fix what is off |
| [docs/LINK.md](docs/LINK.md) | See the board live on your phone or another computer |
| [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) | Understand how it is built, and change it |
| [docs/MOVE.md](docs/MOVE.md) | Take it to another Claude account or another Mac |

A chat in this folder reads [CLAUDE.md](CLAUDE.md) by itself, so you can ask Claude to change the Tracker for you.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run build` | Builds the page into `dist/` |
| `npm run build:cloud` | Builds the page for your phone into `dist-cloud/` |
| `npm run dev:demo` | Starts the page with the sample chats at http://localhost:3485 |
| `npm run typecheck` | Checks the page's types |
| `npm test` | Tests the scripts. One test opens a Chromium. |

## License

[MIT](LICENSE). The page is built from [Collider UI](https://collider-ui.vercel.app) parts, which are MIT too: [their license and authors](src/parts/COLLIDER-LICENSE).

This is a personal project. It is not made or supported by Anthropic. It reads files of the Claude app whose format may change with any update.
