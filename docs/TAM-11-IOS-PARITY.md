# TAM-11 — WhatsApp parity: iPhone app

24 December 2026. The iPhone column for the same rows as `docs/TAM-11-WEB-PARITY.md`.

**Status:** Supported · Partial (the gap is named) · Missing · N/A (left out on purpose).
**Evidence:** **Sim** = tested by hand on the iPhone 17 Pro Max simulator against the local QA server; **Code** = present in the app, not re-tested today; screenshots are in `docs/tam11-ios/`. Nothing here has been tested on a real iPhone yet (planned with the next TestFlight build).

## Chat list and navigation
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| Chat list: last message, time, unread count | Supported | Sim · `chats-list.png` | |
| Search chats and messages, type and date filters | Supported | Code | Filters not re-tested |
| Filters All / Unread / Favourites / Groups / Family | Supported | Sim | Plus personal lists |
| Pin, mute, archive, mark unread | Supported | Code | |
| Locked chats (Face ID / PIN) | Supported | Sim, 24 Dec | Giving up returns without showing the chat |
| Delete chat | Partial | Code | One-to-one chats; groups are left or cleared, as on the web |
| Bottom tabs: Updates / Calls / Family / Chats / You | Supported | Sim · `calls-tab.png`, `updates-status.png`, `family-tab.png`, `you-settings.png` | Native iOS tab bar, flips in Arabic |
| Light / dark, wallpapers, text size | Supported | Sim | |
| Arabic right-to-left | Supported | Sim | |
| Communities | Missing | — | Family circles cover part of it; needs a product decision (as web) |
| Channels | Missing | — | Needs a product decision (as web) |

## Messages
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| Typing / "recording audio…" | Supported | Sim | |
| Ticks and read-receipts switch | Supported | Sim | |
| Reply, swipe to reply | Supported | Sim | |
| Forward | Supported | Code | Up to 5 chats; "Forwarded" and "Forwarded many times" labels |
| Edit (15 min), delete for me / everyone | Supported | Sim | |
| Star, starred list | Supported | Code | |
| Pin a message 24 h / 7 d / 30 d | Supported | Code | |
| Reactions | Supported | Sim | |
| Select many (forward / star / delete) | Supported | Code | Forward sends every chosen message |
| Bold / italic / strike / code | Supported | Sim | |
| Mentions in groups | Supported | Code | |
| Disappearing messages | Supported | Sim | Not offered in family circles, by design; header shows only last seen (24 Dec) |
| Drafts per chat | Supported | Code | |
| Message a number not on Tamtim (invite) | Supported | Code | TAM-02 |

## Media
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| Several photos / videos at once | Supported | Sim, 25 Dec | A caption per photo; captioned photos go as their own messages, as on WhatsApp |
| HD or standard quality | Supported | Code | |
| Photo editing | Supported | Sim, 25 Dec | Crop, rotate, draw, hide, and text on a photo (colour, size, drag to place) |
| Video trim | Supported | Sim, 24 Dec | TAM-12: 4 s → 2 s, sent and played |
| View once | Supported | Sim | |
| Documents | Supported | Code | |
| Voice messages: speed, transcript | Supported | Sim, 23 Dec | "Show as text" returned the exact words |
| Upload progress, retry, resume | Supported | Sim, 1 Dec | A 40 MB file cut at 11.5 MB carried on |
| GIFs, stickers, emoji | Supported | Sim, 21 Dec | |
| Polls, share contact | Supported | Code | |
| Location and live location | Supported | Code | Live location while the app is open |
| Media / links / docs page | Supported | Sim, 25 Dec | Media, Docs and Links tabs; links come from the messages loaded, as on the web |

## Status (TAM-10)
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| Text, photo / video (up to 10, each with a caption), voice, trim | Supported | Sim, 21 Dec | |
| 24-hour expiry, recent / viewed / muted, progress | Supported | Sim · `updates-status.png` | |
| Viewers, likes, reply / react, privacy, Family / Friends, mute, forward / delete | Supported | Sim, 21 Dec | |
| Mentions in a status | Supported | Sim, 25 Dec | "@" in the status composer (up to 20 people); shown on the status |

## Groups and broadcasts
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| Groups, invite link with expiry, admin controls, history for new members | Supported | Sim, 27 Nov | |
| Broadcast lists, block, report | Supported | Code | |

## Calls (TAM-08 / TAM-09)
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| 1:1 voice: Calling / Ringing as WhatsApp, decline, no answer, call again | Supported | Sim, 24 Dec · `call-calling.png`, `call-ringing.png`, `call-declined.png`, `call-no-answer.png` | Calling while their phone is out of reach, Ringing once it has the call |
| Group voice call | Supported | Code | 3-person test pending (real devices) |
| Calls tab: history, missed, favourites | Supported | Sim · `calls-tab.png` | |
| App closed / locked screen (CallKit) | Supported | Code | Needs a real iPhone to test |
| Video call | N/A | — | No video button anywhere, audio only |

## Account, privacy, devices
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| Last seen, read receipts | Supported | Code | |
| Linked devices, sessions | Partial | Code | QR camera scan needs a real iPhone |
| Export a chat | Supported | Code | |
| WhatsApp verification code (TAM-01) | Supported | Sim, 23 Dec | Waits on the WhatsApp Business number |
| 21 languages | Supported | Code | 19 machine-translated (TAM-16) |

## Reminders (TAM-03 to TAM-05)
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| Reminders page, suggestions from chats and voice notes, add to calendar, morning summary, remind me about a message | Supported | Sim, 23 Dec | |

## Tamtim-only (TAM-13) and plans (TAM-15)
| Feature | iPhone | Evidence | Note |
|---|---|---|---|
| Memory, archive, albums, import, sealed letters, family record | Supported | Sim, 30 Nov – 1 Dec · `family-tab.png` | |
| Yearbook | Supported | Code | Opens the story book page |
| Storage plans with Apple in-app purchase | Supported | Sim, 24 Dec · `plans-apple.png` | Subscribe, upgrade and restore tested with Xcode's StoreKit test |

## Gaps closed on 25 Dec
Forwarded label, forward several messages, Links tab, caption per photo, text on a photo, mentions in a status.
