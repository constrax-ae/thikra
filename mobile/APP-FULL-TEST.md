# Tamtim app – complete test pass (8 Dec 2026)

Test first, fix later: every result is written here as it is found; nothing is fixed during this pass.

**Setup**
- Android: emulator Pixel 9 Pro XL (Android 16), QA release build (fast, like the store build) against the local QA server (`data/qa`).
- iPhone: iPhone 17 simulator (iOS 26.1), dev build against the same QA server.
- Accounts: QA Alpha (signed in on both), QA Beta / Gamma as the other people (driven by script where a second person is needed).
- Languages: Arabic first; English and dark mode checked at the end.

**Result key:** ✅ works · ❌ bug (see Issues) · ⚠️ works with a problem · ⛔ cannot be tested here (reason given) · ⬜ not run yet

Issues found are numbered **T1, T2, …** in the Issues section at the bottom (with severity and steps).

---

## 1. Start, sign-in, account

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 1.1 | Cold start to the chat list (signed in) | ✅ | ✅ | Android: list in ~4 s (TotalTime 1.7 s); one later start took ~12 s · iPhone: opens signed in on the chat list (dev build) |
| 1.2 | Start with no connection: saved chats + "no connection" line, recovers by itself | ❌ | ⬜ | Android: saved chats + "no connection" line OK and recovers, but encryption never starts afterwards (T18) |
| 1.3 | Sign out (asks first) and sign in again with phone + code (country picker, "Is this your number?") | ✅ | ⬜ | Android: confirm sheet, sign-in with country picker, "Is this your number?", code; encrypted chats readable at once. Blank screen after sign-out (T34, fixed) |
| 1.4 | Two-step PIN: set, change, turn off | ⚠️ | ✅ | Android: set and turn off work (server checked); new PIN asked only once, no confirm (T2) · iPhone: second "again" row; it took the typing first (T39, fixed: shown once the PIN is complete) |
| 1.5 | Profile photo: add (gallery + crop), remove | ✅ | ✅ | Android: gallery + system crop; photo changed · iPhone: photo changed on Android shows here |
| 1.6 | Name, about line (saved message), email | ⚠️ | ⬜ | Android: about line saved (server) with toast, but Save needs two taps while the keyboard is open (T1) |
| 1.7 | Where you're signed in: list, end one session | ✅ | ⬜ | Android: list; ended one old session (7 → 6 on server) |
| 1.8 | Export my data (share sheet) | ✅ | ⬜ | Android: zip to the share sheet (not shared) |
| 1.9 | Change number / delete account | ⛔ | ⛔ | Destructive: only with a throwaway account (done 3 Dec); not repeated |

## 2. Chat list

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 2.1 | Sections: my family, chats; rows show avatar, last line, time, unread badge | ✅ | ✅ | iPhone:  |
| 2.2 | Filters: All, Unread, Favourites, Groups, Archived (counts, empty states) | ⚠️ | ✅ | Android: Unread/Favourites/Groups/Archived work; when Archived empties no chip is selected and All is off-screen (T8) · iPhone: Archived chip stays; "All chats" brings All back |
| 2.3 | Filter chips scroll into view | ✅ | ⬜ | |
| 2.4 | Personal lists: create, rename, add chats, delete | ✅ | ⬜ | Android: create and delete (adding chats not tried) |
| 2.5 | Long-press menu: pin, mute, favourite, archive (toast), mark unread, lock | ⚠️ | ✅ | Android: pin, archive, unarchive work and are fast; the archive toast never shows (T7) · iPhone: archive / unarchive with toasts |
| 2.6 | Search chats and messages; type and date filters | ⚠️ | ⬜ | Android: chats + messages, type chips, result opens at the message; no clear (×) in the search box (T17) |
| 2.7 | New chat menu: contacts, chat by number (country code), group, family circle, join with invite, broadcast | ✅ | ⬜ | Android: menu: contacts, chat, group, family circle, join, broadcast; new chat by number shows 🇵🇰 +92 and reads a local number (opened QA Gamma) |
| 2.8 | Locked chats entry (code, then list) | ✅ | ⬜ | Android: entry shown (1 locked) |
| 2.9 | Invite card at the end of the list, hidden while searching | ✅ | ⬜ | Android: hidden while searching; shown at the end in Favourites |
| 2.10 | Message requests row and sheet | ⛔ | ⬜ | Android: no pending request on the QA server to show (tested 1 Dec) |

## 3. Chat screen

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 3.1 | Header: name, presence, profile card, search, starred, media, options | ✅ | ⬜ | Android: options sheet; search; name/presence |
| 3.2 | Timeline: date separators, sender names in groups, jump to latest, load older | ✅ | ✅ | Android: date separator, jump to latest · iPhone:  |
| 3.3 | Send text; ticks sent → delivered → read (other person by script) | ✅ | ✅ | Android: 1 tick → 2 blue live after all 3 members read (API) · iPhone: encrypted send, ~8 s on the dev build |
| 3.4 | Send twice quickly: no voice recording starts | ✅ | ⬜ | Android: release build: second tap ignored, mic later records |
| 3.5 | Composer: grows, formatting, draft kept per chat, @mention | ✅ | ⬜ | Android: @mention suggestions, coloured mention sent |
| 3.6 | Typing / recording indicator from the other person | ✅ | ⬜ | Android: "QA Beta is typing…" in the header (live socket script) |
| 3.7 | Pinned bar (tap jumps) | ✅ | ⬜ | Android: bar appears; gone when the message is deleted |
| 3.8 | Chat options: disappearing, wallpaper, notifications, lock, clear history | ✅ | ⬜ | Android: wallpaper colour with dark tint; reset to default |
| 3.9 | Blocked chat: Unblock bar | ✅ | ⬜ | Android: Unblock bar replaces the box; Unblock brings it back |
| 3.10 | Offline send: waits, sends when back; failed → Retry / Discard | ✅ | ⬜ | Android: true offline (cold start, no link): bubble with a clock at once, sent on reconnect. Chat opened offline was empty (T31, fixed) |

## 4. Message actions

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 4.1 | Long-press menu with preview | ⚠️ | ✅ | Android: reactions + all actions, opens at once; no preview of the message (T9); keyboard opens by itself after the menu closes (T12) · iPhone: preview at the top ("You" + text) |
| 4.2 | Reply; tap the quote jumps to the message | ⚠️ | ⬜ | Android: swipe to reply, quote jump with glow; reply bar says "QA Alpha" for your own message (T10); reply text right-aligned (T11); glow covers the date line (T13) |
| 4.3 | Copy ("Copied") | ✅ | ✅ | Android: clipboard has the text · iPhone: "Copied" toast |
| 4.4 | Edit; "edited" label; list line follows | ✅ | ⬜ | Android: edited label, server updated |
| 4.5 | React (quick row + full picker) | ✅ | ⬜ | Android: heart |
| 4.6 | Forward to another chat | ⚠️ | ⬜ | Android: forwarded to QA Beta (server); no confirmation shown (same cause as T7) |
| 4.7 | Star; Starred screen; jump to the message (highlighted) | ✅ | ⬜ | Android: star icon on the bubble |
| 4.8 | Pin (24 h / 7 d / 30 d), unpin | ✅ | ⬜ | Android: 24 h, bar shows |
| 4.9 | Remind me | ⚠️ | ⬜ | Android: choices shown; not set (needs notification permission, owner's call) |
| 4.10 | Message info | ✅ | ⬜ | Android: 3 readers with times |
| 4.11 | Select many → star / delete | ⚠️ | ⬜ | Android: select mode works; composer and keyboard stay up (T12) |
| 4.12 | Delete for me / for everyone | ✅ | ⬜ | Android: for everyone: "deleted" bubble, server marked |
| 4.13 | Report a message | ✅ | ⬜ | Android: reason "other", report 7 on the server |

## 5. Photos, videos, files

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 5.1 | One photo with caption (plain chat) | ✅ | ⬜ | Android: single photo sent first time |
| 5.2 | Several photos at once | ❌ | ⬜ | Android: 2 photos (one rotated) + caption: first send "Not sent" file_missing, Retry works (T16); title "2 عناصر" (T14), "KB 126" (T15) |
| 5.3 | Photo in an encrypted chat | ✅ | ⬜ | Android: sent; server holds only encrypted media |
| 5.4 | Edit before sending: rotate, crop, draw, hide; SD / HD | ✅ | ⬜ | Android: rotate applied |
| 5.5 | Video send, preview picture, player | ⚠️ | ⬜ | Android: encrypted video sent with preview, plays; big preview in the send sheet is blank (T22) |
| 5.6 | Document send, open / share | ✅ | ⬜ | Android: encrypted .txt sent, opens to the share sheet |
| 5.7 | Full-screen viewer: swipe, zoom, share, "Show in chat" | ❌ | ✅ | Android: swipe, double-tap zoom, counter, sender/time work; no share / save / "Show in chat" at all (T21); light nav bar under the black viewer (T20) · iPhone: Share opens the iOS sheet (Save Image); Show in chat |
| 5.8 | View-once photo | ✅ | ⬜ | Android: sent, "not opened yet" card |
| 5.9 | Chat media gallery | ❌ | ✅ | Android: encrypted group: Media tab says "No media yet" although photos/video/file were sent (T24) · iPhone: encrypted group: 5 photos/videos |
| 5.10 | Upload progress, cancel | ⛔ | ⬜ | Android: needs a large file to see progress / cancel; tested 1–3 Dec |
| 5.11 | Video trim / mute | ⛔ | ⛔ | Not built (decided 3 Dec) |

## 6. Voice messages

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 6.1 | Tap to record (locked), pause, listen, carry on, send | ✅ | ✅ | Android: tap: locked recording, pause, listen, carry on, send (0:10) · iPhone: tap: recording bar and timer (simulator mic is silent); discarded |
| 6.2 | Hold to record, slide to cancel, slide up to lock | ✅ | ⬜ | Android: slide to cancel (nothing sent), hold and let go sends; after a held one, tap-to-record stopped at once (T28, fixed) |
| 6.3 | Draft kept when leaving the chat | ✅ | ⬜ | Android: paused draft kept after leaving and coming back; delete |
| 6.4 | Bubble: play, playhead, speed 1x/1.5x/2x, played mark | ✅ | ⬜ | Android: play, playhead, 1.5× |
| 6.5 | Next voice note plays by itself | ✅ | ⬜ | Android: second note starts by itself |
| 6.6 | Waveform shape | ⛔ | ⛔ | Emulator / simulator microphones record silence: needs a real phone · iPhone: simulator mic silent |
| 6.7 | Voice-to-text | ⛔ | ⛔ | QA server runs without the AI key |

## 7. Cards

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 7.1 | Emoji tab: categories, recent, skin tone (long press) | ✅ | ✅ | Android: categories, recent, skin-tone row on long press, emoji into the box · iPhone: categories, skin tone on long press |
| 7.2 | Stickers | ✅ | ⬜ | Android: sticker sent |
| 7.3 | GIFs | ⛔ | ⛔ | No GIPHY key on the QA server |
| 7.4 | Poll: create, vote, close | ✅ | ⬜ | Android: create (after the sheet moved under the keyboard: fill one field at a time), vote, close |
| 7.5 | Link preview | ✅ | ⬜ | Android: preview while typing, card in the bubble; English title right-aligned (T26, fixed) |
| 7.6 | Contact card (typed) | ✅ | ⬜ | Android: typed card sent; keyboard came back after the sheet (T27, fixed) |
| 7.7 | Location: current place; live location start / stop | ⚠️ | ⬜ | Android: permission refused (owner's call): clear message + Open settings; current place / live not run |

## 8. Groups and family

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 8.1 | Create a group (name, photo) | ✅ | ⬜ | Android: encrypted group created ("1 member (you)") |
| 8.2 | Group info: members, roles, make admin, remove | ⚠️ | ⬜ | Android: members, owner badge, member options (message, make admin, transfer, remove); light nav bar under this sheet (#30 / T20) |
| 8.3 | Invite code: copy, share, new code; join with a code (wrong code error) | ✅ | ⬜ | Android: invite code, copy, share link, send to contact shown |
| 8.4 | Group policies | ⚠️ | ⬜ | Android: rules listed; notification description cut off (T25) |
| 8.5 | Broadcast list: create, send | ✅ | ⬜ | Android: broadcast to "Family news": "Sent.", one encrypted message per person |
| 8.6 | Family circle: info, description | ✅ | ⬜ | Android: family info, "Add a family description", members, invite |
| 8.7 | Memory tab: summary, timeline, archive search | ✅ | ⬜ | Android: summary, timeline, archive, search "Sara" finds the wedding |
| 8.8 | Family story (year picker, read) | ⚠️ | ⬜ | Android: year picker opens on 2025 (#28 fixed); Read still opens the browser (known) |
| 8.9 | Albums | ✅ | ⬜ | Android: album card in the archive; counts "1 photos / 1 years" (T35, fixed) |
| 8.10 | Sealed letters: create, list, erase | ✅ | ⬜ | Android: screen opens (create/list/erase tested 3 Dec) |
| 8.11 | WhatsApp import | ✅ | ⬜ | Android: entry in the archive (import tested 3 Dec) |
| 8.12 | Plans | ⚠️ | ⬜ | Android: plans live in the circle's storage card; not opened this round |

## 9. Encryption and devices

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 9.1 | Encrypted chat: send / read on both phones | ⬜ | ✅ | Android: needs the iPhone · iPhone: reads Android's encrypted text, photos, file, view-once, reaction; Android reads the iPhone's |
| 9.2 | Security sheet: safety number, QR | ⚠️ | ⚠️ | QR scan needs a camera · Android: safety number for a member with no active device shows the wrong "keys do not match, sending stopped" text (T23) · iPhone: "Pick a member" did nothing: a second sheet cannot open over a sheet on iOS (T37, fixed: the list opens in place) |
| 9.3 | My devices list | ✅ | ⬜ | Android: list with both devices, this device marked; label "Android 36" was saved on 3 Dec before #25 |
| 9.4 | Recovery code screen | ✅ | ⬜ | Restore itself done 3 Dec; not repeated (signs out) · Android: recovery section shown (no new code made: it would change the backup) |

## 10. Privacy, safety, settings

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 10.1 | Block / unblock | ✅ | ⬜ | Android: block (confirm) and unblock |
| 10.2 | Privacy: last seen, read receipts | ✅ | ⬜ | Android: last seen saved on server; switches |
| 10.3 | Chat lock: set code (asks for the phone's lock first), open, remove | ✅ | ⬜ | Android: locked chat asks for the code, opens in a few seconds; signing out asks for a new code later (by design) |
| 10.4 | Appearance: dark / light / system; text size; animations; wallpaper | ✅ | ✅ | Android: dark applies at once; sun/moon icons; status bar OK after the switch · iPhone: dark and Larger apply; voice bars vanished after the switch (T40, fixed) |
| 10.5 | Language: Arabic ⇄ English (restarts by itself) | ✅ | ✅ | Android: English: restarts by itself, left-to-right; back to Arabic the same way · iPhone: Arabic: restarts by itself, right-to-left |
| 10.6 | Notifications settings screen | ⚠️ | ⬜ | Android: preview switch works; "turn on notifications" not pressed (system permission = owner's call) · iPhone: not run on iPhone (same screen as Android) |
| 10.7 | Storage and data | ⚠️ | ⬜ | Android: sizes per chat; two rows both "QA Beta" (T4); clean-up preselects Video for a files-only chat (T5); nothing deleted |
| 10.8 | Help: send a report, see answers | ⚠️ | ✅ | Android: message sent, case shown; report titles in English "Your report" (T3) · iPhone: "Your report" in English |
| 10.9 | Push notifications | ⛔ | ⛔ | Needs Expo / APNs / FCM credentials |
| 10.10 | Local reminder notification | ⛔ | ⬜ | Android: needs notification permission (owner's call) |

## 11. Whole-app checks

| # | Test | Android | iPhone | Notes |
|---|---|---|---|---|
| 11.1 | Dark mode on every screen visited | ✅ | ✅ | Android: every screen visited in dark · iPhone: chat, You, sheets in dark |
| 11.2 | English left-to-right on every screen visited | ✅ | ✅ | Android: chat list, chat, You, archive, sealed, broadcast in English · iPhone: English throughout, then Arabic |
| 11.3 | Large text: nothing cut off | ✅ | ✅ | Android: lists and You grow; chat text did not (T33, fixed) · iPhone: message text grows |
| 11.4 | Back button / gesture everywhere | ✅ | ⬜ | Android: back from chats, sheets, info, archive, viewer |
| 11.5 | Speed: taps answer at once (release build) | ✅ | ⬜ | Android: release build answers at once |

---

## Issues found (T-numbers)

| # | Where | What happens | Phone | Severity |
|---|---|---|---|---|
| T1 | Account – about line | With the keyboard open, the first tap on Save only closes the keyboard; a second tap saves. | Android | Low |
| T2 | Account – two-step PIN | A new PIN is asked for once, with no second entry to confirm it: a typo locks the person out of their next sign-in. | Android | Medium |
| T3 | Help | Report cards are titled "Your report" in English inside the Arabic app. | Android | Low |
| T4 | Storage and data | Two rows are both called "QA Beta" (the plain and the encrypted chat) with nothing to tell them apart. | Android | Low |
| T5 | Storage – free up space | The chooser preselects "Video" even for a chat that holds only files. | Android | Low |
| T7 | Chat list – archive | The "Archived" / "Unarchived" toast never appears: it is sent while the menu sheet is still open, so it is drawn inside that sheet and closes with it (src/Chats.tsx:513, feedback.tsx). Same for "Forwarded". | Android | Low |
| T8 | Chat list – filters | When the Archived filter empties (last chat unarchived), its chip disappears, no chip is selected and "All" is scrolled out of view. | Android | Low |
| T9 | Message menu | The long-press menu shows no preview of the message it acts on. | Android | Low |
| T10 | Reply | Replying to your own message, the reply bar and the quote say "QA Alpha" instead of "You". | Android | Low |
| T11 | Reply bubble | In a reply bubble the English reply text is right-aligned, while English text elsewhere is left-aligned. | Android | Low |
| T12 | Chat – keyboard | After any message-menu action (react, copy, pin, select) the keyboard opens by itself; in select mode the composer and keyboard stay up. | Android | Medium |
| T13 | Jump to a message | The glow also covers the date separator above the message. | Android | Low |
| T14 | Send preview | "إرسال 2 عناصر": Arabic needs the dual, "عنصرين". | Android | Low |
| T15 | Send preview | Size shows as "KB 126" (number and unit swapped in Arabic). | Android | Low |
| T16 | Photos – send | Two photos (one rotated) with a caption: the first send fails "Not sent" (log: file_missing, 0 bytes read); Retry sends. A single unedited photo sends first time. Likely the checksum reads the edited file before it is written. | Android | High |
| T17 | Chat list – search | No clear (×) button in the search box; the search text stays after leaving a chat. | Android | Low |
| T18 | Encryption after offline start | Start the app with no connection, then let it reconnect: chats recover, but encryption stays "Preparing encryption on this device…" and every encrypted chat shows only "🔒 new message" until the app is closed and opened again. | Android | High |
| T19 | Start | The splash screen follows the phone's theme, not the app's (light splash before a dark app). | Android | Low |
| T20 | Viewer / sheets – Android nav bar | Light grey Android navigation bar under the black photo viewer and under the member-options sheet in dark mode (#30 still open). | Android | Low |
| T21 | Photo viewer | No share, save or "Show in chat" (src/Viewer.tsx has none), though APP-PARITY.md ticks them. | Android | Medium |
| T22 | Send preview – video | The big preview of a video is a blank box with a play button (the small thumbnail shows the picture). | Android | Low |
| T23 | Encrypted group – safety number | QA Enc Test, member QA Expiry: the safety-number sheet says "a member's key does not match the server's directory, sending stopped to protect you", while sending works. Cause found: QA Expiry's only device was revoked (1 Dec), and src/Security.tsx shows the key-mismatch text for *any* error from safetyNumber(). The right message is that this person has no device that can receive encrypted messages yet; the chat itself shows nothing about it. | Android | Medium |
| T24 | Group info – media | In an encrypted group the Media tab says "No media yet" although photos, a video and a file were sent. Cause: src/CircleSettings.tsx:45 lists the server's /media and shows the files directly; in an encrypted chat the server holds only encrypted files, so the phone would have to build the gallery from the decrypted messages. | Android | Medium |
| T25 | Group info – settings | The notifications row's description is cut off with "…". | Android | Low |

| T26 | Cards | English poll questions, link titles, contact names right-aligned in Arabic (same cause as T11). | Android | Low |
| T27 | Chat – keyboard | After the attach or sticker sheet closes the keyboard came back (as T12, from those buttons). | Android | Low |
| T28 | Voice – tap to record | After one hold-to-record, every later tap-to-record stopped at once and was dropped (the held recording's "send" stayed in the chat's state and ended the next recording). | Android | High |
| T29 | Offline send | Not a bug: truly offline the message shows at once with a clock and goes on reconnect (an earlier try kept an open connection). | Android | — |
| T30 | Memory – offline | Offline the Memory tab showed the "your family's memory starts here" welcome, as if empty. | Android | Low |
| T31 | Chat – offline | A chat opened with no connection was empty (only new messages showed); the list is kept, the chat was not. | Android | Medium |
| T32 | You – rows | "Storage and data" subtitle cut off ("…freeing up s…"). | Android | Low |
| T33 | Text size | "Larger" grew lists and settings but not the message text in chats (fixed at 16). | Android | Medium |
| T34 | Sign out | A blank screen for ~15 s after confirming sign-out. | Android | Medium |
| T35 | Albums | "1 photos", "1 years" (English) and "1 صور" (Arabic). | Android | Low |

| T37 | Encryption sheet (group) | iPhone: "Pick a member to compare the safety number" did nothing — iOS shows one sheet at a time, so the picker sheet never opened over the encryption sheet. | iPhone | Medium |
| T38 | Account – change number | Plain field with a fixed UAE example ("+971 50 000 0000"); a local number was not read in the phone's country (sign-in and New chat do). | Both | Low |
| T39 | Account – two-step PIN | After the T2 change, the second ("again") row took the focus, so the first digits went into it. | iPhone (both) | Medium |
| T40 | Voice notes – theme | iPhone: after switching theme, voice-note bars were missing in the first chat opened, until it was opened again. | iPhone | Low |
| T41 | Text direction – iPhone | iPhone: English text in Arabic still sat on the right in poll questions and the link preview above the box (and every other place T26 fixed on Android). iOS's writingDirection 'auto' orders the letters but does not move the line. | iPhone | Medium |

---

## Progress log

- 8 Dec, Android (release QA build): sections 1–5 and part of 10 run; T1–T19 logged (T6 was the encrypted-preview symptom, folded into T18).

## Fixes (8 Dec, evening) — shared code, so Android and iPhone both get them

| # | Fix | Where | Checked on Android (release build) |
|---|---|---|---|
| T1 | Not reproduced in code: the sheet already passes taps through while the keyboard is open; the first tap most likely hit where Save had been before the keyboard moved the sheet. Re-check on the phone. | — | ✅ one tap saves with the keyboard up (server updated); the "Saved" toast now sits above the keyboard |
| T2 | A new PIN is typed twice; Save stays off until both match ("The two PINs do not match"). | Account.tsx, i18n | ✅ second row, mismatch message, Save off |
| T3 | Report answers titled "Your report" / "بلاغك" are shown in the language used now (app and web, 19 packs). | Account.tsx, web You.tsx, i18n | ✅ "بلاغك"; English replies now left-aligned |
| T4 | Encrypted chats carry a lock in Storage and data (the server now returns `encrypted`). | server/routes/storage.ts, Storage.tsx | ✅ lock on encrypted rows |
| T5 | Free up space starts on the kind the chat holds most of. | Storage.tsx | ✅ "Files" preselected for a files-only chat |
| T7 | Toasts are sent a moment later, after a closing sheet has let go: "Archived", "Unarchived", "Forwarded", "Copied" now show. | feedback.tsx | ✅ "Archived…", "Back in the list", "Copied" seen |
| T8 | The Archived chip stays while it is chosen; "All chats" in the empty state scrolls All back into view. | Chats.tsx | ✅ chip stays; "All chats" brings All back into view (scroll waits for the re-laid row) |
| T9 | The menu starts with the message it acts on: who wrote it ("You" for yours) and its first two lines, or what it is (photo, video, voice note, file, card). | MessageActions.tsx | ✅ "You" + first lines at the top of the menu |
| T10 | Your own message is "You" in the reply bar and in the quote. | ChatScreen.tsx, Bubble.tsx | ✅ "رد على أنت" and "أنت" in the quote |
| T11 | Text aligns to its own first letter on Android (bubbles, quotes, archive and memory cards). | textDir.ts, Bubble/Archive/Memory | ✅ English reply text and quote on the left; reply bar too |
| T12 | Opening the message menu takes the box's focus first, so the keyboard no longer pops up after React / Copy / Pin / Select. | ChatScreen.tsx | ✅ react with the box focused: keyboard stays down |
| T13 | The jump glow is on the message only, not the day label. | ChatScreen.tsx | ✅ glow on the message row only |
| T14 | Arabic counts: "إرسال عنصرين", "إرسال 3 عناصر", "إرسال 11 عنصراً". | Attach.tsx, i18n | ✅ "إرسال عنصرين" |
| T15 | Sizes are isolated left-to-right ("126 KB"). | Attach.tsx | ✅ "126 KB" |
| T16 | An empty read from a fresh file handle is tried once more through a new handle (checksum and upload); the file and offset are logged if it still fails. | uploads.ts | ✅ two photos (one rotated) + caption sent first time, plain and encrypted chat, no upload warnings (was intermittent: keep an eye on it) |
| T17 | Search box has a clear (×) button. | ui.tsx (Field clearable), Chats.tsx | ✅ × clears the search |
| T18 | Encryption that could not start for lack of a connection tries again when the connection is back (live socket open, app to the front, every 20 s); the engine no longer reads "offline" as "encryption off". | e2ee.ts, core/e2ee-device/engine.ts | ✅ offline start, reconnect: encrypted previews and chats decrypt within ~30 s, no restart |
| T19 | Android 12+: the app's theme is handed to the system (UiModeManager.setApplicationNightMode), which keeps it for the start screen. iPhone: the launch screen is fixed by iOS and cannot follow an app setting. | modules/tamtim-night, app/_layout.tsx | ✅ second start after the app set dark: dark start screen |
| T20 / #30 | Same module: sheets' windows read the system's night setting, now the app's. The photo viewer and video player hide the navigation bar while open (full screen). | modules/tamtim-night, immersive.ts, Viewer.tsx, VideoPlayer.tsx | ✅ dark bar under member options and other sheets; viewer full screen (Android shows its one-time "Viewing full screen" tip), bar back after closing |
| T21 | Viewer: Share (system sheet, which also saves) and "Show in chat" (jumps to the message). | Viewer.tsx, ChatScreen.tsx | ✅ Share opens the system sheet with the decrypted photo; Show in chat jumps to the photo |
| T22 | A video's big preview in the send sheet is a frame taken from it. | Attach.tsx | ✅ frame from the video |
| T23 | A member with no device in the chat gets a plain explanation; the "keys do not match, sending stopped" alarm is kept for a real key clash. | Security.tsx, i18n | ✅ plain "no device yet" text for QA Expiry |
| T24 | Encrypted chats: the Media tab is built from the decrypted messages loaded in the chat (photos and videos; view-once left out). | CircleSettings.tsx, ChatScreen.tsx | ✅ two photos and the video in the encrypted group's Media tab; tap opens the viewer |
| T25 | Row descriptions wrap in full. | ui.tsx (ListRow) | ✅ full description |

Checks: type checks (app, web/server) clean. Full test run: 901 pass, 4 todo, 1 fail: the link-preview "gigabyte page" timing test (4.7 s under the Mac's load); server/media.test.ts alone: 31/31 pass.
Also fixed while re-testing: toasts inside a sheet sit above the keyboard; English text in Help replies and the reply bar aligns left.
Build note: the QA release build needs a temporary android/app/src/release manifest allowing http to the local QA server; it was created for each build and deleted right after (none left). The new native module (modules/tamtim-night) needs a native rebuild (EAS/gradle) for the store builds; Expo autolinks it, no prebuild change.
Not done yet: the rest of the Android checklist (voice, emoji/stickers, polls, links, contact, location, broadcast, new group, devices, block, chat lock, English, large text) and the whole iPhone pass.

### Second fix round (8 Dec, late) — checked on Android (release build)

| # | Fix | Checked |
|---|---|---|
| T26 | alignOwn() for poll questions and options, link titles and descriptions, contact names, import summaries, voice transcripts | ✅ link title and contact name on the left |
| T27 | The attach and sticker buttons take the box's focus first | ✅ |
| T28 | The recorder only acts on an end given while it runs; the chat clears it when a recording starts, is sent or is cancelled | ✅ held send, then tap: recording runs (0:03) |
| T30 | Memory keeps its last list on the phone; offline it shows that list with "No connection · Retry" instead of the welcome | ✅ notice + Retry |
| T31 | The last 60 messages of the 30 most recent plain chats are kept on the phone and shown when the chat cannot load; never encrypted chats (their words would sit decrypted in ordinary storage); removed on sign-out | ✅ QA Friends shows its messages offline |
| T32 | Row subtitles on two lines | ✅ |
| T33 | Message text, quote and the message box follow the text size | ✅ "Larger" grows the bubbles and the box |
| T34 | Sign-out shows the sign-in screen first; the server is told and push switched off in the background. The real cost was the sign-in screen itself: its country list (every country named twice through Android's Intl) was built while still closed; now only when first opened | ✅ sign-in screen within 1 s of confirming (was ~15 s); cold start signed out ~8 s (was ~20 s); the server session was removed |
| T35 | Counts in words: one / two / 3–10 / 11+ (Arabic), 1 / many (English) | ✅ "صورة واحدة", "سنة واحدة" |

Checks after the second round: type checks clean; full test run 902 pass, 4 todo, 0 fail. App left signed in as QA Alpha, Arabic, dark, normal text.

### iPhone pass (8 Dec, evening) — iPhone 17 simulator, dev build on the same QA server

Most fixes are in shared code and were re-checked on the iPhone: T2/T39, T3, T7, T8, T9, T21, T23 (via T37), T24, T33, encrypted send and read both ways.
Fixed during the pass:

| # | Fix | Checked |
|---|---|---|
| T37 | The member list opens inside the encryption sheet instead of a second sheet (works the same on Android) | ✅ iPhone: list opens in place, QA Expiry shows the "no device yet" text (T23) |
| T38 | Change number reads a local number in the phone's country (shared `withCountry` from country.ts, also used by New chat); the example shows the phone's flag and code | type check |
| T39 | The "again" row appears (and takes the focus) once the new PIN is complete; changing the PIN clears it | ✅ iPhone |
| T40 | The waveform rows are built on every render instead of kept in a memo | ✅ iPhone: bars there right after switching to light |
| T41 | alignOwn() now sets the side on both phones (plus writingDirection 'auto' on iOS); Android unchanged | ✅ iPhone: poll questions, link title, message-menu preview, Memory cards on the left |

9 Dec: polls on the iPhone ✅ (vote, change vote, create). The link preview shows while typing; sending it was cut short when another project (Spotwell) took over the same simulator, so the rest waits until it is free.

Not run on the iPhone: offline start (would need the QA server stopped), sign-out, sending a link, contacts, location, push and reminders (permissions are the owner's call).
Checks: type checks clean; full test run 902 pass, 4 todo, 0 fail. Nothing committed.

### Plan for the next iPhone pass (10 Dec) — the 71 rows cut down by where iOS can actually differ

71 rows in the matrix above are still ⬜ for iPhone. They do not all carry the same risk: almost all of the app is
one codebase, so a row that was green on Android can only fail on iPhone where iOS-specific code or an iOS-only
interaction is involved. Only twelve files hold an iOS branch at all — `push.ts`, `Login.tsx`, `ui.tsx` (Sheet),
`immersive.ts`, `ChatScreen.tsx`, `textDir.ts`, `Formatted.tsx`, `e2ee.ts`, `Contacts.tsx`, `CodeBoxes.tsx`,
`CircleSettings.tsx`, `Cards.tsx` — and the two classes that have actually bitten us both live there:

- **A second screen over an open sheet.** iOS presents one at a time, which is what T37 was. The answer in this
  codebase is `Sheet`'s `onClosed` (it waits 350 ms on iOS before handing over) and, for a confirm or a toast
  raised from inside a sheet, the host that `setSheetExtras` renders inside the sheet itself. Both are in place
  and commented, so the risk is a *new* native presentation that forgets the hand-off, not the old ones.
- **Which side a line of text starts on.** iOS's `writingDirection: 'auto'` orders the letters but does not move
  the line, which is what T26 and T41 were. The answer is `alignOwn()` in `textDir.ts`, used with `ltr()` for
  values. Risk: a screen that sets `writingDirection` by hand without it.

**Test these first** (sheet-driven, gesture-driven, or iOS-branching): 3.5 composer and @mention · 3.8 chat
options · 4.1–4.13 the message menu and everything it opens · 5.5 video player · 6.2 hold to record, slide to
cancel and lock · 7.2 stickers · 7.4 poll · 7.5 link preview · 7.7 location and live location · 8.2 group info
and member options · 10.3 chat lock · 10.6 notifications · 10.10 the local reminder · 11.4 back gesture (iOS
swipes, Android has a button: genuinely different) · 11.5 speed in a release build.

**Lower risk, shared code already green on Android and covered by server tests** — worth a quick look, not a
careful one: 4.2 reply · 4.4 edit · 4.7 star · 4.12 delete · 8.1 create a group · 8.3 invite code · 8.5
broadcast · 8.6 family circle · 8.9 albums · 8.10 sealed letters · 9.1 encrypted send and read · 9.3 devices ·
10.1 block · 10.2 privacy · 10.7 storage.

**Still blocked, not worth a row:** 7.2 GIFs (no GIPHY key), voice-to-text (no AI key), 10.6/10.10 push proper
(no APNs credentials), video trim (iOS system trimmer only, and the simulator returns nothing).

### Pre-TestFlight pass (9 Dec, afternoon) — iPhone 17 simulator

Checked ✅: chats list; poll vote, change and create; link sent with its preview; contact card (typed); photo from the library; text, reaction, reply; encrypted send and read after signing out and back in; Memory; Account; sign-out (sign-in screen in about 1 s) and sign-in; start with no server (list from the phone, "No connection" note) and recovery by itself when it is back; voice note (0:08).

| # | Issue | Fix | Checked |
|---|---|---|---|
| T42 | Replying to your own message, the bar read "رد على أنت" | Its own text: "رد على رسالتك" / "Replying to yourself" | type check |
| T43 | A chat that could not load (no connection, nothing kept on the phone) said "No messages yet, write the first message" | "Couldn't load the messages · They will show here when the connection is back" | ✅ iPhone, offline |

Not a bug: the "a device was added to your account" pill in QA Enc Test is the 3 Dec notice (the Android phone was added); the app keeps its last notices at the newest end of the chat. No new device on the server since 3 Dec.
Noted, not changed: the app's tagline differs between the splash ("بذاكرة لا تنسى"), the sign-in screen ("بذاكرة تدوم") and the Account footer ("بذاكرة تبقى للأجيال").
Checks: type checks clean; full test run 902 pass, 4 todo, 0 fail. Nothing committed.
