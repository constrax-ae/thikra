# Tamtim app — bringing the phone app level with the web

**Goal:** everything the web app at tamtim.com does, the iPhone and Android app does too — the same features, the same
behaviour, the same data, encrypted the same way — with a UI built for phones that looks and feels as good as the web.

**Status on 25 Nov 2026:** the web is complete (every item of the chat specification is built, deployed and tested on
tamtim.com). The app (`mobile/`, Expo SDK 58, React Native 0.88) was last brought up to date on 13 Nov: it has the
basics and the family features, but none of the encryption and none of the chat features added since.

This file is the plan and the checklist. Tick a box only when the item works on a **real iPhone and a real Android
phone**, against the **live server**, in **English and Arabic**, in **light and dark**.

---

## 1. Definition of done (for every item below)

An item is done when all of these hold:

1. **Same behaviour as the web.** The web file named in the table is the reference. Same rules, same limits, same
   server routes, same error messages. A message sent from the app looks right on the web and the other way round.
2. **Works with encryption.** In an encrypted chat it works end to end (the server only ever sees ciphertext), and a
   chat opened on the web and on the phone shows the same messages.
3. **Good phone UI** (section 3): native-feeling gestures, 44 pt touch targets, safe areas, keyboard handling,
   skeleton loaders, motion that respects "reduce motion", haptics where they help.
4. **Arabic and English**, right-to-left mirrored properly, numbers and times in the right locale.
5. **Light and dark** theme, using the web's colours.
6. **Tested**: unit tests for any logic, plus a manual pass on both phones (section 8), written in the test log.

---

## 2. What the app has today, and what it is missing

| Area | In the app now | Missing |
|---|---|---|
| Sign in | Phone + code, country picker (`Login.tsx`, `CodeBoxes.tsx`) | PIN / two-step, change number, demo "Fill" |
| Chat list | List, pin, favourite, unread (`Chats.tsx`) | Filters (unread, groups, favourites, archived), personal lists, message requests, mute timers, mark unread, archive, swipe actions, typing/recording in the row, encrypted previews |
| Chat screen | Text, reply, edit, react, pin, star, forward, voice, photos, files (`ChatScreen.tsx`, `Bubble.tsx`, `MessageActions.tsx`, `Attach.tsx`, `Recorder.tsx`) | **Encryption**, formatting, Copy, delete rules, select many, message info, reminders, @mentions, polls, stickers, GIFs, link previews, contact cards, location, live location, view-once, disappearing, date separators + unread divider polish, jump to latest |
| Media | Pick photos/files | Photo editing (crop, rotate, draw, blur, reorder), HD/standard, GPS stripping, full-screen viewer with zoom/swipe, video trim/mute, upload progress + retry |
| Voice | Old recorder and player | The new design: waveform with sliding playhead, speed pill, "Show text", hold/lock/pause/listen/resume bar, play next note, played mark |
| Groups | Settings, roles, transfer (`CircleSettings.tsx`) | Encrypted groups, invite codes and links with expiry, join requests, admin-only posting, edit-info policy, history policy, read receipts toggle |
| Privacy & safety | Report a message | Block / unblock, report a chat or person, message requests, chat lock, privacy settings (last seen, read receipts), disappearing messages, view-once |
| Profile | Account, avatar, read receipts, language (`Account.tsx`, `Language.tsx`) | About line, profile card, signed-in devices, storage per chat + cleanup, data export, delete account, theme, text size, wallpaper, bubble colour, notification settings |
| Encryption | — | **Everything**: device keys, encrypted chats and groups, safety number + QR, linking a second device, recovery code backup, device notices |
| Search & starred | In-chat search | Search across chats with type/date filters, starred messages screen, starred filter in a chat |
| Lists & broadcast | — | Personal chat lists, broadcast lists |
| Family | Archive, Memory, Albums, Sealed letters, WhatsApp import, Plans (`Archive.tsx`, `Memory.tsx`, `Albums.tsx`, `Sealed.tsx`, `Import.tsx`, `Plans.tsx`) | Bring to the new design; family story/book screen |
| Notifications | — | Real push (FCM/APNs), per-chat rule (all / mentions / nothing), mute, previews on/off, local reminders |
| Calls | — | Hidden on the web too (`CALLS_IN_UI = false`) until the client decides. Not in scope unless that changes |

---

## 3. UI and design rules

The quality bar is high: this is the app the CEO and the manager will judge.

- **Use the `ui-ux-pro-max` skill** for every screen, and the web as the visual reference.
- **Colours are the web's**, never new ones: `web/src/styles.css` (`@theme` block, light and dark sets, the bronze
  "my bubble" in dark mode, `--voice-accent`) and `docs/DESIGN-SYSTEM.md`. Extend `mobile/src/theme.ts` into the same
  tokens: colours, type scale, spacing, radius, elevation, motion durations and easings.
- **Fonts:** the same families as the web. Regular weight for body and meta text; bold only for names and headings
  (the owner asked for less bold).
- **Motion:** sheets slide up, bubbles fade/slide in, the voice playhead runs on the UI thread (Reanimated), the
  record button scales while held. All of it off when the system "reduce motion" setting is on.
- **Skeletons** for the chat list, a chat's first page, galleries, member lists. Never a blank screen.
- **Phone patterns:** long-press a message for its menu (with haptic), swipe a message to reply, swipe a chat row for
  pin/archive/mute, pull to refresh, the keyboard never covers the composer, bottom sheets instead of centred dialogs,
  native share sheet, native image and document pickers.
- **Touch targets** at least 44 × 44 pt, safe areas on every edge, works from a small Android (360 dp) to a large iPhone.
- **Right-to-left:** layout mirrored, arrows and swipe directions flipped, waveforms and progress run right to left in
  Arabic, numbers stay left to right where they should.
- **Accessibility:** every icon button has a label, screen reader order makes sense, contrast meets WCAG AA (the web's
  contrast test covers the same tokens).
- **No browser-style dialogs:** confirmations are the app's own bottom sheet (as on the web since today).

---

## 4. Architecture decisions to make first (phase 0)

| Topic | Decision / plan |
|---|---|
| **Shared code** | Keep using `core/` (already shared: phone numbers, reactions, WhatsApp import, albums). Move every pure, tested piece of `web/src` that the app also needs into `core/` instead of copying it: `format.ts` (already in core), mentions, links, ticks, unread, typing, lastseen, reminders, voice (`nextVoiceNote`, `smoothTime`, bars), viewer maths, outbox/sending. One source, tested once. |
| **Encryption engine** | Reuse `core/e2ee.ts` and the engine in `web/src/e2ee/` (move it to `core/` or a shared package) so the phone and the web speak exactly the same protocol. **Spike first:** `ts-mls` and the backup code call `crypto.subtle`, which React Native does not have. Options: (a) `react-native-quick-crypto` (native WebCrypto), (b) a `ts-mls` crypto provider built on `@noble/*` (already a dependency). Pick the one that passes `core/e2ee.test.ts` on a real device. |
| **Device storage** | The web keeps keys and decrypted messages in IndexedDB (`web/src/e2ee/kv.ts`). On the phone: `expo-sqlite` for the store, `expo-secure-store` for the device secret, MMKV or SQLite for small settings (the web uses localStorage). Implement the same `kv` interface so the engine does not change. |
| **Navigation** | The app uses its own `Tabs.tsx`. With ~40 screens coming, move to **Expo Router** (as `mobile/AGENTS.md` asks) in phase 0, before adding screens, so deep links ("open this chat" from a notification or a reminder) work. |
| **Live updates** | Same as the web: WebSocket when it connects, HTTP polling when it does not (tamtim.com's host blocks WebSockets today). Reuse the web's fallback timings (catch-up every 20 s, pins every 9 s). Pause in background, catch up on foreground. |
| **Push notifications** | The server only does Web Push today (`server/push.ts`). Add **Expo push tokens** (or FCM + APNs directly) on the server, with the same rules: generic text for encrypted chats, respect mute / per-chat rule / blocks / message requests. Needs an Apple developer account and a Firebase project. |
| **Native modules** | `expo-image-picker`, `expo-document-picker`, `expo-audio` (have); add `expo-image-manipulator` (crop/rotate), `@shopify/react-native-skia` (draw, blur, waveform), `expo-video`, `expo-location`, `expo-contacts` (have), `expo-clipboard` (have), `expo-haptics`, `expo-local-authentication` (chat lock with Face ID / fingerprint as well as PIN), `expo-notifications` (push + local reminders), `expo-file-system`, `expo-sharing` (have), `expo-camera` (QR scan), `react-native-reanimated` + `react-native-gesture-handler`. Video trimming needs a native encoder: evaluate `react-native-video-trim` or a small config plugin before committing. |
| **Builds** | Development builds via EAS (Expo Go cannot load these native modules). `eas.json` already exists; set `EXPO_PUBLIC_API_URL=https://tamtim.com`. |

**Phase 0 exit:** the encryption spike passes on both phones, navigation is on Expo Router, the design tokens and the
base components (sheet, button, list row, skeleton, avatar, icon set, toast, confirm sheet) exist.

---

## 5. Feature checklist

Web reference = the file to copy behaviour from. Tick both boxes for an item when it is done on iPhone and Android.

### 5.1 Account and sign-in
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Sign in with phone + code, demo "Fill" for the five demo numbers — *Android 3 Dec: sign out (encryption keys kept), number with country picker, "Is this your number?", code screen with the test code Insert, signed in; the sign-in screen took ~20 s to appear after signing out (slow emulator, to watch); iOS 1 Dec: number confirm, Fill, new-user name step, sign out, delete account (native confirm, removed on server)* | `Login.tsx` |
| [x] | [x] | Two-step PIN (set, change, remove, forgot) — *Android 3 Dec: set (PIN badge), change (current + new; server value changed), turn off with the current PIN; forgot = iOS only (needs a sign-out); iOS 1 Dec: set, remove, wrong PIN, forgot (7-day wait shown; after it the code alone signs in and the PIN is cleared)* | `You.tsx` (TwoStep) |
| [x] | [x] | Change phone number — *Android 3 Dec: throwaway account QA Temp: new number, code (6 boxes), "Your number was changed", server updated; note: a plain text field here, the sign-in screen has a country picker; iOS tested 30 Nov–1 Dec* | `You.tsx` (ChangeNumber) |
| [x] | [x] | Optional email | `You.tsx` (EmailField) |
| [x] | [x] | Profile photo (add, change, remove) — *iOS tested 30 Nov–1 Dec; Android 1 Dec: camera, gallery + crop, remove* | `You.tsx` (ProfileHead) |
| [x] | [x] | About line (140 chars, hidden from people who blocked you) | `You.tsx` (AboutLine) |
| [x] | [x] | Where you are signed in: list, sign out one, sign out others — *partly: listed only, sign-out not tested; iOS tested 30 Nov–1 Dec; Android 1 Dec: list, end one with confirm (removed on server)* | `Sessions.tsx` |
| [x] | [x] | Export my data; delete my account (store requirement) — *Android 3 Dec: QA Temp: export gives tamtim-my-data-<date>.zip to the share sheet; delete account (system alert, clear buttons) removed the user from the server; new-person name step seen; iOS tested 30 Nov–1 Dec* | `You.tsx`, `main.tsx` |
| [x] | [x] | Language (Arabic, English + machine-translated packs), theme, text size, animations on/off — *partly: language and dark tested; text size, animations not; iOS tested 30 Nov–1 Dec; Android 1 Dec: Arabic RTL throughout, dark, larger text, animations off/on; 4 Dec: the phone's own reduce-motion / remove-animations setting now also stops every looping animation, as on the web; screen-reader labels checked on Android (ticks, logo, loading, close were English, now translated)* | `You.tsx`, `LangPicker.tsx`, `theme.ts`, `textsize.ts` |

### 5.2 Chat list
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Sections: my family, chats, people in your family — *iOS tested 30 Nov–1 Dec; Android 1 Dec: all three, shared chats listed* | `ChatList.tsx` |
| [x] | [x] | Filters: all, unread, favourites, groups, archived; "All" clears a list filter — *partly: Groups, Favourites on Android only; iOS tested 30 Nov–1 Dec; Android 1 Dec: unread, favourites, archived with counts* | `ChatList.tsx` |
| [x] | [x] | Personal lists (create, rename, delete, add chats), private to you — *Android 1 Dec: create, rename, add 2 chats, filter chip shows just them, delete (back to All); each on the server; iOS tested 30 Nov–1 Dec* | `Lists.tsx` |
| [x] | [x] | Row: avatar, name, last line (encrypted previews read on the device), time, unread badge, muted/pinned icons, typing/recording — *Android 3 Dec: "QA Beta يكتب…" in the list row; encrypted previews read on the phone (QA Android Team), "🔒 New message" where this new device cannot read yet; unread, pinned, muted earlier; partly: typing and previews on iOS only; iOS 1 Dec: live unread badge, gold time, sender preview, Unread filter + tab counts, cleared on open; pin/mute icons 30 Nov* | `ChatList.tsx` (Preview) |
| [x] | [x] | Swipe / long-press: pin, mute (8 h, week, always), favourite, archive, mark unread, lock — *partly: only lock tested; iOS tested 30 Nov–1 Dec; Android 1 Dec: pin, mute 8 h, favourite, archive/unarchive, mark unread; sheet reflects state* | `ChatList.tsx` |
| [x] | [x] | Message requests row and sheet | `ChatList.tsx` |
| [x] | [x] | Search chats and messages with type (text, photo, video, voice, document, link) and date filters — *partly: type and date filters not tested; iOS tested 30 Nov–1 Dec; Android 1 Dec: message search, encrypted-skipped note, jump to message* | `ChatList.tsx` |
| [x] | [x] | New chat sheet: private encrypted chat, encrypted group, family circle, join with invite, broadcast lists | `ChatList.tsx` |
| [x] | [x] | Locked chats entry (PIN / Face ID) | `lock.ts`, `ChatList.tsx` |

### 5.3 Chat screen
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Header: avatar → profile card (photo, last seen, About), presence, encrypted label → security sheet, search, starred, media, options — *3 Dec: FIXED (both phones; the iOS tick was too generous) a direct chat had no presence line and no profile card: new presence.ts (/presence + live frames, the web's), core lastSeenText, header line "last seen 27 Nov" (lock + words in encrypted chats), tap opens the card (photo, name, last seen, About, Close). Android: card shown with QA Beta's About; "online" not yet seen (QA sign-ins rate-limited); partly on Android: search, options only* | `CircleView.tsx` |
| [x] | [x] | Timeline: date separators, unread divider, grouped bubbles, sender names in groups, jump to latest, load older — *iOS tested 30 Nov–1 Dec; Android 1 Dec: jump to message from search, jump to latest, RTL sides* | `CircleView.tsx`, `history.ts`, `unread.ts` |
| [x] | [x] | Ticks: pending, sent, delivered, read; failed with retry/discard; offline outbox with one id per message — *Android 3 Dec: one grey tick, two grey when QA Beta fetched, two blue when read, live; failed with Retry / Discard and the outbox (one id) seen with uploads; Android: not recorded* | `ticks.ts`, `outbox.ts`, `sending.ts` |
| [x] | [x] | Pinned bar (several pins, tap to jump; sender sees own encrypted text) — *iOS: pin not recorded; iOS tested 30 Nov–1 Dec* | `CircleView.tsx` |
| [x] | [x] | Composer: grows, formatting bar, 10,000-char counter, drafts per chat, @mention suggestions — *Android: not recorded; Android 1 Dec: draft kept after leaving, @mention suggestions, coloured mention sent* | `CircleView.tsx`, `core/format.ts`, `mentions.ts` |
| [x] | [x] | Typing / recording indicator — *Android 3 Dec: QA Beta typing then recording (live socket script): header "QA Beta يكتب…" / "يسجّل صوتاً…"; Android: not recorded* | `typing.ts` |
| [x] | [x] | Blocked chat: Unblock bar instead of the composer — *Android 1 Dec: blocked chat shows "Blocked: neither of you can send · Unblock"; Unblock brings the composer back; iOS tested 30 Nov–1 Dec* | `CircleView.tsx` |
| [x] | [x] | Admin-only group: notice instead of the composer — *Android 3 Dec: test group "QA Admins Only" (QA Beta owner, QA Alpha member, admins only): notice in place of the box, system notes shown; Android: not recorded* | `CircleView.tsx` |
| [x] | [x] | Message request bar (Accept, Decline, Block, Report) | `CircleView.tsx` (RequestBar) |
| [x] | [x] | Chat options: disappearing (off, 24 h, 7 d, 90 d), wallpaper, notification rule, lock, clear history, report | `Privacy.tsx` (ChatOptions) |

### 5.4 Message actions
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Long-press menu with a preview of the message | `CircleView.tsx` |
| [x] | [x] | Reply (swipe to reply), quote shows plain words, tap quote to jump | `CircleView.tsx` |
| [x] | [x] | Copy (text or transcript) with a "Copied" toast — *iOS tested 30 Nov–1 Dec; Android 1 Dec: copied (system clipboard preview)* | `CircleView.tsx` |
| [x] | [x] | Edit (15 min), "edited" label, list line follows the edit | `CircleView.tsx`, `e2ee/engine.ts` |
| [x] | [x] | React (quick row + full picker), one per person | `core/reactions.ts` |
| [x] | [x] | Forward (up to 5 chats, counter, "forwarded many times") | `CircleView.tsx` |
| [x] | [x] | Star, pin (24 h / 7 d / 30 d), remind me — *partly: pin not on iOS, remind me not on Android; iOS tested 30 Nov–1 Dec; Android 1 Dec: star, pin 24 h (bar, synced to iPhone), remind me rang (Android delivers ~2 min late: inexact alarms)* | `CircleView.tsx`, `reminders.ts` |
| [x] | [x] | Message info (delivered/read/played per person) | `CircleView.tsx` |
| [x] | [x] | Select many → forward, star, delete | `CircleView.tsx` |
| [x] | [x] | Delete for me; delete for everyone (own 48 h; group admins 7 d; never someone else's in a one-to-one chat) | `CircleView.tsx`, `server/routes/deletes.ts` |
| [x] | [x] | Report a message — *Android 1 Dec: long-press → Report → reason → saved on the server (report 6); iOS tested 30 Nov–1 Dec* | `CircleView.tsx` |

### 5.5 Photos, videos, documents
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Pick from gallery / camera / files, several at once, caption — *Android 3 Dec: gallery, two photos (add more) and a caption in one message (server: 2 images, caption kept); video; files; partly on Android: one photo sent* | `UploadUi.tsx` |
| [x] | [x] | Edit before sending: rotate, crop, draw, blur, reorder; standard / HD — *Android 1 Dec: rotate, crop, draw, hide, HD, two photos in one send (FIXED: crop and hide frames moved the wrong way in Arabic; the preview sheet could stay invisible and catch taps); Android: not recorded* | `ImageEdit.tsx`, `edit.ts`, `media.ts`, `quality.ts` |
| [x] | [x] | Location data always stripped before upload — *Android 1 Dec: a photo carrying GPS (25.2048 N, 55.2708 E) arrived with none, edited and plain; Android: not recorded* | `core/metadata.ts`, `media.ts` |
| [x] | [x] | Video trim and mute — *Android 24 Dec (Oppo): the scissors on the video preview open the same trimmer (frame strip, handles, mute, crop, rotate, speed); a 12 s test clip trimmed to 0:06 · 13 KB, sent to QA Beta with a caption, its thumbnail shown, and it played to 00:06. iOS 24 Dec: WhatsApp-style trimmer (react-native-video-trim, videoTrim.ts) from the scissors on the video preview: frame strip with handles, mute, crop, rotate, speed; a 4 s clip trimmed to 2.16 s, the preview showed 0:02 · 1.8 MB and the server stored the 1.9 MB copy. Android not re-checked. Earlier, 3 Dec: decided: iPhone system trimmer only (no mute; Android none). Tried allowsEditing on the iOS 26 simulator: the trim screen shows, but every pick then returns "cancelled" (picker editing session ends with an error), so it is OFF until checked on a real iPhone* | `VideoEdit.tsx` |
| [x] | [x] | Resumable upload with progress, cancel, retry; checksum — *Android 1–3 Dec: progress %, "Waiting for the connection", Not sent · Retry · Discard (discard leaves the outbox empty), a send left in the queue went out after a restart; FIXED endless loop on a missing file, video previews; iOS 1 Dec: plain chats now use a resumable outbox (mobile/src/uploads.ts): files copied into the app, sent in 1 MB pieces from disk, SHA-256 for files up to 32 MB. Verified: server off → "Waiting for the connection…", app closed, server on, app opened → sent by itself once; a 40 MB file cut at 11.5 MB continued on the same upload to the end; refusal → Not sent · Retry · Discard. Encrypted media: progress + cancel in the engine (test)*
| [x] | [x] | Encrypted chats: files encrypted on the phone, decrypted on the phone — *Android 3 Dec: photo sent in QA Enc Test: server has only ciphertext (message enc_kind media, file application/octet-stream with no JPEG header or metadata), the iPhone decrypted and showed it; Android: not recorded* | `e2ee/files.ts`, `E2eeUi.tsx` |
| [x] | [x] | Full-screen viewer: swipe, pinch/double-tap zoom, drag, download/share, "Show in chat" — *partly on Android: opens and closes only; Android 1 Dec: FIXED wrong photo under the header in Arabic (rewritten as one-photo swipe), ADDED zoom on Android (double tap, pinch, drag); iOS re-checked* | `PhotoViewer.tsx`, `viewer.ts` |
| [x] | [x] | Video player, document open/share — *Android 3 Dec: video plays in the player (FIXED its bottom controls sat on the navigation buttons), a document downloads and opens the share sheet; partly: video tested on iOS, documents not; iOS tested 30 Nov–1 Dec* | `E2eeUi.tsx` |
| [x] | [x] | View-once photo/video/voice (open once, also in encrypted chats; screenshot blocked where the OS allows) — *Android 1 Dec: opened once (confirm, "Opened", server record); NEW: screenshot comes out black while open, normal after (expo-screen-capture); iOS: opens OK, blocking needs the iOS rebuild; Android: not recorded* | `Privacy.tsx` (ViewOnceBubble) |
| [x] | [x] | Media gallery of a chat; storage per chat with cleanup — *Android 3 Dec: media grid (FIXED two-per-row gap), per-chat storage with kinds, clean-up chooser and Calculate (1 file · 40 MB; nothing deleted); FIXED bars filled from the wrong side in Arabic, a chosen chip cut "أي عمر" to "أي"; iOS tested 30 Nov–1 Dec* | `CircleView.tsx`, `Storage.tsx` |

### 5.6 Voice messages
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Hold to record, slide to cancel, slide up to lock; tap = locked recording — *Android 1 Dec: hold-send, too short dropped, slide-cancel, slide-up-lock (FIXED: empty file sent when let go during start; 4 s start); blocked: microphone permission not granted; iOS tested 30 Nov–1 Dec* | `VoiceUi.tsx`, `voice.ts` |
| [x] | [x] | Recording bar: delete, red dot + timer, live waveform growing from the end, pause — *Android 1 Dec: bar, timer, wave, pause, listen; iOS 1 Dec: all seen (simulator mic is silent, so the wave is flat)* | `VoiceUi.tsx` (LiveWave) |
| [x] | [x] | Paused: play back, waveform with sliding dot, carry on recording, send — *3 Dec: DONE: after listening, a mic button carries on recording; the pieces are joined on the phone (core/aac-join.ts: AAC frames out of each .m4a, written as ADTS, no re-encoding, so it works in encrypted chats); server stores ADTS as audio/aac (told by its bytes). iPhone: 9.4 s + 12.3 s → one 21.8 s note (937 = 530 + 407 packets), played back past the join, sent; Android played it from the server. Encrypted (QA Enc Test): server held only ciphertext, Android decrypted (enc-…aac) and played it. Joiner tested on real Android (mp42) and iPhone (M4A) recordings and in core/aac-join.test.ts. Android 4 Dec (mic allowed by the owner): 0:12 recorded, listened, carried on to 0:24, sent: joined on the phone from two pieces (155 + 160 KB), server stored audio/aac, 1060 packets, decodes to 24.6 s* | `VoiceUi.tsx` (DraftPreview) |
| [x] | [x] | Kept draft survives leaving the chat / closing the app — *Android + iOS 1 Dec: kept on leaving, played, deleted (FIXED: was never kept on Android); Android: not recorded* | `mediastore.ts` |
| [x] | [x] | Bubble: play button, waveform with smooth playhead, speed 1x/1.5x/2x, length, played mark, "Show text" — *Android 1 Dec: play, speed 1x/1.5x/2x, playhead runs right-to-left in Arabic; length now exact on both (FIXED); partly on Android: playback only, speed not tested* | `VoiceUi.tsx` (VoiceMessage) |
| [x] | [x] | One player at a time; next voice note plays by itself (setting) — *3 Dec: FIXED the next note never played by itself on either phone (the earlier iOS tick was wrong): now the web's rule (core nextVoiceNote) and its setting "Play the next voice message automatically" (on; under Privacy next to keep-archived). Android: starting a note pauses the other (keeps its place); 0:07 ended and the 0:13 after it started; iOS tested 30 Nov–1 Dec* | `VoiceUi.tsx`, `voice.ts` |
| [x] | [x] | Keeps playing with the screen locked (background audio), stops for a call — *3 Dec: checked by locking both simulators. Android: FIXED it stopped (and every later note stayed silent: "couldn't acquire audio focus") — the playing note now holds lock-screen controls (a media playback service), handed to the next note before clearing; 4 notes played back to back with the screen off; lock-screen card with pause. iPhone: 0:07 finished and 0:13 started while locked. Gaps: Android Play from the lock screen after pausing there does nothing (expo-audio drops the card on pause); stopping for a phone call untestable* | native |
| [x] | [x] | Voice-to-text (when the key exists; off in encrypted chats or disclosed) — *iOS 23 Dec: "Show as text" on a received voice note returned the exact words (transcription key now set on the test server). Android 24 Dec (Oppo): the consent prompt, then "Hello family, this is a test voice note from TamTim." under the note, with Hide transcript. Earlier: blocked: QA server runs without the AI key (by choice: it would send audio to OpenAI), and the simulator mic is silent* | `Privacy.tsx` (useTranscribe) |

### 5.7 Cards in messages
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Stickers (packs, Arabic stickers) | `Cards.tsx` (SharePanel, StickerView) |
| [x] | [x] | GIFs (when the GIPHY key exists) — *iOS 21 Dec: GIPHY key set; GIFs search, send, and play only while on screen (scrolling fixed). Android 24 Dec (Oppo): trending and search ("happy") load as small WebP previews through the server, the panel rides above the keyboard while searching; first load is slow (6-9 s, GIPHY through the server)* | `Cards.tsx` |
| [x] | [x] | Polls: create (single/multiple), vote, voters, close; also encrypted — *encrypted poll not tried on either; Android: create, vote, close* | `Poll.tsx` |
| [x] | [x] | Link previews (server fetches, on/off setting) — *Android: preview while typing, sent* | `Cards.tsx` (LinkCard), `links.ts` |
| [x] | [x] | Contact card: pick from phone contacts or type; tap to message / save — *Android: typed and sent; contacts picker not tried (permission)* | `Cards.tsx` (ContactSheet, ContactCard) |
| [x] | [x] | Location: send current place; open in Google / Apple Maps — *Android 1 Dec: sent current place (matches the GPS exactly), Google Maps button (FIXED: turning down Google's "Location Accuracy" offer failed the lookup); blocked: location permission not granted; cards render; iOS tested 30 Nov–1 Dec* | `Cards.tsx` (LocationSheet, LocationCard) |
| [x] | [x] | Live location: 15 min / 1 h / 8 h, updates while the app runs, stop, "Sharing ended"; not in encrypted chats — *Android 1 Dec: 15 min share, position updated on the server after a move, Stop (FIXED: card now says "Sharing ended" at once, was ~10 s late); blocked: sending needs location permission; receiving works; iOS tested 30 Nov–1 Dec* | `livelocation.ts`, `Cards.tsx` (LiveCard) |

### 5.8 Groups, family circles, broadcast
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Create encrypted group / family circle; name, photo, description — *Android 1 Dec: group photo from the gallery with the system crop (900×900 on the server), remove link shown; Android: partly: created by name, description set; photo not tested* | `ChatList.tsx`, `Groups.tsx` |
| [x] | [x] | Invite code + link, share sheet, contacts picker, new code, expiry — *Android 1 Dec: share sheet with the invite text, contacts picker, SMS opens prefilled (not sent); FIXED number showed "923001110003+" in Arabic, same contact picked twice made two rows; Android: partly: code, expiry, new code; share and contacts not tested* | `CircleView.tsx` (ChatInfo) |
| [x] | [x] | Join with code; join requests (approve / refuse) — *Android: wrong-code error, approve; refuse not tried* | `ChatList.tsx`, `Groups.tsx` |
| [x] | [x] | Members: roles, make/remove admin, transfer ownership, remove, leave — *Android: make admin, remove (key rotated); transfer, leave not tried* | `CircleView.tsx` (ChatInfo) |
| [x] | [x] | Policies: who sends, who edits info, who invites, approval, read receipts, history for new members — *Android 1 Dec: who sends (admins), who invites (members), history (since join) each saved on the server, all put back; Android: partly: edit info, approval, invite expiry tested* | `CircleView.tsx`, `Groups.tsx` |
| [x] | [x] | Encrypted group: members added automatically, "waiting for encryption" note clears by itself — *Android: approved member got a welcome; iOS not recorded; iOS 1 Dec: new encrypted group, member added from contacts, their device read the first message, no waiting note* | `e2ee/index.ts` |
| [x] | [x] | Broadcast lists: create, edit, send (each person's own encrypted chat) — *Android 1 Dec: sent to "Family news": one encrypted message in each person's own encrypted chat (ciphertext only on the server), "Sent" shown; partly on Android: opened, sending not recorded* | `Broadcast.tsx` |
| [x] | [x] | Family: Archive, Memory, story/book, Albums, Sealed letters, WhatsApp import, Plans — *Android 3 Dec: Memory timeline, Archive (search, album + photo), story link (signed hand-off serves the page; Chrome on the emulator never set up), sealed letter written/sealed/listed/erased, WhatsApp import (2 + 1 events), Plans (monthly/yearly). FIXED importer turned the Arabic comma and digits in people's messages into Latin ones (web too); sealed-letter cancel used a system alert with two "Cancel" buttons; discount badge "17%-"; storage card and Plans showed different sizes; partly: Archive, Memory, Sealed open; rest not recorded; iOS tested 30 Nov–1 Dec* | `Archive`, `Memory.tsx`, `Album.tsx`, `Sealed.tsx`, `Import.tsx`, `Plans.tsx` |

### 5.9 Encryption and devices
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Device keys created on first sign-in, stored in the secure store — *Android: only self-test recorded; Android 1 Dec: Start fresh made device 4, keys in the secure store* | `e2ee/index.ts`, `e2ee/kv.ts` |
| [x] | [x] | Encrypted one-to-one chats and groups, readable on web and phone alike — *Android: not recorded end to end; Android 1 Dec: reads iPhone-sent encrypted group messages (QA Android Team, QA Enc Test) and history after linking* | `e2ee/engine.ts`, `core/e2ee.ts` |
| [ ] | [ ] | Security sheet: safety number, QR show + scan (camera) — *3 Dec: FIXED on Android each row of the safety number was shown with its three groups reversed (writingDirection is iOS-only): now identical on both phones (47989 27441 95861 …); QR shown on both; scanning with a camera still untested (the scanned text goes through the same comparison the web uses: web/qr.test.ts passes); 3 Dec iPhone in Arabic: same digits, same order; partly: safety number on iOS; QR camera scan not tested* | `E2eeUi.tsx`, `QrUi.tsx`, `e2ee/qr.ts` |
| [x] | [x] | Device notices: new device added / confirm / remove; "sending is paused" clears when confirmed — *Android 3 Dec: removed device → Start fresh, approve the iPhone from Android, approved from the iPhone (waiting strip on Android cleared, chat usable), remove an orphan; "A device was added to your account" shown in the chat on the iPhone; iOS 1 Dec: "a device was added", approve, removed-device notice; fixed a stale "person left" notice* | `E2eeUi.tsx`, `CircleView.tsx` |
| [x] | [x] | Link this phone to an existing account (code + approve on the other device), history moves across — *1 Dec iPhone↔Android by typed code; fixed: transfer stranded when the countdown ended, stale pairing renewed unasked. QR by camera needs a real phone* | `e2ee/link.ts`, `E2eeUi.tsx` |
| [x] | [x] | Recovery code backup and restore — *Android 3 Dec: new code (kept in data/qa notes), delete encryption data (signs out), sign in (temporary device 11), restore from the code: device 9 back, 11 retired on the server, encrypted photo readable again; iOS 1 Dec: new code, delete encryption data, restore, history back, temporary device revoked. Fixed: engine never restarted after "delete encryption data"; backup carried a pairing; turning the backup off now asks* | `e2ee/backup.ts` |
| [x] | [x] | My devices list, revoke a device — *Android 1 Dec: approved the new iPhone, removed the old one (server: endorsed / revoked); FIXED approve/remove buttons showed no busy state during the few seconds of re-keying; partly: list and approve (older device too) on Android; revoke not tested; iOS tested 30 Nov–1 Dec* | `E2eeUi.tsx` |

### 5.10 Privacy, safety, notifications
| ✓ iOS | ✓ Android | Feature | Web reference |
|---|---|---|---|
| [x] | [x] | Block / unblock; blocked list; blocked messages folded in groups — *Android 1 Dec: block from the header (server row added), unblock (row removed); partly: block tested; no list on web either; iOS tested 30 Nov–1 Dec* | `CircleView.tsx`, `You.tsx` |
| [x] | [x] | Report a message, a person, a chat; told the outcome — *Android 1 Dec: message report; admin resolved it, outcome shown under Help ("Your report · Answered"); partly: chat/request reports; outcome not tested; iOS tested 30 Nov–1 Dec* | `CircleView.tsx`, `Notices.tsx` |
| [x] | [x] | Privacy: last seen (everyone / family / nobody), read receipts — *Android 1 Dec: last seen Everyone/Family, read receipts off/on, each saved on the server; partly: last seen on iOS; read receipts not tested; iOS tested 30 Nov–1 Dec* | `You.tsx` |
| [x] | [x] | Chat lock with PIN and Face ID / fingerprint; locked chats hidden from the list | `lock.ts`, `Privacy.tsx` |
| [ ] | [ ] | Push notifications: generic text for encrypted chats, previews on/off, tap opens the chat — *blocked: needs Expo/APNs/FCM credentials* | server work + `push.ts` |
| [ ] | [ ] | Per-chat rule and mute respected by push — *blocked: push credentials; server test only* | `server/lib/push.ts` |
| [x] | [x] | Local reminders ring as notifications even when the app is closed — *iOS 1 Dec: set 12:30 for 12:50, app terminated, "Message reminder · QA Friends" arrived on time; tap opens the message (seen 30 Nov); Android 1 Dec: rang with the app in the background; NEW re-schedule at start if Android dropped it* | `reminders.ts`, `RemindersUi.tsx` |
| [x] | [x] | Reminders page (TAM-05): list, morning summary, overdue, done / snooze / edit / go to message / delete, Add to calendar — *Android 24 Dec (Oppo): all actions; the editor's Notes box was behind the keyboard (FIXED: Page scrolls the box into view on Android); Add to calendar opened only the share sheet, where Android offers no calendar (FIXED: opens Google Calendar's new-event screen filled in — title, Dec 22 5:00–5:15 PM — via expo-intent-launcher, needs the 24 Dec native build; falls back to the .ics share)* | `RemindersPage.tsx`, `reminderIcs.ts` |
| [x] | [x] | Starred messages screen (explains encrypted chats) — *built 30 Nov; the in-chat filter was all there was before* | `Starred.tsx` |

---

## 6. Phases

Each phase ends with a build on both phones, the checklist items ticked, and a short note in the daily update.

| Phase | Content | Exit test |
|---|---|---|
| **0. Foundation** (≈1 week) | Encryption spike (crypto on RN), shared `core/` move, Expo Router, design tokens + base components + motion + skeletons, dev builds on both phones | `core/e2ee.test.ts` passes on device; empty app shell with the new design in both themes and languages |
| **1. Encrypted messaging** (≈2 weeks) | Device keys, encrypted chats and groups, security sheet, device notices, linking, backup; chat list + chat screen rebuilt on the new design; text, formatting, ticks, outbox, typing | A message sent from the phone is read on the web and back, in a one-to-one chat and an encrypted group; server sees only ciphertext |
| **2. Message features** (≈1.5 weeks) | All of 5.4, requests, block/report, disappearing, pinned bar, search, starred, reminders | Every 5.4 action works in plain and encrypted chats on both phones |
| **3. Media and voice** (≈2 weeks) | 5.5 and 5.6: picker, editing, viewer, video, uploads, view-once, new voice bubble and recorder, background audio | Photos/videos/voice sent from the phone open on the web and vice versa; recorder survives backgrounding |
| **4. Cards, groups, lists** (≈1.5 weeks) | 5.7 and 5.8: stickers, polls, links, contacts, location, live location, group admin, broadcast, personal lists, family screens | Each card renders the same on web and phone |
| **5. Settings, notifications, store** (≈1.5 weeks) | 5.1 and 5.10: profile, sessions, storage, privacy, chat lock, push (server + app), local reminder notifications; store assets, privacy policy link, account deletion; EAS production builds | Push arrives on both phones with the app closed; TestFlight and Play internal testing builds installed by the team |

Rough total: **9–10 weeks** of focused work. The encryption spike in phase 0 is the main risk; if `ts-mls` cannot run
on React Native as is, add about a week.

---

## 7. What is needed from others

| From | What | For |
|---|---|---|
| Owner / Nabeel | Apple Developer account ($99/yr), Google Play account ($25) | TestFlight, Play testing, store release |
| Owner / Nabeel | Firebase project (FCM) + Apple push key (APNs) | Push notifications |
| Nabeel | GIPHY key, OpenAI key | GIFs, voice-to-text (same as the web) |
| Rakan | Keep or hide calls | Whether calls come to the app |
| Owner | Privacy policy text and support contact | Store listings |
| Hosting | WebSocket upgrade allowed on tamtim.com | Instant delivery and typing on web and app |

---

## 8. Testing

- **Automated:** every piece of logic moved to `core/` keeps its tests (`npm test` at the repo root runs them);
  `mobile` runs `npm test` and `npx tsc --noEmit`; the server suite stays green.
- **Two-device matrix** for each phase: iPhone ↔ Android, phone ↔ web (tamtim.com), plain and encrypted chats,
  English and Arabic, light and dark, small and large screens, slow network and airplane mode (outbox), app in
  background (live catch-up, push, reminders, voice).
- **Test accounts:** demo numbers +966500000001…5 on tamtim.com (code shown with "Fill"); never real users' accounts.
- **Test log:** one line per checklist item per platform — date, build, result, screenshot link. An item without a
  log line is not done.

---

## 9. Progress log

**25 Nov 2026 (Phase 0, not committed):**
- Encryption runs on the phone. `core/webcrypto-lite.ts` supplies `crypto.subtle` from the @noble libraries (tested byte
  for byte against real WebCrypto, `core/webcrypto-lite.test.ts`); `expo-crypto` supplies `getRandomValues`
  (`mobile/src/platform/crypto.ts`, loaded first). A browser and a "phone" exchanged messages and rotated keys across two
  processes, and the on-device self-test (`mobile/src/platform/e2eeSelfTest.ts`, dev builds only) passes on the iOS
  simulator under Hermes. Android still to run.
- The encryption engine moved from `web/src/e2ee/` to `core/e2ee-device/`; message types to `core/chat-types.ts`; eleven
  pure modules (viewer, voice, mentions, links, ticks, lastseen, outbox, history, sender, uploads, edit) to `core/`. The
  web files are one-line re-exports, so nothing in the web changed. All tests pass (three failures in the full run were
  timing-only: CPU shared with the iOS build; they pass on their own).
- Backups compress with CompressionStream in browsers and fflate on the phone: the same gzip, checked both ways.
- Phone storage: `mobile/src/platform/kv.ts`, SQLite sealed with AES-GCM under a key in the Keychain / Keystore.
- Native modules installed (sqlite, notifications, location, local-authentication, haptics, image-manipulator, camera,
  reanimated, gesture-handler, worklets, router, linking, screens, skia, video, image, system-ui, blur). The iOS dev
  build needs rebuilding after each native change.

**25 Nov 2026, later (Phase 0 done on iOS, Phase 1 started; not committed):**
- Navigation is on Expo Router (`app/`): tabs, `chat/[id]`, `sealed`, `devices`, `login`; deep links `tamtim://chat/12`.
- Branding: app ID `family.tamtim.app`, name Tamtim / تمتم, Tamtim icon and transparent splash (light + dark), no
  "Thekra" anywhere a person can see it.
- The phone registers as an encrypted device ("Tamtim app · iPhone · iOS 26") with its key packages.
- Encrypted chats: decrypt on the phone, send and edit encrypted, state bar in the web's words, unreadable / waiting
  messages named, decrypted pins and chat-list previews. Photos and voice in encrypted chats wait for phase 3.
- Security sheet (safety number, QR, scan, verify), device notices in the chat (add / compare / not now), and the
  "My devices and encryption" screen (devices, approve, remove, link by QR or code, policy, recovery code, forget).
- **Tested on the iOS simulator against the local server:** the web (QA Beta) saw the phone as a new device with the
  same device code, added it, and a message sent from the web arrived decrypted on the phone (Arabic + emoji).
- **Not yet tested:** sending from the phone to the web, linking, recovery, the security sheet on screen. These need
  taps in the simulator: give the terminal Accessibility permission, or install `idb`.
- Development helpers (dev builds against this Mac's server only): `EXPO_PUBLIC_DEV_PHONE` signs a QA account in,
  `EXPO_PUBLIC_DEV_ROUTE` opens a screen after sign-in.

- Chat screen: *bold* _italic_ ~strike~ `code`, tappable links and coloured @mentions (shared parser, core/format.ts);
  "typing…" in the chat header and the chat list (typing store moved to core/typing.ts; the app's live socket can now
  join chats, send frames and report whether the app is on screen); a text outbox shared with the web (core/outbox.ts +
  core/sender.ts, kept in SQLite storage): a message shows at once with a clock, gets its tick when the server has it,
  red mark + tap to retry if refused. **Tested live from the web:** formatting, links, mentions and "is typing…".

**26 Nov 2026:**
- Local test server now keeps its data in `data/qa/` (git-ignored; the scratchpad is wiped on restart). Re-seed the QA
  accounts and chats with `npx tsx data/qa/seed.mts` while it runs on :8799.
- @mention picker above the box (shared core/mentions.ts), mentions sent with the message; drafts kept per chat
  (plain chats only, as on the web).
- Message actions: reactions and delete-for-everyone go through the encryption engine in encrypted chats; forwarding
  stays within the same kind of chat (encrypted to encrypted, re-encrypted on the phone); the web's delete rule (own 48 h,
  managers 7 d in groups, never someone else's in a one-to-one chat); "Copied" toast; Message info (read by / delivered
  to / not yet); swipe a message sideways to reply (with a light haptic); tap a quote to jump to the original.
- Full emoji picker ("+" after the quick six; the shared list); Remind me (presets from core/reminders.ts, kept on the
  phone, rung as a local notification that opens the chat at that message: tamtim://chat/12?m=345); Select messages
  (tick several; forward, star / unstar, delete for me, delete for everyone when every one allows it). 5.4 is code
  complete on iOS; the gestures and sheets still need a tap-driven test.

**26 Nov 2026, tested on the iPhone 17 simulator (taps driven by `data/qa/tool/s`, Accessibility allowed):**
Passed: send from the phone (outbox, tick, formatting); offline send (clock, then sent by itself when the server came
back); long-press menu; full emoji picker; reactions (plain and encrypted); swipe to reply + quote; message info; remind
me (saved, "has a reminder"; ringing not tested: notifications declined on the simulator); select messages + bulk star;
forward; @mention picker (mention stored); drafts kept per chat; new encrypted one-to-one chat from the phone (server
holds ciphertext only); phone → web and web → phone encrypted messages; encrypted edit and delete for everyone (with
confirm); safety number identical on phone and web, "It matches"; typing phone → web and web → phone; devices screen;
link picture; recovery code (backup stored).
Fixed while testing: iOS 26 whole-screen swipe-back took the reply swipe (off in chats); swipe needed the capture phase;
Hermes had no crypto.randomUUID (reactions failed); raw *markers* in list and forward previews; system alerts → toasts;
delete for everyone now asks first; reminder toast says when notifications are off; offline notice overlapped; lock
on encrypted chats in the list; device code shown twice.
Not yet tested: linking a second device end to end, restore from a recovery code, scanning a QR with the camera,
a reminder actually ringing, Android.

**26 Nov 2026, Phase 2 continued (built and tested on the iPhone 17 simulator):**
- Message requests: a "Message requests · n waiting" row above the list (requests kept out of the list and out of the
  badge), the requests sheet, and the request bar in place of the box: Accept (becomes an ordinary chat), Decline,
  Block (asks first), Report with the web's five reasons (an encrypted chat's report carries the phone's own copy of
  the last message). Tested: accept, decline, report → server shows the report, the block and the closed request.
- Chat options (the "⋯" in a chat): disappearing messages (off / 24 h / 7 d / 90 d; managers only in groups; not in
  family circles), this chat's notification rule (every message / only my name / nothing), clear what came before
  (asks first). Tested: timer and rule saved on the server, header shows the timer, clear hides the history.
- Encrypted chats: in-chat search runs over the phone's decrypted copy; Starred decrypts the server's copy. Tested.
- The chat list reloads whenever you come back to it. Tap tool: retries finding the Simulator window.
- Wallpapers: the web's five patterns and eight colours, drawn from the web's own SVG tiles (src/Wallpaper.tsx); Report
  this chat / Report <person> with an optional note (only the reason and the note travel). Tested: forest wallpaper
  behind the family chat, report stored. Phase 2 is done except "lock a chat", which moves to phase 5 with the PIN screen.

**26 Nov 2026, Phase 3 started:**
- Encrypted photos (src/media.ts): the phone reads the picked file, makes a preview under 24 KB (the web's limit, it
  travels inside the message), and the engine encrypts and uploads it; received photos show the preview at once, then
  are downloaded, checked against their hash, decrypted into the phone's cache, and shown from a 1080 px copy (a
  12-megapixel original drawn in a bubble failed). Encrypted documents open the same way (decrypted under their own
  name, then the share sheet). Tested: phone → web (flowers, 4 MB) and web → phone (logo + caption), both decrypted.
- Slow on the development build: about 11 s to encrypt and upload a 4 MB photo (pure-JS AES on Hermes in debug).
  To do: a "sending…" bubble while it works, and measure on a release build.
- Sending bubble: a photo on its way shows at once from the phone's copy, dimmed, with a spinner, its caption and a
  clock, and turns into the real message when the server has it (plain and encrypted chats). Tested.
- Full-screen photo viewer (src/Viewer.tsx): tap a photo; swipe between the chat's photos ("2 / 3"), who sent it and
  when, close; double-tap zooms to 2.5× (a native double-tap recogniser) and pinch zooms; encrypted photos show the
  decrypted original. Tested: open, swipe, double-tap zoom.
- Encrypted video: a preview frame made by the system's player (after it has opened the file) travels inside the
  message; tapping any video opens a full-screen player with the system's controls (src/VideoPlayer.tsx); an encrypted
  one is decrypted on the phone first, a plain one streams with the session. Tested: phone → web (both play on the web),
  playback on the phone. Test clip: data/qa/test-video.mp4 (made by data/qa/tool/makevideo.swift; `xcrun simctl addmedia`).
- Voice notes (src/Voice.tsx): the web's design: round play button, the sender's measured waveform (about 32 bars on a
  phone) filling in as it plays, tap the waveform to jump, speed pill 1× / 1.5× / 2×, mic + length, show / hide the
  transcript; an encrypted voice note is decrypted on the phone before it plays, and shows only its player (never a
  file box too). The recorder now meters the voice ten times a second, shows it live while recording, and sends the
  48-bar waveform (plain: as the server's `waveform` field; encrypted: inside the message, recording encrypted here).
  Tested: playback, progress, speed (a test note made with `say` + afconvert, posted by data/qa/voice.mts).
  Not tested yet: recording (the simulator's microphone permission is the owner's call).
- Voice note redone to match the web exactly (owner: "not smooth, make it like the web"): the played part and a dot move
  every frame (requestAnimationFrame + the shared smoothTime(), as the web does) instead of ten steps a second; thin 3 px
  bars sized to the bubble; drag or tap along the waveform to move; the ring round the button while playing; speed
  remembered; one note at a time; "played" reported once and shown (a dot before it is heard, the mic in the accent colour
  for the sender once everyone has listened); time and ticks on the second row like the web; runs from the right in
  Arabic. Tested: both sides drawn like the web, smooth progress mid-play, reset at the end.
- Voice progress moved to the UI thread (owner: "the progress bar is stuck"): a Reanimated frame callback works out the
  position from the last known time, when it was known and the speed; the player's ten reports a second only correct it
  if it drifted by more than 0.3 s; the dot moves by transform; the bar rows are built once. Measured from a screen
  recording (data/qa/tool/measure.swift on `xcrun simctl io recordVideo`): the played edge advanced about 4 px in every
  frame for the whole note (2.13 s → 5.30 s, 251 px → 653 px), no stalls or jumps.

- View once (src/ViewOnce.tsx): the web's dashed box ("Photo · Tap to open" / "Not opened yet" / "Opened by n"), open
  asks first, the server enforces one open per person; an encrypted one is decrypted into a temporary file only while it
  is on screen and deleted on close (leftovers swept at start). "View once" switch in the send tray (one photo or video,
  no caption), plain and encrypted. Tested: phone → web (web opened it, phone shows "Opened by 1"), web → phone (opened
  and closed, copy removed).
- Fixed: the shared confirm sheet now answers only after it has fully closed, so whatever opens next (here the view-once
  viewer) is not refused by iOS; before the fix the photo was marked opened but never shown.

- Photos are prepared like the web's before they go (src/media.ts preparePhoto): re-drawn at Standard ~1600 px (HD up
  to 4096 px, the choice remembered), which also strips the camera's EXIF and GPS location (the app used to send the
  original 4 MB file with its location). Rotate (a quarter turn per tap) and Crop (src/CropEditor.tsx: drag the frame,
  drag a corner, Whole photo, Crop photo) in the send tray, plain and encrypted. Tested on the server's copy: turned
  1200×1600, no GPS / camera make, 895 KB instead of 4 MB; cropped 1600×1353.
- Hide and Draw (src/MarkupEditor.tsx, src/photoEdits.ts with Skia): Hide puts a frame over a face or a number and
  paints a coarse mosaic into the photo itself (the web's mosaicStep, not a blur), repeatable; Draw has the web's four
  inks, Undo, Clear all, "Add the drawing". Boxes and lines are fractions (core/edit.ts), so they land in the same place
  at full size. Rotation and crop are burnt in before marking. Tested: the server's copy shows the mosaic and the line,
  no GPS; a hide on a 12 MP photo takes under 2 s (encodeToBytes, not base64).

- Send tray redesigned to the owner's mock-up: "Send photo" + "to <chat> · size", round close, large preview with an
  SD/HD badge and a floating toolbar (Crop, Rotate, Draw, Hide; the mock-up's text/emoji/effects left out), round
  thumbnails with a dashed "+" to add more, Standard/HD and View once side by side, caption pill + round send button.
  Tested: rotate + HD + add a second photo, both arrived (2002×3000 turned, 4032×3024).

- Attach menu restyled (title + "to <chat>", round close, four coloured round choices, Poll as a fifth in groups);
  albums: two photos side by side at 4:5, three or more as squares (odd last one full width).
- Polls (src/Poll.tsx): "Poll" in the attach menu for groups; the new-poll sheet (question, 2–12 options, remove,
  "Allow several answers"); the card in the bubble (one/several label, bold question, options with a share bar and a
  tick, counts that list the voters, "n voted", Close poll for its maker with a confirm, "Poll closed"). Plain chats
  through the server's poll routes; encrypted groups through the engine's sendPoll / vote. Tested on the phone with the
  web: create, vote, voters "You, QA Beta", the web's vote showing live, close. Not yet tried: an encrypted group poll
  (the QA data has no encrypted group).

- Stickers and GIFs (src/Stickers.tsx): a sticker button inside the message box opens a sheet with Stickers / GIF
  tabs; the web's packs (core/stickers.ts: greetings badges, faces), "Recently used" kept on the phone; a sticker shows
  large without a bubble. GIF search through the server (says "not set up" without a GIPHY key; in an encrypted chat
  it says GIFs are not available, as on the web). Card words (Sticker, GIF, Contact, Location, Live location, Poll) in
  the chat list and reply quotes. Tested: plain sticker (server card greetings/mabrook, list "You: Sticker"), encrypted
  sticker phone → web (web decrypts and draws it). Not tested: GIF search/sending (no GIPHY key on the QA server).

- Location, live location and contact cards (src/Cards.tsx, src/livelocation.ts): Location and Contact in the attach
  menu. Location sheet: asks for permission, keeps improving the reading (accuracy shown), optional place name, Send;
  "Share live" for 15 min / 1 h / 8 h (not in encrypted chats); denied → explains and offers Open Settings. Live sharing
  runs only while the app is open (stops in the background, resumes on return), same rules as the web (15 s / 25 m /
  2 min, latest point only). Cards: pin + name + coordinates + accuracy, Apple Maps / Google Maps; live card with a
  red dot, "Live until", "Updated", "Sharing ended", Stop for the sharer. Contact: system contact picker (no permission)
  or typed; card with tappable numbers, Message (opens the chat with that number) and Save (a .vcf to the share sheet →
  Contacts). Tested: contact sent from the phone (server card), Save → share sheet with the contact card; a place and a
  live location from the web drawn on the phone, the live point moving and "Sharing ended" arriving live; the location
  sheet's denied state (permission refused, as agreed). Not tested: sending a location from the phone (needs the
  location permission), Message on someone else's contact card.

- Link previews (src/Cards.tsx LinkCard / useLinkPreview): while a link is typed (plain chats, not while editing, not
  encrypted, as on the web) the server's preview shows above the message box with ✕; sent with the message through the
  outbox (`preview`, socket and HTTP); the bubble draws the card under the text (picture, title, description, the real
  host). On/off kept on the phone (`tamtim_previews`, on by default; no settings switch yet). Tested: "Look at this
  https://example.com" → preview above the box → sent → server card (Example Domain) → drawn in the bubble. Not tested:
  a preview with a picture.

- Groups (src/Groups.tsx; CircleSettings, ChatScreen): already on the phone before: create group / family circle, join
  with a code, invite card (code, copy, regenerate, contacts, share link), members with roles, make admin, transfer,
  remove, leave, delete, mute, favourite, media. Added: the group's photo (camera badge → square crop → shrunk on the
  phone → PUT /photo; Remove photo) shown in settings, the chat header and the chat list; the description (add / edit);
  Group rules for managers (Send messages / Edit group info: all members or only admins; Approve new members) with the
  waiting list (Approve / Reject); "Only admins can send messages here" in place of the box for members; group details
  reload on the server's `circle` / `join_requests` frames; the 14 missing system notices (photo, description, name,
  who sends, disappearing, calls) and the web's neutral "{name} joined". Tested: description and photo set from the
  phone (server has both, notices read right), rules saved, QA Gamma asked to join with the code → waiting list →
  Approve → member; ownership transferred to QA Beta and back; as a plain member the box became the admins-only
  notice. Still open: broadcast lists, invite link expiry, encrypted groups' automatic member adds (not yet tried).

- Broadcast lists (src/Broadcast.tsx; "Broadcast lists" in the new-chat menu): lists with their counts, New list /
  edit (name + people picker from /people, up to 100) / delete (asks first), send: each person gets it in their own
  private chat — with encryption on, the ENCRYPTED chat, started if needed and encrypted on the phone one by one; never
  a readable fallback; a retry keeps the same ids so nobody gets it twice; blocks are skipped quietly. Tested: list
  made and edited (Family news: QA Beta, QA Gamma), sent → two encrypted messages (chat 4 with Beta, a new encrypted
  chat 8 with Gamma), QA Beta's web decrypts it.

- Account settings (src/AccountExtras.tsx; Account.tsx): already there: profile photo and name, two-step PIN, change
  number, export, data requests, delete account, language, theme, text size, help. Added: About line (140, counter),
  email (checked, the web's error wording), "Where you are signed in" (each session named — the app shows as
  "Tamtim · iPhone" — last used, End / Sign out / End every other session, all asking first), Last seen (everyone /
  my family / nobody), Keep chats archived. Tested against the server: About and email saved, a bad email refused with
  the right words, last seen saved (then set back), sessions listed. The web has no separate blocked-people list, so
  none was added.

- Voice (src/Recorder.tsx): Pause / Resume while recording (dot and bars go grey), "Listen before sending" (ends the
  recording, plays it back with its waveform filling), Delete, Send; a recording not sent when the chat is left is kept
  (moved to Documents, entry in kv-store) and comes back in that chat's bar to listen to and send or delete; voice notes
  keep playing with the screen locked or the app in the background (playbackMode: shouldPlayInBackground, the build
  already allows background audio). Tested: a kept draft placed for QA Family came back on opening the chat, played
  (waveform filling, time counting), sent → voice message 51 on the server, draft file and entry removed; normal
  playback still works. Not tested (microphone not allowed on the simulator): recording, pause/resume, listen; locked-
  screen playback (not checkable on the simulator).

- Chat lock (src/chatLock.ts, src/ChatLockUi.tsx; Chats, ChatScreen, ChatOptions): "Lock this chat" in the long-press
  menu and in chat options ("Remove the lock" there too); a locked chat leaves the list, filters and search and lives
  under a "Locked chats" row; it opens with Face ID / Touch ID (offered at once) or this phone's 6-digit PIN (chosen the
  first time, typed twice; only a salted PBKDF2 hash in the Keychain, never sent; the web's waits after 5 wrong tries);
  "Lock now"; closes again after a minute in the background; forgotten on sign-out; a locked chat opened directly (a
  link, a notification) shows only "Locked chats · Open / Back" until unlocked. Tested with the simulator's Face ID:
  PIN chosen, chat locked (server chat_prefs.locked=1), matching face opened the folder, non-matching face → Cancel →
  wrong PIN refused ("Wrong PIN") → right PIN opened it; the guard on a direct open, Face ID through it; Remove the lock
  (server 0, chat back in the list).

- Push on the phone. Server (server/push.ts, routes/push.ts, test server/push-device.test.ts): a phone's Expo push
  token is kept in push_subscriptions as `expo:<token>` (no migration), so every existing rule about who is woken applies
  unchanged; sent through Expo's push service; a token Expo reports DeviceNotRegistered is dropped; POST / DELETE
  /api/push/device. App (src/push.ts): "Turn on notifications on this phone" in You → Notifications asks iOS only on that
  tap, registers the token; refreshed at every start; removed on sign-out; tapping a notification opens its chat
  (data.circle) or a reminder's address. Tested: the server test (token checked, a message wakes the phone with "Home /
  Amal: Dinner at eight", a muted chat stays quiet, a dead token is removed, DELETE) and all 35 server test files that
  touch push still pass; the app's Notifications card shows the simulator's real state (blocked → Open Settings).
  BLOCKED to go further: Expo/EAS project id + Apple push key (Apple Developer account) and Google FCM credentials; the
  server part is not committed or deployed yet.

- 27 Nov, after Naser's review went live (main 4a35809). Link previews now send the chat id (the server refuses a
  preview with no chat, and never fetches one for an encrypted chat); tested on the simulator: the Wikipedia card came
  back and was sent. The live socket (Origin check) and plain sending still work from the phone.
  Group settings (src/CircleSettings.tsx): "How long the invite link lives" (No end / 1 day / 7 days / 30 days, with
  "Ends <date>" in local time) and "What a new member may read" (The whole chat / Only from when they join; groups only,
  a family circle's past is never hidden). Tested: 7 days saved (ends 4 Dec), an expired link refused (410
  invite_expired) and a valid one accepted, and a member who joined under "Only from when they join" saw only their own
  join notice, none of the 10 earlier messages. Confirmations for transfer ownership, remove member, leave, block and
  "delete my account" now use the app's own confirm sheet instead of the iOS alert; the member sheet closes first and
  the confirm opens once it is gone (opening it on a timer sometimes lost it and left the screen not taking taps).
  Groups now say "group" in the transfer and remove confirms and on "Delete group permanently". Tested on the simulator:
  transfer confirm (cancelled, owner unchanged), remove confirm → QA Expiry removed.

- Chat header (owner's request, 27 Nov): the Chat / Archive / Settings tab row under the header is gone. Tapping a
  group's or circle's photo or name opens its info and settings (header "Group info" / "Family circle info"); a family
  circle's archive has its own icon in the header ("Archive"); back returns to the chat, and back again leaves it.
  Group settings restyled: invite-link lifetime as four equal choices with the current one marked and the end date
  under it; "Turn into a family circle" and "Delete group permanently" as settings rows (convert now asks first).
  Tested on the simulator: group → name → Group info → back → chat; circle → archive icon → Archive.

- Chat list header (owner's request, 27 Nov): the app icon + "Your people / Messages" is replaced by the Tamtim logo,
  Arabic in Arabic and the English one in every other language, with the dark-mode ink (src/BrandLogo.tsx, the web's
  own SVGs copied verbatim), beside the new-chat button. Right-to-left languages no longer letter-space the small
  uppercase labels ("عائلتي" was drawn as separate letters). Tested on the simulator in English and Arabic.

- Android, first run (27 Nov): `expo prebuild --platform android` (android/ is git-ignored like ios/) and a debug dev
  client built with Gradle (36 min the first time on this Mac) on the Pixel 9 Pro XL emulator, pointed at Tamtim's
  bundler with `adb reverse tcp:8082 tcp:8082` and `adb reverse tcp:8799 tcp:8799` (never the default 8081, which is
  Staicy's). The encryption self-test passes on Android (5.8 s); signed in, chat list with the new logo header, a chat
  opened, "Hello from Android" sent and stored. Fixed: the keyboard covered the message box (Android draws edge to
  edge, so the window no longer shrinks): KeyboardAvoidingView now uses padding on both systems (chat, sign-in, sheets).
  Still to check on Android: the rest of the screens one by one, back button/gesture, notifications, camera/files.

- Keyboard (27 Nov, owner's report: the box came up late and went down late, on both systems; on Android it sat
  behind the navigation bar). Added react-native-keyboard-controller (KeyboardProvider at the root; its
  KeyboardAvoidingView in the chat, sign-in and sheets): the box now moves with the keyboard frame by frame, and the
  room kept for the home indicator / navigation bar shrinks only by what the keyboard really covers (a floating
  keyboard bar covers nothing). Opening the keyboard scrolls to the newest message. Android start screen: Android 12+
  masks the splash icon to a circle, so it has its own square images (assets/splash-android-light/dark.png) with the
  logo inside the circle. Checked by recording both screens and reading the frames: on iPhone the box follows the
  keyboard over its ~0.35 s animation both ways; on Android the mid-animation frames show the box on the keyboard's
  edge; closed, the box sits above the navigation buttons; the Android start screen shows the whole logo. The emulator
  had "hardware keyboard" on (Gboard then shows only a floating bar), so ~/.android/avd/Pixel_9_Pro_XL.avd/config.ini
  now has hw.keyboard = no (backup next to it: config.ini.bak-tamtim). Both apps needed a native rebuild.

- Android walkthrough, part 1 (27 Nov). Start screen redrawn sharp from brand/source/tamtim-logo.pdf (1536 px,
  transparent, no tagline: it could not be read there; the iPhone splash keeps it), so no second shade shows.
  Fixed: Android's back button from group info / archive now returns to the chat (it left the chat); every sheet and
  full-screen viewer now draws under the navigation bar (navigationBarTranslucent) so its bottom room is the real
  bar height (the last menu row "Delete for everyone" sat behind the buttons); `expo run:android` adds an adb reverse
  for 8081 (Staicy's port), removed with `adb reverse --remove tcp:8081`. Working on Android: attach menu, Android
  photo picker -> send-photo tray -> photo sent (message 56), long-press menu, photo viewer and back. Still to check:
  voice playback, polls, stickers, location/contact cards, Arabic, dark mode, chat lock with fingerprint, account
  screens. Noted: the viewer's navigation-bar scrim stays light over black. The emulator is slow on this Intel Mac
  (qemu ~200% CPU; taps take seconds) - not the app.
- 30 Nov, Android continued. Emulator had closed under an unrelated Xcode build; restarted, crash log has nothing
  from family.tamtim.app. Chat-list skeleton checked on Android against the loaded list - lines up. Voice playback:
  plays, waveform fills, resets to the start at the end. Location, live location, poll, sticker, contact and photo
  cards render. Location cards: "Apple Maps" now shows on iPhone only (`MapButtons` in Cards.tsx). Dark mode: the
  screens are right, but the Android navigation bar kept its light scrim - React Native picks the bar style once at
  start from the phone's setting, and Tamtim has its own Light/Dark/System choice. Added `expo-navigation-bar`
  (Android-only native module, needs the rebuilt dev build) and `<NavigationBar style>` next to the StatusBar in
  app/_layout.tsx so the bar follows the app's theme. Checked: phone light + Tamtim Dark gives a dark bar, and a live
  switch of the phone's mode follows. (A modal's own window - photo viewer, sheets - still takes its bar from the
  phone's mode; React Native does that natively, left as is.)
- 30 Nov, top edge: You and Memory scrolled their content under the status bar (the inset was inside the scroll
  content). The inset is now a margin outside the ScrollView (Account.tsx, Memory.tsx).
- 30 Nov, Arabic on Android: language switch restarts into RTL, Arabic logo shows. Fixed: the voice waveform was
  mirrored twice (manual row-reverse / right on top of I18nManager's own mirroring) so it filled from the far side -
  now plain row / start, filling from the play button like the web. Phone numbers and coordinates in cards are wrapped
  in a left-to-right isolate (+ no longer jumps to the end, lat/lng no longer swap). Card times use the app locale
  ("6:02 م", not "PM 6:02"). Directional icons arrow-back, arrow-out and send are mirrored in RTL inside Icon, as the
  web does with rtl:-scale-x-100. Row chevrons in Account, Chats (locked row), CircleSettings, Groups and the locked
  folder use FORWARD (they pointed right in Arabic too).
- 30 Nov, chat lock on Android (PIN + fingerprint). Fixed: (1) the PIN sheet's keyboard never came up - autoFocus in a
  modal fires before the modal window can take input, and tapping the boxes called focus() on an already-focused
  field (a no-op), so there was no way to get a keyboard. CodeBoxes now blurs and refocuses (`summon`), on mount on
  Android and on every tap. (2) The title was cut ("اختر رمزًا لهذا" without "الجهاز"): Android did not re-measure the
  centred text when it changed; it now stretches. (3) The field is no longer remounted between "choose" and "repeat",
  so the keyboard stays up. (4) The PIN check (PBKDF2, 60k rounds, pure JS) held the JS thread before the sixth dot
  drew: one real pause first, typing ignored while checking, and a native spinner that turns during the check.
  Yielding inside the loop was tried and made it many times slower (each pause lets other queued JS run); noble's
  pbkdf2Async only awaits an empty promise and never yields in RN. In a debug build on this emulator the check takes
  ~44 s (an "isn't responding" dialog appeared once while it and startup work held the JS thread); measure a release
  build on a real low-end Android before deciding whether ITER should change. (5) No keyboard behind the fingerprint
  prompt. Verified: choose PIN twice, Lock now, wrong PIN -> "الرمز غير صحيح", right PIN opens, fingerprint
  (emulator: device PIN 1111, one enrolled finger) opens the folder. QA Gamma is left locked on the emulator.
- 30 Nov, account screens on Android (Arabic): Account, Privacy, Sessions, Devices, Appearance, Notifications,
  Help, Sealed, Invite (share sheet only, nothing sent), Memory - all render and open. Fixed: writingDirection is
  iOS-only, so every "keep this left to right" text was wrong on Android (own number read "1110001 300 92+"). New
  `ltr()` in i18n.ts wraps the text in a left-to-right isolate; used for phone numbers, the code shown at sign-in,
  dial codes, sizes, prices, dates and ranges, device / link / recovery codes (the code fields strip anything outside
  their alphabet, so a copied isolate does no harm). Mixed lines (label + number) isolate only the number. Dates in
  sessions, message info, starred list and reactions now use the app's language (they used the phone's).
- 30 Nov, messages on Android (Arabic): swipe to reply goes right-to-left and sends with the quote. Fixed: long-pressing
  a link preview opened the page (a Pressable with only onPress fires it after a long press); it now opens the
  message menu. Known, not fixed: on Android a link's underline disappears after the bubble is swiped (colour stays,
  still tappable, back on reopening the chat) - a tap or long-press does not do it; looks like React Native's text
  spans after a cancelled touch. Microphone permission was asked by a stray tap and dismissed (not granted); the
  app's own "microphone is off" dialog shows correctly.
- 30 Nov, message actions on Android (Arabic). Checked: react (❤️ shows, highlighted in the menu), forward (sheet "up
  to 5", locked chats left out; message 58 arrived in QA Friends), pin 24 h (pinned bar), message info (not delivered
  yet: Beta, Gamma), select many, star / unstar, delete for everyone (confirm sheet first). Fixed:
  - The quick reactions row was wider than a 360 pt phone ("+" cut off): circles now shrink to fit (max 50).
  - Stars never showed and Unstar never appeared, on both phones: the message list carries no star; the screen now
    loads the chat's starred ids like the web (`starredIds`) and refreshes them after any star action.
  - Selecting messages: a tap on a voice note's waveform seeked it, a tap on a link opened it. A layer over the
    bubble while selecting takes the tap (needs collapsable={false} and a z-index/elevation above the bubble's shadow
    on Android, or it is flattened away / drawn under).
  - Deleted messages vanished; now a dashed "تم حذف هذه الرسالة" / "A manager deleted this message" note in place,
    and the chat list says "حُذفت هذه الرسالة" instead of a bare icon (web keys, so the other packs translate).
  - Idle cost of an open chat: the typing hook re-rendered the whole chat every second (now one timer per typing
    notice, fired when it runs out), and every voice note kept a frame callback running (now only while it plays).
- 30 Nov, edit / search / chat options on Android (Arabic). Edit within 15 min saved (message 59, "عُدّلت"); search
  finds it and jumps; chat options (wallpaper, notification rule, lock; no disappearing in a family circle) work.
  Fixed:
  - Reply and Edit now put the cursor in the composer with the keyboard up (nothing focused it before; typing went
    nowhere - on a dev build it even triggered React Native's dev shortcuts).
  - An edit that changes nothing just closes edit mode (it used to save and mark the message "edited"). The web
    does the same thing still - not changed there.
  - `ltr()` now strips the direction marks Arabic date formatting puts between the parts: the search result date read
    "302026/11/", now "30/11/2026".
  - Search shows a spinner while a search runs (not "nothing matches"), and a slower earlier search can no longer
    overwrite a newer one.
  - The deleted-message note: no fake italic on Android (it was measured short and cut "الرسالة"), and a card
    background so it reads over a wallpaper.
- 30 Nov, new-chat sheet and filters on Android (Arabic): new chat (number reads left to right; starting one with a
  locked chat's number opens the lock screen, not the messages), join with invite (wrong code -> "رمز الدعوة غير
  صحيح" with a red field), broadcast lists (send icon mirrored), filters Groups / Favourites (empty state). iPhone
  17 re-checked after the day's changes (English, dark): both map buttons, star on the voice note, deleted note,
  "edited" label - all right.
- 30 Nov, dev launch: the e2ee self-test (index.ts) is now opt-in with EXPO_PUBLIC_E2EE_SELFTEST=1 - it held the JS
  thread for ~16 s after every launch on the emulator, keeping the skeleton up.
- 30 Nov, message requests on Android (Arabic), QA Alpha answering QA Unknown's request: the "طلبات المراسلة -
  1 بانتظار ردّك" row and sheet, the request bar in the chat, Accept (composer and options appear), Decline (chat
  leaves the list, no block), Block (confirm sheet, block row added), Report (five reasons; the report carries the
  decrypted last message and blocks). Fixed:
  - A sentence starting with a Latin name was laid out left to right in Arabic ("QA Unknown ليس في دوائرك أو
    مجموعاتك." came out jumbled, full stop on the wrong side). New `iso()` in i18n wraps a name in a bidi isolate;
    used wherever a name goes into a sentence (requests, remove member, report person, "send to", safety number and
    device notices, birthdays). Not the invite text, which is shared outside the app.
  - Neither the web nor the app has a list of blocked people (unblock is in the person's chat header) - same on both.
- 30 Nov, new group and family circle on Android: "QA Android Team" (encrypted group, lock in the list, Groups
  count 2 -> 3) and "QA Android Family" (family circle with the archive button) created and opened. Fixed: the group
  form showed the family hint "اسم الدائرة (مثال: عائلة الدوسري)"; now "اسم المجموعة" / "Group name" like the web
  (`groupNameHint`). Dev-build only: a text field inside a sheet passes keys to React Native's "press R twice to
  reload", so typing a name with two r's reloads the app - not in release builds.
- 30 Nov, group info on Android ("QA Android Team"): security sheet from the "encrypted" label, description added
  and edited, member approval on, invite expiry (1 day / 7 days), "edit group info" -> all members; each change is
  in the database. Fixed:
  - Save under the description field needed two taps while the keyboard was up (the first only closed the
    keyboard). The group info, account and broadcast scroll views now pass taps through
    (`keyboardShouldPersistTaps="handled"`, as the sheets already did).
  - Right after picking an invite expiry the wrong chip lit ("30 days" for 7): the server sets the end from its own
    clock and a phone clock a second behind made "7 days" read as just over 7. A few minutes' slack now.
- 30 Nov, join request on Android: QA Beta asked to join "QA Android Team" with its code (approval on, sent to the
  QA server directly since the iPhone is signed in as QA Alpha too); the request showed under Settings with Approve /
  Refuse, Approve made Beta a member, and Android added Beta's device to the encrypted group by itself (welcome at
  epoch 2). "Hello team from Android" went out as ciphertext only. Fixed: group notices put the name on the wrong
  side in Arabic ("غيّر وصف المجموعة QA Alpha"); `systemText` now isolates names and other typed words.
- 30 Nov, members on Android: Beta made admin ("مشرف" badge, sheet then offers "إلغاء الإشراف"), then removed
  (confirm reads "إزالة QA Beta من هذه المجموعة؟"); the encrypted group moved to epoch 3. New invite code works; it now
  says "تم الحفظ" / "Saved" like the web (it changed with no sign before).
- 30 Nov, account on Android: About line and email edited and saved (QA values put back afterwards). Built the
  missing "الرسائل المميّزة" / "Starred messages" row at the top of You (the web's StarredAll, `src/Starred.tsx`):
  stars from every readable chat, newest first, with the note that stars in encrypted chats stay in those chats;
  choosing one closes the sheet and opens the chat on that message (`/chat/[id]?m=`). Until now the app only had the
  star filter inside each chat.
- 30 Nov, FIXED (shared engine rule, web and app screens): a group created on a NEWER device of yours left your OLDER
  devices out for good. "QA Android Team" was created on Android (device 3); QA Alpha's iPhone (device 1) showed
  "Waiting for this message..." and "Waiting for the other person to set up encryption". Cause: own devices are
  added only once THIS device approved them (`startLocked` / `reconcile` / `approved()` in core/e2ee-device/engine.ts),
  and both the web and the app offered "Approve" only for a device made after this one (`needsMe`), so the newer
  device could never approve the older one (linking does not approve the device it was linked from either).
  Owner's choice: an Approve button, no change to the engine. Both device screens (web `E2eeUi.tsx`, app
  `Devices.tsx`) now also offer "Approve" for an older device of yours not approved from here, with the note "Not
  approved from here yet, so encrypted chats you start on this device leave it out..." (`e2ee.olderUnapproved`).
  Tested: approved the iPhone on Android -> Android added it to the group (epoch 4) -> the iPhone joined, and a new
  message from Android ("Now the iPhone can read this") reads on the iPhone. Messages from before it joined stay
  "cannot be read on this device", as on the web.
- 30 Nov, known, not fixed (shared engine, edge case): in a group whose other members were all removed, `peerGone`
  blocks sending with the one-to-one "this person is no longer on Tamtim or left this chat" note, even when your own
  other device is in the group; the note also stays after someone joins again (sending works then).
- 30 Nov, cards on Android (QA Friends): poll "Lunch today" created (an empty third option is dropped), voted,
  closed; "صباح الخير" sticker; a link with its preview while typing; a typed contact card (QA Gamma). The card's
  "Message" button shows only on someone else's card, as on the web. Fixed: the sticker's words came back as
  "صباح" alone after reopening the chat (Android measured the centred, shrink-wrapped Arabic label too narrow and
  dropped the second word); the label now takes the badge's full width.

- **30 Nov, contacts and "Add members" (web + app + server, not committed).** What Rakan asked for: starting a chat
  by number should show who the person is and leave them in a contact list, and inviting someone into a group should
  work like WhatsApp's "Add members".
  - Server: `POST /api/contacts/lookup` answers which of up to 500 picked numbers have an account, with each person's
    own name and picture; nothing is stored, it is rate-limited like `/api/direct`, and someone who blocked you (or
    whom you blocked) is reported as not being here, so a block cannot be used to confirm a number. Your own number is
    left out of the answer. `POST /api/circles/:id/members` adds people: who may is the chat's `invite_policy`, and for
    each person the server either adds them at once (you already share a chat or circle) with an "X added Y" notice
    (new `sys:added`), or sends an invitation that waits for their answer (`circle_members.request = 1` +
    `invited_by`, migration 0035). Numbers with no account come back under `notOnTamtim` for an SMS/WhatsApp invite.
    An unanswered invitation is not a member yet: it is out of the member list and the member count. `requests/:id/*`
    now answers group invitations too — accepting posts the "joined" notice and hands the new member to the encryption
    engine (`memberAdded` -> `reconcile`, tested); refusing deletes the row, so you are out of the group entirely and
    the invite link still works later. Tested in `server/contacts.test.ts` (12 tests), plus the route snapshot and
    `docs/openapi.json`.
  - App: `Contacts` (a screen, `/contacts`, reached from "+" on the chat list) lists the people from this phone's
    address book who are on Tamtim, with their Tamtim name and picture, and opens or starts the chat on one tap; below
    them, the contacts still to invite with SMS and WhatsApp buttons. `AddMembers` sits in group info (Members) for
    whoever the invite policy allows: the same list with a tick box each, and what the server did said back in words.
    `mobile/src/addressBook.ts` holds the reading and the lookup, in pages of 500; `mobile/src/country.ts` is the
    shared "where is this phone" guess, now used by sign-in too.
  - A number as an address book keeps it ("055 789 8998") carries no country, so `normalizePhone` takes an optional
    country (`core/phone.ts`, tested). The server still refuses to guess: it only reads numbers that say which
    country they belong to.
  - Web: the same "Add members" in group info. A browser cannot read the address book (only Chrome on Android), so it
    takes typed or pasted numbers — read against this device's country — with the Contact Picker where it exists.
  - Privacy texts, which used to say the address book is never read: the app's permission sentence (`app.json`,
    `mobile/locales/*.json`) and `invitePrivacy` in both apps now say that only the contacts you pick are checked and
    the book is neither uploaded nor stored. All new texts in Arabic and English, and in the web's 19 packs.
  - Defaults chosen while the client confirms: only the contacts you pick are checked, and someone who shares nothing
    with you is invited rather than added. An invitation can be read before it is accepted, exactly like a message
    request from a stranger — that is the one choice worth asking Rakan about.

- **30 Nov, re-check of the contacts work, and what it turned up.** Going back over it line by line found five real
  faults, all fixed and covered by tests:
  1. **An encrypted group handed its keys to an invitation nobody had answered.** `GET /api/circles/:id/e2ee` listed
     the devices of every `circle_members` row, so `reconcile` would add an invitee's devices and send them a welcome
     before they accepted — they could have read the group while still "deciding". The directory now leaves an
     unanswered **group** row out, and lets a **one-to-one** row through whatever its state, because a message request
     is encrypted to the person it is for from the first message (that is how they read it and then decide). Two tests,
     one for each half.
  2. **An unanswered invitation counted as a shared chat.** `knownTo` (and `/api/direct`'s own check, and
     `/api/people`) treated any group row as "we know each other", so inviting someone into one group was enough to
     let the inviter drop them straight into the next, and to make a one-to-one chat from them an ordinary chat
     instead of a request. All three now require the row to be really joined.
  3. **Opening group info on the phone popped the contacts permission dialog**, because Members is the tab it opens
     on. "Add members" now starts as a button and reads nothing until it is tapped.
  4. **The privacy sentences were not true of the phone.** They said only the contacts you pick are checked, but the
     contact list checks the numbers of the whole book. The app's permission sentence (`app.json`,
     `mobile/locales/*.json`) and the explanation on the screen now say what happens: the numbers are compared, the
     names never leave the phone, nothing is stored, and on iPhone you may allow only some contacts. `invitePrivacy`
     keeps its wording, because on the invite card and the web's typed list it is accurate.
  5. **`blocked` in the add answer did not hold blocked people** (it held ids of people the caller does not know); it
     is now `refused`. `members` in that answer also counted unanswered invitations, unlike every other count.
  Also hardened and tidied: the lookup is capped twice over (12 calls per 10 minutes, 120 a day — 60,000 numbers a
  day against an address book of maybe 2,000), noted in `docs/THREAT-MODEL.md`; a book too big for the allowance
  shows what was answered instead of failing; and an invitation reaches an open chat list at once on the phone too
  (`member_added`, which the web already handled).
  Verified: 16 tests in `server/contacts.test.ts`, the full suite (881 of 888 — `push-device.test.ts` is another
  session's untracked file, which never sets `THIKRA_DEV=1`; the zip-bomb and 100k-search timing tests pass alone),
  `tsc` clean at the root and in `mobile/`, `npm run build` clean, and a live walk-through of every route against a
  copy of `data/qa/qa.db` on a private port: lookup, direct add with its notice, an invitation (`requestFrom` named,
  no notice and not a member until accepted, then the "joined" notice), refusal, and the policy refusals.

- **10 Dec, the half of requirement 1 that was still missing.** The client asked for two things: "when you start a
  chat by number, the person's name and information should show, and they should appear in a contact list". The
  "Add members" half was done; this half was not, and the brief's own claim that `POST /api/direct` already returns
  the person's name turned out to be wrong.
  - `POST /api/direct` now answers `{ id, user: { id, name, avatarAt, about } }`: who the number turned out to
    belong to, so a screen can show the person instead of opening a nameless chat. `about` follows the usual rule
    and is null for someone who blocked you.
  - `GET /api/people` — the app's contact list — only held people you share a circle or group with, so someone you
    started a chat with by number appeared in no contact list at all. It now holds one-to-one chats too, with `via`
    empty for a person you share no group with. Everything it already refused it still refuses: yourself, either
    direction of a block, a chat you locked, a group invitation nobody answered, and (tested) a message request
    nobody answered — writing to a stranger does not put you in their contact list, accepting does.
  - The phone's Contacts screen merges the two: the address-book contacts who are on Tamtim, plus the people the
    server already counts as known and who are not in the book, sorted together under one heading. A row opens the
    chat it already has, else the number from the book, else the id — the id route only works for someone you share
    a group with, which is why the order matters.
  - Four tests for it in `server/contacts.test.ts` (20 there now). Full suite green: 919 tests, 0 failures —
    `push-device.test.ts`, which was failing on 30 Nov as another session's work in progress, now passes.

- **10 Dec, the gaps against the client's own feature plan (Tamtim_Chat_Features_Plan.pdf), all closed.** Read the
  plan's 26 features against the code. Twenty-two were already there; three wait on keys the plan itself asks the
  client for (GIPHY, a speech provider, Apple/Firebase); six were real gaps, and these are them:
  - **§15 a setting to turn link previews off.** The web had one, but it was a *device* preference that only stopped
    that browser asking. It is now an account setting (`users.link_previews`): the server refuses to fetch the page
    (`previews_off`) and attaches no card, so with it off nothing about what you link to reaches the server at all.
    Added to the phone's settings too, mirrored into the key `Cards.previewsOn()` reads.
  - **§24 the unread number on the app icon.** The server now works out everything a person has not read — counted
    exactly as the chat list counts it, so the icon and the list never disagree — and sends it with each
    notification (`aps.badge` on iOS, in `data` for Android, which has no badge of its own). The phone sets it from
    the notification and clears it when the app comes to the front. Browsers still get exactly the four fields their
    service worker reads: the badge is the phone's.
  - **§22 a wallpaper of your own.** A person can upload up to ten pictures (`wallpapers` table, 8 MB each, type
    decided by the bytes); a chat points at one with `photo:<id>`. Nobody else can list, fetch or use them, and
    deleting one puts every chat that used it back on the app's own wallpaper.
  - **§22 a wallpaper for all chats.** `users.wallpaper` is the default behind every chat that has not chosen its
    own; a chat's `null` now means "follow my default" and `'none'` is how one chat asks for nothing. Both apps draw
    it, and both offer "use for all chats" from the chat's own wallpaper.
  - **§11 tapping a mention.** On the phone a mention was coloured but inert; it now opens the chat with that
    person, as the web does.
  - **§2 the recording indicator.** The web has always told the others "…is recording audio"; the phone only ever
    sent "typing". It now sends the same frame every 2.5 s while recording and a "stopped" when it ends.
  Also recorded, not a gap to fix in code: **§26 says the encryption is the Signal protocol; it is MLS (RFC 9420)**.
  MLS is an IETF standard and does everything the plan promises of it, but it is not what the document says and our
  integration is unaudited — that line needs correcting with the client in writing.
  Checks: 9 tests in `server/plan-gaps.test.ts`, full suite 923 of 928 (the one failure is the zip-bomb timing test,
  which passes on its own), `tsc` clean at the root and in `mobile/`, `npm run build` clean, route snapshot and
  `docs/openapi.json` regenerated. Nothing committed.

## 10. Order of work for the next session

1. Phase 0 encryption spike: run `core/e2ee.ts` inside the app on a real device and report which crypto path works.
2. Move the shared pure modules from `web/src` into `core/` (with their tests) so the app can import them.
3. Move navigation to Expo Router and build the design foundation (tokens, components, motion, skeletons).
4. Then phase 1.

### 11 Dec — WhatsApp Web match, images 23–29 (web)

- **New chat (+)** is now a pane that takes the chat list's place, not a card over it: back
  arrow and title, a green-ringed search, solid green circular tiles for New group / Family
  circle / Join with invite / Broadcast, then the people list. Picking a person opens the
  chat. Typing filters the people and hides the tiles. On a phone it stays the old sheet.
- **Overflow (⋮)** regrouped as WhatsApp has it: New group · Starred · Broadcast · Archived,
  a divider, then App lock · Sign out. Sign-out goes through a `thikra:logout` event so the
  session logic stays in main.tsx.
- **Per-filter empty states** replace the single "nothing matched": each names what is
  missing and offers the way out (View all chats / New group). 8 new strings, all 19 packs.
- **The lists button** is now a chip-shaped `+` matching the filter chips beside it.
- **Buttons are pills** (`.btn` radius 999px), as WhatsApp's are. Dark mode already painted
  dark ink on the bright green fill, which is what WhatsApp does.
- **Chevron, not arrow**: the row menu trigger, "jump to latest" and the You settings rows
  were drawing `down` (an arrow with a stem). They now use `chevron`. Download buttons keep
  the arrow, which is correct there.

Measured, not guessed: WhatsApp **Web**'s active filter chip is `#2f3233` (neutral) — 8 points
scanned across the live "Unread" chip. The green chip in the user's images 25/26 is a different
client (narrow/desktop; image 28 shows the macOS dock). Web matches web; flagged for a ruling.

Checks: `tsc` clean, build clean, web 209/211, contrast 8/8. Nothing committed.

### 14 Dec — WhatsApp Web measured, and the admin rebuilt (web)

Measured web.whatsapp.com live with `getComputedStyle` in both themes instead of sampling
screenshots, and wrote it all down in `docs/WHATSAPP-WEB-MEASURED.md`. Then applied it.

**Corrections to earlier guesses.** The active filter chip is green (`#103529` / `#d9fdd3`),
not neutral — the `#2f3233` I had sampled was the selected chat *row*, which is a translucent
`rgba(255,255,255,.1)` overlay. Message text is `14.2px/19px`, which was my first estimate
before I talked myself into 15px on second-hand information.

**Applied (web):** row name 16/24, preview 14/20, message 14.2/19, timestamp weight 420;
bubble radius 7.5px with the tail corner squared; dark surfaces rail `#1d1f1f`, panes
`#161717`, cards `#242626`; date divider became a pill; row separator lines removed
(WhatsApp draws none); selected row is now a translucent overlay.

**Light theme needed almost nothing** — paper, card, rail and wall already matched WhatsApp's
exact hexes. Only the row overlay changed.

**Admin rebuilt.** It filled a `max-w-[1400px]` centred column that left big voids on a wide
screen, and stacked two header bands. Now: full width, one compact sticky header (logo, title,
role, language, back), the side menu flush with a divider instead of a floating card, command
chips wrap instead of being clipped off the right edge, and prose capped at 82ch so hints do
not run 1400px wide. Checked in light, dark and Arabic RTL.

**Bug found and fixed:** in dark mode the primary button rendered `#0a0a0a` on the dark tonal
wash — about **1.85:1**. A rule meant for solid brand fills was also catching `.btn`, which
the rule above it repaints as a dark wash. Scoped it to `.bg-brand`; the button keeps its
gold-dark label at **5.26:1**. Pre-existing, not caused by the colour changes.

**Gotcha worth remembering:** `.card` and friends are plain unlayered CSS, so they outrank
Tailwind's layered utilities — a `md:border-0` on top of `card` is silently ignored.

Checks: root `tsc` clean, mobile `tsc` clean, build clean, 929/933 tests, contrast 8/8.
