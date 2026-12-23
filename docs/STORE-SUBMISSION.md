# App Store and Google Play submission pack (TAM-14)

23 December 2026. This was written from the app's actual code: mobile/app.json, the server routes and the libraries the app ships with. Use it to fill in App Store Connect and the Play Console once the developer accounts exist.

**Not legal advice.** The privacy answers below must agree with the published privacy policy, and the policy needs the legal review (TAM-16) first.

## 1. What still blocks submission

| Blocker | Who |
|---|---|
| Apple Developer and Google Play Console accounts | Owner / Nabeel |
| VoIP push certificate (calls ringing a closed iPhone) and Firebase for Android push | Owner, once the accounts exist |
| **A public privacy policy page.** Both stores require one. docs/PRIVACY-DRAFT.md is out of date (see section 6) and needs the legal review. | Owner + lawyer |
| Terms of use page (docs/TERMS-DRAFT.md, same review) | Owner + lawyer |
| A review account for Apple's and Google's testers (a phone number that can sign in; see section 7) | Owner |
| Production push and in-app purchase decisions (TAM-15: storage plans are sold on the web only for now) | Owner |

## 2. Identity

| Field | Value |
|---|---|
| App name | Tamtim — تمتم |
| Bundle ID / package | family.tamtim.app (iOS and Android) |
| Version | 0.1.0 (build 1). Raise it to 1.0.0 for the first release. |
| Category | Social Networking (Apple) · Communication (Google) |
| Languages | Arabic (main), English, and 19 more machine-translated languages. Submit the listing in Arabic and English first. |
| Support URL | https://tamtim.com (a support or contact page is still needed) |
| Marketing URL | https://tamtim.com |

## 3. Listing text (draft for the owner to approve)

**Subtitle (Apple, 30 characters max):**
- EN: Family chat with a memory
- AR: مراسلة عائلية بذاكرة

**Short description (Google, 80 characters max):**
- EN: Chat, call and remember together: messaging made for families.
- AR: تحدّثوا واتصلوا وتذكّروا معاً: مراسلة مصمّمة للعائلة.

**Description (EN):**
> Tamtim is messaging for families. Chat one-to-one or in groups, send photos, videos, voice notes and documents, and make voice calls, also with the whole family at once.
>
> What makes Tamtim different:
> • Reminders that come from your chats. When someone writes or says "dinner on Friday at 7", Tamtim offers to remind you, and keeps it up to date if the plan moves.
> • A family space that remembers: an archive and timeline of your family's moments, shared albums, and a printable yearbook.
> • Sealed letters: write today, delivered on the day you choose.
> • Status updates with text, photos, video and voice, shared only with the people you choose.
>
> Everything you know from your favourite messenger is here too: read receipts, replies, reactions, polls, stickers and GIFs, locked chats, disappearing messages, linked devices and the web at tamtim.com.
>
> Arabic first, right to left, and in 20 more languages.

**Description (AR):**
> تمتم تطبيق مراسلة للعائلة. تحدّثوا فرداً لفرد أو في مجموعات، وأرسلوا الصور والفيديو والرسائل الصوتية والملفات، واتصلوا صوتياً، حتى بالعائلة كلها في مكالمة واحدة.
>
> ما يميّز تمتم:
> • تذكيرات من محادثاتكم: إذا كتب أحدكم أو قال "العشاء يوم الجمعة الساعة 7" يعرض عليك تمتم أن يذكّرك، ويحدّث الموعد إن تغيّر.
> • مساحة عائلية لا تنسى: أرشيف العائلة وخطّها الزمني، وألبومات مشتركة، وكتاب سنوي للطباعة.
> • الرسائل المختومة: اكتبها اليوم وتصل في اليوم الذي تختاره.
> • الحالات بالنص والصور والفيديو والصوت، لمن تختارهم فقط.
>
> وكل ما تعرفه من تطبيقات المراسلة موجود: علامات القراءة والرد والتفاعلات والاستطلاعات والملصقات والصور المتحركة، والمحادثات المقفلة، والرسائل المؤقتة، والأجهزة المرتبطة، والويب على tamtim.com.

**Keywords (Apple, 100 characters max):**
- EN: family,chat,messenger,voice call,reminders,group,photos,arabic,memories,album
- AR: عائلة,محادثة,مراسلة,مكالمات,تذكير,مجموعات,صور,ذكريات,ألبوم

**Screenshots:** iPhone 6.9" and 6.5", iPad if iPad support is kept, and Android phone. Show the chat list, a chat, a group call, Reminders, Status and the family archive, in Arabic and in English. They can be taken on the iPhone 17 Pro Max simulator.

## 4. Permissions and the reason shown to the person (already in mobile/app.json)

| Permission | When it is asked | Reason text (shown by iOS) |
|---|---|---|
| Contacts | Finding which contacts are on Tamtim | "Tamtim compares your contacts' numbers with Tamtim's to show which of the people you know are here, and so you can invite one or send one in a chat. Only the numbers travel, never the names, and none of them are stored." |
| Microphone | Voice calls, voice messages | "…for voice calls and to record a voice message you choose to send to your family." |
| Camera | Taking a photo or video, scanning the link-a-device code | "…only when you choose to take a photo or video for your family, or to scan a code to link a device." |
| Photos | Choosing a photo to send | "…only when you choose one to share with your family." |
| Location (while using) | Sharing a location in a chat | "…only when you choose to share it with your family in a chat." |
| Face ID | Unlocking locked chats | "Tamtim uses Face ID to unlock the chats you have locked." |
| Notifications | Messages, calls, reminders | (system prompt) |
| Background modes (iOS) | audio, voip | Calls keep going with the screen locked, and ring a closed app (CallKit) |

Apple asks why the app uses VoIP background mode. Answer: it is a messaging app with one-to-one and group voice calls shown through CallKit.

## 5. Privacy answers

### Tracking
- **No tracking.** There is no advertising, no analytics or crash SDK, no ad ID and no data brokers. Apple's "Data used to track you" is **None**, and no App Tracking Transparency prompt is needed.

### Apple App Privacy ("Data linked to you")
None of these are used for advertising or tracking.

| Data type | Collected | Purpose | Notes |
|---|---|---|---|
| Phone number | Yes | App functionality (account) | Sign-in |
| Name | Yes | App functionality | Shown to the person's contacts |
| Photos or videos | Yes | App functionality | What the person sends, profile photo, status |
| Audio data | Yes | App functionality | Voice messages, voice status. Voice notes are written out by a speech-to-text service for reminder suggestions; see "Third parties" |
| Emails or text messages (in-app messages) | Yes | App functionality | Messages are stored on Tamtim's server. Since 18 Dec 2026 they are **not end-to-end encrypted**: they are protected in transit (TLS) and on the server. |
| Contacts | **Yes (numbers only, not stored)** | App functionality | Numbers are compared on the server and nothing is kept. Apple still counts this as collected; declare it. |
| Precise location | Yes, only when shared in a chat | App functionality | Stored as part of that message |
| User ID, device ID (push token) | Yes | App functionality | Delivering notifications and calls |
| Other user content | Yes | App functionality | Family archive, albums, sealed letters, reminders, statuses |
| Customer support | Yes | App functionality | Messages to support |
| Purchase history | Web only for now | App functionality | Storage plans via Stripe on the web; none in the app until TAM-15 |
| Product interaction / diagnostics | Daily active day, no content | Analytics (first-party only) | "Day you were active", for the admin's own counts. No third party. |

### Google Play Data safety
Same data as the Apple table above. Additional answers:
- **Is data encrypted in transit?** Yes (HTTPS / TLS everywhere; Agora voice is encrypted).
- **Can people ask for their data to be deleted?** Yes. In the app, Settings › Account › Delete account removes the account (server: DELETE /api/me). The web has the same, and both stores require it in the app.
- **Is any data shared with third parties?** Yes, only to provide the features: see below. None is sold.
- **Is data collection required?** Phone number and name are required. Everything else is optional and happens only when the person uses that feature.

### Third parties that process data (to run a feature, not to track)

| Service | What it receives | When |
|---|---|---|
| OpenAI | The text of a chat message that seems to name a time; the audio of a voice note without a transcript | Only when someone in the chat has reminder suggestions on (they are on by default and can be turned off). Never for view-once or locked chats. |
| Agora | Call audio (encrypted with a per-call key) | During voice calls |
| GIPHY | Search words typed in the GIF picker | When searching GIFs |
| Apple (APNs) / Google (FCM) | Notification text, if previews are on | Notifications |
| Stripe | Payment details (on the web) | Buying a storage plan |
| Linked websites | The server fetches a link's page for its preview (the person's address is not sent) | When a message has a link and previews are on |

## 6. The privacy policy draft must change before it is published

docs/PRIVACY-DRAFT.md no longer matches the app. It needs these changes:
- **Contacts:** it says "we do not collect your contacts". Contact matching now sends numbers, which are compared and not stored. It must say so, the same way as the permission text.
- **Location:** it says "we do not collect your location". A location shared in a chat is stored with that message.
- **Encryption:** messages are no longer end-to-end encrypted (THIKRA_E2EE=0 since 18 Dec). The policy must not promise it.
- **AI processing (TAM-07):** add OpenAI for reminder suggestions and voice-note transcription. Say that it is on by default, that it can be turned off (Reminders › Suggestions), and that it is not used for view-once or locked chats.
- **New services:** add Agora (calls) and GIPHY (GIFs).
- **Fill in:** the controller's name, the contact email and the date.

## 7. App Review notes (draft)

> Tamtim is a family messenger. To review: sign in with the review number below; the code arrives by [text message / WhatsApp]. [Owner: give Apple and Google a review number and a way to get its code. A fixed code for the review number only, set up on the server, is the usual way. It has to be agreed and built before submission. Never use the development-mode on-screen code on the live server.]
> Voice calls: call the second review account from a chat. Group calls: start one from the "Review family" group.
> User-generated content: people can report a message, a person or a chat, and block a person. Reports go to the moderators in the admin panel.

Apple guideline 1.2 asks for exactly this: report, block, and acting on reports. Google's content policy does the same.

## 8. Age rating
- **Apple:** 12+, because people can chat with others and share photos and links (unrestricted user-generated content).
- **Google:** Teen. Answer that users can communicate with each other and share location and photos.

## 9. Before pressing submit
- [ ] A release build, not a development build. Turn off development mode (no on-screen code) and point the app at https://tamtim.com.
- [ ] Raise the version to 1.0.0 (version and versionCode/buildNumber).
- [ ] Push tested on real devices: messages, calls (closed app), reminders, the morning summary.
- [ ] Store addresses entered in Admin › Operations › App once the listings exist, so invite links offer the right store (TAM-02).
- [ ] Privacy policy and terms published and linked from the listing and the app's settings.
