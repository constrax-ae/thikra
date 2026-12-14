# WhatsApp parity: the approved plan as a checklist

Approved 11 Dec 2026. WhatsApp's features and behaviour, with Tamtim's own name, logo and design.
A box is ticked only when the item works on the server, the website and the app, with tests.


## Phase 0 – Foundations for scale

- [ ] Move hosting from shared Plesk to a cloud server / VPS (WebSockets work, instant delivery on web and app), staging + production environments.
- [ ] Database to PostgreSQL, Redis for presence/typing, object storage (S3-compatible) + CDN for media.
- [ ] Real SMS provider (OTP) and switch off on-screen codes; rate limits and fraud protection.
- [ ] Push live: Apple key in production, Firebase for Android, notification actions (reply, mark as read), badges, per-chat sounds.
- [ ] Android release build + Google Play setup; App Store listing (seller name, privacy labels, screenshots), Xcode 27.
- [ ] Monitoring, crash reporting, error alerts, automated backups.

## Phase 1 – Messaging and media parity

- [ ] Web redesign to match the new app design (same components, both themes, Arabic RTL) + WhatsApp-style three-pane desktop layout.
- [ ] Video notes (round video messages), video trim / mute / caption before sending, photo filters and stickers on photos.
- [ ] GIF search (GIPHY), custom sticker maker from photos, sticker packs, emoji/sticker suggestions.
- [ ] Group events (date, place, RSVP, reminders), “Message yourself” chat, “Keep in chat” for disappearing messages.
- [ ] Voice: continuous playback of consecutive notes, background playback, “once” voice notes, voice-to-text (AI key).
- [ ] Single-chat export, profile QR code + share link, usernames (optional, as WhatsApp is rolling out).
- [ ] Privacy audiences (“My contacts except…”), who can add me to groups, encrypted local storage on the phone.

## Phase 2 – Voice and video calls

- [ ] 1:1 voice and video calls on app and web (WebRTC, end-to-end encrypted), TURN relay servers for difficult networks.
- [ ] Native call experience: iPhone CallKit (calls on the lock screen), Android ConnectionService, VoIP push to ring a sleeping phone.
- [ ] Calls tab: history, missed calls, call back, call from chat header and contact.
- [ ] Group calls up to 32 people via an SFU media server (e.g. LiveKit / mediasoup), call links, join an ongoing call.
- [ ] In-call: mute, speaker, Bluetooth, switch camera, picture-in-picture, screen share (web + app), low-bandwidth mode.
- [ ] Privacy: silence unknown callers, block from call, call relay option to hide IP.

## Phase 3 – Updates tab: Status and Channels

- [ ] Status (24 h): text with backgrounds, photo, video, voice; viewers list; reply and react privately; mute; privacy (contacts / except / only share with); encrypted like chats.
- [ ] Channels: create/follow, admin updates (text, media, polls), emoji reactions, forward to chats, channel directory and search, followers count, admin roles; follower identities hidden.
- [ ] New bottom tab “Updates” on app; same section on web.

## Phase 4 – Communities

- [ ] Community = a parent with an announcements group + many sub-groups; join requests; community admins.
- [ ] Announcements to all members, sub-group discovery, move groups in/out, deactivate community.
- [ ] Tamtim twist: a “Family community” – extended family with branches (each household a sub-group), family Memory across the whole community.

## Phase 5 – Backup, transfer and desktop

- [ ] Encrypted backup to iCloud (iPhone) and Google Drive (Android), scheduled, with media option; restore on new phone.
- [ ] Phone-to-phone chat transfer (QR, same Wi-Fi), iPhone ↔ Android.
- [ ] Desktop apps for Mac and Windows (wrapping the web app with native notifications, calls and file drop).

## Phase 6 – Hardening and launch

- [ ] Independent encryption audit and penetration test; fix findings.
- [ ] Load test (target: 100k online users, message p95 < 300 ms), chaos testing, disaster-recovery drill.
- [ ] Full regression on both platforms (test plan of 300+ cases), accessibility pass, Arabic/English copy review.
- [ ] App Store and Google Play release, marketing site, support and moderation tools.

## Done so far

- **11 Dec, privacy audiences (part of Phase 1).** Profile photo, about line and "who can add me to groups": everyone / my family / nobody. Rule in `server/lib/audience.ts`, migration 0037, tests in `server/audience.test.ts`, settings on the web and the phone. Still open from that line: "My contacts except…" and encrypted storage on the phone.
