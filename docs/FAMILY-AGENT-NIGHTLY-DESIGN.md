# Family agent: nightly review and archive-with-excerpts (design proposal, 2026-12-30)

Status: **built and tested** in the Rizwan copy, branch `family-agent-nightly` (uncommitted until the owner says so). Step 1 (counters, the circle's own normal, time zone, night job), step 2 (frozen text excerpt, index, request on any file, archived mark), step 3 (the reviewer's instructions, strict JSON answer, server-side checks, gold set) and step 4 (provider through `server/lib/ai.ts`, per-circle monthly token budget, fallback to the rules) are in. Not done: the manager card for held items, the card to the sender for an unnamed photo album, the "reviewed last night" line, a vision model, and every measurement of quality on a real model (the gold set exists but was never run against one). Decided by the owner in conversation. Numbers marked (tune) are starting points.

## الملخص بالعربية

- الهدف **أرشيف** وليس قصة: الميديا (صور، فيديو، تسجيلات) هي الهدف، وكل حدث يُوثَّق بعنوان وتاريخ وأسماء وشرح قصير لما هذه الصور ومناسبتها، مع نسخة نصية مجمّدة محدودة من المحادثة المتعلقة به.
- الكتاب فهرس بأسماء الأحداث في بدايته. الضغط على حدث يفتحه، والضغط على ميديا الحدث يفتح صوره، والضغط على أي صورة في ألبوم الصور يعيدك إلى حدثها في الأرشيف.
- أثناء النهار يعدّ النظام فقط (رسائل، صور، فيديوهات، تسجيلات، ردود، رسائل فيها إشارات) ولا يستدعي نموذجًا.
- بعد منتصف الليل بتوقيت الدائرة، حين تهدأ، تُقارن أرقام اليوم بمعدل هذه الدائرة نفسها. إن لم يكن فيها كلمات مفتاحية ولا حركة غير معتادة يُغلق اليوم دون استدعاء. وإن وُجد أحدهما يقرأ الوكيل اليوم كله ويقرر: حدث، أو إضافة لقيد قائم، أو لا شيء («لا شيء» نتيجة مقبولة).
- الخلافات تُهمل ولا يُحفظ منها شيء. المرض والمال ينتظران المدير. الوفاة لا تُوثَّق من رسالة واحدة.
- القيود قليلة وذات وزن: الجودة قبل الكمية، والروتين المتكرر يُلخَّص في سطر ولا يُوثَّق مرارًا.
- لا شيء عاجل: زر «وثّق هذه» اليدوي يبقى فوريًا، والرسائل المختومة كما هي.

## 1. Why

Today `analyze()` (`server/lib/messages.ts`) judges **one message at a time** from its own words and copies the first 60 and 400 characters of it into the entry. It never reads what came before or after, so a news item that unfolds over 40 messages becomes one copied sentence (or several duplicate entries), and the event date is the message date. A keyword only says that something may have happened; understanding it needs the whole conversation. Reading every message with a model would be expensive and noisy, so a model reads only on days that show signs of something.

## 2. Principles (owner)

1. This is a **family archive, not a family story**. A story can please some members and upset others; an archive keeps what was said and shown.
2. **Media is the target.** Every family loses photos, voice notes and videos. What makes them valuable is that each one belongs to an event, with what was said that day.
3. Documentation is not urgent. One review per circle per night is enough.
4. The agent does not "wake up". The system counts all day; the review is a scheduled job.
5. Finding nothing worth documenting is a normal result: close and sleep. Fewer, meaningful entries beat many.
6. Conflicts are never documented (see `FAMILY-AGENT-DECISIONS.md`).

## 3. What an archive entry is

An event entry holds:

- **type, title, event date, people** (names as written in the messages; no guessed relations);
- a **short explanation** of the event and of its media: what the photos are, the occasion. Short and factual (one to three sentences; a major event may have one short paragraph). It is a description, not literary writing;
- the **linked media** (photos, videos, voice notes) under the existing caps (ordinary event 6 photos + 2 videos, major event 20 + 5; members may add more above the cap, limited only by the storage quota);
- a **frozen text excerpt** of the conversation about the event.

### The frozen text excerpt

A copy, taken when the entry is made, of the relevant messages: sender name, time, text, and the media in place. It is stored as text (a few kilobytes) and drawn by the app as chat bubbles, like the conversation itself. It is not an image. Only when the book is exported or printed is it drawn into an image on the page.

- The range is **from the first to the last message that belong to the event**, not the whole day. It excludes quarrels, and a manager or the author of a message can hide a message from the excerpt.
- Cap on length (30 messages proposed, tune) with "show more"; the message that announced the event is highlighted.
- A voice note in the excerpt is the real file (it counts as media).
- **Decided (owner, 2026-12-30):** a message that is deleted for everyone also disappears from the excerpt. The window to delete for everyone is the one the app already has: two days for an ordinary sender, a week for circle owners and admins (as in WhatsApp). After that the message, and what was archived from it, stay. Deleting the message an entry came from still deletes that entry.

### How the book is read

- The beginning of the book is an **index**: event titles in date order.
- Tap an event: it opens (explanation, excerpt, media).
- Tap the event's media: the event's own album.
- In the photo album, tap any photo: it opens the event it came from. (The two-way link between events and the gallery already exists.)
- Routine that repeats (for example a weekly family lunch) is not documented each time: it becomes one line ("every Friday the family meets at grandma's"). A quiet year gives a short, honest book.

## 3b. Documenting on request (a member asks for it)

Today any member can use "وثّق هذه" on a **text** message of a circle with the agent on, the engine may still refuse it below its floor, and the request needs text (a photo with no caption cannot be requested). Decided by the owner:

- **Who may request:** the author of the message, photo, video or voice note, or a circle manager. Not other members.
- **What may be requested:** a text message, a photo, a video, a voice note (from the same message menu that has delete and pin).
- **Never refused by the engine.** There is no minimum score for a manual request. Only a manager can refuse, by removing the entry. The person who asked can take their request back.
- **Immediate and cheap:** the entry appears at once (title, date, media, the source message) and the archived mark shows. Its short explanation is written in that night's review, which treats every request as a strong flag and reads its context. No model is called during the day.
- **Storage:** if the circle's storage quota is full, the member is told and nothing is added.

## 3c. The archived mark

A small mark in the corner of an archived message, photo, video or voice note, in the chat and in the gallery (replacing the larger card under the message). Tapping it opens the entry. The symbol is the owner's choice (a candle or a small book fit the app better than a floppy disk, which younger members may not know).

## 4. Daytime: counters, no model

Per circle and per local day, in a new table `circle_day_stats` (circle_id, day, messages, images, videos, voice, replies, flagged, senders), updated when a message is stored. The existing gate and `assess` still run per message, but in nightly mode they only **flag** the message (`archive_status = 'flagged'`); they do not create entries. A circle setting `agent_mode` = `live` (today's behaviour, default until proven) or `nightly`.

The manual request (section 3b) works the same in both modes.

## 5. The circle's own normal

The circle's normal moves with it (busy seasons, quiet months, like a price that rises and falls). Per counter, the normal is the **median** of the circle's last 14 days (tune), and its swing is the median distance from that normal (scaled like a standard deviation); at least 7 days of history are needed. A counter is **unusual** when it is above the larger of 2× the normal and the normal plus 3× the swing (so a circle that varies a lot needs a bigger jump), and also above a small absolute floor (tune). One huge day (a wedding) does not distort the normal, and a long busy season becomes the normal after about a week. A circle with fewer than 7 days of history is reviewed on every day with at least 10 messages, until a baseline exists.

## 6. The nightly job

- Per circle, after 00:00 in the circle's timezone (new column `circles.timezone`, set from the creator's device; the manager can change it), and only when the circle has been quiet for 60 minutes (tune). If it never goes quiet, it runs at a hard cutoff of 04:00 (tune) on what exists and continues from the cursor next night.
- One row per circle and local day in `agent_reviews` (the counts it saw, the decision, how many entries were made), so a day is never reviewed twice and nothing is missed. This replaces the cursor of the first draft.
- Decision: no flagged message and no unusual counter → record "reviewed, nothing" and stop (no model call). Otherwise → review the whole day.

## 7. Media in the triggers: what the system can tell

The system does **not look at pictures** in the first version. It tells family media from other media using free signals, and the model reads the text around the media at night.

Free signals at arrival:
- kind: photo, video, voice note, sticker, GIF, file. Stickers, GIFs and link previews never count as family media; a voice note from a member is always personal;
- forwarded or not (a forwarded video is most likely not the family's own);
- a **batch** of photos from one member in a short time (an album candidate), the sender, and whether an elder is the sender;
- replies and reactions to the media, congratulation or prayer messages near it, and its caption.

At night the model reads the conversation around the media. Captions and replies ("ما شاء الله، شو حلوة") usually say what the photos are.

Photos with no text at all (a dump of 30 photos, no caption, no reply): kept as a low-confidence **album candidate**; the sender gets one tap card to name it, or it stays out of the archive. No reading of pixels.

Reading the pixels with a vision model would tell a family photo from a meme more reliably, but it sends the family's private photos to a provider, which is a bigger privacy step than sending text. Not in the first version; the owner decides later, per circle, and the provider is Rizwan's choice.

## 8. The review

Input to the model: the day's messages in order (text; voice notes as their transcript; media as kind, count and caption, never pixels), the circle's entries from the last 2 days (so an event is updated instead of repeated), and the members' names. A very long day is split at the biggest time gaps into overlapping chunks, reviewed separately and merged at the end.

Output (strict JSON, validated): a list of `{action: create | update | none, entryId?, type, title, eventDate, people[], explanation, firstMessageId, lastMessageId, mediaMessageIds[], confidence, sensitivity}`.

Server-side checks before saving: the message range and media ids belong to this circle and this day; names, numbers and places in the title and explanation appear in the messages of the range; the type is a known type. A failing item is dropped or sent to the manager.

- Conflicts and heated debates: discarded, nothing stored. Illness, money, divorce: pending for the circle manager. Death: needs a second member's confirmation in the chat or the manager's approval. Never guess a family relation; write the name.
- Media linking follows the existing event-media rules. Photos arriving up to 2 days later join the same entry through `update`.

## 9. Cost, storage and fallback

- **Model:** one call per reviewed day per circle (plus chunks on very long days); a monthly token budget per circle (tune). When the budget is spent or the provider fails, that night falls back to today's behaviour: per-message rules turn flagged messages into entries (free). Only token counts are logged, never message text.
- **Storage is the real running cost.** Text excerpts are negligible. Photos (a few MB), videos (tens to hundreds of MB) and voice notes count against the circle's storage quota (already counted for archived media). Rough sizes only: a wedding of 20 photos and 5 videos may be about 300 MB; ten thousand photos about 30 GB. This stays a plan and pricing decision for the owner.

## 10. Privacy

Only family circles (readable by the server because of the archive agent, Option B) are sent to a model. Private chats and ordinary groups are end-to-end encrypted when encryption is on and are never reviewed. One circle's day at a time. The provider is Rizwan's decision; the code uses a `ModelProvider` interface with a mock for tests. The frozen excerpt contains other members' words, so it covers only the event's range and obeys the hide rule above.

## 11. What does not change

Sealed-letter evidence and release (the 3-day wait makes a night's delay irrelevant), the manual button, the event-media linking and caps, the deletion rules (a deleted message cannot become an entry because the review sees the final state).

## 12. Build order (tests first at each step)

1. Counters, baseline, timezone, cursor, nightly job skeleton with a mock provider. Tests: a quiet day closes without a call; an unusual day triggers; cold start; cutoff and cursor.
2. The frozen excerpt (table, range, hide, length cap, deletion rule) and the index view.
3. The prompt, the JSON schema and the validation, with a gold set of whole conversations in the family's dialects and the expected result (create / update / none / discard), including quarrels, rumours, jokes, false alarms, forwarded media, and photo dumps without text. Measure wrong entries, missed events and rejections by members.
4. Real provider (Rizwan), budget, fallback.
5. UI: pending state, manager card (sensitive and low-confidence), sender card for an unnamed album, "reviewed last night" line.

## 13. Open questions for the owner

- Quiet window and cutoff hour (60 minutes and 04:00 proposed); the multiplier for "unusual" (2× proposed).
- Who may change the circle's timezone and schedule (manager proposed).
- Unify the sealed-letter evidence into the nightly job later, or keep it live?
- The symbol of the archived mark (candle, small book, or another).
- Allow a vision model later to tell family photos from other media, per circle? (Not in the first version.)
- Should a circle see a quiet line "the agent reviewed last night and found nothing"? (Proposed: a line in the archive tab, no notification.)


## Wording and dialects (owner, 2026-12-30)

We do not tune the agent for each dialect. The short explanation of an entry is written plainly, in the words the family itself used in that conversation, with no complex phrasing. The frozen text excerpt (المقتطف المجمد) keeps the original words as they were written.


## Built, and how to switch it on (for the developer)

- **Per circle**: `PATCH /api/circles/:id` with `agentMode: "nightly"` and a `timezone`; the circle's settings screen has the switch. Every circle stays `live` (as before) until a manager changes it.
- **Reading a day with a language model** needs two things on the server: a provider (`THIKRA_AI_PROVIDER`, its key, `THIKRA_AI_MODEL`, see `server/lib/ai.ts`) **and** `THIKRA_AI_REVIEW=on`. Without the second switch the day's chat never leaves the server and the free rules do the work. Phone numbers and e-mail addresses are masked before sending; the circle's name is not sent; nothing from before the agent was switched on is sent; encrypted chats are never read.
- **Budget**: each circle's night reviews may use `THIKRA_REVIEW_MONTH_TOKENS` tokens a month (default 400000). Over it, the rules are used (note `over_budget`). Tokens are also written to `agent_usage`, so they show on the owner's monthly cost.
- **Always falls back**: no provider, over budget, a failed call, or an answer that is not the agreed JSON all end in the rules writing what they flagged (`agent_reviews.note` says which: `no_provider`, `rules`, `over_budget`, `model_error`, `model` with `held=`/`rejected=`/`truncated`).
- **The model only proposes.** `core/review-model.ts` refuses a message that is not in the day, a type outside the list, a number the family never said, and a person nobody mentioned; low-confidence or sensitive proposals are held back (counted, not written).
- **Before real families**: run `pnpm tsx scripts/review-gold.ts` with the provider configured and read the result. The nine cases are in `core/review-gold.ts`; add one for every mistake seen in the field.
- Migrations 0053 (nightly review), 0054 (excerpt), 0055 (review tokens) only add columns and tables (numbered 0037-0039 on the family-agent-nightly branch; renumbered when brought onto main, which already uses 0035-0052).

## Known limits (from the independent review, 2026-12-30)

- In a time zone where local midnight does not exist on a daylight-saving day (for example `America/Santiago`), the day's window starts an hour early. Cairo, Beirut, Berlin and the Gulf were checked and are right. Not relevant for the first families.
- The review's own record (`agent_reviews`) is written after the entries, outside their transaction: a crash between the two would read the day again.
- The excerpt is a frozen copy: an edited message is edited in it, a deleted one leaves it, a deleted account's name is blanked, but a hidden line is hidden only inside the excerpt (the announcing line cannot be hidden; remove the entry instead).
