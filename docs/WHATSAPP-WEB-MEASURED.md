# WhatsApp Web — measured, not guessed

Every number here was read with `getComputedStyle` from a signed-in **web.whatsapp.com** in
Chrome on 14 December 2026, window 1680×781, **dark theme**. Nothing in this file is from
memory, a blog post or a CodePen. Where a value is still unknown it says so.

No message content was read or recorded — only geometry, colour and type.

---

## 1. Foundation

| Thing | Value |
|---|---|
| Font stack | `"Roboto Variable", Roboto, "Helvetica Neue", Helvetica, sans-serif` |
| Root font size | `16px` |
| Weights in use | 400, **420**, 500, **545**, 600 — variable-font weights, not the usual 400/500/700 |
| Letter-spacing | `normal` everywhere except the search field (`0.16px`) |

`420` and `545` are real: WhatsApp ships a variable Roboto and uses off-step weights for the
timestamp (420) and the avatar initial (545).

## 2. Surfaces (dark)

| Surface | Colour |
|---|---|
| Nav rail | `#1d1f1f` |
| Chat-list pane | `#161717` |
| Conversation pane | `#161717` — **the same as the list**, not a darker "wall" |
| Conversation header | `#161717` |
| Composer pill | `#242626` |
| Incoming bubble | `#242626` |
| Outgoing bubble | `#144d37` |
| Date-divider pill | `#1d1f1f` |
| Row hover / selected | `rgba(255,255,255,0.1)` — a translucent overlay, **not a solid colour** |
| Search pill | `rgba(255,255,255,0.1)` |
| Chip border | `1px solid rgba(255,255,255,0.1)` |
| Primary text | `#fafafa` |
| Secondary text | `rgba(255,255,255,0.6)` |

The translucent overlays are why sampling pixels gives a different answer depending on what is
behind them. `rgba(255,255,255,0.1)` over `#161717` composites to about `#2d2e2e`.

## 3. Layout

| Element | Size |
|---|---|
| Nav rail | **64px** wide; its buttons are **40×40** |
| Chat-list pane | 503px at this window width (user-resizable) |
| Conversation header | **64px** tall, padding `0 16px` |
| Composer footer | **64px** tall; the pill inside is **52px**, radius `26px`, padding `5px` |
| Chat row | **72px** (the grid row box is 76px) |
| Row avatar | **48×48**, left inset 23px; the name starts 15px after it (x=151) |
| Message avatar (groups) | **20×20** |
| Search pill | **40px** tall, radius `1000px` |
| Filter chip | **32px** tall, radius `9999px` |

**There are no separator lines between chat rows.** `border-top` and `border-bottom` are both
`0px`. Rows are told apart by spacing alone.

## 4. Type scale

| Where | Size / line-height / weight | Colour |
|---|---|---|
| Chat row — name | **16px / 24px / 400** | `#fafafa` |
| Chat row — last message | **14px / 20px / 400** | `rgba(255,255,255,.6)` |
| Chat row — time | **12px / 16px / 420** | `rgba(255,255,255,.6)` |
| Conversation header — name | **16px / 21px / 600** | `#fafafa` |
| Message text | **14.2px / 19px / 400** (text span reports 14px) | `#fafafa` |
| Bubble meta (time + ticks) | **12px / 16px / 420** | `rgba(255,255,255,.6)` |
| Date divider | **12px / 16px / 600** | `rgba(255,255,255,.6)` |
| Group sender name | **12.8px / 22px / 500** | per-person (e.g. `#fc9775`) |
| Composer | **15px / 20px / 400** | `#fafafa` |
| Search field | **14px / 20px / 400**, letter-spacing `0.16px` | `#fafafa` |
| Filter chip | **13.33px / normal / 400** | see below |

## 5. The filter chips — I had this wrong

| State | Background | Text | Border |
|---|---|---|---|
| Inactive | transparent | `rgba(255,255,255,.6)` | `1px solid rgba(255,255,255,.1)` |
| **Active** | **`#103529`** | **`#d9fdd3`** | `1px solid rgba(255,255,255,.1)` |

The active chip **is green**. Earlier in this project I sampled `#2f3233` off a screenshot and
concluded the selection was neutral. That sample was of the **selected chat row**
(`rgba(255,255,255,.1)` over `#161717` ≈ `#2d2e2e`), not the chip. Both things are true:

- **Selected chat row → neutral** translucent white 10%
- **Active filter chip → green** `#103529` on `#d9fdd3`

`#103529` and `#d9fdd3` are already in Tamtim's palette as `--color-green-soft` (dark) and the
pale green it pairs with, so this needs no new colour.

## 6. Bubbles

Both bubbles square off the corner nearest their own edge — the tail corner:

- **Outgoing** `#144d37`, `border-radius: 7.5px 0 7.5px 7.5px`
- **Incoming** `#242626`, `border-radius: 0 7.5px 7.5px 7.5px`

7.5px, not the 16px Tamtim uses.

## 7. Date divider

A pill, not a bare line: background `#1d1f1f`, radius `6px`, padding `4px 12px`, height 24px,
text 12px/16px weight **600** at `rgba(255,255,255,.6)`.

---

## 8. Light theme — measured

Measured the same way on 14 December 2026, by switching Settings → Chats → Theme to **Light**.
The account's theme was **System default** before and was **set back to System default**
immediately afterwards.

| Surface | Light | Dark |
|---|---|---|
| Nav rail | `#f7f5f3` | `#1d1f1f` |
| Chat-list pane | `#ffffff` | `#161717` |
| Conversation pane | `#f5f1eb` | `#161717` |
| Conversation header | `#ffffff` | `#161717` |
| Composer pill | `#ffffff` | `#242626` |
| Incoming bubble | `#ffffff` | `#242626` |
| Outgoing bubble | `#d9fdd3` | `#144d37` |
| Date-divider pill | `rgba(255,255,255,.9)` | `#1d1f1f` |
| Row hover / selected | `rgba(194,189,184,.15)` | `rgba(255,255,255,.1)` |
| Search pill | `rgba(194,189,184,.15)` | `rgba(255,255,255,.1)` |
| Chip border | `rgba(0,0,0,.2)` | `rgba(255,255,255,.1)` |
| **Active chip** | `#d9fdd3` on `#15603e` | `#103529` on `#d9fdd3` |
| Primary text | `#0a0a0a` | `#fafafa` |
| Secondary text | `rgba(0,0,0,.6)` | `rgba(255,255,255,.6)` |

**The type scale, geometry and bubble radii are identical in both themes.** Only colour changes.
Light does invert the chip: dark green on pale green, instead of pale on dark.

Light also keeps the same off-step weights — the timestamp is 420, the avatar initial 545.

### Tamtim's light theme was already right

Four of the five light surfaces already matched to the exact hex before any change today:
`--color-paper: #ffffff`, `--color-card: #ffffff`, `--color-rail: #f7f5f3`, `--color-wall: #f5f1eb`.
The light palette was never the problem — **dark was**, and it is the one that moved.

The only light change needed was the row overlay: `rgb(0 0 0 / 0.06)` → `rgb(194 189 184 / 0.15)`.

## Also found

The nav rail carries a **Media** entry (second from the bottom, above *You*). That is the
button behind the media overlay in the earlier screenshot. Tamtim has no equivalent.

Settings in WhatsApp Web opens **inside the narrow list pane**, not the wide one — which is
the arrangement Tamtim's You page was changed to earlier.

## What is NOT measured yet

- **Menus and dialogs** (row dropdown, overflow menu, modals).
- **The media viewer, voice notes, status, calls.**
- Narrower windows: the list pane is resizable and some of these are window-dependent.

---

## Tamtim's gaps against this

| # | Tamtim now | WhatsApp Web | Action |
|---|---|---|---|
| 1 | Active chip neutral `--color-selected` | `#103529` / `#d9fdd3` | **Revert to green** |
| 2 | Row name `--text-title` 17px | 16px / 24px | Change |
| 3 | Row preview `--text-preview` 13px | 14px / 20px | Change |
| 4 | Row time 12px | 12px / 16px w420 | Add the 420 weight |
| 5 | Message text 15px (`--text-body`) | 14.2px / 19px | **Change back to ~14.2px** |
| 6 | Bubble radius 16px | 7.5px, tail corner squared | Change |
| 7 | Conversation pane `--color-wall` `#272929` | same as list `#161717` | Change |
| 8 | Rail `#272929` | `#1d1f1f` | Change |
| 9 | List pane `#1d1e1e` | `#161717` | Change |
| 10 | Date divider plain text | pill `#1d1f1f` r6 pad 4/12 w600 | Change |
| 11 | Row separators drawn | none | Remove |
| 12 | Font stack unchanged (Arabic-first) | Roboto | **Leave** — deliberate |

Item 5 is a correction of a correction: my first estimate of 14.2px was right, and I changed it
to 15px on second-hand information. The live page says 14.2px.

---

## Applied to Tamtim — 14 December 2026

| # | Change | File |
|---|---|---|
| 1 | Active filter chip back to green (`green-soft` / `gold-dark` = `#103529` / `#d9fdd3`) | `ChatList.tsx` |
| 2 | `--text-title` 17px → **16px/24px** (chat row name) | `styles.css` |
| 3 | `--text-preview` 13px → **14px/20px** (last message) | `styles.css` |
| 4 | `--text-body` 15px → **14.2px/19px** (message text, fields) | `styles.css` |
| 5 | `--text-meta`, `--text-divider`, `--text-sender`, `--text-header` given their measured line-heights | `styles.css` |
| 6 | Bubble radius 16px → **7.5px with the tail corner squared** | `styles.css` |
| 7 | Dark rail `#272929` → **`#1d1f1f`**; wall `#272929` → **`#161717`**; input `#3c3e3e` → **`#242626`** | `styles.css` |
| 8 | Dark paper `#1d1e1e` → **`#161717`**; card `#272929` → **`#242626`** | `styles.css` |
| 9 | Date divider is now a **pill** on `--color-rail`, radius 6px, weight 600 | `CircleView.tsx` |
| 10 | **Row separator lines removed** — WhatsApp has none | `styles.css` |
| 11 | Selected row is now a **translucent overlay** (6% black / 10% white), not a solid token | `styles.css` |
| 12 | Chips 33px → **32px**, label **13.33px**; row padding 14px → **20px** | `ChatList.tsx`, `styles.css` |
| 13 | Chip text `gold-dark` → **`on-soft`** (`#15603e` light / `#d9fdd3` dark); `gold-dark` is `#2bd070` in dark, far too bright | `ChatList.tsx` |
| 14 | Light row overlay → **`rgb(194 189 184 / 0.15)`** | `styles.css` |

Checks after the change: `tsc` clean, build clean, web tests 209/211, contrast 8/8.

Not changed, deliberately: the **font stack**. WhatsApp ships Roboto; this app is Arabic-first
and its own face is part of the brand. That is a decision for the owner, not a parity fix.
