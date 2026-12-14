# Tamtim web → WhatsApp Web look: the work list

Written 14 December 2026, after going through a signed-in **web.whatsapp.com** and the Tamtim web
(the current code, run locally as QA Alpha; live tamtim.com is an older build) side by side, screen by screen.
Test messages were sent on both: plain text, a reply and a 👍 reaction, in WhatsApp to "Zong" and in Tamtim in
"QA Family". All three worked on both.

**Scope.** Only what Tamtim already does. **Calls, Status, Channels, Communities and Meta AI are out**:
we don't build them and no empty place is kept for them. This is the look and the behaviour of existing
features, not new features.

**Not copied:** WhatsApp's name, logo, wallpaper drawing, sticker art or icon files. We draw our own in the same style.

Exact colours, sizes and type are already measured in `docs/WHATSAPP-WEB-MEASURED.md` (dark and light) and most
of them are applied in `web/src/styles.css`. This file is about **layout, menus and behaviour**, which are still different.

---

## 0. The pattern that differs most

WhatsApp Web uses **small menus that drop down next to what you clicked**. Tamtim uses **big centred boxes over a
dimmed screen** for most of the same things (message options, reactions, chat options). Changing that one pattern
fixes about half of the list below.

- [ ] Add one shared `Menu` component (in `web/src/Dialog.tsx` or its own file): opens at the button or the mouse,
      flips to stay on screen, ~14px rows with an icon on the left, closes with Esc / a click outside / scroll,
      can be driven with the arrow keys, has a submenu (▸) and mirrors in Arabic.
- [ ] Keep `Dialog` only for things that really are a dialog: confirm delete, forward to…, poll creation, message info.

## 1. App frame and left rail (`NavRail.tsx`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| Rail: Chats, Memory, Archived, Starred, Broadcast, Admin, You | Rail: Chats, (Calls, Status, Channels, Communities), Media, You | Keep **Chats** and **Memory** at the top. Move **Archived**, **Starred** and **Broadcast** out of the rail: Archived becomes a row at the top of the chat list, Starred and Broadcast go in the ⋮ menu (they are already there). Admin stays at the bottom, for admins only. |
| You = app logo picture | You = own profile photo | Show the user's own photo (initial if none). |
| — | Thin line between the top group and the rest | Add it. |
| No Media entry | **Media** (photos, docs, links from all chats, as an overlay) | Optional: Tamtim has media per chat only. Leave it out unless asked. |

## 2. Chat list (`ChatList.tsx`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| Title "Messages" | Title "WhatsApp" (we use "Tamtim" or "Chats") | Title **"Chats"**, same size and weight as WhatsApp's. |
| New chat = pencil in a green circle | New chat = chat-plus icon in a green circle | Change the icon. |
| Search placeholder "Search chats" + ⌘K badge | "Search or start a new chat", no badge | Change the text, drop the badge (the shortcut still works). |
| "Locked chats" as a big card at the top | Locked chats are reached from the list, as a plain row | Make it a plain 48px-icon row like "Archived" in WhatsApp's phone app, no card or shadow. |
| "MY FAMILY" and "CHATS" section headings | One list, no headings | One list sorted by last message. Family circles keep the round heart badge; add **Family** as a filter chip next to Groups. (Same decision as the app, `docs/WHATSAPP-UI.md` §2 #3.) |
| Archived in the rail | "Archived" row at the top of the list, with a count | Add the row; it opens the archived list in the same pane with a back arrow. |
| Hover on a row: the time stays, a ⌄ shows | Hover: a ⌄ slides in under the time | Already close; match the slide and position. |
| Row ⌄ menu: Archive, Lock, Mute 8h / week / always, Pin, Add to favourites | Archive, Lock, Mute notifications ▸, Pin, Mark as unread, Add to Favorites, Add to list ▸, Clear chat, Exit group / Delete chat | Use the new Menu. Put the three mute times in a **▸ submenu**. Add **Mark as unread**, **Add to list ▸** (Tamtim has lists), **Clear chat**, **Exit group / Delete chat** where Tamtim already supports them. |
| Right-click on a row does nothing | Right-click opens the same menu | Add it. |
| "Bring everyone closer" invite card pinned at the bottom | Nothing there | Move it into New chat (an "Invite to Tamtim" row), not on the list. |
| ⋮ menu: New group, Starred, Broadcast lists, Archived, Locked chats, Sign out | New group, Starred messages, Select chats, App lock, Log out | Keep ours (they are Tamtim features), but in WhatsApp's order and style. Add **Select chats** only if multi-select exists (it does not today — skip). |
| Filter chips All / Unread / Favourites / Groups + "+" | All / Unread / Favorites / Groups + "+" | Already the same. Add **Family** (see above). |

## 3. Open chat: header (`CircleView.tsx`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| ← back arrow on wide screens | No back arrow on desktop | Show the back arrow only on narrow screens. |
| Under the name: "3 members" + a "Family circle" chip | Under the name: members' names, or "online / last seen / typing…" | Show member names (groups) or presence (one-to-one), like WhatsApp. Move the "Family circle" chip into the info panel. |
| Icons: search, star, photos, ⋮ | Icons: video, call, search, ⋮ | Keep **search** and **⋮** only. Starred and media move into the ⋮ menu and the info panel, as in WhatsApp. (Calls are out of scope.) |
| ⋮ opens a centred "Chat options" box with disappearing messages and wallpaper | ⋮ opens a menu: Contact/Group info, Search, Select messages, Mute ▸, Disappearing messages, Lock chat, Chat theme, Add to favourites, Add to list ▸, Export chat, Close chat, Report, Block, Clear chat, Delete chat | Use the new Menu, with every item Tamtim already has (info, search, select, mute, disappearing, lock, wallpaper as "Chat theme", favourite, list, export, close, report, block, clear, delete / exit). Disappearing and wallpaper open in the right-hand panel, not a dialog. |

## 4. Open chat: messages (`CircleView.tsx`, `styles.css`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| Bubbles have no tail | First bubble of a run has a small tail at the top corner | Add the tail (own SVG) to the first bubble of each run; the rest keep 7.5px corners. |
| Bubbles sit ~33px from the edge | ~63px side padding on a wide pane; max width ~65% | Match the padding and max width. |
| Time and ticks on their own line under short texts | Time and ticks float at the bottom right, on the **same line** when it fits | Use WhatsApp's trick: an invisible spacer at the end of the text, and the time placed at the bottom corner. |
| On hover: 😊 and ⌄ **outside** the bubble | ⌄ **inside** the bubble's top corner (on a soft fade), 😊 outside | Move the ⌄ inside. |
| Right-click on a message selects a word | Right-click opens the message menu | Add it. |
| ⌄ opens a big centred "Message options" box with a quote and delete text inside | Small menu at the message: reaction row (6 emojis + "+") on top, then Message info, Reply, Copy, React, Forward, Pin, Star, Edit, Delete | Use the new Menu with the **reaction row above it**. Tamtim's extra **Remind me** and **Select messages** stay in the list. "Delete" opens the small confirm (for me / for everyone). |
| 😊 opens a centred "React" box with a big emoji grid | 😊 opens a floating pill of 6 emojis + "+", at the message | Floating pill; "+" opens the full emoji picker at the same spot. |
| Reaction shown **inside** the bubble, as a green chip | Reaction is a small round chip **overlapping the bubble's bottom edge**, white/dark with a shadow | Move it and restyle it. |
| Quoted reply: grey box, dark bar, "You" in black | Quote: darker tint of the bubble, coloured bar and coloured name (blue for "You", the sender's colour in groups) | Restyle. |
| Date pills | Date pills | Done (measured doc §7). Make them **stick** to the top while scrolling, as WhatsApp's do. |
| System notices (e.g. "imported 2 events") as a green-bordered pill | Notices as a plain pill like the date, yellowish in light theme | Restyle as a plain pill. |
| Wallpaper: dotted pattern | Doodle pattern | Our own doodle drawing in the same density and opacity (not theirs). |
| — | "↓" button bottom right with an unread count when scrolled up | Check it exists; match the style. |

## 5. Composer (`CircleView.tsx`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| Pill with 📎 on the left; sticker and "view once" icons on the right; mic in a **separate green circle outside** | One pill: 📎 and 😊 on the left, text, mic on the right **inside the pill**; mic turns into a green send circle when there is text | Same layout: 📎 😊 on the left. Mic inside the pill; only the send button is the green circle. "View once" moves into the photo preview screen (where WhatsApp puts it). |
| Green focus ring around the pill | No focus ring | Remove the ring (keep a visible focus style for keyboard users only, `:focus-visible`). |
| Placeholder "Write a message…" | "Type a message" | Change it. |
| Reply bar: green panel "Replying to yourself" | Reply bar inside the composer area: grey card, coloured bar, name ("You"), quoted text, ✕ | Restyle and reword ("You" / the sender's name). |
| — | Clock icon appears next to send while typing (send later) | Tamtim has reminders but no scheduled send: skip. |

## 6. Attach menu (`CircleView.tsx`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| 4 rows: Photos and files, Contact, Location, New poll; icons in green squares | Rows: Document, Photos & videos, Camera, Audio, Contact, Poll, Event, New sticker; each icon in its **own colour**, no square | Split **Photos & videos** and **Document**; add **Camera** (browser camera) if Tamtim has it, otherwise skip; keep Contact, Location, Poll. Coloured icons in our own drawing, no squares. |

## 7. Emoji, stickers, GIF panel (`EmojiTab.tsx`, `Picker.tsx`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| Small panel at the **right**, tabs Emoji / Stickers / GIF on **top**, no search | Large panel from the **left** (over the chat), category icons on top, **search box**, Emoji / GIF / Sticker tabs at the **bottom** | Move it, add emoji search, put the three tabs at the bottom and the categories at the top. |
| Opened from the sticker icon on the right | Opened from 😊 on the left of the composer | Follows from §5. |

## 8. Chat info panel (`CircleView.tsx`, `Groups.tsx`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| Panel titled **"Settings"**; tabs Members / Media / Settings; invite card first | Panel titled **"Contact info" / "Group info"**: big round photo, name, phone or member count, then one long list: Media, links and docs (with thumbnails), Starred messages, Mute, Disappearing messages, Chat theme, Encryption, About / members, Add to favourites, Export, Clear, Block, Report, Delete / Exit | Title "Group info" / "Contact info". One scrolling list in WhatsApp's order, no tabs. Invite and "Add members" become the first rows of the members section, as in WhatsApp. Family features (people record, family circle explanation) go in their own section lower down. |
| Mute / Favourite / Invite buttons under the name | (Phone) round buttons under the name; on the web, rows instead | Use rows, as WhatsApp Web does. |

## 9. New chat panel (`ChatList.tsx`)

Already close: rows with green circle icons, then people.

- [ ] Title and order as WhatsApp: New group, New family circle, Join with invite, Broadcast lists, then **"Message yourself"** row only if that exists (it does not — skip), then contacts A–Z with letter headings.
- [ ] **Esc closes it** (it does not today).
- [ ] Move "Invite to Tamtim" here (from the bottom of the chat list).

## 10. You / Settings (`You.tsx`)

| Tamtim now | WhatsApp Web | Change |
|---|---|---|
| Profile card, then each setting as a separate **card** with a green icon square and a › | Name at the top, a **search box**, then a plain list: Profile, Account, Privacy, Chats, Notifications, Keyboard shortcuts, Help, Log out — plain grey icons, title + one-line subtitle, no cards, no › | Plain list with a subtitle on each row, plain icons, no cards. Add the settings search. Keep Tamtim's own rows (Where you are signed in, Storage, Install the app, My rights), in WhatsApp's style. |
| Separate Chats and Appearance pages | One **Chats** page: Theme, Default chat theme (wallpaper), media quality, Spell check, Replace text with emoji, **Enter is send** | Merge Appearance into Chats. Add **Enter is send** if Tamtim does not have it. |

## 11. Everywhere

- [ ] Esc closes any panel, menu or dialog.
- [ ] Panels slide in from the side (WhatsApp ~200ms), menus fade/scale in (~100ms). Respect "reduce motion".
- [ ] Icons: one outline set at 24px, same stroke as WhatsApp's (ours, not theirs).
- [ ] Arabic: every item above mirrored (menus open the other way, tails flip, rail on the right).
- [ ] Both themes: check every changed screen in light and dark (`WHATSAPP-WEB-MEASURED.md` §8).
- [ ] Font: Tamtim uses Tajawal, WhatsApp Roboto. **Owner's decision.** Tajawal is better for Arabic; Roboto would match English exactly.

---

## Progress (14 December 2026)

Built and checked on the local QA server (light, dark and Arabic), `tsc` clean, web and core tests pass (389, plus 2 documented todos), build passes.

- **§0 Menu**: `web/src/Menu.tsx` (Menu with submenus, Popover, ReactBar). Used for the message, chat-row, list ⋮, chat ⋮, attach and member menus.
- **§1 Rail**: 64px; Chats and Memory, a line, then Archived, Starred and Broadcast (owner, 14 Dec: keep them in the rail, they are also in the list's ⋮ and Archived is also a list row); Admin and You at the bottom.
- **§2 Chat list**: title "Chats"; New chat and ⋮ as plain icons; "Search or start a new chat", no ⌘K badge; chips without counts plus **Family**; one list by time (no section headings); Archived, Locked and Requests as plain rows; row menu in WhatsApp's order with **Mute ▸** and **Add to list ▸**; invite card moved into New chat.
- **§3 Header**: no back arrow on desktop; member names under the title; only search and ⋮; ⋮ opens a full menu (Group/Contact info, Select messages, Starred, Media, Family circle / Private, Notifications, Disappearing, Wallpaper, Lock, Close, Report, Block, Clear). Settings items open the chat-options sheet at their section.
- **§4 Messages**: right-click menu with the reaction pill; delete through select mode, bottom bar and dialog; tail on the first bubble; 60px wall padding; quote box; reaction chip; date pills and system notices as WhatsApp's pill, sticky date; jump-to-latest circle; Tamtim's own doodle wall. Fixed: a day that starts with a notice now gets its date pill.
- **§5 Composer**: one 52px pill (attach and emoji at the start, view-once and mic at the end, the mic turns into a green send circle); "Type a message"; reply strip like the quote, joined to the pill; the recording bar inside the pill.
- **§6 Attach**: the Menu, coloured icons; Document and Photos & videos are separate; Contact, Location, Poll.
- **§7 Emoji**: opens from the start side; categories on top; emoji search by name; Emoji / GIF / Sticker switch at the bottom; Esc closes.
- **§8 Info**: titled Group info / Contact info; one scrolling list, no tabs (media, settings, members, then leave/delete); opens at the top (only the invite action scrolls to the invite); members as rows with a role tag and an actions menu.
- **§9 New chat**: Esc closes it; "Invite to Tamtim" row; search "Search a name or group"; people sorted by name under A–Z letter headings ("#" first).
- **Photo send screen** (`UploadUi.tsx`): WhatsApp's media editor. It takes the whole chat pane: close, the tools (rotate, crop, hide, draw, trim) and HD along the top, the picture large in the middle, the caption pill with **view once inside it**, then thumbnails with "+" to add more and the green send circle with a count. Esc closes.
- **Starred messages** (`Starred.tsx`): in the left pane instead of a centred box; back arrow, search, each message as its bubble under "who ▸ which chat" and the date; the green-star empty state.
- **Broadcast lists** (`Broadcast.tsx`): in the left pane; New list as a green round row, lists as chat rows, round checks for people, a green round save button, the message box and send circle at the bottom. On a phone it stays a sheet.
- **Message info** (`CircleView.tsx`): a panel at the end of the chat with the message on the chat wall at the top, then Read / Delivered / Not delivered yet. On a phone it stays a sheet.
- **Settings pages** (`You.tsx`): each settings row opens its own page in the left pane ("← Privacy") instead of unfolding under the row; Esc goes back. Choices (last seen, profile photo, about, groups, theme, text size, photo quality) are rows with the current value under the name and a chevron, opening a page of round radio buttons. Wallpaper, bubble colour and keyboard shortcuts open their own pages. Starred messages opens the Starred pane.
- **Panels beside the chat** (`CircleView.tsx`): Search messages, the chat's Starred messages, Media/links/docs and Message info open at the end of the chat and narrow it, as WhatsApp's do, instead of a card over the chat or a centred box. Search lists date, who, and the line with the match in green. Media has Media / Docs / Links tabs grouped by month (Links come from the messages loaded). Chat info has a "Media, links and docs ›" heading over one row of photos. One panel at a time: a tool replaces chat info and the other way round.
- **Group info in the side panel**: sections run edge to edge on the card colour with thin strips between them (no rounded boxes inside a padded panel); Exit group and Delete circle are plain red rows at the end. Chat list: the heart/lock sits in a fixed slot at the end of the row, after the date.
- **Plans** (`Plans.tsx`): a header bar with a back arrow and "Storage", one centred column, the usage card; the plans stay the live app's three side-by-side cards (owner, 14 Dec), Family raised with "Most families choose this".
- **Archived** (`ChatList.tsx`): a page of its own, "← Archived", the keep-archived note, then only those chats; no search or chips; Esc goes back. The rail's Archived / Chats / Memory close an open Starred or Broadcast panel.
- **Contact info** (one-to-one chat): presence under the name, the About line, media, notifications, read receipts, then red rows Block / Report / Clear chat (Block asks "Block {name}?"); no members list, invite settings or member count. Info panel sections no longer shrink (Notifications was a 2px line).
- **Memory** (`Memory.tsx`): its own page bar and a centred column; the family circles first as small cards, then the timeline; titles line up in Arabic.
- **Circle archive**: takes the whole chat area in the desktop layout (← back to the chat), not a 380px side panel; removing an event is a trash icon on its date line.
- **Sealed messages**: opens in the big pane with a page bar (You stays on the left); the honesty note is a calm grey box with a lock.
- **Devices**: "Where you are signed in" and "My devices and encryption" rows use round grey device badges; encryption is now its own settings row and page (it was a card at the end of You); waiting notes are grey with a clock; codes read in the right order in Arabic; Sign out and "Delete encryption data" are red rows.
- **Everywhere**: section headings in sentence case (no spaced capitals); back and forward arrows mirror in Arabic.
- **You > Account**: rows (Two-step verification with On/Off, Change phone number with the number, Email, Export my data), each opening its page; "Delete my account" a red row.
- **You > Privacy**: WhatsApp's order (who sees what, then read receipts) and a new **Blocked contacts** page (each person with Unblock); 3 new texts in all 21 languages.
- **You > Chats**: look first (theme, wallpaper, bubble, text size, language), behaviour next, keep-archived last.
- **You > Storage**: the total, then one row per chat biggest first (badge, name, size, thin bar, breakdown); tap a row to clear it.
- **You > Help**: rows; "Write to the Tamtim team" and each past conversation open their own page.
- **Join by link**: joining, waiting for approval and an invalid link are one centred card each.
- **Locked chats / Message requests**: on a wide screen they open as a page of the list pane ("← Locked chats", plain rows), like Archived, not as a box over the screen. Arabic: phone, email and file sizes keep their order.
- **Small boxes** (Create poll, Remind me, Contact, Location, My lists): one shared header, a close X then the title (`SheetHead` in Dialog.tsx). Create poll has a labelled question, a remove X on each extra option, "+ Add option" as a link and a round green send.
- **Chat list in Arabic**: an English preview keeps its own direction, so it is cut at its end, not its start.
- **Lock tested end to end** (14 Dec, QA server): choose PIN, open, Lock now (an open locked chat asks again), wrong PIN, reload re-locks, lock / unlock from a chat's menu (now immediate, PIN asked first when needed), hidden from search, Arabic + light. **Message requests** tested with two stranger test accounts: list page, Accept, Decline.
- **Search results**: chips like the filter chips, rows edge to edge, own messages say "You". Round buttons keep a round focus ring.
- **Dropdowns**: every native <select> is now Tamtim's Picker (opens under the field, grey highlight, green check).
- **Broadcast**: someone whose encrypted chat is not set up yet is named in a calm grey note with a clock, not a red "something went wrong".
- **Sign-in** (`Login.tsx`): brand panel with the full logo, a wordless chat drawing (tall screens only), the headline and the three features; the form on the right. Language list with flags.
- **§10 You**: search box; plain rows with a line under each; Appearance folded into Chats.
- **§11**: 28 new texts translated into the 19 packs.

Still open: the font decision, and checking live tamtim.com after deploy.

## Order of work

1. Shared **Menu** component (§0). Unblocks §2, §3, §4.
2. Message bubble: tail, inline time, ⌄ inside, reaction chip, quote style, right-click (§4).
3. Message menu + reaction pill (§4).
4. Composer and attach menu (§5, §6), then the emoji panel (§7).
5. Chat header and its ⋮ menu (§3).
6. Chat list: one list, Archived row, row menu with submenu, right-click (§2), and the rail (§1).
7. Info panel (§8), New chat (§9), Settings (§10).
8. Arabic, dark/light, reduce-motion pass on all of it (§11), then the tests (`web/*.test.ts`) and a check on live tamtim.com.

## Decisions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | One chat list, or keep "My family" as its own section? | One list + a **Family** filter chip, as decided for the app. |
| 2 | Archived, Starred and Broadcast out of the rail? | Yes. The rail keeps Chats, Memory, (Admin), You. |
| 3 | Tajawal or Roboto? | Keep Tajawal (Arabic-first). |
| 4 | The "Bring everyone closer" card: move into New chat? | Yes. |
