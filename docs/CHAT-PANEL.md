# Emoji, stickers and GIFs: one panel (design note)

Status: first simple version, written in the "Rizwan copy". Everything here is small on purpose. The structure is what matters.

## What the owner asked for
A panel under the message box with three tabs, like WhatsApp: Emoji, Stickers, GIF. Simple now, a good base for later. Anything that is a provider choice (where GIFs and big sticker packs come from) is Rizwan's decision.

## What was already there
- `SharePanel` (web/src/Cards.tsx): Stickers and GIF tabs.
- `core/stickers.ts`: built-in packs. A sticker travels as `{ pack, id }` only. The server checks it with `findSticker`; every app draws it. Nothing is uploaded.
- GIF search goes through our server (`server/lib/gifs.ts`, GIPHY, key stays on the server). Off in encrypted chats.

## What this change adds
1. **Emoji tab** in the same panel. Data lives in `core/emoji.ts` (pure, no dependency, shared with the future mobile app). Five groups, a "recent" row, tapping inserts the emoji at the cursor and keeps the panel open.
2. **Skin tones.** A short tap inserts the emoji as it is. A long press (about half a second) opens a row above it: the default plus five tones. Slide to one and let go to pick it. The choice is remembered on the device (`tamtim-skin-tone`) and applies to every emoji that has tones. Logic is in `core/emoji.ts` (`withTone`) and is tested. Touch behaviour uses pointer events and was tested with real touch events in a browser.
3. **Tamtim sticker pack** (`tamtim`): nine stickers drawn in code (SVG, transparent, outlined like a die-cut sticker). Still sent as `{ pack, id }`, so the server, the encrypted payload and old clients need no change. The server must be updated before the web app, because it validates the pack. A client older than this change shows the generic sticker icon for a `tamtim` sticker (it does not know the pack, so the `emoji` field is not used there).

## Not changed on purpose
- The wire format, the database, the server routes.
- GIF source. `server/lib/gifs.ts` already hides the provider behind the `GifProvider` interface. To change provider, implement that interface. No UI change is needed.
- Encrypted chats: emoji and stickers are ordinary message content and are encrypted with everything else. GIFs stay off there.

## Known limits
- In the 72 px panel grid the sticker words are small (about 9 px). If that is too hard to read, show these nine larger (a 3-column grid).
- Nine SVG outline filters are on screen at once in the stickers tab; check scrolling on a low-end phone.
- The sticker text is drawn with the page's own Arabic font. For a pixel-identical look on every device, convert the letters to paths once the final wording is approved.
- Emoji set is a curated list, not the full Unicode set. `core/emoji.ts` is one data table; replacing it with a full dataset (for example a library such as Emoji Mart) only needs the same shape.
- The nine sticker texts need a native Arabic reader.
- Translations of the new strings are machine made.
