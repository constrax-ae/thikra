# Bringing the web up to the app, and to WhatsApp's way of working

Written 11 December 2026, from `Tamtim-WhatsApp-Parity-Plan.pdf` and `Tamtim-App-Testing-Guide.pdf` (both
10 December) read against the code as it stands today.

The parity plan's own table says it in one line:

> **Design (WhatsApp-like ease, premium look) — App ✔ · Web ◐** — *App redesigned (Dec 2026); web still on the
> older look – needs the same redesign.*

and Phase 1 asks for:

> *Web redesign to match the new app design (same components, both themes, Arabic RTL) + WhatsApp-style
> three-pane desktop layout.*

This file is the list of what that means, screen by screen.

---

### The type scale (11 Dec)

Font sizes come from one named scale in `web/src/styles.css`, taken from **WhatsApp's own
typography tokens** (read out of its stylesheet by the session that also supplied the colours).

| Token | px / line-height | Their token | Where |
|---|---|---|---|
| `text-caption` | 11 / 16, 500 | tertiary-label | time and ticks in a bubble, badges |
| `text-meta` | 12 *(est.)* | plain rule | the time on a chat row |
| `text-divider` | 12.5 *(est.)* | plain rule | the date line, system notices |
| `text-sender` | 12.8 *(est.)* | plain rule | who wrote it, in a group's bubble |
| `text-quote` | 13 / 17 | body-small | the quoted message above a reply |
| `text-preview` | 13 / 17 | meta | last message on a row, the presence line |
| `text-body` | **15 / 19** | body | message text, composer, fields, chips, settings rows |
| `text-header` | 16 *(est.)* | plain rule | the name in the conversation's header |
| `text-title` | 17 / 22 | headline-3 | the name on a chat row |
| `text-panel` | 24 / 28, 600 | headline-large | a pane's own title |

**Written in rem, not px.** Each value is the WhatsApp pixel size over the 16px root, so it lands on
that pixel at the normal setting *and* still grows with the app's large and extra-large text
preference, which works by scaling the root. Hard pixels would have frozen the text and silently
broken that setting for the people who need it.

Line heights travel with each size (`--text-body--line-height` and so on), so a size change cannot
leave the leading behind. **WhatsApp sets letter-spacing to 0 everywhere**, so the `tracking-tight`
that was on our titles is gone.

Two things to know about these numbers:

- **The four marked *(est.)*** are sizes that exist as plain rules in their stylesheet, but which
  element uses which is not written down — their CSS compiles to hashed one-rule classes, so a size
  cannot be traced back to "the timestamp". Those four are a judgement call and want checking against
  a signed-in WhatsApp Web (right-click → Inspect → Computed).
- **Message text is 15px, not 14.2px.** 14.2 is a real rule in their sheet and a number that circulates
  widely, and it was what this file said first; their *named body token* is 15px/19px, so that is what
  the bubbles use. Our message text previously had no size at all and was inheriting the page's 16px.

**The whole web is on the scale.** Tailwind's default steps (12 / 14 / 16 / 18 / 20 / 24 / 30px) are
not WhatsApp's, so every `text-xs | sm | base | lg | xl | 2xl | 3xl` and every hand-written
`text-[11px]`-style size across `web/src` was moved onto a token — 858 of them in 44 files:

| Was | Became |
|---|---|
| `text-xs` (12) | `text-preview` (13) |
| `text-sm` (14) | `text-body` (15) |
| `text-base` (16) | `text-header` (16) |
| `text-lg` (18), `text-xl` (20) | `text-title` (17) |
| `text-2xl` (24), `text-3xl` (30) | `text-panel` (24) |
| `text-[11px]`, `text-[10px]`, `text-[0.6875rem]` | `text-caption` (11) |

There are now ten sizes in the web instead of seventeen, and no size is written anywhere but the
token block. The only sizes deliberately left off the scale are four emoji and sticker glyph sizes
(`1.45rem`–`1.7rem`, `text-5xl`, `text-7xl`) — those size a picture to its tile and are not type.

Not changed: the **font family**. WhatsApp's stack is Roboto, and several of its tokens name
"Optimistic", which is Meta's own typeface and not ours to ship. This app is Arabic-first and its
Arabic face is a deliberate choice, so the family is a separate decision from the sizes.

## Built (11 Dec) — the eight screens

| Screen | What changed |
|---|---|
| Shell | A navigation rail (`web/src/NavRail.tsx`) with Chats · Memory, then Archived · Starred · Broadcast, and the account at the far end. Three panes: rail, list, conversation |
| Chat list | Title row with a pen for a new chat, pill search, outlined filter chips; rows rebuilt to 72px with a 49px face, full-bleed, hairline inset past the avatar, neutral hover |
| Conversation | A 60px header bar on the panel surface, 40px face, back arrow only on the phone; Block moved from the header into chat options; composer is its own bar; the conversation runs edge to edge |
| Details | **No longer replaces the conversation**: opens as a third pane beside it, from the face or the name, closed by ✕ or Esc. Its media grid follows the pane's width, not the window's |
| You | Settings rows carry a tinted icon tile; the row hover across the whole app is the palette's neutral wash |
| Sign-in | The country picker opens on **Suggested** (the country in use, this device's, then SA AE QA KW BH OM JO EG PK IN) before All countries. A three-step progress line under the wordmark. The card sits on the panel surface instead of white-on-white. A wrong code shakes the boxes; a wrong PIN shakes its field |
| Memory | Heading matches the chat list (no eyebrow). Pages in the conversation pane now hold a readable column instead of spreading over a wide screen |
| Sheets | Frosted scrim, and a sheet can be pushed away with a downward drag on a touch screen |
| Media viewer | **Share** added (the file itself where the browser allows it, else its address) |

Colours: WhatsApp's own `--WDS-*` values for both themes, with `--color-on-soft`, `--color-tick-read`,
`--color-rail`, `--color-input` and `--color-wall` added to carry the pairs our components need. Six pairs stay
under WCAG AA because that palette puts them there; they are named in `web/contrast.test.ts` with the floor each
may not pass, so the check still fails for anything new.

### Four things this plan got wrong

Reading the code closely showed the web was further along than the comparison from the PDFs suggested:

- **The composer already swapped mic for send** on whether there was text.
- **The message menu was already WhatsApp's pattern**: hovering a bubble shows a smiley and a chevron. The "four
  tiles" listed below is the *phone app's* design, not WhatsApp's, so copying it would have moved the web away.
- **Sign-in already had** a searchable country picker and an "Is this your number?" confirm; only the Suggested
  group was missing.
- **The media viewer already had** swipe, pinch, wheel and double-tap zoom, and "Show in chat". Only Share was absent.

## 0. The one rule, before anything is drawn

The brief says "make everything the same as WhatsApp". The parity plan — our own document, written for Rakan —
sets the limit on that, and it is not a style preference:

> **Same functionality and behaviour, own identity.** We match how WhatsApp works (flows, gestures, layouts users
> already know), but keep Tamtim's own name, logo, colours and visual design. **Copying WhatsApp's exact look,
> icons, logo or trade dress is not allowed legally and would get the app rejected by Apple/Google.**

So the work below copies **WhatsApp's behaviour**: where things live, what a gesture does, how a screen is laid
out, how many taps something takes. It does **not** copy WhatsApp's green, its bubble shapes, its icon set or its
wordmark. Tamtim stays cream-and-deep-green with the gold accent.

Everything in this file is judged by one question: *would someone who uses WhatsApp find this where they expect
it, and would it behave the way they expect?*

---

## 1. Where the web actually stands

Worth saying plainly, because it changes the size of the job: **the web and the app already share one design
system.** The app's `mobile/src/theme.ts` was built from the web's `web/src/styles.css` and still cites it in its
comments (`web: .bubble-mine`, `web: --voice-accent`). Same palette, same two themes, same spacing and radius
scales, same motion tiers, same three elevation levels.

So this is **not** a re-theme. The colours are right. What differs is **composition** — how each screen is put
together — and the **desktop shell**, which the app has no opinion about because a phone has one pane.

| | App (after the Dec redesign) | Web today |
|---|---|---|
| Chat list header | Large 32px title, two round buttons: contacts, and a pen for a new chat (brand-filled) | Small eyebrow + `text-3xl` title, one `plus-circle` button; no contacts button |
| People at the top | Family row: faces in gold rings, horizontally scrollable, "+ invite" at the end | A "People" section inside the list body, vertical |
| Filters | Shared `Chip` component | Pills written inline in `ChatList.tsx` |
| Search | `SearchPill` component | A bare `<input type="search">` in a bordered label |
| Chat info | Opens as its own screen | A **tab** inside the chat (`chat / archive / settings`) |
| Settings | Green profile card, grouped rows with coloured icons | Flat sections in `You.tsx` |
| Sign-in | Animated splash, country picker with **Suggested** + All, "Is this your number?" sheet, code boxes that shake with a 2/3 progress bar | Plain country `<select>`, plain code input, no splash |
| Sheets | Bottom sheets, frosted (`expo-blur`) | `Dialog.tsx` — already a bottom sheet with a grab handle on narrow screens, centre modal on wide; not frosted |
| Desktop shell | — | **Two panes**: 380–420px list + chat |

---

## 2. The shell: WhatsApp's three panes

This is the single biggest change and the one the plan names explicitly.

**Today** (`web/src/main.tsx`): an `<aside>` of `w-[380px] xl:w-[420px]` and a `<main>` that fills the rest. Chat
info is a tab *inside* the chat, so opening it replaces the conversation.

**Target** — WhatsApp Web's shape:

1. **Rail / list pane** (left, ~400px): the chat list with its header, search and filters.
2. **Conversation pane** (centre, flexible): the chat itself, always visible.
3. **Detail pane** (right, ~380px, opens and closes): contact or group info, search-in-chat, starred, media.
   It *slides in beside* the conversation instead of covering it. Below ~1280px it goes back to covering the
   conversation, and on a phone it is a full screen as it is now.

What this needs:
- A layout owner in `main.tsx` holding which detail pane is open, so the chat and the detail pane are siblings
  rather than two tabs of one component.
- `CircleView.tsx`'s `tab` state (`chat | archive | settings`) split: `chat` stays the pane; `settings`, `archive`,
  search, starred and media become detail-pane contents.
- The empty state when no chat is chosen (WhatsApp shows a large brand panel) — the web has `hubWelcome*` texts
  already; they move into the conversation pane.
- Keyboard: `Esc` closes the detail pane, then clears search, then deselects the chat.

---

## 3. Screen by screen

### 3.1 Chat list (`ChatList.tsx`)
- Header to match the app: large title, **contacts** round button, **pen** round button (brand-filled). Drop the
  `plus-circle`; "new chat" is the pen everywhere else in the product.
- **Family row**: the horizontal strip of faces in gold rings, with "+ invite" at the end — today the web shows
  these as a vertical section further down. This is the single most recognisable piece of the app's new look.
- Pull-to-refresh equivalent on touch screens.
- Row long-press / right-click → the same menu as the app (pin, mute, favourite, archive, lock, mark unread,
  delete). The web has these spread between a hover menu and the chat itself.
- Swipe on a row (touch): archive one way, mark-unread the other, as WhatsApp does.
- Unread badge, pin marker and the muted icon in the row's end column, in the app's order.

### 3.2 Conversation (`CircleView.tsx`)
- Header: avatar, name, presence line, then the actions WhatsApp keeps there — search, and the overflow menu.
  Today these are spread across the header and the settings tab.
- **Message menu**: the app shows a reactions row, then four tiles (Reply, Forward, Copy, Star), then the grouped
  actions with Delete in red. The web shows a flat list of rows. Match the app's shape.
- Swipe-to-reply on touch; the web has it on desktop drag only.
- Date separators and the unread divider already match.
- Scroll-to-bottom button with the unread count (the web has the button; it lacks the count).
- Wallpaper: already done, including a photo of your own.

### 3.3 Composer
- One row: attach, text, emoji/sticker, then mic **or** send — the app swaps the last button on whether there is
  text, which is WhatsApp's behaviour. The web keeps both visible.
- Attach menu as a sheet with the same six tiles and the same order as the app (Photo, Camera, Video, File,
  Contact, Location, Poll).
- Voice: hold to record with slide-left-to-cancel and slide-up-to-lock. The web records on click only.

### 3.4 Detail pane (new, from the settings tab)
- Profile head: large avatar, name, about line, phone.
- Grouped rows with coloured icon tiles, as the app's settings use.
- Sections: Media/links/docs, Starred, Search in chat, Mute, Disappearing, Lock, Wallpaper, Export, Block/Report.
- For a group: members with roles and the add-members card we already built.

### 3.5 You / settings (`You.tsx`)
- **Green profile card** at the top (photo, name, about, phone), as the app has.
- Grouped rows with **coloured icon tiles** — today the web lists plain rows under plain headings.
- The same grouping and order as the app, so the two read as one product.

### 3.6 Sign-in (`Login.tsx`)
- Animated splash on first paint (the app's deep-green screen with the cream logo; `mobile/src/Aurora.tsx`).
  A web version can be CSS-only.
- Country picker: **Suggested** (Saudi, UAE, Qatar, Kuwait, Bahrain, Oman) then All, with search and full names.
  The web has a plain `<select>` of every country.
- "Is this your number?" confirm sheet with the flag and the number large.
- Code: six boxes, shake and red outline on a wrong code, a 2/3 progress line, and auto-submit on the sixth digit.
  `CodeBoxes` exists on the web already but without the shake, the progress or the step count.

### 3.7 Media viewer (`PhotoViewer.tsx`)
- Full-screen, swipe between items, pinch/double-tap zoom, and the same two actions the app has: **Share** and
  **Show in chat**.

### 3.8 Sheets and menus
- `Dialog.tsx` is already a bottom sheet on narrow screens — good. Add the frosted backdrop so it matches the app,
  and make the drag-to-dismiss gesture work on touch.
- Every menu that is a centre modal today and a sheet on the app should be a sheet on touch widths.

---

## 4. Components the web is missing

The app has these as shared pieces; the web writes each one inline, which is why the screens drift apart:

| Component | In the app | What the web does today |
|---|---|---|
| `Chip` | `mobile/src/ui.tsx` | Pills written inline in `ChatList.tsx` and `Admin.tsx` |
| `SearchPill` | `mobile/src/ui.tsx` | A bordered `<label>` round an `<input>` |
| `RoundButton` | `mobile/src/Chats.tsx` | — |
| `Segmented` | `mobile/src/ui.tsx` | — (the chat tabs are hand-rolled) |
| `ListRow` with icon tile | `mobile/src/ui.tsx` | Rows written per screen |
| `Sheet` with frosted backdrop | `mobile/src/ui.tsx` | `Dialog.tsx`, unfrosted |

Building these six in `web/src/` first makes every screen below a small change instead of a rewrite. They belong
in one file (`web/src/Ui.tsx`) beside the existing `States.tsx`.

---

## 5. What is **not** in this piece of work

The parity plan's missing features — **voice and video calls (Phase 2), Status/Stories (Phase 3), Channels
(Phase 3), Communities (Phase 4), desktop apps and cloud backup (Phase 5)** — are new product, not a redesign.
They each need server work, and three of them need infrastructure we do not have yet (TURN relay, an SFU media
server). They are out of this file deliberately; putting a Status tab in the web before the server can store a
status would be a drawing, not a feature.

Also out: anything needing a key the client still owes us — GIF search (GIPHY), voice-to-text (AI), real SMS,
push in production.

---

## 6. Order of work

1. **The six shared components** (§4). Nothing else can be done cleanly first.
2. **Chat list** (§3.1) — the most-seen screen, and the family row is the look people will notice.
3. **You / settings** (§3.5) — self-contained, and makes the two products feel like one.
4. **Sign-in** (§3.6) — first impression; the country picker is also a real usability fix.
5. **Three-pane shell** (§2) — the structural one; everything above should be settled before the layout moves.
6. **Conversation, composer, detail pane** (§3.2–3.4) — the biggest surface, done once the shell is in place.
7. **Media viewer and sheets** (§3.7–3.8) — the polish pass.

## 7. How each step is checked

Every step is done when all four hold:

- It matches the app screen beside it, on the same data (the QA accounts).
- Both themes, light and dark.
- Arabic (right-to-left) and English, with English text inside Arabic starting on its own side.
- `npx tsc --noEmit`, `npm run build` and `npm test` all clean, and the 19 translation packs still complete.
