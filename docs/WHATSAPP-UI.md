# Making Tamtim's UI match WhatsApp

Written 11 Dec 2026. Compared: the picture Nabeel sent (WhatsApp on iPhone and Android), the approved plan
(`docs/WHATSAPP-PARITY.md`) and the Tamtim app running on an iPhone 17 Pro Max simulator, in English, light mode.

This file is about how the screens **look and behave**. Missing features are in `docs/WHATSAPP-PARITY.md`; here they
are marked **needs feature**.

**How each screen was checked**
- 👁 seen on the simulator today
- 📄 from the code only, still to be looked at on a phone
- The picture shows three WhatsApp screens: chat list, open chat, attach panel. For every other screen, "WhatsApp"
  below is from general knowledge and must be checked against a real phone before building.

---

## 1. Rules

1. Same layout, sizes, spacing, colours and behaviour as WhatsApp, on iPhone **and** on Android. The two are different:
   the picture shows a different top bar, tab order and button position on each.
2. **Not copied:** WhatsApp's name, logo, "Meta AI" ring, its wallpaper drawing, its sticker art and its icon files.
   We draw our own in the same style. Copying those risks rejection by Apple and Google, and a legal complaint from Meta.
3. The family features stay (Memory, archive, sealed letters). They move to places that don't disturb the WhatsApp layout.
4. No empty tabs in a store build. Updates and Calls appear when they work; Apple rejects placeholder screens.
5. Every item works in Arabic (mirrored), dark mode and large text before it is ticked.

## 2. Decisions needed from the client

| # | Question | Recommendation |
|---|---|---|
| 1 | ~~Colours~~ | **Decided 11 Dec:** WhatsApp's own colours, light and dark. Gold stays in Memory and the logo. |
| 2 | Five tabs are Updates, Calls, Communities, Chats, Settings. Where does Memory go? | Call the Communities tab **Family**: family circles, Memory, archive, sealed letters, and communities later. |
| 3 | Family circles have their own section and square pictures. WhatsApp has one list with round pictures. | One list, all round, plus a "Family" filter. |
| 4 | Meta AI in the search box? | No. Plain "Search". |

---

## 3. Colours (app: done 11 Dec)

The client chose WhatsApp's own colours for light and dark. The values come from the stylesheet WhatsApp Web serves, and
are in `mobile/src/theme.ts` (each with WhatsApp's name for it) and `web/src/styles.css`.

| What | Light | Dark |
|---|---|---|
| Page (phone) | `#ffffff` | `#0a0a0a` |
| Page behind cards | `#f7f5f3` | `#0a0a0a` |
| Card, sheet | `#ffffff` | `#161717` |
| Search box, fields | `#f7f5f3` | `#242626` |
| Text, secondary text | `#0a0a0a`, `#666666` | `#fafafa`, `#959393` |
| Divider | `#e5e5e5` | `#2d2e2e` |
| Main green, text on it | `#1daa61`, white | `#21c063`, `#0a0a0a` |
| Green text and links | `#1b8755` | `#21c063` |
| Chosen filter, its text | `#d9fdd3`, `#15603e` | `#103529`, `#d9fdd3` |
| My bubble, their bubble | `#d9fdd3`, `#ffffff` | `#144d37`, `#242626` |
| Chat background, drawing | `#f5f1eb`, `#eae0d3` | `#161717`, `#222323` |
| Read ticks | `#007bfc` | `#53bdeb` |
| Red | `#ea0038` | `#fb5061` |

- [x] App: light and dark, checked on the iPhone simulator
- [ ] App: Android, sign-in, splash and the screens marked 📄
- [x] Remove shadows, dashed frames and extra rings: cards are flat, view-once, broadcast, archive, import and invite code have no dashed frame
- [ ] Filled icons where WhatsApp uses filled ones (selected tab, camera, attach panel)
- White on the light green is about 3:1, under the 4.5:1 accessibility guideline. It is WhatsApp's own pairing and the
  client's choice.

---

## 4. Screen by screen: main screens

### 4.1 Chat list: done 11 Dec 👁 `mobile/src/Chats.tsx`

- [x] iPhone: ⋯ and green + above a large "Chats". Android: green "Tamtim", ⋮, and the green button bottom right
- [x] Grey search box, pale green chosen filter, small + for lists
- [x] One list by time, round pictures, people's real photos; the family has a filter and its own tab
- [x] Ticks on my own last message (blue when read), by the same privacy rules as in the chat (`lastTick` in `GET /api/circles`)
- [x] Filled icons, two-line preview on iPhone, one on Android
- [x] iPhone swipes: Unread and Pin, More and Archive (mirrored in Arabic)
- [x] Archived and Locked chats as rows at the top; one "Mute" that then asks for how long
- [x] Invite circles, section headings, padlock and the "Bring everyone closer" card removed
- [x] Camera button in the top bar: take a photo, then choose the chat ("Send to")
- [ ] Green ring round a picture: **needs feature** (Status)
- [ ] Android: check on a real Android build (the layout was previewed on the iPhone simulator)

### 4.2 Tab bar: done 11 Dec 👁 `mobile/src/Tabs.tsx`

- [x] iPhone: Family, Chats, Settings; flat grey bar, current icon filled black
- [x] Android: Chats, Family, with a pale green pill; Settings is under ⋮ and has a back arrow
- [x] Family tab: family chats and sealed letters first, Memory below
- [ ] Updates and Calls join when they are built. The client still has to confirm the Family tab (decision 2)

### 4.3 Open chat: done 11 Dec 👁 `mobile/src/ChatScreen.tsx`, `mobile/src/Bubble.tsx`

- [x] Slim header: back arrow, small round picture, name, last seen; a group shows its members' names
- [x] "Agent documenting" is now a small gold spark by the name, so family names are no longer cut off
- [x] Search and the family archive moved into ⋯ (they go into contact info when that page is built)
- [x] Smaller bubbles with a tail (at the foot on iPhone, at the head on Android), closer together
- [x] Time beside the text when there is room. Arabic in an English app, or English in an Arabic app, keeps it below
- [x] "Archived" tag is a small gold spark beside the time; time drawn on photos; stickers have their own time pill
- [x] Yellow encryption note at the top of encrypted chats; it opens the safety number
- [ ] Call buttons: **needs feature**

### 4.4 Message box: done 11 Dec 👁

- [x] iPhone: +, box with stickers, camera, microphone; the microphone becomes a green arrow when typing
- [x] Android: emoji, box, paperclip, camera, round green microphone (code only, to be checked on Android)
- [x] Recording bar: time and voice on one line, delete, pause, play and send under it. Checked on the iPhone simulator

### 4.5 Attach panel: done 11 Dec 👁 `mobile/src/Attach.tsx`

- [x] Opens in the keyboard's place with the chat still visible; white tiles with coloured icons
- [x] Photos and videos from one button; poll in groups
- [ ] Event: **needs feature**. Audio files on Android

### 4.6 Message menu (long press): done 11 Dec 👁 `mobile/src/MessageActions.tsx`

- [x] The message is lifted out of a blurred chat, reactions above it, a short menu below it
- [x] Reply, Forward, Copy, Edit, Info, Star, one Delete that then asks "for me" or "for everyone"
- [x] Under More: select messages, pin, remind me, archive this, report
- [ ] Android: WhatsApp puts these actions in the top bar; ours uses the same lifted menu on both phones

---

## 5. Screen by screen: the rest

| Screen | WhatsApp | Tamtim now | To do |
|---|---|---|---|
| Chat row menu 👁 `Chats.tsx` | Short menu; mute asks how long | Same | [x] Done |
| New chat 👁 `Contacts.tsx` | One page: search, ways to start, then contacts A to Z | Same; family circle, number, invite and broadcast are rows | [x] Done |
| Contacts 👁 `Contacts.tsx` | Plain rows; "Invite" as green text | Same page as New chat, with letters | [x] Done. [x] Letter index at the side (shows from 3 letters) |
| Contact info 👁 `ChatInfo.tsx` | Full page | Same: picture, quick buttons, about, media, starred, notifications, wallpaper, disappearing, lock, encryption, groups in common, clear, block, report. The number is not shown, because Tamtim does not give it out | [x] Done |
| Chat options 👁 | Rows inside contact info | Same; ⋯ is a short menu of shortcuts into it | [x] Done |
| Group info 👁 `ChatInfo.tsx` | One scrolling page | Same, with members in the list; a family circle adds its archive, memory keeper, family record, story and letters | [x] Done |
| New group 👁 `Contacts.tsx` | Choose people first, then name and picture | Same, for groups and family circles | [x] Done |
| Settings 👁 `Account.tsx` | "You" page: big round picture in the middle, name, number, edit button; plain rows | Same on the iPhone (15 Dec). Android keeps the small picture row, as WhatsApp Android does | [x] Done. [ ] QR button and settings search: needs feature |
| Settings order 👁 | Account, Privacy, Chats, Notifications, Storage, Help, Invite | Same; sign out and delete are inside Account | [x] Done |
| Profile page 👁 | Own page: picture, name, about, number | Same | [x] Done |
| Account 👁 | Rows, each its own page | Same | [x] Done |
| Privacy 👁 | Rows showing the current answer | Same, with a list of blocked people | [x] Done |
| Chats settings 👁 | Theme, text size, keep archived, backup | Same, without backup | [x] Done. Backup: **needs feature** |
| Notifications 👁 | Sound, preview, reactions, per messages and groups | Turn on, and preview | [ ] More rows; sounds: **needs feature** |
| Storage 👁 `Storage.tsx` | Usage bar, large files, then chats by size | Total, coloured usage bar, then chats by size | [x] Done. [x] Large files list (5 MB and over) |
| Linked devices 👁 | One page with the list | One page: sessions, and a row to the encryption devices | [x] Done. [ ] Plainer rows |
| Sign in 👁 `Login.tsx` | Welcome page, then one white page per step, centred text, green button at the bottom | Same, with our own logo. The new-account and PIN pages are still to be seen on a phone | [x] Done |
| Splash 👁 `AnimatedSplash.tsx` | Plain page, logo in the centre | Same: white, or near black in dark mode. The first still picture is part of the app build, so it changes with the next build | [x] Done |
| Photo viewer 👁 `Viewer.tsx` | Black page, name and date on top, strip below | Same: name, date and count on top, the chat's photos in a strip, share, reply, star and show in chat; pull down to close | [x] Done. [x] Tap hides the bars, double tap zooms |
| Photo editor 👁 `Attach.tsx` | Tools on top, caption below, green send | Same: full-screen black, HD, crop, rotate, draw on top, small pictures, caption and green send at the foot | [x] Done |
| Stickers, GIF, emoji 👁 `Stickers.tsx` | In place of the keyboard, three tabs | Same | [x] Done |
| Polls 👁 `Poll.tsx` | Round ticks, green bar, "View votes" | Same, and a full page to make one; voting works | [x] Done |
| Search 👁 `Chats.tsx` | Type chips (Photos, Links, Videos…), then results | Type chips, plain "No results" text | [x] Done |
| Starred 👁 `Starred.tsx` | Messages as bubbles, with the chat's name | Same | [x] Done |
| Pop-ups everywhere 👁 `ui.tsx` | Full pages inside settings; small menus elsewhere | Settings and chat info are pages now, and menu rows have plain icons | [x] Done |

**New screens (need the feature first):** Updates (status and channels), Calls list, voice and video call screens,
Communities, Event, camera screen.

**Family screens, kept and restyled to the new colours:** Memory 👁, Archive 👁, sealed letters, albums, family
record, import from WhatsApp, story book 👁 (opens inside the app since 15 Dec, like WhatsApp's links).

**Family tab 👁 `Memory.tsx` (15 Dec):** laid out like WhatsApp's Communities page. Green + in the corner, then for each
family its name, a "See all" button to the family's page, and three rows: the family chat, Sealed messages and Archive.
Memory stays under them.

---

## 5a. Android, checked on the emulator 15 Dec 👁 (Pixel 9 Pro XL, light, dark, Arabic)

Android-only changes (behind `Platform.OS === 'android'`; the iPhone is unchanged).

- [x] Chat list top bar: green "Tamtim", camera, ⋮ (camera added)
- [x] ⋮ opens a small drop-down at the top corner, not a bottom sheet (`DropMenu` in `ui.tsx`); also the chat's ⋮
- [x] Long press on a chat selects it: tick on the picture, top bar becomes back, count, pin, mute, archive, ⋮
  (mark unread, favourite, lock); tap more rows to add them; back key clears
- [x] Loading placeholder matches the list (round pictures, pill chips, no headings)
- [x] Settings: plain list, no chevrons, no grey bands, a line under each row saying what is inside; inner pages
  show their setting under the name; top bar title in plain large type with no line under it
- [x] Family tab: plain top-bar title and + icon; each family a white block with no lines (like communities)
- [x] New chat: no lines between rows
- [x] Open chat: fixed the time being drawn twice in every bubble (Android drew the hidden spacer); box sits a
  little above the navigation bar
- [x] Long press on a message: top bar with back, count, reply, star, delete, forward, copy, ⋮ (info, edit,
  select, pin, remind, archive, report); reactions above the message
- [x] Attach: a rounded card floating above the box, coloured round icons, three to a row (file, camera, photo,
  location, contact, poll)
- [x] Photo viewer, emoji panel: seen, fine
- [x] Emoji button turns into a keyboard icon while the panel is open (17 Dec, code; check on the Oppo)
- [x] Emoji panel tabs sit at the bottom on Android (17 Dec, code; check on the Oppo)
- [x] 17 Dec, code only (to check on the Oppo): Updates the WhatsApp Android way: plain top bar with ⋮, "Status" with the
  Family / Friends filter, statuses as a row of tall cards (Add status / My status first, the status itself as the
  picture, a ringed picture and the name), a small pencil above the green camera in the corner
- [x] 17 Dec, code only: Find your family is a full page with a back arrow and the title (no Done)
- [ ] Never seen on Android: Status viewer and its reply box with the keyboard, the status reply card, first-run
  contacts and notification prompts, invite by SMS
- [ ] Not yet looked at on Android: sign-in steps, splash animation, voice recording bar, polls, photo send screen,
  video player, contact/group info, Starred, Storage, Broadcast, Sealed, Import, family record

## 6. Website

Not looked at today. Known from the code: wide screens already show the list beside the open chat, and calls are
hidden (`web/src/calls.ts`).

- [ ] Same new colours as the app
- [ ] Thin icon bar on the far left: Chats, Calls, Updates, Family, Settings
- [ ] Contact info opens as a third column on the right
- [ ] Same chat rows, bubbles, message box and attach menu as above
- [ ] Walk every page against WhatsApp Web and add rows to this file

---

## 7. Order of work

1. Colours (section 3): app done
2. Chat list and tab bar: done
3. Open chat, bubbles, message box, attach panel: done
4. Contact info and group info pages: done
5. Message menu and row menu: done
6. Settings, profile, privacy and the other inner pages: done
7. Contacts, new chat, new group: done
8. Sign in and splash: done
9. Website layout
10. Updates, Calls and Communities, each with its feature

After each step: iPhone and Android, light and dark, English and Arabic.

## 8. Still to check

- [ ] Everything marked 📄 above
- [ ] Android: this comparison was made on iPhone only
- [ ] Dark mode and Arabic on every screen (14 Dec: chat list, chat, settings, starred, storage, family checked in light, dark and Arabic)
- [ ] Real screenshots of WhatsApp's inner pages, from a phone with a test account
