# TAM-11 — WhatsApp parity: web (tamtim.com)

21 December 2026. One row per WhatsApp feature, for the **web** app. The phone column is filled in by the app team.

**Status values**
- **Supported:** built and working on the web.
- **Partial:** works, but with a gap that is named.
- **Missing:** not built yet.
- **N/A:** left out on purpose.

**Evidence values**
- **QA:** tested by hand on the local QA server in Chrome, wide and phone-width.
- **Live:** used on tamtim.com.
- **Test:** covered by the automated web tests (`npx tsx --test web/*.test.ts`, 213 pass).

## Chat list and navigation

| Feature | Web | Evidence | Note |
|---|---|---|---|
| Chat list with last message, time, unread count | Supported | Live | |
| Search chats and messages | Supported | Live | Dates and type filters are in message search |
| Filters: All / Unread / Favourites / Groups | Supported | Live | Also adds **Family**, a Tamtim filter |
| Pin, mute, archive, mark unread | Supported | Live, Test | Also has keyboard shortcuts, as WhatsApp Web does |
| Chat lock (locked chats folder) | Supported | Live | |
| Delete chat (one person) | Supported | QA | New 21 Dec |
| Left rail: Chats / Status / … | Supported | QA | Phone width shows a 4-tab bottom bar |
| Light / dark theme, wallpapers, text size | Supported | Live | |
| Arabic right-to-left | Supported | QA | Checked again 21 Dec on Status |
| Communities | Missing | — | Not built. Family circles cover part of this need. Needs a product decision. |
| Channels | Missing | — | Not built. Needs a product decision. |

## Messages

| Feature | Web | Evidence | Note |
|---|---|---|---|
| Typing and "recording audio…" | Supported | Live | |
| Sent / delivered / read ticks; read receipts switch | Supported | Live, Test | |
| Reply, forward (with "forwarded many times" limit) | Supported | Live, Test | |
| Edit a sent message | Supported | Live | Marked "edited" |
| Delete for me / for everyone | Supported | Live | |
| Star messages, starred list | Supported | Live | |
| Pin a message (24 h / 7 d / 30 d) | Supported | Live | |
| Reactions | Supported | Live | |
| Select many messages (forward / star / delete) | Supported | Live | |
| Formatting (bold, italic, strike, code) | Supported | Live, Test | |
| Mentions in groups | Supported | Live | |
| Disappearing messages | Supported | Live | Off in family circles on purpose: Memory keeps what a family writes |
| Drafts kept per chat | Supported | Live | |
| Message to a number that is not on Tamtim | Supported | QA | New 21 Dec: invite by WhatsApp, text message or copy link (TAM-02) |

## Media and attachments

| Feature | Web | Evidence | Note |
|---|---|---|---|
| Photos and videos, several at once, with captions | Supported | Live | |
| HD or standard photo quality | Supported | Live | |
| Photo editing (crop, draw, text) and video trim | Supported | Live, QA | Video trim added to the Status composer 21 Dec |
| View once | Supported | Live | |
| Documents | Supported | Live | |
| Voice messages: playback speed, transcript | Supported | Live | |
| Upload progress and retry | Supported | Live | Retry after a failed send. An interrupted upload restarts; it does not resume part-way. |
| GIFs | Partial | — | Built. The server needs the GIPHY key (TAM-12). |
| Stickers, emoji | Supported | Live | |
| Polls | Supported | Live | |
| Share contact (vCard) | Supported | Live | |
| Location and live location | Supported | Live, QA | Live location re-tested 21 Dec with encryption off: share for 15 min, the card updates, Stop sharing ends it (TAM-06) |
| Media, links and docs pages per chat | Supported | Live | |

## Status (TAM-10)

| Feature | Web | Evidence | Note |
|---|---|---|---|
| Text status on a colour | Supported | QA | |
| Photo / video status, several at once, captions | Supported | QA | |
| Voice status (up to 1 min) | Supported | QA | Plays and moves on when it ends |
| Video trim before posting | Supported | QA | |
| 24-hour expiry | Supported | QA | Each status expires 24 h after posting |
| Recent / viewed / muted sections, progress bars | Supported | QA | |
| Viewers list and like count on my status | Supported | QA | |
| Reply (arrives in the private chat with a status card), react, like | Supported | QA | |
| Privacy: contacts / except… / only share with… | Supported | QA | |
| Family / Friends filters | Supported | QA | |
| Mute / unmute a person | Supported | QA | |
| Forward my status to chats, delete it | Supported | QA | |
| Mentions in a status | Supported | QA | New 21 Dec: the @ button in the composer; the people mentioned are shown on the status and get a push |

## Groups and broadcasts

| Feature | Web | Evidence | Note |
|---|---|---|---|
| Groups: create, add / remove, invite link with expiry | Supported | Live | |
| Admin controls: admins, who can send / edit info | Supported | Live | |
| History for new members (all / since joining) | Supported | Live | |
| Broadcast lists | Supported | Live | |
| Block, report person, report chat | Supported | Live | |

## Calls (TAM-08 / TAM-09)

| Feature | Web | Evidence | Note |
|---|---|---|---|
| 1:1 voice call | Partial | QA | On 21 Dec, a call went from browser to browser on the local server: ringing, answer, timer, matching safety codes, hang-up from either side, and a "Voice call" line in the chat. Signalling now goes over plain HTTP, because tamtim.com blocks WebSockets. Still needed: a TURN relay so calls connect across networks, and a test on two real devices. |
| Group voice call | Supported | QA, Test | 22 Dec (TAM-09): call from a group or family chat header; members with Tamtim open are rung; join a running call from the green Join button; up to 32 people; speaking ring, mute shown to all, add participant, leave; "Group voice call" / "Missed group voice call" bubbles and Calls-page rows. Voice over Agora only. Closed phones are not rung yet (VoIP push is the app team's). |
| Call history, missed calls | Supported | QA | New 21 Dec: a Calls page (rail, and a 5th tab on phones) with in/out, answered/missed/declined, time, length, call back. History starts 21 Dec. |
| Video call | N/A | — | Left out of scope |

## Account, privacy and devices

| Feature | Web | Evidence | Note |
|---|---|---|---|
| Last seen / online, read receipts privacy | Supported | Live | |
| Linked devices (QR), signed-in sessions | Supported | Live | |
| Install as an app (PWA) | Supported | Live | |
| Export a chat to a file | Supported | QA, Test | New 21 Dec: the chat ⋮ menu gives a .txt file, oldest first. Files are named, not included. Settings › Export my data still gives everything, files too. |
| Chat backup / restore for the user | Partial | — | The server takes backups for the whole service. There is no per-user "back up my chats" as WhatsApp has (TAM-16 covers restore tests). |
| WhatsApp verification code (TAM-01) | Missing | — | Needs a WhatsApp Business provider |
| 21 languages | Supported | Test | 19 are machine-translated and need a native review (TAM-16) |

## Reminders (TAM-03 to TAM-05)

| Feature | Web | Evidence | Note |
|---|---|---|---|
| Reminders page: Today / Upcoming / Overdue / Suggestions / Done | Supported | QA, Test | New 21 Dec (rail bell with a count, or the chat list menu). Tested against the server: a chat message suggested a reminder to both people, Confirm moved it to Upcoming, a new reminder fired on time and rang in the open tab, Done / Undo / snooze / delete all work. |
| Suggestions from chats (Arabic / English, rule-based for now) | Supported | QA | Switch to turn them off on the Suggestions tab. The AI model replaces the rules once the AI key arrives. |
| Remind me about a message | Supported | QA | Now kept on the server, so it rings on every device; reminders made before move up once by themselves |

## Tamtim-only (kept, TAM-13)

Memory Keeper, family archive and timeline, albums, WhatsApp import, sealed letters, family record, printable yearbook, storage plans. All still work on the web; none is forced into normal chats.

## Web gaps that can be built without waiting on anyone

None. Everything in this sheet that the web alone could build is built. What is left needs others: the TURN relay and real devices for calls, group calls (TAM-09), the AI key, the GIPHY key, WhatsApp codes, and a product decision on communities and channels.

Communities and channels need a product decision first.
