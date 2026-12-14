# What the phone's test pass found that the web still needs

The commit `95417fe` ("Phone app: full Android and iPhone test pass, and the fixes from it") carries 43 numbered
findings, T1–T43, with their fixes. Most live in `mobile/`, but a finding is usually about *behaviour*, and where
the web behaves the same way it has the same fault. This is that comparison, made by reading the web against each
one — not a guess from the commit message.

Three outcomes: **web needs it**, **phone only** (the fault was in React Native or in a phone's own platform), and
**already done** (the commit fixed the web too).

## Done (10 Dec)

Every row below was built and checked; the two corrections are marked, because reading the web more closely showed
it was already right where the first pass had guessed it was not.

| T | What the web does now |
|---|---|
| T11 · T26 · T41 | `dir="auto"` on the words people wrote in all eight screens that lacked it: poll options, import summaries and participants, memory cards, album titles, starred lines, sealed letters, notices, broadcast lists |
| T17 | The search box has its own clear (×), since `appearance: none` takes the browser's away |
| T43 | A chat whose messages could not be fetched says "Couldn't load the messages · They will show here when the connection is back" instead of inviting you to write the first one |
| T10 · T42 | Replying to your own message reads "Replying to yourself" |
| T9 | **Correction:** the web already showed the message the menu acts on. Added what it lacked: who wrote it ("You" for yours), and the line now starts on its own side |
| T23 | A member with no device in an encrypted chat gets the plain explanation; the "sending stopped" alarm is kept for a real key clash |
| T4 | A lock beside encrypted chats in "Storage and data" |
| T5 | "Free up space" starts on the kind the chat actually holds most of |
| T2 · T39 | A new PIN is typed twice: the second box appears once the first is complete, Save stays off until they match, and a mismatch says so |
| T38 | "New chat" and "Change number" read a number written the local way, in this device's country (`withCountry` in `web/src/country.ts`, the phone's rule) |
| T14 · T35 | Album counts in words: "صورة واحدة", "صورتان", "{n} صور", "{n} صورة" (`countText`, shared shape with the phone) |
| T15 | **Correction:** already right. Sizes carry `dir="ltr"`, and `fill()` wraps every value in `<bdi dir="ltr">` |
| T24 | **Correction:** already right. In an encrypted chat the web builds the Media tab from the messages the device decrypted — the phone was catching up to the web here, not the other way round |

Sixteen texts were missing from the nineteen machine-translated packs (thirteen from this work, three from other
sessions' encryption screens); all are translated, so every pack is complete again.

## Web needed it (the original comparison)

| T | What the phone fixed | What the web does today |
|---|---|---|
| T11 · T26 · T41 | Text starts on its own side, whatever the app's language (`textDir.ts` / `alignOwn`) | The web's equivalent is `dir="auto"`, and it is **missing from eight screens that show words people wrote**: `Poll.tsx` (question and options), `Import.tsx` (summaries), `Memory.tsx` (cards), `Album.tsx`, `Starred.tsx`, `Sealed.tsx`, `Notices.tsx`, `Broadcast.tsx`. English in the Arabic web sits on the wrong side there, exactly as it did on the phones |
| T17 | A clear (×) in the search box | The web's search box lost the browser's own × when `appearance: none` was set on it (to kill a border artifact). There is no clear button at all |
| T43 | A chat that cannot load says so | The web shows "No messages yet, write the first message" — the same wrong, inviting message the phone used to show |
| T10 · T42 | "You" in the reply bar and the quote; replying to your own message reads "Replying to yourself" | The web has only `replyingTo`; replying to yourself reads "Replying to <your own name>" |
| T9 | The message menu starts with the message it acts on (who wrote it and its first lines, or what it is) | The web's menu is a bare list of actions: with several messages on screen there is nothing saying which one it will act on |
| T23 | A member with no device in an encrypted chat gets a plain explanation; the "keys do not match, sending stopped" alarm is kept for a real key clash | The web has no such text: it shows the alarm for both |
| T24 | In an encrypted chat the Media tab is built from the decrypted messages | The web asks the server for `/circles/:id/media`, which an encrypted chat cannot fill, so the tab is simply empty |
| T4 | A lock on encrypted chats in "Storage and data" (the server already returns `encrypted`) | The web's Storage screen never reads the field |
| T5 | "Free up space" starts on the kind the chat holds most of | The web always starts on the same kind |
| T2 · T39 | A new PIN is typed twice, Save stays off until they match, and the second row appears once the first is complete | The web asks once |
| T38 | "Change number" and "New chat" read a number written the local way, in the person's own country | The web has `initialCountry` (added for contacts) but no `withCountry`: a local number is refused |
| T15 | A size is isolated left-to-right ("126 KB") | The web does not isolate sizes, so in Arabic they can come out reversed |
| T14 · T35 | Counts in words: one / two / 3–10 / 11+ in Arabic | The web has this for members only (`memberCount` inside `CircleView`); photos, items and years are still "2 صورة" |

## Phone only — nothing for the web

T1 (a sheet moving under the keyboard) · T7 (a toast drawn inside a closing sheet) · T12 · T27 (the soft keyboard
taking focus) · T16 (an empty read from a React Native file handle) · T18 (the engine reading "offline" as
"encryption off" at start-up) · T19 · T20 (Android's theme and navigation bar) · T21 (the phone's own share sheet)
· T22 (a video frame — the web already shows one) · T25 · T32 (React Native's row wrapping; the web's CSS wraps
already) · T28 (the hold-to-record gesture) · T30 · T31 (keeping chats on the device — the web is a PWA and would
need its own store) · T33 (text size — the web scales in `rem`, so it already reaches the bubbles and the box) ·
T34 (sign-out speed and the country list) · T37 (iOS showing one sheet at a time) · T40 (a React Native memo).

## Already done in the web by that commit

T3 — report answers titled in the language used now, and the import texts.
