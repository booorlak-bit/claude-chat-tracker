# Take the Tracker to another account or Mac

Your chats are not in this repository, and they don't move with it. The chats, the phone link and the Notion connection belong to a Claude account. The code and the installed mod belong to the Mac.

## Another Claude account

These steps are for the same Mac.

1. Sign out of the Claude desktop app and quit it (Cmd+Q). That stops the old Tracker chat.
2. In Terminal, in the Tracker's folder, put the old account's data aside:

   ```bash
   mv .data ../chat-tracker-data-old
   ```

   Don't skip this. `.data/` holds the report, the pictures and the projects of the old account. If it stays, the old days stay in the report, and they go to the new account's phone link too.
3. Open the app and sign in with the other account.
4. In the **Code** tab, start a new chat in the Tracker's folder and type `/tracker`. If it says there is no such command, type `/reload-plugins` first.

What to set up again:

| What | How |
| --- | --- |
| The phone link | Make a new one: [LINK.md](LINK.md). The old one stays with the old account and stops updating. To remove it, delete it on claude.ai, signed in to that account. |
| Projects from Notion | Connect Notion in the app's connector settings, then **+ Connect Notion** on the page: [SETUP.md](SETUP.md#connect-your-projects-from-notion). |
| Tracked chats | Add them with **+ Add a chat**. |

To keep the old report after all, leave `.data/` where it is and delete only `.data/cloud.json`. The mod can't write to the old account's page.

If `/tracker` is still unknown, install the mod again with the command in [SETUP.md](SETUP.md#2-install-the-mod), and start another chat. If the mod does not load even then, the account's organization may not allow plugins.

These steps were not tried with a second account yet.

## Another Mac

Follow [SETUP.md](SETUP.md) from the start. Don't copy `.data/` or `node_modules/` from the old Mac.

To keep the same phone link, copy only `.data/cloud.json` to the new Mac, and delete it on the old one.
