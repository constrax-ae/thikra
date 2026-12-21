# Tamtim — Pending Development Tasks
Developer handover; 18 December 2026; Web, Android and iOS
Objective: Deliver the standard communication features and familiar workflows of WhatsApp, except video calling, with a distinctly branded Tamtim interface. Tamtim’s core differentiator is an AI reminder engine that works in the background during normal conversations.
Source baseline: Rizwan, “Tamtim: what is done on web and app,” 18 December 2026, pp. 1–7. The website is reported live; mobile apps are not yet published. Reported completion must be demonstrated, not assumed. This document supersedes the earlier exclusion of voice calls and the earlier SMS verification decision.
Priority: P0 = release blocker; P1 = required before full feature acceptance; P2 = quality improvement. Priorities are proposed; no owner or delivery date is assigned.
1. Registration, verification and invitations
TAM-01 — P0 — WhatsApp verification
Baseline: Phone-number verification UI exists; live SMS provider is unconfirmed (pp. 2, 7).
Work: Use WhatsApp for external OTP verification: registration, reauthentication, number changes and recovery. Integrate an authorized WhatsApp Business authentication service, with approved templates, expiration, resend limits, abuse prevention and delivery/error handling. Do not implement SMS OTP as the default or fallback under this scope.
Acceptance: Verify new and existing accounts on real devices; expired, invalid and repeated codes fail safely. Users without WhatsApp receive a clear explanation; any alternative requires product approval.
TAM-02 — P0 — Contact discovery and invitations
Baseline: Contact discovery and Invite button are reported implemented (p. 2).
Work: With contact permission, identify registered numbers; offer Chat and Voice Call. For nonusers, share a Tamtim download link via native SMS, WhatsApp, copy link or share sheet. Use user-initiated sharing, not bulk unsolicited invitations. Use device-aware links to the app stores, web or installed app.
Acceptance: Registered contacts can chat immediately. Unregistered contacts receive a working link, install, verify via WhatsApp and can communicate. Denied contacts permission still allows manual number entry.

2. Core feature: background AI reminders
TAM-03 — P0 — Conversation understanding
Baseline: Manual “remind me” action exists and Memory Keeper is reported for family circles (pp. 3, 6); automatic general chat reminders are not demonstrated.
Work: Detect dates, times, deadlines, appointments, commitments, birthdays, anniversaries, payments and follow-ups in authorized individual chats, group chats and family conversations. Extract reminders from text and voice notes; support Arabic and English first, relative dates, time zones and recurring events. AI operates in the background without a separate chatbot or manual prompting.
Acceptance: A normal chat or voice note containing “Call me tomorrow at 5 PM” produces a correctly timed suggestion for the intended user. Ambiguous dates, ownership or intent require clarification; unrelated messages create no reminder.
TAM-04 — P0 — Reminder lifecycle and delivery
Baseline: An automatic scheduling and delivery engine is not documented.
Work: Support automatic creation for clear, explicitly requested reminders within user-enabled settings; suggest and confirm ambiguous or inferred commitments. Detect rescheduling and cancellation; avoid duplicates; allow editing, deleting, snoozing, completing and recurring reminders. Keep personal reminders private; share family/group reminders only with intended recipients under clear permissions.
Acceptance: Test a recurring monthly payment, a meeting moved to another day, a cancellation, missed notification, and timezone change. A reminder triggers once at the correct local time even when the app is closed, with durable scheduling, retries and synchronization.
TAM-05 — P0 — Reminder experience and integration
Baseline: No complete reminders dashboard is described.
Work: Provide a lightweight Reminders area with today, upcoming, overdue, completed, recurring and AI suggestions; manual creation and source-message reference where permitted. Link relevant family memory events; offer opt-in calendar export and daily summary as enhancements.
Acceptance: User can review, confirm, edit, snooze, complete or disable reminders without disrupting messaging. Notification opens the relevant reminder. Deleting source content respects retention and privacy rules.
Core acceptance example: “Family dinner Friday at 7 PM” → AI detects event → confirms date, time and recipients when needed → schedules it → sends timely notifications → updates rather than duplicates if the dinner moves.

3. Messaging availability and privacy
TAM-06 — P0 — Direct and reliable messaging
Baseline: New-contact messages already arrive without a request step. Existing MLS encryption may delay outgoing messages after reinstall until a recipient device adds the new device; live location is unavailable in encrypted chats (pp. 3–5).
Work: Allow any registered user to message another registered user by number, without saving contacts, family membership, invitation, approval or device-key dependency. Keep valid block/report, spam controls and group permissions. Queue offline messages and synchronize reliably on login, device changes and reinstall. Restore live location functionality.
Acceptance: Test unknown contacts, offline recipients, brand-new accounts, device migration, reinstall, blocked users, web/mobile sync and delivery/read receipts. No ordinary message waits for the recipient to open the app solely to authorize a new device.
TAM-07 — P0 — Security and AI processing architecture
Baseline: MLS end-to-end encryption is reported on web and mobile; outside security review is outstanding (pp. 5, 7).
Work: Remove mandatory E2E encryption as a delivery restriction; propose and obtain approval for a safe transition that also supports background AI. Evaluate consent-based server processing or private on-device processing. Maintain TLS, encryption at rest, authentication, access control and auditability. Never silently expose previously encrypted data or discard history. Explain the new privacy model clearly, give participants appropriate notice/control, and exclude view-once, disappearing and locked content from AI processing by default unless explicitly supported and authorized.
Acceptance: Demonstrate approved data flow and migration plan, history preservation, device recovery, user AI preferences, access isolation, retention/deletion, and security test results. Do not proceed with irreversible encryption migration until product and security approval.
Clarification: “No restrictions” refers to normal delivery between registered users, not the removal of blocking, anti-spam protections, privacy controls or group administration. Users retain control of who can contact them and see their content.

4. Voice calls and status updates
TAM-08 — P0 — Individual voice calls
Baseline: Web voice/video calling is hidden and needs a relay; mobile calling was outside the original scope (p. 7).
Work: Enable audio-only calling on web, Android and iOS, including cross-platform calls, ringing, accept/reject/end, microphone mute, speaker, Bluetooth, duration, call history and missed calls. Implement background and locked-screen handling on supported mobile platforms; configure secure media signaling and relay infrastructure.
Acceptance: Test incoming/outgoing calls, app foreground/background/closed states, permissions, missed calls, Wi-Fi/mobile network switching, reconnection and audio routing. No video call button or video-session capability is exposed.
TAM-09 — P0 — Group voice calls
Baseline: Group voice calling is not reported as completed.
Work: Implement group audio calls, participant list and speaking indicator, joining/leaving an active call, adding authorized participants, mute and call history. Establish a supported group size and capacity target; configure group-media and relay services.
Acceptance: Run concurrent multi-device calls with participants joining, leaving and reconnecting; verify group permissions, call notifications and consistent call state. Confirm capacity under agreed load.
TAM-10 — P1 — Complete status features
Baseline: Photo, video and text statuses, viewers, replies and reactions are reported; only previous chat contacts can view; unseen dot is documented on Android (p. 4).
Work: Complete parity checklist: 24-hour expiry; text/photo/video/voice posts; multiple uploads; captions and editing tools; privacy audiences (contacts, exclusions, selected users, Family/Friends); progress, viewed/unviewed, views, reply/react/like, mute/unmute, delete, sharing and supported mentions. Replace previous-chat restriction with explicit privacy rules; do not make all statuses public.
Acceptance: Verify posting and viewing in every format, expiration, audience exclusions, owner deletion, status replies in private chat, and consistent updates on all platforms. Confirm supported media limits with product.

5. WhatsApp functional alignment and existing features
TAM-11 — P1 — Messaging and UI/UX parity audit
Baseline: Core chat, groups, broadcasts and media are reported largely implemented (pp. 2–5).
Work: Use WhatsApp as the functional benchmark, with familiar navigation and interactions but Tamtim’s own visual identity. Audit each supported platform for chat list/search/filters, unread indicators, typing/recording, send/delivered/read, reply/forward/edit/delete/star/pin, reactions, attachments, HD media, voice playback, view once, polls, contacts, location, archive/mute/lock, privacy, linked devices, backup and recovery. Demonstrate broadcast lists and group admin controls. Identify missing community announcements, channels and other standard features; implement applicable gaps. Maintain family-specific features without forcing the AI into normal chat flows.
Acceptance: Provide a feature-by-feature comparison sheet with supported, missing, or not applicable status, screenshots and test evidence. Check intuitive layouts, light/dark, Arabic RTL, accessibility and responsiveness on physical devices and web. No video calling.
TAM-12 — P1 — Media and quality gaps
Baseline: Mobile video trimming is missing; GIF service needs its server key (pp. 1, 4, 7).
Work: Implement mobile video trimming, configure GIF integration, test captions, multi-uploads, file sizes and upload retry. Retain photos, videos, audio media and sealed letters; excluding video calls does not exclude video messages.
Acceptance: Trim a video before sending or posting, search and send GIFs, resume an interrupted upload and confirm playback across web and mobile.
TAM-13 — P1 — Preserve family features
Baseline: Memory Keeper, archive, timeline, albums, import, sealed letters, family record and printable yearbook are reported complete (p. 6).
Work: Preserve and regression-test these features; integrate meaningful reminder events without automatically exposing private chat content to families.
Acceptance: Family features continue working across devices; shared and personal data remain correctly scoped.

6. Production readiness and release
TAM-14 — P0 — Mobile push and store release
Baseline: Push implementation needs store-build validation; store release is pending (pp. 2, 7).
Work: Obtain Apple/Google developer accounts and push keys. Validate message, voice-call, status and reminder notifications on signed production builds. Test 17 December Android changes on a real device. Prepare app listings, privacy disclosures, permissions and store submission.
Acceptance: Release candidates pass physical Android/iOS and web tests, including foreground/background/closed-app notifications and deep links. Submit and publish approved builds; test actual invitation links.
TAM-15 — P1 — Payments and subscriptions
Baseline: Stripe is in test mode, two webhooks are missing, mobile purchases not started (pp. 6–7).
Work: Integrate production Stripe and missing webhook events; complete platform-compliant App Store and Google Play storage subscriptions, restoration, renewal, cancellation and refund handling.
Acceptance: Test purchase lifecycle, storage entitlement synchronization, failed or duplicate webhook delivery and refunds before charging real users.
TAM-16 — P0/P2 — Security, legal and test quality
Baseline: Outside security review, draft policy/terms, one timing-sensitive test and 19 machine-translated languages remain open (pp. 6–7).
Work: P0: complete independent security review, legal review, privacy controls and production regression; fix timing-sensitive test; verify backup restoration and monitoring. P2: native-speaker review of remaining languages.
Acceptance: Obtain security/legal approvals and test evidence; no unresolved release-blocking defect. Document translation coverage and outstanding findings.
7. Developer reporting and definition of done
For every ticket, return: owner, current status (Not started / In progress / Ready for QA / Passed / Blocked), estimated effort, delivery date, dependencies, affected platforms and test evidence. Confirm group-call capacity, status limits and the encryption/AI approach before implementation.
Release gate: all P0 items pass before public launch; P1 items pass before full feature acceptance. Require real-device and web demonstrations, regression results and no unresolved blockers. P2 items may follow an approved schedule.
