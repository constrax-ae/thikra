# Temtem – Intelligent Event Memory & Family Tree

Spec by Nabeel Malik, posted in the Teams chat "Tamtim application update" on Tuesday 22 December 2026, 15:36. No later message from Nabeel adds to it (checked up to 25 December). The full text is below the plan, as he wrote it.

## Where we started (checked in the code, 25 December)

- Memories were `archive_entries` rows, one per chat message, made by rules: `core/agent.ts` (`assess`: keywords, score, threshold) behind `core/gate.ts`, wired in `server/lib/messages.ts` (`analyze`). `core/moments.ts` adds funny, debate and conflict moments.
- No language model was used for memories. `server/lib/ai.ts` already has a provider-neutral model call, used by the story book, the reminders and the operations agent.
- A memory had no photos of its own. The archive only showed WhatsApp-album pictures taken within a day of the event (`eventMedia`).
- No participants, no link to the family tree, no de-duplication (each message made its own entry), no history of corrections. A person could only delete an entry, not edit it.
- There was no birthday or anniversary category. The rules had no idea of tense, so "we are celebrating tomorrow" could be archived.
- The family tree (`persons`) holds name, relation (free text), birth and death dates, and the account link (`user_id`). It has no parent, child or sibling links.

## Phased plan

Each phase is small and can ship on its own. Section numbers (§) refer to the spec below.

### Phase 1: confirmed event memories with photos and people (built, not deployed)

- §1: a new `birthday` category (birthdays and anniversaries) in the rules. Family gatherings, trips and moving house already fall under `family_news` and `travel`.
- §2–3: a tense check (`core/memory.ts`, `eventTense`). Plans ("tomorrow", "next week", "بكرة", "سوف") and hypotheticals ("what if", "لو", "تخيل") are not saved as memories, and the message says why (`agent:planned` / `agent:hypothetical`). If a message has both, the past wins, so "got engaged, the wedding is next month" is kept. Death and illness are never held back by tense. Asking by hand ("Archive this") still works.
- §4: photos and videos are kept as part of the memory (`memory_media`): the photos in the message itself, the same person's photos sent up to 30 minutes before, and their photos sent up to 30 minutes after with no caption. View-once files are never kept. The event's day is read from the text ("yesterday", "3 days ago", "15 December", "15/12/2026"). The upload day is used only when the text names no day, and the memory marks it that way.
- §5: memories are linked to family-tree people (`memory_people`): one main person, plus others who took part. People are matched only by a name the tree holds: a full name, or a first name nobody else in the tree shares. The writer joins only when they say "we" / "احتفلنا". Nothing is guessed. One event is stored once and linked to many people.
- §6: the record has a title (for example "Ahmed's birthday" / "عيد ميلاد أحمد", in the message's language), category, date and where that date came from, main person, participants, place, description, photos and videos, source messages, and created and updated dates. Unknown fields stay empty.
- §7: the same event told again joins the existing memory (`sameEvent`: same kind, close in time, same person) and brings its new photos and people with it. A later message that names the real day corrects a day that came from the upload. A person can edit the title, description, day, place, kind, main person and participants. Every change goes into `memory_history` (agent, model or person; before and after; who; when). Deleting a message takes its photos out of the memory. A memory that other messages also told survives, without the deleted words.
- §8: one person's own timeline (`?person=` on the archive, and a "Memories of" picker on the web).
- §9: unchanged rules. Only family circles with the agent switched on, never encrypted chats, the same visibility rules as the archive. Editing is limited to managers and the people who told the event.
- §10: an optional model step (`refineMemory`) behind the `memory_ai` switch (admin, Operations). It runs only when a model key is set. Given the source messages and the tree's names, it rewrites the title and description, fills in the day and place, adds people only from the tree, and withdraws a memory that was only a plan or a "what if". It never overrides a person's edits or a manual request. With no key, the rules do everything.

### Phase 2: relationships and the family tree (built, not deployed)

- §5: parent and spouse links between tree people (`person_links`), set only by a manager in the people record (web: Settings → people; app: the family's People page). At most two parents; a link that would make someone their own ancestor is refused (`family_loop`). Nothing is inferred.
- §5: each memory's main person brings their parents and siblings onto the memory as **relatives** (`memory_people.role = 'relative'`), shown as quiet dashed chips. They are rebuilt whenever the links change. A father's timeline therefore holds his son's birthday.
- §7: when a person is added or renamed, the server counts the memories whose messages name them but are not linked to them (`suggestions` in the reply). The web and the app then offer the list, and a manager links them with one tap (`GET /api/persons/:pid/memory-suggestions`, `POST /api/persons/:pid/link-memories`). Linking a main person answers an open "whose?" question.
- §8: archive filters by person (relatives included), year, kind of event and "with photos" (`?person=`, `?year=`, `?category=`, `?photos=1`). The people record shows each person's parents, spouse and memory count.
- §4, §7: photos and videos added to a memory by hand from the chat's own gallery (never view-once), or taken out (`POST /api/archive/:eid/media`, `DELETE /api/archive/:eid/media/:mid`). Two memories of one event merged by hand (`POST /api/archive/:eid/merge`): messages, photos and people move, the other goes. Every step is in the history.

### Phase 3: the agent asks instead of guessing (built, not deployed)

- §3: a plan ("we are celebrating Ahmed's birthday tomorrow") becomes a **pending** memory (`archive_entries.confirmation = 'pending'`) for the day it names (`plannedDay`: tomorrow, the day after, in N days, tonight, or a date still ahead). It is not in the archive, the book, the story or "On this day" until it is confirmed. It shows under "Waiting for the family".
- Confirmation: any family member taps "It happened" (`POST /api/archive/:eid/confirm`; the planned day stays when no day is sent, even one still ahead; a day they give wins, and it may not be in the future), or a later message that it happened ("we celebrated yesterday" with the photos) confirms and merges it. The teller or a manager can say "It didn't happen" (`POST /api/archive/:eid/not-happened`). A plan nobody confirms goes quietly a week after its day (two weeks after it was told when it named no day); the history keeps `expired`. "What if" messages are still never kept. Reminders are unchanged.
- §3, §5: when a new memory is about someone but names nobody in the tree, the agent asks "whose was it?"; when it plainly happened but says no day, it asks "which day?" (`archive_entries.question`, `questionFor`). The question is put in the family chat once (system notice `memoryAsk`, at most a few a day per family) and shows under "Waiting for the family", where anyone answers with a person or a day, or "I don't know" (`POST /api/archive/:eid/answer`). Editing the memory answers it too.
- §10: the model also runs after a merge and after a person's change to the day or the people (not after they rewrite the words themselves). Its "planned" verdict now turns a memory into a pending one instead of withdrawing it.

### Phase 4: privacy controls and the phone app (built, not deployed)

- §9: a memory can be restricted to some members (`archive_entries.restricted`, `memory_access`; `PUT /api/archive/:eid/access`). Only those members, the managers and its tellers see it, in the archive, the Memory tab, its history and its actions. Restricted memories stay out of the story, the book and "On this day". An empty list is the whole family again.
- §4, §9: each person chooses "Keep my photos in memories" (`users.keep_memory_photos`; `GET/PUT /api/me/memory-prefs`; web: the Memory tab; app: the Memory page). When they, or the family, delete a message, the photos already in a memory stay with it (`media.message_id` cleared, kept in the family's storage) and the memory lives on its photos, without the deleted words. Without the choice, the photos go, as in Phase 1.
- The phone app (`mobile/src/MemoryUi.tsx`, used by `mobile/src/Archive.tsx`, `mobile/src/CircleExtras.tsx` and `mobile/src/Memory.tsx`):
  - archive cards with the title, people, place and photos;
  - the filter chips;
  - "Waiting for the family" with plans and questions;
  - the edit sheet (tap a card): words, day, place, kind, people, photos, who sees it, merge and the history;
  - parent and spouse links, plus suggestions, in the people record;
  - the keep-photos switch.

### The memory agent: the client's prompt and its decisions (built 28 December, not deployed)

The single-memory model step (`refineMemory`, phases 1 and 3 above) is replaced by the client's **TamTim Family Memory agent** prompt, word for word, in `server/lib/memoryAgent.ts` (`MEMORY_PROMPT`; only a short "APPLICATION NOTES" block is ours: names must come from `family_members`, and the list of `event_type` values). It still runs only with a model key and the `memory_ai` switch on; without them the rules do everything, as before.

- **When it is asked.** (a) The rules take a message for an event (a memory made or merged by `recordEvent`). (b) A follow-up: a message that replies to a memory's message or to a deferred announcement (unless it is only congratulations or condolences), or a short correction ("اسمه أحمد", "قصدي يزن", "أجلنا", "ثبتناه", "postponed", "cancelled", …; `isCorrection`) within 48 hours of a memory being made or changed, or of a deferral, in that family. Messages of one family are batched for 4 seconds (`THIKRA_MEMORY_DEBOUNCE_MS`, at most 20 per call): one call per batch, never more than one per message. The daily ceiling `THIKRA_AI_MEMORY_DAILY` (500) still applies, and each call's tokens go into `agent_usage`.
- **What it is given** (JSON in the user turn, the spec's INPUT): `family_group_id`, `timezone` (`THIKRA_TIMEZONE`, else UTC; timestamps are UTC with `Z`), `locale` (`ar` when the new messages are Arabic, else `en`), `family_members` (the tree's names), `new_messages` (`msg_<id>`, sender, ISO time, `reply_to`, attachments `att_<mediaId>` with kind and caption), `context_messages` (the ten earlier messages within 48 hours, the messages replied to, recently deferred announcements), and `existing_memories` (up to 15: the memories these messages already belong to, plans and postponed events, and the family's most recently changed ones; a restricted memory only when the messages are its own), each with `mem_<id>`, event_type, title, summary, status, event_date (at its precision), event_date_text, people, location, details. A memory the rules just made of these messages is not listed: the model's create adopts it.
- **What is applied** (`applyDecisions`). A decision citing a message or memory id that was not supplied is dropped; attachments not supplied are dropped. `create` needs event_type, title, summary and status upcoming or completed; it adopts the rules' memory of a cited message, or makes a new one. `update` only touches a supplied memory of this family and patches only the fields given (people and details replace the whole value). People are matched by exact (normalised) name to the tree; anyone else is left out and nobody is ever added to the tree. A field a person corrected (history `actor = 'person'`, `writer = 'person'`, `date_source = 'person'`, a person's confirmation) is never written over. A rules memory no create claims is **withdrawn** when the model answered `ignore` or `defer` (history `withdrawn`, `ignored`/`deferred`), unless a person asked for it (`source = 'manual'`) or corrected it. A deferred announcement is kept in `memory_deferrals`, so its clarification is read with it. An answer that is not JSON, or has no usable decision, changes nothing: the rules' memory stays.
- **Status and dates** (migration `0050_memory_decisions`: `memory_status`, `date_precision`, `event_date_text`, `details`, `memory_deferrals`). upcoming → `confirmation = 'pending'` (the waiting card; a family member confirms it; past its day + 7 days it goes quietly and is never marked completed by itself); completed → confirmed; postponed → kept in the archive with its label, off the waiting card, its day cleared (`date_precision = 'none'`); cancelled → kept in the archive with its label. A new date for a postponed event makes it upcoming again. Dates are YYYY-MM-DD, YYYY-MM or YYYY (`date_precision` day, month, year); a completed event never gets a day in the future. `event_date` stays NOT NULL: it is the day the archive sorts by, and with precision `none` it is shown as "Date unknown" (or the stated words). The archive API adds `memoryStatus`, `datePrecision` and `eventDateText`; older memories read as completed (or upcoming when pending) with day precision.
- **New kinds**: `engagement`, `pregnancy`, `career`, `gathering`, beside the rules' nine (server `MEMORY_CATEGORIES`, titles in `core/memory.ts`, the book's labels, the web's labels in Arabic, English and every language pack). The rules never produce them; the model and a person's edit can.
- Removed: the model rewriting a memory after a person changed its day or people. A person's edit now always stands as they left it.
- Tests: `server/memory-agent.test.ts` (each example of the client's prompt, plus the guards: ids, people, broken JSON, a person's edits, words that try to give orders).

## Nabeel's open questions: the defaults in force until he decides

Each default is a single constant or an admin switch, so a change is one line or one tap.

1. **Photos after the sender deletes the message.** Removed by default; kept only for a person who turned on "Keep my photos in memories". Change the default with `KEEP_PHOTOS_DEFAULT` in `server/lib/memory.ts`. Each person's own choice always wins.
2. **Who edits.** The family's managers plus the people who told the event. Change it with `MEMORY_EDITORS` in `server/lib/memory.ts` (`'managers_and_tellers'` or `'everyone'`). Confirming a plan and answering a question are open to every member, either way.
3. **Plans.** Plans become pending memories, confirmed by a family member or by a later message saying it happened, and dropped quietly if never confirmed. The admin switch `memory_pending` (Operations) turns this off, so plans are not kept at all, as in Phase 1. How long they wait: `PENDING_GRACE_DAYS` (7, after the planned day) and `PENDING_NO_DAY_DAYS` (14, from when it was told) in `server/lib/memory.ts`. Reminders work as before.
4. **AI.** The existing provider settings stay (`THIKRA_AI_PROVIDER`, `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, `THIKRA_AI_MODEL`; daily ceiling `THIKRA_AI_MEMORY_DAILY`). The `memory_ai` switch controls the model step (the memory agent above; `THIKRA_MEMORY_DEBOUNCE_MS` and `THIKRA_TIMEZONE` tune it). With no key, everything above works on the rules alone, and no request is sent.
5. **Questions in the chat.** On by default, at most `MAX_ASKS_PER_DAY` (3) a day per family. The admin switch `memory_ask` turns the chat notices off; the questions then show only in the archive.

## Still not covered by the spec as built

- A drawn family-tree diagram: the tree is a list with parents and spouses, not a picture.
- Grandparents, cousins and in-laws are not linked automatically onto memories. Only the main person's parents and siblings are, from links a person set.
- Places come from a person or the model only. The rules do not read place names from the text.
- The agent asks in the chat with a system notice. It does not read a reply typed in the chat as the answer: the answer is given in the archive.

---

## The spec (Nabeel's text, unchanged)

Rizwan Rasheed for the memmory.

Temtem – Intelligent Event Memory & Family Tree

Objective

Develop an intelligent memory system in Temtem that automatically identifies and records meaningful real-life events from conversations and shared media. The memory should function as a personal and family history, rather than a record of every conversation.

The AI agent must act like an intelligent family historian, understanding which events are worth remembering, who participated, when and where they happened, and which images or videos belong to them.

1. Intelligent Event Detection

The agent should identify meaningful events such as:

- Birthdays and anniversaries
- Births and family milestones
- Weddings and engagements
- Graduation and educational achievements
- Family gatherings and celebrations
- Trips and vacations
- Career achievements and job changes
- Moving to a new home
- Personal achievements
- Other significant life events

The agent must distinguish between a real event and a casual conversation, question, hypothetical situation, or future plan.

Only confirmed events should be recorded as completed memories.

2. What Should Not Be Recorded

Do not create memories from:

- General questions or requests for information
- Casual comments and greetings
- Random conversations
- Hypothetical examples
- Unconfirmed assumptions
- Future plans that have not happened
- Information unrelated to a meaningful personal or family event

The system must not treat every user message as a memory.

3. Event Confirmation

The agent should understand natural conversational confirmations.

For example:

User: We are celebrating Ahmed's birthday tomorrow.

Agent: Recognizes a planned event but does not record it as completed.

User: We celebrated Ahmed's birthday yesterday. Here are the pictures.

Agent: Creates a confirmed birthday memory using the event date, relevant family members, and attached images.

If essential information is unclear, the agent should ask a short, relevant question instead of inventing details.

4. Automatic Image and Media Capture

When the user shares images or videos related to an event, the agent should:

- Associate relevant images and videos with the event.
- Preserve the original media in the event memory, subject to user permission.
- Generate a meaningful event title and description.
- Use available timestamps and metadata as supporting evidence.
- Avoid assuming that the upload date is the event date.
- Group multiple images from the same event into one memory album.
- Allow additional media to be added later.
- Avoid creating duplicate memories when the same event is discussed again.

Images must be stored as part of the actual memory, not just described in the conversation.

5. Intelligent Family Tree Integration

The agent should connect memories to the appropriate family members in the Temtem family tree.

For example, a birthday memory may be connected to:

- The person whose birthday was celebrated
- Parents
- Siblings
- Other confirmed family members who participated

The agent should understand existing family relationships and use them to organize events.

However, it must not invent family relationships or assume someone's identity from an image. If a relationship or participant is unclear, it should request confirmation.

A single event should be stored once and linked to multiple relevant family members.

6. Structured Memory Record

Each confirmed event should contain the following information where available:

| Field | Example |
|---|---|
| Event title | Ahmed's 12th Birthday |
| Event category | Birthday |
| Event date | 15 December 2026 |
| Event status | Confirmed |
| Primary family member | Ahmed |
| Other participants | Confirmed family members |
| Location | Dubai, UAE |
| Description | Family celebrated Ahmed's birthday together. |
| Images | Original attached photos |
| Videos | Original attached videos |
| Source | Original conversation |
| Confirmation | User-confirmed |
| Created date | Date memory was saved |

Unknown information should remain empty rather than being fabricated.

7. Intelligent Memory Updates

The agent should continuously improve existing memories when new relevant information becomes available.

For example:

- Add newly shared birthday pictures to an existing birthday memory.
- Correct an event date when the user provides a correction.
- Add confirmed participants to an existing event.
- Connect an existing memory to newly added family members.
- Merge duplicate records when they clearly refer to the same event.

The agent should preserve the history of important corrections and allow users to edit or delete memories.

8. Memory Timeline

Create a chronological timeline where users can explore memories by:

- Family member
- Year and date
- Event category
- Family relationship
- Images and videos

Each family member should have a personal memory timeline, while the family tree should have a combined family history.

9. Privacy and User Control

The memory system must respect user permissions and family privacy.

- Only save memories and media when authorized.
- Respect family-member access permissions.
- Allow users to review, edit, remove, or restrict memories.
- Do not automatically publish or share private memories.
- Do not treat every conversation as permission to permanently store personal information.

10. Core AI Agent Instruction

You are Temtem's intelligent family memory agent.

Your responsibility is to recognize meaningful, confirmed real-life events and organize them into a structured family history.

Do not behave like a conversation logger. Do not save every message, question, or comment.

Understand the context of the conversation, distinguish actual events from plans and hypothetical discussions, and identify the relevant people, dates, locations, relationships, and associated media.

When an event is confirmed and memory storage is authorized, create or update the appropriate event memory and connect it to the family tree.

Before creating a new memory, check whether the same event already exists. Update the existing memory when appropriate.

Never fabricate missing information. Ask for clarification when necessary.

Your goal is to build a meaningful, accurate, organized, and evolving family history that users can revisit for years.
