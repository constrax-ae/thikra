import { shareOrCopy } from './share';
import { AlbumsSection } from './Album';
import { FamilyLinksFields, MemoryEditor, MemoryFacts, MemoryFilters, MemoryNotes, MemorySuggestions, MemoryWaiting, dayText, memoryDay, shownTitle, PersonFilter, filterQuery, type ArchiveFilter, type TreePerson } from './MemoryUi';
import { Picker } from './Picker';
import { chime, prefOn } from './prefs';
import { createPortal } from 'react-dom';
import { Fragment, useMemo, useCallback, useEffect, useLayoutEffect, useRef, useState, Suspense, lazy } from 'react';
import { api, ApiError, toDate, type Attachment, type ExcerptLine, type GalleryItem, type ArchiveEntry, type Billing, type CircleDetail, type CircleSummary, type Me, type Message, type MessageInfo } from './api';
import { countText, fill, useI18n, intlLocale, speechLocale, systemText, LANG_INFO, type Lang } from './i18n';
import { Dialog, SheetHead } from './Dialog';
import { Menu, Popover, ReactBar, type Anchor, type MenuItem } from './Menu';
import { live } from './live';
import { Icon, TickMark, type IconName } from './icons';
import { QUICK_REACTIONS, ALL_REACTIONS } from '../../core/reactions';
import { Spinner, GridSkeleton, Skeleton, Toggle } from './States';
import { usePresence } from './presence';
import { typingLabel, useTyping } from './typing';
import { tickOf } from './ticks';
import type { OutboxItem } from './outbox';
import { startSending } from './sending';
import { mergeMessages } from './history';
import { mentionQuery, mentionedIds, pickMention, splitMentions } from './mentions';
import { PollBubble, PollComposer } from './Poll';
import { Avatar, GroupFace, GroupRules, PersonAvatar, personColour } from './Groups';
import { lastSeenText } from './lastseen';
import { VoiceMessage, VoiceRecorder, type Recorded } from './VoiceUi';
import { PendingUpload, SendSheet, sizeText } from './UploadUi';
import { StatusQuote } from './Status';
import { ContactCard, ContactSheet, LinkCard, LiveCard, LocationCard, LocationSheet, SharePanel, StickerView, cardWord, useLinkPreview } from './Cards';
import { beginShare } from './livelocation';
import { firstLink, splitLinks } from './links';
import { Formatted } from './Formatted';
import { PhotoViewer, type ViewerItem } from './PhotoViewer';
import { askConfirm, tellUser } from './confirm';
import { chatText, fetchAll, saveText } from './exportChat';
import { serverReminders } from './reminderSync';
import { RemindSheet } from './RemindersUi';
import { forget as forgetReminder, remind, useReminders, JUMP_KEY, JUMP_EVENT } from './reminders';
import { unreadMark } from './unread.ts';
import { MAX_TEXT, plainText, toggleMark, type Style } from '../../core/format';
import type { UploadFile } from './uploads';
import { useE2ee, openDirect, onChatChange, E2eeError, NetError, encryptionOff, keptReader } from './e2ee';
import { circleCache, pageCache, firstPage, prefetchMessages, PAGE } from './chatCache';
import { isKnownEncrypted } from './e2ee/known';
import { hideLocked } from '../../core/e2ee-device/view.ts';
import { ChatSecuritySheet, ChatTypeNote, MediaFile, MediaImg, MediaVideo, NoticeLine, useMediaUrl, useNotices } from './E2eeUi';
import { ChatOptions, type ChatOptionsPart, PinGate, ViewOnceBubble, timerWord, useLock, wallProps } from './Privacy';
import { CallButton, useCalls } from './CallUi';
import { GroupCallButton, useGroupCalls } from './GroupCall';
import { CallNoteBubble, callNotice } from './CallNote';
import { CALLS_IN_UI } from './calls';

// The WhatsApp importer carries a chat parser and a draft builder that most families will never open, so it arrives
// only when someone actually taps Import.
const ImportPanel = lazy(() => import('./Import').then(m => ({ default: m.ImportPanel })));

type Tab = 'chat' | 'archive' | 'settings';
export type Panel = null | 'search' | 'starred' | 'media';

/** Delivery state, drawn the way a chat app draws it: one check sent, two delivered,
 *  two in the accent colour once everyone has read it. */
// A typed text comes back from the server as plain text, or with a link card when it holds a link (the preview): either
// is the real copy of a bubble still drawn as "sending". (Before, a link's sending copy stayed beside it for 20 s.)
const plainOrLink = (x: Message) => !x.card || x.card.type === 'link';

function Ticks({ kind, t }: { kind: 'pending' | 'sent' | 'delivered' | 'read'; t: { tickPending: string; tickSent: string; tickDelivered: string; tickRead: string } }) {
  // The marks everyone already reads: a clock while it leaves this device, one tick sent, two delivered, two in the accent colour read.
  const label = { pending: t.tickPending, sent: t.tickSent, delivered: t.tickDelivered, read: t.tickRead }[kind];
  return (
    <span role="img" aria-label={label} className={`inline-flex ${kind === 'read' ? 'text-[var(--bubble-tick)]' : ''}`}>
      <Icon name={kind === 'pending' ? 'clock' : kind === 'sent' ? 'check' : 'check-double'} className={kind === 'pending' ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
    </span>
  );
}

/** The date a block of messages belongs to. Today and Yesterday are named rather than
 *  dated, which is how people actually refer to them. */
// QUICK_REACTIONS / ALL_REACTIONS come from core/reactions.ts, the same list the server validates against.
// They are picked from the pill in Menu.tsx (ReactBar), opened at the message, as in WhatsApp Web.

/**
 * "Unread messages": the line WhatsApp draws where you stopped reading last time. It is placed from the read mark the
 * chat was OPENED with, so it stays where it is while you read (the server is told at once, but the landmark must not
 * run away from under the eye). It is not drawn when the message just before it is not loaded, because then its
 * position would be a guess, nor in a chat nothing has ever been read in — there everything is new.
 */
function UnreadLine({ count, t }: { count: number; t: { unread: string; unread1: string } }) {
  return (
    <div data-unread-line className="flex items-center gap-2 my-3" role="separator" aria-label={count === 1 ? t.unread1 : t.unread.replace('{n}', String(count))}>
      <span className="h-px flex-1 bg-green/40" />
      <span className="text-caption text-green bg-green-soft rounded-full px-3 py-1 select-none">{count === 1 ? t.unread1 : t.unread.replace('{n}', String(count))}</span>
      <span className="h-px flex-1 bg-green/40" />
    </div>
  );
}

function DayDivider({ iso, lang, t }: { iso: string; lang: string; t: { today: string; yesterday: string } }) {
  const d = toDate(iso), now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  const label = diff <= 0 ? t.today : diff === 1 ? t.yesterday
    : d.toLocaleDateString(intlLocale(lang), { day: 'numeric', month: 'long', year: diff > 300 ? 'numeric' : undefined });
  return (
    // WhatsApp Web's date pill (measured): 24px, 6px corners, 4×12 padding, 12px/600 muted text on the menu surface.
    // It stays in the list; one floating copy (FloatingDay) shows the day at the top while scrolling. Sticky pills
    // in one list never let go of the top, so they piled up on each other and over the first bubble.
    <div data-day={label} className="flex justify-center mt-2 mb-3 pointer-events-none">
      <span className="wa-pill select-none">{label}</span>
    </div>
  );
}

/** Three dots that breathe, the universal "someone is writing". Stops with reduced motion. */
function TypingDots() {
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden>
      {[0, 160, 320].map(d => (
        <span key={d} className="w-1.5 h-1.5 rounded-full bg-current animate-pulse-soft" style={{ animationDelay: `${d}ms` }} />
      ))}
    </span>
  );
}

// The chat and its last page are kept for this tab (chatCache.ts), and warmed from the chat list before the chat is opened.

/** The agent stores its verdict as `agent:<code>:<score>:<threshold>` so each reader sees it
 *  in their own language. Anything else is older Arabic prose, shown unchanged. */
function useAgentReason() {
  const { t } = useI18n();
  return (reason: string | null | undefined) => {
    if (!reason) return '';
    const m = /^agent:([a-zA-Z]+):(\d+):(\d+)$/.exec(reason);
    if (!m) return reason;
    const line = (t.agentReason as Record<string, string>)[m[1]];
    return line ? line.replace('{score}', m[2]).replace('{threshold}', m[3]) : reason;
  };
}

export function CircleView({ id, me, initialTab, onBack, onLeft, onTab, docked }: { id: number; me: Me; initialTab?: Tab; onBack: () => void; onLeft: () => void; /** Put the open tab in the URL, so it can be linked, reloaded and stepped back through. */ onTab?: (t: Tab) => void; docked?: boolean }) {
  const { t, lang } = useI18n();
  const [circle, setCircle] = useState<CircleDetail | null>(() => circleCache.get(id) ?? null);
  const [tab, setTab] = useState<Tab>(initialTab ?? 'chat');
  // The URL owns which tab is open. This used to ignore an absent initialTab, so stepping
  // back from .../settings to the bare circle left Settings on screen while the address bar
  // said otherwise.
  useEffect(() => { setTab(initialTab ?? 'chat'); }, [initialTab, id]);

  /** Change tab through the router when it is wired, so the address bar keeps up. */
  const goTab = useCallback((t: Tab) => { if (onTab) onTab(t); else setTab(t); }, [onTab]);
  /** A memory to show when the archive opens: a photo in the gallery opens the event it is kept with. */
  const [focusMemory, setFocusMemory] = useState(0);
  const openMemory = useCallback((entryId: number) => { setFocusMemory(entryId); goTab('archive'); }, [goTab]);

  // Esc closes the details and leaves the conversation where it was, as every pane in this app does.
  useEffect(() => {
    if (!docked || tab === 'chat') return;
    // A dialog or menu open over the page (the memory's edit sheet, a picker) takes the Escape itself: it closes, the page stays.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) { e.stopPropagation(); goTab('chat'); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docked, tab]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent<number>).detail === id) goTab('settings'); };
    window.addEventListener('thikra:invite', on);
    return () => window.removeEventListener('thikra:invite', on);
  }, [id]);
  // Search / starred / media belong beside the chat's name, the way a chat app puts them,
  // not in a toolbar sitting on top of the conversation. The state lives here so the
  // header can drive the panel that Chat renders.
  const [panel, setPanel] = useState<Panel>(null);
  const [side, setSide] = useState<HTMLDivElement | null>(null);
  // One panel at a time at the end of the chat: a tool replaces chat info, and chat info replaces a tool.
  useEffect(() => { if (docked && panel && tab !== 'chat') goTab('chat'); }, [panel]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (docked && tab !== 'chat') setPanel(null); }, [tab, docked]);
  useEffect(() => {
    const open = (e: Event) => { const d = (e as CustomEvent<Panel>).detail; setPanel(d); };
    window.addEventListener('thikra:chat-panel', open);
    return () => window.removeEventListener('thikra:chat-panel', open);
  }, []);
  useEffect(() => { if (!docked) setPanel(null); }, [tab, id]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPanel(null); }, [id]);
  // Escape closes the side panel, the way it closes a dialog. Without this the media
  // panel could only be dismissed by finding its toggle again.
  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);
  const [blocked, setBlocked] = useState(false);
  const [sealedTotal, setSealedTotal] = useState(0);
  const [options, setOptions] = useState<boolean | ChatOptionsPart>(false);
  const [headMenu, setHeadMenu] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const [security, setSecurity] = useState(false);
  const [profile, setProfile] = useState(false);   // a one-to-one chat: the other person's card (photo, name, About)

  const loadCircle = useCallback(() => api<CircleDetail>(`/circles/${id}`).then(c => { circleCache.set(id, c); setCircle(c); }).catch(onBack), [id, onBack]);
  useEffect(() => { prefetchMessages(id).catch(() => {}); loadCircle(); }, [id, loadCircle]);
  // The group itself changed (name, photo, a rule, its members, someone asking to join): show it at once.
  useEffect(() => live.on(f => { if ((f.t === 'circle' || f.t === 'join_requests') && f.circle === id) loadCircle(); }), [id, loadCircle]);
  useEffect(() => {
    if (circle?.kind !== 'circle') return;
    api<{ total: number }>(`/circles/${id}/sealed-envelopes`).then(r => setSealedTotal(r.total)).catch(() => {});
  }, [id, circle?.kind]);
  const other = circle?.kind === 'direct' ? circle.members.find(m => m.id !== me.id) : undefined;
  useEffect(() => {
    if (!other) return;
    api<Array<{ id: number }>>('/me/blocks').then(l => setBlocked(l.some(x => x.id === other.id))).catch(() => {});
  }, [other?.id]);
  /** Export chat (WhatsApp's): the conversation as a .txt file, files named but not included. */
  async function exportChat() {
    if (!circle) return;
    try {
      const all = await fetchAll(p => api<Message[]>(p), circle.id);
      const text = chatText(all, me.id, { you: t.youLabel, deleted: t.deletedPreview, photo: t.photoWord, video: t.videoWord, voice: t.voiceWord, file: t.fileWord,
        omitted: t.exp.omitted, location: t.exp.location, contact: t.exp.contact, poll: t.exp.poll });
      if (!text) { void tellUser(t.exp.empty); return; }
      saveText(t.exp.file.replace('{name}', circle.name), text);
    } catch { void tellUser(t.errors.generic); }
  }
  async function toggleBlock() {
    if (!other) return;
    const on = !blocked; setBlocked(on);
    try { await api(`/users/${other.id}/block`, { body: { on } }); window.dispatchEvent(new Event('thikra:blocks')); } catch { setBlocked(!on); }
  }
  const lock = useLock();
  // WhatsApp's ⋮ "Lock chat" / "Unlock chat" act at once (locking asks for the PIN first if the chats are not open).
  const [pinToLock, setPinToLock] = useState(false);
  async function setLockedFlag(on: boolean) {
    if (!circle) return;
    try { await api(`/circles/${circle.id}/prefs`, { method: 'PATCH', body: { locked: on } }); loadCircle(); window.dispatchEvent(new Event('thikra:chats')); }
    catch { /* the menu item stays as it was; nothing changed */ }
  }
  if (!circle) return <ChatSkeleton docked={docked} />;
  // A locked chat opens only with the PIN of this device; until then nothing of it is loaded or shown.
  if (circle.locked && !lock.unlocked) return (
    <div className={docked ? 'chat-docked flex flex-col h-full' : 'chat-phone flex flex-col h-[100dvh] py-2'}>
      <div className={`chat-head flex items-center gap-3 shrink-0 ${docked ? 'h-[60px] px-4 bg-[var(--color-rail)] border-b border-line' : 'mb-3'}`}>
        {!docked && (
        <button className="w-10 h-10 shrink-0 rounded-xl text-muted flex items-center justify-center hover:bg-green-soft hover:text-green transition-colors duration-[var(--dur-instant)]"
          onClick={onBack} aria-label={t.back} title={t.back}><Icon name="arrow-back" className="w-5 h-5 rtl:-scale-x-100" /></button>
        )}
      </div>
      <PinGate onClose={onBack} onDone={() => {}} otherDevice />
    </div>
  );

  // A circle has everything; a plain group has no archive; a one-to-one chat is just the chat.
  const tabs: Tab[] = circle.kind === 'direct' ? ['chat'] : circle.kind === 'group' ? ['chat', 'settings'] : ['chat', 'archive', 'settings'];
  return (
    // relative: the photo send screen covers this whole pane, header included, as WhatsApp's editor does.
    <div className={docked ? 'chat-docked relative flex flex-col h-full' : 'chat-phone relative flex flex-col h-[100dvh] py-2'}>
      <div className={`chat-head flex items-center gap-3 shrink-0 ${docked ? 'h-16 ps-4 pe-3 bg-[var(--color-rail)] border-b border-line' : 'mb-3'}`}>
        {/* WhatsApp Web has no back arrow: the list is always beside the chat. The phone layout keeps it. */}
        {!docked && <button className="w-10 h-10 shrink-0 rounded-xl text-muted flex items-center justify-center hover:bg-green-soft hover:text-green transition-colors duration-[var(--dur-instant)]"
          onClick={onBack} aria-label={t.back} title={t.back}><Icon name="arrow-back" className="w-5 h-5 rtl:-scale-x-100" /></button>}
        {other
          ? <button type="button" className="shrink-0 rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-green" onClick={() => setProfile(true)} aria-label={t.viewProfile.replace('{name}', circle.name)} title={t.viewProfile.replace('{name}', circle.name)}>
              <Avatar name={circle.name} kind={circle.kind} photo={circle.photo} person={{ id: other.id, avatarAt: other.avatarAt }} className="w-10 h-10 text-header" />
            </button>
          : <Avatar name={circle.name} kind={circle.kind} photo={circle.photo} person={null} className="w-10 h-10 text-header" />}
        <span className="min-w-0 flex-1">
          <h2 className="text-header font-medium !text-ink truncate">{other
            ? <button type="button" className="max-w-full truncate text-start hover:underline" onClick={() => (docked ? goTab('settings') : setProfile(true))} data-open-profile><bdi>{circle.name}</bdi></button>
            : docked && tabs.length > 1
              ? <button type="button" className="max-w-full truncate text-start hover:underline" onClick={() => goTab('settings')}><bdi>{circle.name}</bdi></button>
              : <bdi>{circle.name}</bdi>}</h2>
          {/* One quiet line: who is here (or whether they are online), and the chat's kind as a small tag that opens the details.
              The full sentence about who can read it lives in that sheet, not across the header. */}
          <span className="mt-0.5 flex items-center gap-2 min-w-0 text-preview">
            {other && !blocked ? <PresenceLine userId={other.id} />
              : circle.kind !== 'direct' && <span className="text-muted truncate">{docked
                // WhatsApp lists who is in a group under its name, you last.
                ? [...circle.members.filter(x => x.id !== me.id).map(x => x.name), ...(circle.members.some(x => x.id === me.id) ? [t.youLabel] : [])].join(', ')
                : circle.members.length === 1 ? t.oneMember : memberCount(circle.members.length, lang, t.members)}</span>}
            {/* The privacy tag lives in the ⋮ menu (and the chat info): under the name it took the room "last seen" needs. */}
          </span>
        </span>
        {(tab === 'chat' || docked) && (
          <div className="flex items-center gap-1 shrink-0">
            {/* A phone keeps only the ⋮, as WhatsApp's phone header does: three icons left the name and "last seen" about 100px and cut both. */}
            {(docked ? ([['search', 'search', t.search]] as const) : ([] as const)).map(([key, icon, label]) => (
              <button key={key} aria-label={label} title={label} aria-pressed={panel === key}
                onClick={() => setPanel(p => (p === key ? null : key))}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors duration-[var(--dur-instant)]
                  ${panel === key ? 'bg-green-soft text-green' : 'text-muted hover:bg-green-soft/60 hover:text-green'}`}>
                <Icon name={icon} className="w-[18px] h-[18px]" />
              </button>
            ))}
          </div>
        )}
        {CALLS_IN_UI && other && !blocked && <CallButton circle={circle.id} name={other.name} peer={{ id: other.id, avatarAt: other.avatarAt }} />}
        {CALLS_IN_UI && circle.kind !== 'direct' && <GroupCallButton circle={circle.id} title={circle.name} kind={circle.kind} photo={circle.photo} />}
        {!!circle.disappearSeconds && <button type="button" className="hidden sm:inline-flex shrink-0 items-center gap-1 text-caption px-2 py-0.5 rounded-full bg-green-soft text-green" title={t.priv.timerBadge.replace('{when}', timerWord(circle.disappearSeconds, t))} onClick={() => setOptions(true)}><Icon name="clock" className="w-3.5 h-3.5" />{timerWord(circle.disappearSeconds, t)}</button>}
        {circle.kind === 'circle' && sealedTotal > 0 && <span className="hidden sm:inline-flex shrink-0 text-caption px-2 py-0.5 rounded-full bg-gold/20 text-gold-dark" title={t.sealedCount.replace('{n}', String(sealedTotal))}><span className="inline-flex items-center gap-1"><Icon name="envelope" className="w-3.5 h-3.5" />{sealedTotal}</span></span>}
        {circle.kind === 'circle' && !!circle.agentActive && <span className="hidden sm:inline-flex shrink-0 text-caption px-2 py-0.5 rounded-full bg-gold/20 text-gold-dark" title={t.agentModeHelp}><span className="inline-flex items-center gap-1"><Icon name="sparkle" className="w-3.5 h-3.5" />{t.agentOn}</span></span>}
        <button ref={moreBtn} className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center transition-colors duration-[var(--dur-instant)] ${headMenu ? 'bg-[rgb(194_189_184/0.25)] text-ink' : 'text-muted hover:bg-[rgb(194_189_184/0.2)] hover:text-ink'}`}
          aria-label={t.priv.chatOptions} title={t.priv.chatOptions} aria-haspopup="menu" aria-expanded={headMenu}
          onClick={() => setHeadMenu(v => !v)}><Icon name="more" className="w-5 h-5" /></button>
      </div>
      {headMenu && moreBtn.current && (
        // WhatsApp Web's ⋮ menu for a chat. Each setting opens the chat-options sheet at its own part.
        <Menu at={moreBtn.current} align="end" label={t.priv.chatOptions} onClose={() => setHeadMenu(false)} items={[
          ...(tabs.length > 1 || other ? [{ icon: 'info' as const, label: other ? t.contactInfo : t.groupInfo, onSelect: () => (!docked && other ? setProfile(true) : goTab('settings')) }] : []),
          ...(!docked ? [{ icon: 'search' as const, label: t.search, onSelect: () => setPanel('search') }] : []),
          { icon: 'check' as const, label: t.selectMessages, onSelect: () => window.dispatchEvent(new CustomEvent('thikra:select', { detail: circle.id })) },
          { icon: 'star' as const, label: t.starredAll, onSelect: () => setPanel('starred') },
          { icon: 'image' as const, label: t.mediaTitle, onSelect: () => setPanel('media') },
          ...((circle.encrypted || circle.kind === 'circle') ? [{ icon: (circle.encrypted ? 'lock' : 'heart') as 'lock' | 'heart', label: circle.encrypted ? t.e2ee.private : t.infoKindCircle, onSelect: () => setSecurity(true) }] : []),
          'sep' as const,
          { icon: 'bell' as const, label: t.infoNotifications, onSelect: () => setOptions('notify') },
          { icon: 'clock' as const, label: t.priv.disappearing, onSelect: () => setOptions('disappear') },
          { icon: 'image' as const, label: t.chatWallpaper, onSelect: () => setOptions('wallpaper') },
          { icon: 'lock' as const, label: circle.locked ? t.unlockChatShort : t.lockChatShort, onSelect: () => (circle.locked ? setLockedFlag(false) : lock.unlocked ? setLockedFlag(true) : setPinToLock(true)) },
          { icon: 'arrow-out' as const, label: t.exp.menu, onSelect: () => { void exportChat(); } },
          'sep' as const,
          { icon: 'x' as const, label: t.closeChat, onSelect: onBack },
          { icon: 'alert' as const, label: t.priv.reportHead, onSelect: () => setOptions('report') },
          ...(other ? [{ icon: 'ban' as const, label: blocked ? t.unblock : t.block, danger: !blocked, onSelect: () => setOptions('block') }] : []),
          { icon: 'trash' as const, label: t.clearChat, danger: true, onSelect: () => setOptions('clear') },
          ...(other ? [{ icon: 'trash' as const, label: t.deleteChatOk, danger: true, onSelect: async () => {
            if (!(await askConfirm(`${t.deleteChatHead.replace('{name}', circle.name)} ${t.deleteChatBody}`, { confirmLabel: t.deleteChatOk, danger: true }))) return;
            api(`/circles/${circle.id}/delete-chat`, { body: {} }).then(onBack, () => void tellUser(t.errors.generic));
          } }] : []),
        ]} />
      )}
      {security && <ChatSecuritySheet circle={circle} me={me} onClose={() => setSecurity(false)} />}
      {profile && other && (
        <Dialog onClose={() => setProfile(false)} label={circle.name}>
          <div className="flex flex-col items-center text-center pt-2" data-profile-card>
            <PersonAvatar id={other.id} name={circle.name} avatarAt={other.avatarAt} className="w-24 h-24 text-4xl" />
            <h2 className="mt-3 text-title font-bold !text-ink break-words"><bdi>{circle.name}</bdi></h2>
            {!blocked && <p className="mt-1 text-body"><PresenceLine userId={other.id} /></p>}
            {other.about && (
              <div className="mt-4 w-full rounded-2xl bg-paper border border-line px-4 py-3 text-start">
                <span className="block text-preview text-muted">{t.about.label}</span>
                <p className="mt-0.5 text-ink break-words" dir="auto" data-about>{other.about}</p>
              </div>
            )}
          </div>
          <button className="btn btn-ghost w-full mt-4" onClick={() => setProfile(false)}>{t.closePanel}</button>
        </Dialog>
      )}
      {pinToLock && <PinGate onClose={() => setPinToLock(false)} onDone={() => { setPinToLock(false); setLockedFlag(true); }} />}
      {options && <ChatOptions circle={circle} meId={me.id} reload={loadCircle} onClose={() => setOptions(false)} blocked={blocked} onBlock={other ? toggleBlock : undefined} focus={typeof options === 'string' ? options : undefined} />}
      {blocked && <p role="status" className="text-preview text-gold-dark bg-gold/15 rounded-lg p-2 mb-2">{t.blockedNote}</p>}
      {/* On a phone the three places take turns on the one screen. In the desktop layout the conversation never
          leaves: the chat's details and its archive open as a pane BESIDE it, the way a desktop messenger does,
          so you can read the conversation while you look at who is in it. */}
      {!docked && tabs.length > 1 && <div className="chat-tabs flex gap-1 mb-3 border-b border-line">
        {tabs.map(k => (
          <button key={k} onClick={() => goTab(k)}
            className={`px-4 py-2.5 -mb-px border-b-2 transition-colors duration-[var(--dur-instant)] ${tab === k ? 'border-green text-green font-bold' : 'border-transparent text-muted hover:text-ink'}`}>
            {t[k]}
          </button>
        ))}
      </div>}
      {tab === 'chat' && circle.kind === 'circle' && <TodayBanner circleId={circle.id} onOpen={() => goTab('archive')} />}
      <div className={`flex-1 min-h-0 ${docked ? 'flex' : ''}`}>
        {(!docked ? tab === 'chat' : true) && (
          // The archive is a whole page: in the desktop layout it takes the chat's place (kept mounted, so back is instant).
          <div className={docked ? `flex-1 min-w-0 flex flex-col ${tab === 'archive' ? 'hidden' : ''}` : 'h-full'}>
            <Chat docked={docked} sideSlot={side} circle={circle} me={me} panel={panel} setPanel={setPanel} onOpenArchive={() => goTab('archive')} onOpenMemory={openMemory} onLeave={onLeft} blocked={blocked} onUnblock={toggleBlock} />
          </div>
        )}
        {/* Search, starred, media and message info open here, beside the chat, which narrows as WhatsApp's does. */}
        {docked && <div ref={setSide} className="contents" />}
        {!docked && tab === 'archive' && <Archive circle={circle} focus={focusMemory} onFocused={() => setFocusMemory(0)} />}
        {!docked && tab === 'settings' && <Settings circle={circle} me={me} reload={loadCircle} onLeft={onLeft} openArchive={() => goTab('archive')} onOption={other ? setOptions : undefined} blocked={blocked} onBlock={other ? toggleBlock : undefined} />}
        {docked && tab !== 'chat' && (
          <aside aria-label={tab === 'settings' ? (circle.kind === 'direct' ? t.contactInfo : t.groupInfo) : t[tab]} className={`${tab === 'archive' ? 'flex-1 min-w-0' : 'w-[380px] xl:w-[400px] shrink-0 border-s border-line'} flex flex-col min-h-0 bg-paper animate-slide-in [--slide-from:-0.75rem]`}>
            <div className="h-[60px] shrink-0 px-4 flex items-center gap-3 bg-[var(--color-rail)] border-b border-line">
              <button onClick={() => goTab('chat')} aria-label={t.closePanel} title={t.closePanel}
                className="w-9 h-9 shrink-0 rounded-full text-muted hover:bg-green-soft hover:text-green flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
                <Icon name={tab === 'archive' ? 'arrow-start' : 'x'} className="w-5 h-5" />
              </button>
              <b className="min-w-0 flex-1 truncate text-ink">{tab === 'settings' ? (circle.kind === 'direct' ? t.contactInfo : t.groupInfo) : t[tab]}</b>
            </div>
            <div className={`flex-1 min-h-0 overflow-y-auto ${tab === 'settings' ? 'info-flat' : tab === 'archive' ? '' : 'px-8 py-6'}`}>
              {tab === 'archive' ? <div className="mx-auto w-full max-w-[1440px] h-full"><Archive circle={circle} focus={tab === 'archive' ? focusMemory : 0} onFocused={() => setFocusMemory(0)} /></div> : <Settings narrow circle={circle} me={me} reload={loadCircle} onLeft={onLeft} openArchive={() => goTab('archive')} onOption={other ? setOptions : undefined} blocked={blocked} onBlock={other ? toggleBlock : undefined} />}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

type TodayItem = { type: 'memory'; id: number; title: string; years: number } | { type: 'birthday'; id: number; name: string; age: number };
/** An announcement at the top of a family chat, only on a day that has something (a birthday, an event from earlier years). Dismissed for the day; no empty strip otherwise. */
function TodayBanner({ circleId, onOpen }: { circleId: number; onOpen: () => void }) {
  const { t } = useI18n();
  const [data, setData] = useState<{ day: string; items: TodayItem[] } | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => { api<{ day: string; items: TodayItem[] }>(`/circles/${circleId}/today`).then(d => {
    setData(d);
    try { setHidden(localStorage.getItem(`today:${circleId}`) === d.day); } catch { /* private mode */ }
  }).catch(() => {}); }, [circleId]);
  if (!data || hidden || data.items.length === 0) return null;
  const it = data.items[0], more = data.items.length - 1;
  const text = it.type === 'birthday' ? t.todayBirthday.replace('{name}', it.name).replace('{age}', String(it.age))
    : t.todayMemory.replace('{n}', String(it.years)).replace('{title}', shownTitle(it.title, t.archMediaTitle));
  return (
    <div role="status" className="mb-2 flex items-center gap-2 rounded-xl border border-gold/40 bg-gold/10 px-3 py-2 text-body">
      <Icon name={it.type === 'birthday' ? 'cake' : 'memory'} className="w-4 h-4 text-gold-dark shrink-0" />
      <button className="flex-1 min-w-0 text-start" onClick={it.type === 'memory' ? onOpen : undefined}><span className="line-clamp-2">{text}{more > 0 ? ` (+${more})` : ''}</span></button>
      <button aria-label={t.close} className="text-muted px-1" onClick={() => { setHidden(true); try { localStorage.setItem(`today:${circleId}`, data.day); } catch { /* ignore */ } }}>×</button>
    </div>
  );
}

// Each member has their own colour for their NAME only (messages stay white), like WhatsApp. All reach 4.5:1 on white.
const nameColour = personColour;


// ---- people: the family record ----------------------------------------------------------------

/** The non-empty bits of a line joined by " · " (or ", "), as nodes so that typed words can sit in <bdi>. */
const joined = (bits: React.ReactNode[], sep: string) => bits.filter(Boolean).map((b, i) => <Fragment key={i}>{i > 0 && sep}{b}</Fragment>);
const dotted = (bits: React.ReactNode[]) => joined(bits, ' · ');
const commas = (bits: React.ReactNode[]) => joined(bits, ', ');

interface Person { id: number; name: string; userId: number | null; relation: string | null; birthDate: string | null; deathDate: string | null; parents?: number[]; spouses?: number[]; memories?: number }

/** The family record: people outlive accounts (the living and the departed). Managers edit; everyone reads. */
function PeoplePanel({ circle, manager }: { circle: CircleDetail; manager: boolean }) {
  const { t } = useI18n();
  const [people, setPeople] = useState<Person[]>([]);
  const [editing, setEditing] = useState<Person | 'new' | null>(null);
  const blank = { name: '', relation: '', birthDate: '', deathDate: '', parents: [] as number[], spouses: [] as number[] };
  const [f, setF] = useState(blank);
  const [error, setError] = useState('');
  // After saving someone whose name appears in memories not linked to them: offer to link them (event-memory phase 2).
  const [suggestFor, setSuggestFor] = useState<number | null>(null);
  const load = () => api<Person[]>(`/circles/${circle.id}/persons`).then(setPeople).catch(() => {});
  useEffect(() => { load(); }, [circle.id]);
  const open = (p: Person | 'new') => { setEditing(p); setError(''); setSuggestFor(null); setF(p === 'new' ? blank : { name: p.name, relation: p.relation ?? '', birthDate: p.birthDate ?? '', deathDate: p.deathDate ?? '', parents: p.parents ?? [], spouses: p.spouses ?? [] }); };
  async function save(e: React.FormEvent) {
    e.preventDefault(); setError('');
    const body = { name: f.name, relation: f.relation, birthDate: f.birthDate || null, deathDate: f.deathDate || null, parents: f.parents, spouses: f.spouses };
    try {
      const r = editing === 'new' ? await api<{ id: number; suggestions?: number }>(`/circles/${circle.id}/persons`, { body })
        : editing ? { id: editing.id, ...(await api<{ suggestions?: number }>(`/persons/${editing.id}`, { method: 'PATCH', body })) } : null;
      setEditing(null); load();
      if (r?.suggestions) setSuggestFor(r.id);
    } catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }
  const nameOf = (id: number) => people.find(p => p.id === id)?.name ?? '';
  const years = (p: Person) => [p.birthDate?.slice(0, 4), p.deathDate?.slice(0, 4)].filter(Boolean).join(' – ');
  return (
    <section className="card p-4 space-y-2">
      <h3 className="font-bold">{t.peopleTitle}</h3>
      <p className="text-preview text-muted">{t.peopleNote}</p>
      <ul className="divide-y divide-line">
        {people.map(p => (
          <li key={p.id} className="py-2 flex items-center gap-2">
            <span className="flex-1 min-w-0">
              <b className="truncate">{p.name}</b>{p.deathDate && <span className="text-preview text-muted"> · {t.personDeceased}</span>}
              {/* What a person typed (a relation, a name) is isolated with <bdi>: an Arabic word beside English labels, or the reverse, would swap places with the numbers and dots. */}
              <span className="block text-preview text-muted">{dotted([p.relation ? <bdi>{p.relation}</bdi> : '', years(p), p.userId ? t.linkedAccount : '', p.memories ? countText(p.memories, t.mem.memoriesN) : ''])}</span>
              {(!!p.parents?.length || !!p.spouses?.length) && <span className="block text-caption text-muted">
                {dotted([p.parents?.length ? <>{t.mem.parents}: {commas(p.parents.map(id => <bdi>{nameOf(id)}</bdi>))}</> : '', p.spouses?.length ? <>{t.mem.spouse}: {commas(p.spouses.map(id => <bdi>{nameOf(id)}</bdi>))}</> : ''])}</span>}
            </span>
            {manager && <button type="button" aria-label={`${t.editPerson}: ${p.name}`} title={t.editPerson} onClick={() => open(p)}
              className="w-9 h-9 shrink-0 rounded-full text-muted hover:text-ink hover:bg-[var(--color-selected)] flex items-center justify-center"><Icon name="pen" className="w-4 h-4" /></button>}
          </li>
        ))}
      </ul>
      {manager && suggestFor !== null && <MemorySuggestions personId={suggestFor} onDone={() => { setSuggestFor(null); load(); }} />}
      {manager && editing === null && <button className="btn btn-ghost w-full" onClick={() => open('new')}><Icon name="plus" className="w-4 h-4" />{t.addPerson}</button>}
      {editing !== null && (
        <form onSubmit={save} className="space-y-2 border-t border-line pt-2">
          <input className="field" required maxLength={60} placeholder={t.personName} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />
          <input className="field" maxLength={40} placeholder={t.personRelation} value={f.relation} onChange={e => setF({ ...f, relation: e.target.value })} />
          <label className="block text-preview text-muted">{t.personBirth}<input className="field mt-1" type="date" dir="ltr" value={f.birthDate} onChange={e => setF({ ...f, birthDate: e.target.value })} /></label>
          <label className="block text-preview text-muted">{t.personDeath}<input className="field mt-1" type="date" dir="ltr" value={f.deathDate} onChange={e => setF({ ...f, deathDate: e.target.value })} /></label>
          <FamilyLinksFields self={editing === 'new' ? null : editing.id} people={people} parents={f.parents} spouses={f.spouses} onChange={v => setF({ ...f, ...v })} />
          {error && <p role="alert" className="text-body text-danger">{error}</p>}
          <div className="flex gap-2"><button className="btn flex-1">{t.savePerson}</button><button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>{t.cancel}</button></div>
        </form>
      )}
    </section>
  );
}

/** "online" or "last seen today at 4:30 PM" under a person's name. Nothing at all when they hide it (or we may not see it). */
function PresenceLine({ userId }: { userId: number }) {
  const { t, lang } = useI18n();
  const p = usePresence([userId]).get(userId);
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick(n => n + 1), 60_000); return () => clearInterval(i); }, []);   // "today" becomes "yesterday" at midnight
  if (!p) return null;
  if (p.online) return <span className="text-green truncate inline-flex items-center gap-1"><span aria-hidden className="w-1.5 h-1.5 rounded-full bg-green" />{t.online}</span>;
  return p.lastSeen ? <span className="text-muted truncate">{lastSeenText(p.lastSeen, new Date(), lang, t)}</span> : null;
}

/** A receipt time: just the clock for today, the date and the clock otherwise. */
function infoTime(at: string, lang: string) {
  const d = toDate(at), now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return new Intl.DateTimeFormat(intlLocale(lang), sameDay ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

// ---- chat ------------------------------------------------------------------

/** A preview picture made on the device, as a data URL small enough to travel inside the encrypted message (a bigger one is left out: the receiver shows a plain frame). */
async function thumbUrl(b: Blob | null): Promise<string | undefined> {
  if (!b || b.size > 24_000) return undefined;
  const bytes = new Uint8Array(await b.arrayBuffer());
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${b.type || 'image/jpeg'};base64,${btoa(bin)}`;
}

/** How many messages a chat loads at a time (the same number the server pages by). */
const HUNT_PAGES = 8;   // how many older pages a jump may pull in before it gives up (see the jump effect)
const MANY_TIMES = 5;    // hops after which a forward is a chain message (the server uses the same number)
const CHAIN_CHARS = 280; // how much of a chain message is shown before "show the whole message"

/** The notices the device wrote (keys changed...) slotted into the thread by time; each stands in as a system line with a negative id. */
function withNotices(list: Message[], notices: Array<{ at: number }>): Message[] {
  if (!notices.length) return list;
  const out = [...list];
  notices.forEach((n, i) => {
    const line = { id: -1e9 - i, kind: 'system', body: '', createdAt: new Date(n.at).toISOString().replace('T', ' ').slice(0, 19), userId: null, author: null, transcript: null, hasAudio: 0, archiveStatus: 'none', score: null, category: null, reason: null, deleted: 0, deletedBy: null } as Message;
    const at = out.findIndex(m => m.id > -1e9 && !m.pending && toDate(m.createdAt).getTime() > n.at);
    if (at < 0) out.push(line); else out.splice(at, 0, line);
  });
  return out;
}
function Chat({ circle, me, panel, setPanel, onOpenArchive, onOpenMemory, onLeave, blocked = false, onUnblock, docked, sideSlot }: { circle: CircleDetail; me: Me; panel: Panel; setPanel: React.Dispatch<React.SetStateAction<Panel>>; onOpenArchive: () => void; onLeave: () => void;
  /** A gallery photo kept with a memory opens that memory in the archive. */ onOpenMemory?: (entryId: number) => void;
  /** A one-to-one chat with someone you blocked: as in WhatsApp, no message box, only a way to unblock. */ blocked?: boolean; onUnblock?: () => void;
  /** In the desktop layout the header and the composer are bars of their own on the panel surface. */ docked?: boolean;
  /** Where the panels at the end of the chat go in the desktop layout. */ sideSlot?: HTMLElement | null }) {
  // A message request from someone you do not know: read it, then accept, decline, block or report. Until then nothing is sent back.
  const [requestOpen, setRequestOpen] = useState(!!circle.request);
  useEffect(() => setRequestOpen(!!circle.request), [circle.id, circle.request]);
  const { t, lang } = useI18n();
  const agentReason = useAgentReason();
  // A server cannot talk this device out of a chat it knows is encrypted, unless encryption has been switched off for everyone (encryptionOff).
  const enc = !!circle.encrypted || (isKnownEncrypted(circle.id) && !encryptionOff());
  const { e2ee } = useE2ee();
  const encReady = !enc || !!e2ee;
  const [encState, setEncState] = useState<'ok' | 'stuck' | 'waiting' | 'not_member'>('ok');
  const [encWhy, setEncWhy] = useState<string | null>(null);
  const [encBusy, setEncBusy] = useState(false);
  /** Rows from the server -> messages to draw. In an encrypted chat they are decrypted here (and control messages applied); in any other chat they pass through untouched. */
  /** The newest message the server sent, shown or not: an old encrypted message that is hidden still counts as read once the chat is open. */
  const serverTop = useRef(0);
  const dec = useCallback(async (rows: Message[]): Promise<Message[]> => {
    serverTop.current = Math.max(serverTop.current, ...rows.map(r => r.seq ?? 0));
    if (enc && e2ee) return e2ee.decryptRows(circle.id, rows as any);
    if (!rows.some(r => (r as any).encKind || (r.replyTo && !r.replyTo.deleted && !r.replyTo.text))) return rows;
    // Encryption switched off: what was sent while this chat was encrypted is read from what this browser kept.
    const kept = keptReader();
    // Old encrypted messages this browser never had are not shown at all.
    if (kept) return hideLocked((await kept.decryptRows(circle.id, rows as any, { offline: true })).map(m => (m.encrypted && m.poll ? { ...m, poll: { ...m.poll, closed: true } } : m)));   // an old encrypted poll can no longer take votes
    return hideLocked(rows.filter(r => !['ctl', 'edit'].includes((r as any).encKind)).map(r => ((r as any).encKind ? { ...r, undecryptable: true } : r)));
  }, [enc, e2ee, circle.id]);
  /** What an encryption mistake says to the person. */
  const encFail = useCallback((err: unknown) => {
    const code = err instanceof E2eeError || err instanceof NetError ? err.code : 'generic';
    if (code === 'keys_mismatch') return t.e2ee.keysMismatch;
    if (code === 'untrusted_commit' || code === 'bad_commit') return t.e2ee.stuck;
    if (code === 'not_member') return t.e2ee.notMember;
    if (code === 'peer_gone') return t.e2ee.goneNote;
    if (code === 'device_unconfirmed') return t.e2ee.unconfirmedSend;
    if (code === 'device_gone') return t.e2ee.notReady;
    if (code === 'not_ready' || code === 'no_key_packages' || code === 'send_failed') return t.e2ee.notReady;
    if (code === 'invalid_attachment') return t.errors.invalid_attachment ?? t.errors.generic;
    return t.errors[code] ?? t.errors.generic;
  }, [t]);
  useEffect(() => {
    if (!enc || !e2ee) return;
    let live = true;
    const look = () => e2ee.status(circle.id).then(s => { if (live) setEncState(s); }).catch(() => {}); e2ee.stuckReason(circle.id).then(w => { if (live) setEncWhy(w); }).catch(() => {});
    look();
    const off = onChatChange(c => { if (c === circle.id || c === null) look(); });
    return () => { live = false; off(); };
  }, [enc, e2ee, circle.id]);
  const notices = useNotices(circle.id, enc);
  const [safety, setSafety] = useState(false);
  // The last page seen of a chat is kept for this tab (in memory, never in storage) so opening it paints at once, as WhatsApp.
  const [msgs, setMsgs] = useState<Message[]>(() => pageCache.get(circle.id) ?? []);
  const msgsRef = useRef(msgs);
  msgsRef.current = msgs;
  // False until the first page has arrived: an empty list before that means "loading",
  // not "this chat has no messages", and must not say so.
  const [loaded, setLoaded] = useState(() => pageCache.has(circle.id));
  // A chat whose messages could not be fetched is not an empty chat: saying "write the first one" there invites
  // someone to write into what looks like a blank history (T43 on the phones).
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => { if (!enc || loaded) pageCache.set(circle.id, msgs.filter(m => !m.pending)); }, [enc, loaded, circle.id, msgs]);
  // Drafts (M-13): what you were typing survives leaving the chat and closing the app. Per circle, on this device.
  const draftKey = `thikra_draft_${circle.id}`;
  const [text, setText] = useState(() => { try { return localStorage.getItem(draftKey) ?? ''; } catch { return ''; } });
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const [onceVoice, setOnceVoice] = useState(false);                   // the next voice note is view once
  const [open, setOpen] = useState<number | null>(null);
  const [del, setDel] = useState<Message | null>(null);
  // Where the message menu and the reaction pill open: at the ⌄ that was clicked, or at the mouse for a right-click.
  const [delAt, setDelAt] = useState<Anchor | null>(null);
  const [reactAt, setReactAt] = useState<Anchor | null>(null);
  const [delAsk, setDelAsk] = useState(false);
  const [reminding, setReminding] = useState<Message | null>(null);   // the "Remind me" sheet, for this message
  const reminders = useReminders(me.id);
  const remindedHere = useMemo(() => new Map(reminders.filter(r => r.circleId === circle.id).map(r => [r.messageId, r])), [reminders, circle.id]);
  const [reacting, setReacting] = useState<Message | null>(null);
  // A machine transcript is a tool, not part of the message: shown only when asked for.
  const [transcribed, setTranscribed] = useState<Set<number>>(new Set());
  // Blocking is meant to work both ways: they cannot write to you, and in a group you share you do not have to read
  // them either. Their messages are folded away for you alone — nobody is told, and one tap opens any of them, because
  // hiding a message outright would leave replies to it hanging in the air.
  const [blockedIds, setBlockedIds] = useState<Set<number>>(new Set());
  const [shownBlocked, setShownBlocked] = useState<Set<number>>(new Set());
  // A chain message — passed along five times or more — is folded to its first lines. These things are long by
  // design; the family sees what it is and decides, instead of the whole thing taking over the screen.
  const [openChains, setOpenChains] = useState<Set<number>>(new Set());
  // MSG-02 "select multiple": chosen from a message's own menu, then the bar at the top does one thing to all of
  // them. `null` means the mode is off — an empty Set would hide every message's controls for nothing.
  const [chosen, setChosen] = useState<Set<number> | null>(null);
  // The header's ⋮ → Select messages: select mode with nothing ticked yet.
  useEffect(() => { const on = (e: Event) => { if ((e as CustomEvent).detail === circle.id) setChosen(new Set()); }; window.addEventListener('thikra:select', on); return () => window.removeEventListener('thikra:select', on); }, [circle.id]);
  const inPick = chosen !== null;
  useEffect(() => {
    const load = () => api<Array<{ id: number }>>('/me/blocks').then(l => setBlockedIds(new Set(l.map(x => x.id)))).catch(() => { /* the chat reads fine without it */ });
    load();
    window.addEventListener('thikra:blocks', load);
    return () => window.removeEventListener('thikra:blocks', load);
  }, []);
  const [marks, setMarks] = useState(circle.members);                 // each member's delivered/read "up to here"
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  useEffect(() => {
    try { if (text && !editing && !enc) localStorage.setItem(draftKey, text); else localStorage.removeItem(draftKey); } catch { /* storage unavailable: no draft, everything else works */ }
  }, [text, editing, draftKey]);
  const typersOf = useTyping(me.id);                                  // who is typing or recording, shared with the chat list
  const marksRef = useRef(circle.members);
  useEffect(() => { marksRef.current = marks; }, [marks]);
  const [starredIds, setStarredIds] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Message[]>([]);
  const [fwd, setFwd] = useState<Message | null>(null);
  const [reporting, setReporting] = useState<Message | null>(null);
  const [reported, setReported] = useState(false);
  const [pins, setPins] = useState<Message[]>([]);
  const [pinHours, setPinHours] = useState(168);   // WhatsApp's default pin length: 7 days
  const [pinIdx, setPinIdx] = useState(0);
  const [pinning, setPinning] = useState<Message | null>(null);
  const [polling, setPolling] = useState(false);                      // the "new poll" sheet
  const box2 = useRef<HTMLTextAreaElement>(null);                     // the message box (for the caret, when a name is picked)
  const [caret, setCaret] = useState(0);
  const [selEnd, setSelEnd] = useState(0);                            // with caret: the selected stretch, which the formatting bar acts on
  const names = useMemo(() => new Map(circle.members.map(x => [x.id, x.name])), [circle.members]);
  const memberById = useMemo(() => new Map(marks.map(x => [x.id, x])), [marks]);
  const { start: startCall, busy: inCall } = useCalls();
  const { start: startGroupCall, busy: inGroupCall } = useGroupCalls();
  // Everyone ever heard in this chat, members first: a notice about someone who has since left still says who it was.
  const seenNames = useRef(new Map<number, string>());   // every member this screen has shown, kept after they leave
  const everyName = useMemo(() => {
    for (const [id, n] of names) seenNames.current.set(id, n);
    const m = new Map<number, string>(seenNames.current);
    for (const x of msgs) if (x.userId && x.author && !names.has(x.userId)) m.set(x.userId, x.author);
    // "A removed B" / "B left" carry the person's id, so a note about them names them even if they never wrote a word
    for (const x of msgs) if (x.kind === 'system' && x.body.startsWith('sys:')) {
      try { const { a } = JSON.parse(x.body.slice(4)) as { a?: { uid?: number; who?: string; name?: string } }; const who = a?.who ?? a?.name; if (a?.uid && who && !m.has(a.uid)) m.set(a.uid, who); } catch { /* an older notice */ }
    }
    return m;
  }, [msgs, names]);
  const fail = useCallback((code: string) => setError(t.errors[code] ?? t.errors.generic), [t]);
  const openPerson = useCallback((uid: number) => { if (uid !== me.id) openDirect({ userId: uid }).then(r => { location.hash = `/circle/${r.id}`; }).catch(() => {}); }, [me.id]);
  const [info, setInfo] = useState<MessageInfo | null>(null);         // "Info" on one of my messages: who read it, who received it
  const [infoMsg, setInfoMsg] = useState<Message | null>(null);       // the message itself, shown at the top of the info panel
  const infoFor = useRef(0);                                          // the message whose info was asked for last: a slow answer for an earlier one is dropped
  const openInfo = useCallback((m: Message) => {
    infoFor.current = m.id;
    api<MessageInfo>(`/messages/${m.id}/info`).then(r => { if (infoFor.current === m.id) { setInfo(r); setInfoMsg(m); } }).catch(() => {});
  }, []);
  // Only a real change replaces the bar (and goes back to the first pin): the fallback poll below asks again and again.
  const loadPins = useCallback(() => api<Message[]>(`/circles/${circle.id}/pins`).then(dec).then(p => {
    setPins(prev => { if (prev.length === p.length && prev.every((x, i) => x.id === p[i].id)) return prev; setPinIdx(0); return p; });
  }).catch(() => {}), [circle.id, dec]);
  useEffect(() => { loadPins(); }, [loadPins]);
  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [light, setLight] = useState<number | null>(null);           // the attachment open in the photo viewer
  const [toastText, setToastText] = useState('');                        // a short confirmation ("Copied") that fades by itself
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const toast = (text: string) => { setToastText(text); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToastText(''), 1600); };
  const [picked, setPicked] = useState<File[] | null>(null);          // files chosen, shown in the sheet before sending
  const [attachMenu, setAttachMenu] = useState(false);
  const [sharing, setSharing] = useState<null | 'panel' | 'contact' | 'location'>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const attachBtn = useRef<HTMLButtonElement>(null);
  // The attach menu and the stickers panel close when you click anywhere outside the message box (as any popover does).
  useEffect(() => {
    if (!attachMenu && sharing !== 'panel') return;
    const away = (e: MouseEvent) => { if (!composerRef.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[role="menu"]')) { setAttachMenu(false); setSharing(sh => (sh === 'panel' ? null : sh)); } };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [attachMenu, sharing]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [fwdTargets, setFwdTargets] = useState<CircleSummary[]>([]);
  const [fwdHidden, setFwdHidden] = useState(0);   // chats that cannot take this message (encrypted vs readable), said in one line
  const [fwdQ, setFwdQ] = useState('');
  const loadFwdTargets = () => {
    setFwdQ('');
    api<CircleSummary[]>('/circles').then(l => {
      const open = l.filter(c => !c.locked && !c.request && c.id !== circle.id);
      const ok = open.filter(c => (enc ? !!c.encrypted : !c.encrypted));
      setFwdTargets(ok); setFwdHidden(open.length - ok.length);
    }).catch(() => { setFwdTargets([]); setFwdHidden(0); });
  };
  const [fwdPick, setFwdPick] = useState<number[]>([]);
  const lastTypingSent = useRef(0);
  const reportedRead = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  // Disappearing messages leave the screen at their time, even offline: this clock moves every 10 seconds while any message has a time.
  const [clock, setClock] = useState(Date.now);
  const hasTimed = msgs.some(m => m.expiresAt && !m.expired);
  useEffect(() => { if (!hasTimed) return; const h = setInterval(() => setClock(Date.now()), 10_000); return () => clearInterval(h); }, [hasTimed]);
  const wall = useRef<HTMLDivElement>(null);                    // the scrolling list of messages
  const anchor = useRef<{ top: number; height: number } | null>(null);   // where the list was just before an older page is added (to keep the reading position)
  const [older, setOlderState] = useState<'idle' | 'loading' | 'end'>('idle');
  const olderRef = useRef<'idle' | 'loading' | 'end'>('idle');  // read inside handlers without waiting for a render
  const setOlder = useCallback((v: 'idle' | 'loading' | 'end') => { olderRef.current = v; setOlderState(v); }, []);
  const content = useRef<HTMLDivElement>(null);                 // the thread inside the wall (watched for growth)
  const [atBottom, setAtBottom] = useState(true);               // shows the "jump to latest" button when false
  // Scroll the container itself rather than a sentinel element: scrollIntoView stops at the
  // sentinel's box, which left the newest message tucked under the composer.
  const toBottom = (smooth = true) => { const el = wall.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); };
  const lastSeq = useRef(0);
  const lastRev = useRef(0);
  // Text messages the server has not confirmed yet wait in the outbox (saved on this device) and are sent by the app's one sender,
  // from whatever screen the person is on. This screen only DRAWS what waits for this chat: the bubbles are read from the outbox on
  // every change, never kept as a copy here, so a bubble cannot outlive its message.
  const { box, sender, uploader, media } = useMemo(() => startSending(me.id), [me.id]);
  const [boxTurn, turnBox] = useState(0);
  const waiting = useMemo<Message[]>(() => box.list(circle.id).map((i: OutboxItem) => ({
    id: i.at - 8e15, cid: i.cid, pending: true, failed: i.failed, userId: me.id, author: me.name, kind: 'text', body: i.body, transcript: null,
    hasAudio: 0, archiveStatus: 'none', score: null, category: null, reason: null, createdAt: new Date(i.at).toISOString(), deleted: 0, deletedBy: null,
    replyTo: i.quote ? { ...i.quote, deleted: false } : null,
  })), [box, circle.id, me.id, me.name, boxTurn]);   // eslint-disable-line react-hooks/exhaustive-deps
  // A message just sent stays on screen as it was drawn (a "ghost") until the real one is here: the outbox lets go of a text
  // as soon as the server confirms it, and a GIF or sticker has no outbox at all, so without this the bubble vanished and
  // came back a moment later. The real message then takes the ghost's place without moving or animating again.
  type Ghost = { m: Message; after: number; match: (x: Message) => boolean; preview?: string; until: number };
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const quietIds = useRef(new Set<number>());           // real messages that replaced a ghost: no slide-in
  const landed = useRef(new Map<number, number>());     // ghost id -> the real message that replaced it
  const riseFrom = useRef(new Map<number, { at: number; into: number }>());   // real message -> when its bubble began to rise, and how far in it was when it took over
  const gifPreview = useRef(new Map<number, string>()); // real GIF message -> the preview already shown, under the full GIF while it loads
  const newestId = () => msgsRef.current.reduce((a, x) => (x.id > a ? x.id : a), 0);
  const addGhost = (g: Omit<Ghost, 'after' | 'until'>) => setGhosts(p => [...p, { ...g, after: newestId(), until: Date.now() + 20_000 }]);
  useEffect(() => {
    if (!ghosts.length) return;
    const t = setTimeout(() => setGhosts(p => {
      const keep = p.filter(g => !landed.current.has(g.m.id) && g.until > Date.now());
      for (const g of p) if (!keep.includes(g) && g.m.cid) queuedAfter.current.delete(g.m.cid);
      return keep;
    }), 1500);
    return () => clearTimeout(t);
  }, [ghosts, msgs]);
  const queuedAfter = useRef(new Map<string, number>());   // outbox id -> the newest message on screen when it was written
  const waitingRef = useRef<Message[]>([]);
  waitingRef.current = waiting;
  const uploads = uploader.list(circle.id);            // photos, files and voice notes on their way (read on every redraw, like `waiting`)
  const oldestLoaded = useRef(0);                     // the seq this screen's window of history starts at (0 = the whole chat is loaded)
  const nearBottom = useRef(true);                    // is the person looking at the newest messages (then new ones keep the view down)
  // How far this person had read when they opened this chat: fixed for as long as the chat is on screen (see UnreadLine).
  const openedRead = useRef<{ id: number; seq: number }>({ id: 0, seq: 0 });
  if (openedRead.current.id !== circle.id) openedRead.current = { id: circle.id, seq: (circle.members.find(x => x.id === me.id)?.readSeq as number | null) ?? 0 };
  const unreadFrom = openedRead.current.seq;
  const jumpedUnread = useRef(0);                     // the chat whose unread line has already been jumped to
  // After you send something the view follows it down for a while, even while the upload bubble is swapped for the real
  // message and its photo loads (both briefly move the scroll position). Any scroll of your own (wheel, touch, keys) ends it.
  const followUntil = useRef(0);
  const follow = () => { nearBottom.current = true; followUntil.current = Date.now() + 20_000; };
  const manager = circle.role === 'owner' || circle.role === 'admin';

  // Merge messages into the screen by seq: a message we already show is replaced by its newer revision and new ones slot in order.
  // A change to a message older than what is loaded is left out (web/src/history.ts says why).
  const merge = useCallback((incoming: Message[]) => setMsgs(prev => mergeMessages(prev, incoming, oldestLoaded.current)), []);

  /**
   * Opening (`full`): the latest page. Catching up: everything new OR CHANGED since the last sync reply (rev), oldest first,
   * page by page. The watermark moves only on sync replies, never on pushes, so a lost push is repaired by the next sync.
   */
  const refresh = useCallback(async (full = false) => {
    if (full || lastRev.current === 0) {
      // The first page was already asked for alongside the chat itself (prefetchMessages): use that answer once, if it is fresh.
      const held = full ? firstPage.get(circle.id) : undefined;
      if (held) firstPage.delete(circle.id);
      const rows = held && Date.now() - held.at < 10_000
        ? await held.page.catch(() => api<Message[]>(`/circles/${circle.id}/messages?after=0&limit=${PAGE}`))
        : await api<Message[]>(`/circles/${circle.id}/messages?after=0&limit=${PAGE}`);
      const page = await dec(rows);
      const whole = rows.length < PAGE;   // fewer than a page came back: this IS the whole chat
      const first = whole ? 0 : Math.min(...rows.map(m => m.seq ?? Infinity));
      if (full || oldestLoaded.current === 0 || first < oldestLoaded.current) oldestLoaded.current = first;
      if (full) { setOlder(whole ? 'end' : 'idle'); nearBottom.current = true; setMsgs(page); }
      else merge(page);
      lastSeq.current = Math.max(0, ...rows.map(m => m.seq ?? 0));
      lastRev.current = Math.max(0, ...rows.map(m => m.rev ?? 0));
      return;
    }
    for (let guard = 0; guard < 50; guard++) {
      const got = await api<Message[]>(`/circles/${circle.id}/messages?after_rev=${lastRev.current}`);
      if (got.length) {
        merge(await dec(got));
        lastRev.current = Math.max(lastRev.current, ...got.map(m => m.rev ?? 0));
        lastSeq.current = Math.max(lastSeq.current, ...got.map(m => m.seq ?? 0));
      }
      if (got.length < 200) break;
    }
  }, [circle.id, merge, dec]);

  // What the sender did with this chat's messages. One sent over HTTP is not pushed back to this device, so fetch it.
  useEffect(() => {
    const onStorage = () => turnBox(n => n + 1);   // another tab of this person changed the outbox
    window.addEventListener('storage', onStorage);
    const off = sender.subscribe(e => {
      turnBox(n => n + 1);
      if (e.circle !== circle.id) return;
      if (e.type === 'sent') {
        const w = waitingRef.current.find(x => x.cid === e.cid);
        if (w && !landed.current.has(w.id)) {
          const after = queuedAfter.current.get(e.cid!) ?? 0;
          setGhosts(p => [...p, { m: w, after, until: Date.now() + 20_000, match: x => x.kind === 'text' && plainOrLink(x) && x.body === w.body }]);
        }
      }
      if (e.type === 'sent' && e.via === 'http') refresh().catch(() => {});
      if (e.type === 'failed') { const code = box.list(circle.id).find(i => i.cid === e.cid)?.failed ?? 'generic'; setError(t.errors[code] ?? t.errors.generic); }
    });
    // The media outbox (photos, files, voice notes): redraw on every step; when one arrives, fetch the message it became.
    const offUp = uploader.subscribe(e => {
      turnBox(n => n + 1);
      if (e.circle === circle.id && e.type === 'sent') refresh().catch(() => {});
    });
    return () => { off(); offUp(); window.removeEventListener('storage', onStorage); };
  }, [sender, uploader, box, circle.id, refresh, t]);
  useEffect(() => {
    if (!encReady) return;
    refresh(true).then(() => setLoadFailed(false)).catch(() => setLoadFailed(true)).finally(() => setLoaded(true));
    // Live: new messages arrive as pushed frames. Polling stays as the safety net: fast while the socket is down, rare while it is up.
    const off = live.on(f => {
      if (f.t === 'open') { live.join([circle.id]); refresh().catch(() => {}); } // (re)connected: catch up on what was missed
      else if (f.t === 'msg' && f.circle === circle.id) {
        const m = f.m as Message;
        if (m.userId && m.userId !== me.id && document.visibilityState === 'visible') chime();   // the in-app sound, if the person wants it
        // A hole in the sequence means a push was lost: sync now instead of waiting for the safety poll.
        const hole = m.seq !== undefined && lastSeq.current > 0 && m.seq > lastSeq.current + 1;
        lastSeq.current = Math.max(lastSeq.current, m.seq ?? 0);
        if (hole) refresh().catch(() => {});
        dec([m]).then(merge).catch(() => {});
      } else if (f.t === 'pins' && f.circle === circle.id) {
        loadPins();
      } else if (f.t === 'update' && f.circle === circle.id) {
        dec([f.m as Message]).then(merge).catch(() => {});
        if ((f.m as Message)?.deleted) loadPins();
      } else if ((f.t === 'receipt' || f.t === 'typing') && f.circle === circle.id && !marksRef.current.some(x => x.id === f.user)) {
        // Someone joined after this screen loaded: fetch the member list again (then their marks and name are known).
        api<CircleDetail>(`/circles/${circle.id}`).then(d => setMarks(d.members)).catch(() => {});
      } else if (f.t === 'receipt' && f.circle === circle.id) {
        setMarks(prev => prev.map(x => x.id !== f.user ? x : {
          ...x,
          deliveredSeq: Math.max(x.deliveredSeq, f.delivered_seq ?? 0),
          // Read marks are reciprocal: we only keep them if we share ours too.
          readSeq: f.read_seq !== undefined && me.read_receipts === 1 ? Math.max(x.readSeq ?? 0, f.read_seq) : x.readSeq,
        }));
      } else if (f.t === 'changed' && f.circle === circle.id) { refresh().catch(() => {}); loadPins(); }   // a deleted message also leaves the pinned bar
    });
    live.join([circle.id]);   // a chat made or joined after the page loaded is not in the socket's room yet
    let n = 0;
    // Without the live connection nothing announces a new pin, so the poll that fetches messages also checks the pins (every 3rd tick).
    // Without the live gateway (tamtim.com's host refuses it) no receipt frame comes, so the members' delivered / read
    // marks are fetched on the timer too; the ticks stayed grey while the chat was open.
    const timer = setInterval(() => {
      n++;
      if (!live.connected || n % 10 === 0) refresh().catch(() => {});
      if (!live.connected && n % 3 === 0) loadPins();
      if (!live.connected && n % 2 === 0) api<CircleDetail>(`/circles/${circle.id}`).then(d => setMarks(d.members)).catch(() => {});
    }, 3000);
    return () => { off(); clearInterval(timer); };
  }, [refresh, merge, dec, encReady, loadPins, circle.id, me.id, me.read_receipts]);

  useEffect(() => { api<Message[]>(`/circles/${circle.id}/starred`).then(r => setStarredIds(new Set(r.map(m => m.id)))).catch(() => {}); }, [circle.id]);   // ids only: nothing to decrypt

  // Search as you type (debounced); the "starred" panel lists your stars instead.
  useEffect(() => {
    if (panel === 'media') {
      if (enc) {   // the server lists no files of an encrypted chat: the gallery is made here from the messages this device can read
        setGallery(msgs.flatMap(m => (m.attachments ?? []).filter(a => !m.viewOnce && m.kind !== 'voice').map(a => ({ ...a, messageId: m.id, seq: m.seq ?? 0, createdAt: m.createdAt, author: m.author }))).reverse());
        return;
      }
      api<GalleryItem[]>(`/circles/${circle.id}/media`).then(setGallery).catch(() => setGallery([])); return;
    }
    if (panel === 'starred') { api<Message[]>(`/circles/${circle.id}/starred`).then(dec).then(setResults).catch(() => setResults([])); return; }
    if (panel !== 'search' || query.trim().length < 2) { setResults([]); return; }
    // An encrypted chat is searched here, over what this device can read; a readable chat by the server as before.
    const timer = setTimeout(() => (enc && e2ee ? e2ee.search(circle.id, query.trim()) : api<Message[]>(`/circles/${circle.id}/search?q=${encodeURIComponent(query.trim())}`)).then(setResults).catch(() => setResults([])), 250);
    return () => clearTimeout(timer);
  }, [panel, query, circle.id, enc, e2ee, dec]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function toggleStar(m: Message) {
    const on = !starredIds.has(m.id);
    setDel(null);
    setStarredIds(prev => { const n = new Set(prev); if (on) n.add(m.id); else n.delete(m.id); return n; });
    try { await api(`/messages/${m.id}/star`, { body: { on } }); } catch { setStarredIds(prev => { const n = new Set(prev); if (on) n.delete(m.id); else n.add(m.id); return n; }); }
  }

  /**
   * What may be passed on: text, and now a photo, video, document or voice note (the server copies the stored bytes
   * into the other chat, so nothing is uploaded again). A poll, a live location, a view-once file and a message
   * deleted or still on its way stay where they are. In an encrypted chat the forward happens on this device, which
   * can re-encrypt text and cards but not files, so there it is text only.
   */
  const canForward = (m: Message) => !m.deleted && !m.poll && !m.viewOnce && !m.pending && m.id > 0
    && (m.kind === 'text' || m.kind === 'voice')
    && (!m.card || m.card.type === 'link' || enc)
    && (!enc || (m.kind === 'text' && !m.attachments?.length))
    && (enc || !m.encrypted || (m.kind === 'text' && !m.attachments?.length && !!m.body));   // an old message from when the chat was encrypted: its words only

  const togglePick = (id: number) => setChosen(p => { const n = new Set(p ?? []); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  /** Forward one message. One sent while this chat was encrypted (encryption since switched off) is only locked bytes on the server: this browser sends its words. */
  const forwardOne = async (m: Message, to: number[]) => {
    if (!enc && m.encrypted) { for (const c of to) await api(`/circles/${c}/messages`, { body: { body: m.body, client_msg_id: `fwd-${m.id}-${c}-${Date.now()}` } }); return; }
    await api(`/messages/${m.id}/forward`, { body: { circles: to } });
  };
  /** Forward everything chosen, one after another, into the chats the picker returns. */
  async function forwardPicked(targets: number[]) {
    const list = chosenMsgs.filter(canForward);
    setChosen(null); setFwd(null); setFwdPick([]);
    try {
      for (const m of list) await forwardOne(m, targets);
      setError(''); toast(t.forwardSent); window.dispatchEvent(new Event('thikra:chats'));
      if (targets.includes(circle.id)) refresh().catch(() => {});
    } catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }
  /** Delete everything chosen that I may delete: for me always, for everyone where the window allows it. */
  async function deletePicked(everyone: boolean) {
    const list = chosenMsgs.filter(m => (everyone ? canDeleteForEveryone(m) : !m.deleted));
    setChosen(null);
    try {
      for (const m of list) {
        if (everyone && enc && e2ee) await e2ee.remove(circle.id, m.id);
        else await api(`/messages/${m.id}${everyone ? '' : '/hide'}`, everyone ? { method: 'DELETE' } : { body: {} });
      }
      setError(''); refresh().catch(() => {});
    } catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }
  /** Star (or unstar) everything chosen: one tap for a whole conversation's worth of keepers. */
  async function starPicked(on: boolean) {
    const list = chosenMsgs.filter(m => !m.deleted);
    setChosen(null);
    setStarredIds(prev => { const n = new Set(prev); for (const m of list) { if (on) n.add(m.id); else n.delete(m.id); } return n; });
    for (const m of list) await api(`/messages/${m.id}/star`, { body: { on } }).catch(() => {});
  }

  async function openForward(m: Message) {
    setDel(null); setFwd(m); setFwdPick([]);
    loadFwdTargets();
  }
  async function doForward() {
    if (!fwd || !fwdPick.length) return;
    const m = fwd; setFwd(null);
    if (enc && e2ee) {   // forwarding from an encrypted chat is done here: decrypt (already done), encrypt again for each chosen encrypted chat. Text and cards only.
      try { for (const to of fwdPick) await e2ee.sendText(to, m.body, { ...(m.card && m.card.type !== 'link' ? { card: m.card } : {}) }); setError(''); toast(t.forwardSent); window.dispatchEvent(new Event('thikra:chats')); if (fwdPick.includes(circle.id)) refresh().catch(() => {}); }
      catch (err) { setError(encFail(err)); }
      return;
    }
    try { await forwardOne(m, fwdPick); setError(''); toast(t.forwardSent); window.dispatchEvent(new Event('thikra:chats')); if (fwdPick.includes(circle.id)) refresh().catch(() => {}); }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }

  // While recording a voice note the others see "recording audio…": a frame every 2.5 s, and "stopped" the moment it ends or is cancelled.
  useEffect(() => {
    if (!recording) return;
    const tell = () => live.send({ t: 'typing', circle: circle.id, on: true, kind: 'voice' });
    tell();
    const i = setInterval(tell, 2500);
    return () => { clearInterval(i); live.send({ t: 'typing', circle: circle.id, on: false, kind: 'voice' }); };
  }, [recording, circle.id]);

  // Tell the server how far we have read, whenever the chat is on screen and something newer arrived.
  useEffect(() => {
    if (requestOpen) return;   // a request not yet accepted is not "read" (the server ignores it too)
    const top = Math.max(0, serverTop.current, ...msgs.map(m => m.seq ?? 0));
    if (top <= reportedRead.current || document.hidden) return;
    reportedRead.current = top;
    if (!live.send({ t: 'read', circle: circle.id, seq: top })) api(`/circles/${circle.id}/read`, { body: { seq: top } }).catch(() => { reportedRead.current = 0; });
  }, [msgs, circle.id, requestOpen]);
  useEffect(() => {
    const on = () => { if (!document.hidden) { reportedRead.current = 0; setMsgs(m => [...m]); } };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  // New messages keep the view at the bottom. An older page added at the top must NOT: the person stays exactly where they were reading.
  const lastHeight = useRef(0);
  const glide = useRef({ on: false, raf: 0 });   // the conversation is gliding to a new message: nothing else scrolls meanwhile
  useLayoutEffect(() => {
    const el = wall.current;
    // Set the position outright (where it was + how much taller the list became): some browsers already shift it by themselves and some do not.
    if (anchor.current && el) { el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height); anchor.current = null; lastHeight.current = el.scrollHeight; return; }
    // Someone reading older messages is left where they are; only a person already at the bottom follows the conversation down.
    if (!el) return;
    const grew = lastHeight.current ? el.scrollHeight - lastHeight.current : 0;
    lastHeight.current = el.scrollHeight;
    if (!nearBottom.current) return;
    // As WhatsApp: the conversation glides up by the new bubble's height (instead of jumping), so the message rises in from
    // the bottom. The view starts where it was and the scroll position is eased down to the new bottom.
    const target = el.scrollHeight - el.clientHeight;
    const from = Math.max(0, Math.min(el.scrollTop, target - grew));
    if (grew > 0 && grew < 700 && target - from > 2 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // The browser's own smooth scroll runs off the main thread: it stays smooth while the page is busy drawing the new message.
      clearTimeout(glide.current.raf);
      glide.current.on = true;
      el.scrollTop = from;
      el.scrollTo({ top: target, behavior: 'smooth' });
      const began = performance.now();
      const end = (e?: Event) => {
        // The jump to the starting point also ends a scroll: only the glide's own end (or the time running out) counts.
        if (e && performance.now() - began < 400 && Math.abs(el.scrollTop - (el.scrollHeight - el.clientHeight)) > 2) return;
        el.removeEventListener('scrollend', end); clearTimeout(glide.current.raf);
        if (!glide.current.on) return;
        glide.current.on = false; if (nearBottom.current) toBottom(false);
      };
      el.addEventListener('scrollend', end);
      glide.current.raf = window.setTimeout(() => end(), 600);   // a browser without "scrollend"
    } else if (!glide.current.on) toBottom(false);
  }, [msgs.length, waiting.length, uploads.length, ghosts.length]);
  /** Scrolling up: fetch the 50 messages before the oldest one this screen has loaded. */
  const loadOlder = useCallback(async () => {
    if (olderRef.current !== 'idle') return;
    const before = oldestLoaded.current;
    if (before <= 1) { setOlder('end'); return; }
    setOlder('loading');
    try {
      const rows = await api<Message[]>(`/circles/${circle.id}/messages?before_seq=${before}&limit=${PAGE}`);
      const page = await dec(rows);
      if (oldestLoaded.current !== before) return;   // the list was reloaded meanwhile: this page belongs to the old one
      const whole = rows.length < PAGE;
      oldestLoaded.current = whole ? 0 : Math.min(...rows.map(m => m.seq ?? Infinity));
      if (page.length) { const el = wall.current; anchor.current = el ? { top: el.scrollTop, height: el.scrollHeight } : null; merge(page); }
      setOlder(whole ? 'end' : 'idle');
    } catch { setOlder('idle'); }   // offline: tried again on the next scroll
  }, [circle.id, merge, setOlder, dec]);
  // The floating date: the day of the messages at the top of the view, shown while scrolling and gone a moment after.
  const [floatDay, setFloatDay] = useState<string | null>(null);
  const floatHide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const placeDay = (el: HTMLDivElement) => {
    const top = el.getBoundingClientRect().top;
    let label: string | null = null, own = false;
    for (const d of el.querySelectorAll<HTMLElement>('[data-day]')) {
      const y = d.getBoundingClientRect().top - top;
      if (y > 12) break;
      label = d.dataset.day ?? null; own = y > -28;   // its own pill is still at the top: no copy over it
    }
    setFloatDay(own ? null : label);
    if (floatHide.current) clearTimeout(floatHide.current);
    floatHide.current = setTimeout(() => setFloatDay(null), 1500);
  };
  const onWallScroll = (el: HTMLDivElement) => {
    placeDay(el);
    nearBottom.current = Date.now() < followUntil.current || el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    setAtBottom(nearBottom.current);
    if (el.scrollTop < 120) loadOlder();
  };
  // A photo that finishes decoding, or a bubble that rewraps, grows the thread after the
  // scroll has already run. Watching the content keeps the latest message in view instead
  // of leaving it hidden behind the composer.
  useEffect(() => {
    const el = content.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { if (nearBottom.current && !anchor.current && !glide.current.on) toBottom(false); if (wall.current) lastHeight.current = wall.current.scrollHeight; });
    ro.observe(el);
    // The wall itself also shrinks when a bar opens above it (the pinned bar, a reply strip, the emoji panel):
    // the thread is no taller, but the newest message would slide under the composer.
    if (wall.current) ro.observe(wall.current);
    return () => ro.disconnect();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // A one-line message is about as tall as the ⌄, which then landed on its time and ticks. Such a line is marked, and while
  // the ⌄ shows its time slides over by the ⌄'s width (into room the line already keeps for it; see styles.css .msg-one).
  const markOneLine = useCallback(() => content.current?.querySelectorAll<HTMLElement>('p[data-inline]').forEach(p => {
    // the whole bubble is one line tall (a quote, a name or a forwarded label above the text puts the ⌄ up there instead)
    const bubble = p.closest<HTMLElement>('.bubble-mine, .bubble-other');
    const one = !!bubble && bubble.offsetHeight < parseFloat(getComputedStyle(p).lineHeight || '20') * 2.1;
    if (one !== (p.dataset.one === '1')) p.dataset.one = one ? '1' : '';
  }), []);
  useLayoutEffect(markOneLine);   // after every render: new or edited messages
  useEffect(() => {               // and when the pane changes width, which rewraps every line
    const el = content.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(markOneLine);
    ro.observe(el);
    return () => ro.disconnect();
  }, [markOneLine]);

  const encDraft = useRef<{ body: string; reply: number | null; cid: string } | null>(null);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    // Your own message always brings you back down, even if you had scrolled up.
    follow(); setAtBottom(true);
    const body = text.trim(); if (!body) return;
    setError('');
    if (editing) {   // saving an edit: the text goes back to the same message
      const target = editing;
      setText(''); setEditing(null);
      try { if (enc && e2ee) { await e2ee.edit(circle.id, target.id, body); await refresh(); } else await api(`/messages/${target.id}`, { method: 'PATCH', body: { body } }); }
      catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
      return;
    }
    const quote = replyTo;
    setText(''); setReplyTo(null);
    if (enc && e2ee) {   // an encrypted chat: encrypted here, sent now (no readable copy waits in the outbox)
      setEncBusy(true);
      // The same words sent again after a failure keep the same id, so a message the server already holds is never made twice (the device keeps the very same ciphertext for it).
      const draft = encDraft.current && encDraft.current.body === body && encDraft.current.reply === (quote?.id ?? null) ? encDraft.current : { body, reply: quote?.id ?? null, cid: crypto.randomUUID() };
      encDraft.current = draft;
      let sent = false;
      try {
        const f = linkPreview.found && body.includes(linkPreview.found.asked) ? linkPreview.found : null;
        await e2ee.sendText(circle.id, body, {
          cid: draft.cid,
          replyTo: quote?.id ?? null, mentions: circle.kind === 'direct' ? [] : mentionedIds(body, circle.members.filter(x => x.id !== me.id)),
          ...(f ? { card: { type: 'link' as const, url: f.url, title: f.title, description: f.description, site: f.site, image: null } } : {}),   // made on this device; no picture (it would be fetched from a third party)
        });
        sent = true; encDraft.current = null;
        follow();
      } catch (err) { setText(body); setError(encFail(err)); }
      finally { setEncBusy(false); }
      // Sent is sent: if showing it fails, the live frame or the next poll shows it. The words must not come back into the box to be sent a second time.
      if (sent) await refresh().catch(() => {});
      return;
    }
    // Into the outbox (saved on this device) and on screen at once; the app's sender takes it from there, now or when the connection returns.
    const cid = crypto.randomUUID();
    queuedAfter.current.set(cid, newestId());
    box.add({
      cid, circle: circle.id, body, replyTo: quote?.id ?? null, at: Date.now(),
      mentions: circle.kind === 'direct' ? [] : mentionedIds(body, circle.members.filter(x => x.id !== me.id)),
      preview: linkPreview.found && body.includes(linkPreview.found.asked) ? linkPreview.found.asked : undefined,
      quote: quote ? { id: quote.id, author: quote.author, kind: quote.kind, text: (quote.kind === 'voice' ? quote.transcript : quote.body)?.slice(0, 120) ?? '' } : undefined,
    });
    follow();   // you just wrote: follow your own message
    turnBox(n => n + 1);
    sender.kick();
  }

  // Photos, videos and files: chosen, shown in the sheet (caption, quality, remove), then handed to the media outbox, which uploads
  // them in pieces with progress and makes the message only when everything has arrived.
  function pick(files: FileList | File[] | null) {
    const list = files ? [...files] : [];
    if (fileInput.current) fileInput.current.value = '';
    if (list.length) { setError(''); setAttachMenu(false); setPicked(list); }
  }
  async function sendFilesEncrypted(files: UploadFile[], caption: string, viewOnce: boolean, quote: Message | null) {
    setEncBusy(true);
    try {
      const plain = await Promise.all(files.map(async f => ({ bytes: new Uint8Array(await f.blob.arrayBuffer()), name: f.name, mime: f.type || 'application/octet-stream', w: f.w, h: f.h, thumb: await thumbUrl(f.thumb) })));
      await e2ee!.sendMedia(circle.id, plain, viewOnce ? '' : caption, { replyTo: quote?.id ?? null, viewOnce });
      follow(); await refresh();
    } catch (err) { setError(encFail(err)); } finally { setEncBusy(false); }
  }
  // A GIF in an encrypted chat goes as an encrypted picture (WhatsApp too): the server fetches it, this browser encrypts it.
  async function sendGifEncrypted(id: string) {
    const quote = replyTo;
    setReplyTo(null); setSharing(null);
    setEncBusy(true);
    try {
      const res = await fetch(`/api/gifs/${encodeURIComponent(id)}/file`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`gif_${res.status}`);
      const blob = await res.blob();
      const w = Number(res.headers.get('x-gif-width')) || null, h = Number(res.headers.get('x-gif-height')) || null;
      await e2ee!.sendMedia(circle.id, [{ bytes: new Uint8Array(await blob.arrayBuffer()), name: 'gif.gif', mime: blob.type || 'image/gif', w, h }], '', { replyTo: quote?.id ?? null });
      follow(); await refresh();
    } catch (err) { setReplyTo(quote); setError(encFail(err)); } finally { setEncBusy(false); }
  }
  function sendFiles(files: UploadFile[], caption: string, viewOnce = false) {
    const quote = replyTo;
    setPicked(null); setText(''); setReplyTo(null);
    follow();
    if (enc && e2ee) { sendFilesEncrypted(files, caption, viewOnce, quote); return; }
    uploader.add({ cid: crypto.randomUUID(), circle: circle.id, at: Date.now(), kind: 'files', caption, replyTo: quote?.id ?? null, files, ...(viewOnce ? { viewOnce: true } : {}) });
  }
  // A finished recording goes to the same outbox: it is on the device until the server has it, whatever the network does.
  function sendVoice(r: Recorded) {
    const quote = replyTo; setReplyTo(null);
    follow();
    if (enc && e2ee) {
      setEncBusy(true);
      r.blob.arrayBuffer().then(b => e2ee.sendVoice(circle.id, { bytes: new Uint8Array(b), mime: r.blob.type || 'audio/webm' }, r.ms, r.waveform, { replyTo: quote?.id ?? null, viewOnce: onceVoice }))
        .then(() => refresh()).catch(err => setError(encFail(err))).finally(() => { setEncBusy(false); setOnceVoice(false); });
      return;
    }
    uploader.add({
      cid: crypto.randomUUID(), circle: circle.id, at: Date.now(), kind: 'voice', caption: '', replyTo: quote?.id ?? null,
      files: [{ name: 'voice', type: r.blob.type || 'audio/webm', size: r.blob.size, blob: r.blob, thumb: null, w: null, h: null }],
      voice: { durationMs: r.ms, waveform: r.waveform, transcript: r.transcript }, ...(onceVoice ? { viewOnce: true } : {}),
    });
    setOnceVoice(false);
  }
  // A contact, a location, a sticker or a GIF: one request, with an id so that a retry is never a second message.
  async function sendCard(card: Record<string, unknown>) {
    const quote = replyTo;
    setSharing(null); setError(''); setReplyTo(null);
    if (enc && e2ee) {
      if (card.type === 'gif') { setError(t.e2ee.noGif); return; }
      setEncBusy(true);
      try { await e2ee.sendText(circle.id, '', { replyTo: quote?.id ?? null, card: card as any }); follow(); await refresh(); }
      catch (err) { setError(encFail(err)); } finally { setEncBusy(false); }
      return;
    }
    // A GIF or a sticker is on screen at once, as in WhatsApp; the server's copy replaces it when it lands.
    const at = Date.now(), gid = card.type === 'gif' ? String(card.id) : '';
    const ghost: Message | null = card.type === 'gif' || card.type === 'sticker' ? {
      id: at - 7e15, pending: true, failed: undefined, userId: me.id, author: me.name, kind: 'text', body: '', transcript: null,
      hasAudio: 0, archiveStatus: 'none', score: null, category: null, reason: null, createdAt: new Date(at).toISOString(), deleted: 0, deletedBy: null,
      replyTo: null,
      card: card.type === 'gif' ? { type: 'gif', provider: 'giphy', title: '' } : { type: 'sticker', pack: String(card.pack), id: String(card.id) },
      attachments: card.type === 'gif' ? [{ id: -1, kind: 'image', mime: 'image/gif', name: 'gif', size: 0, w: Number(card.w) || 1, h: Number(card.h) || 1, thumb: null }] : [],
    } as unknown as Message : null;
    const body = { ...card }; delete body.w; delete body.h;
    if (ghost) {
      addGhost({ m: ghost, preview: gid ? `/api/gifs/${gid}/preview` : undefined,
        match: x => x.card?.type === card.type && (card.type !== 'sticker' || (x.card as any).pack === card.pack && (x.card as any).id === card.id) });
      follow(); setAtBottom(true);
    }
    try { await api(`/circles/${circle.id}/cards`, { body: { ...body, client_msg_id: crypto.randomUUID(), reply_to: quote?.id ?? null } }); follow(); await refresh(); }
    catch (err) { if (ghost) setGhosts(p => p.filter(g => g.m.id !== ghost.id)); fail(err instanceof ApiError ? err.code : 'generic'); }
  }

  /**
   * Live location. Not in an encrypted chat: the server holds the one card and overwrites it as the person moves, and
   * it cannot do that to something it cannot read. The button is simply not offered there.
   */
  async function sendLive(fix: { lat: number; lng: number; accuracy: number }, minutes: number) {
    setSharing(null); setError('');
    try {
      const r = await api<{ id: number }>(`/circles/${circle.id}/cards`, { body: { type: 'live', lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, minutes, client_msg_id: crypto.randomUUID() } });
      beginShare(r.id, circle.id, Date.now() + minutes * 60_000);
      follow(); await refresh();
    } catch (err) { fail(err instanceof ApiError ? err.code : 'generic'); }
  }

  // An emoji from the panel goes into the message box where the cursor is (the panel stays open, as in WhatsApp).
  function insertEmoji(emoji: string) {
    const ta = box2.current, a = ta?.selectionStart ?? text.length, b = ta?.selectionEnd ?? text.length;
    const next = text.slice(0, a) + emoji + text.slice(b);
    if (next.length > MAX_TEXT) return;
    const at = a + emoji.length;
    typed(next, at); setSelEnd(at);
    requestAnimationFrame(() => { const el = box2.current; if (el) { el.setSelectionRange(at, at); } });
  }

  // "Typing…" to the others: at most one frame every 2.5 s while keys are pressed.
  function typed(value: string, at = value.length) {
    setText(value); setCaret(at);
    if (value && Date.now() - lastTypingSent.current > 2500) { lastTypingSent.current = Date.now(); live.send({ t: 'typing', circle: circle.id, on: true, kind: 'text' }); }
  }

  async function react(m: Message, emoji: string) {
    setDel(null);
    // Shown at once, as WhatsApp does: one reaction each, the same emoji again takes it back (the server's rule).
    // The server's own update then confirms it; if the server refuses, the chip goes back to what it was.
    const before = m.reactions ?? [];
    const was = before.find(r => r.u === me.id)?.e;
    const after = [...before.filter(r => r.u !== me.id), ...(was === emoji ? [] : [{ u: me.id, e: emoji }])];
    const put = (list: typeof before) => setMsgs(ms => ms.map(x => (x.id === m.id ? { ...x, reactions: list } : x)));
    put(after);
    try {
      if (enc && e2ee) {   // a control message: the emoji is inside the ciphertext. The same emoji again takes it back.
        const mineNow = m.reactions?.find(r => r.u === me.id)?.e;
        await e2ee.react(circle.id, m.id, mineNow === emoji ? null : emoji); await refresh();
      } else await api(`/messages/${m.id}/react`, { body: { emoji } });
    }
    catch (err) { put(before); setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }

  // "@": while a name is being typed, the members that match it (never in a one-to-one chat, never while editing).
  const asking = circle.kind !== 'direct' && !editing ? mentionQuery(text, caret) : null;
  const picker = asking ? circle.members.filter(x => x.id !== me.id && x.name.toLowerCase().includes(asking.query.toLowerCase())).slice(0, 8) : [];
  function choose(name: string) {
    if (!asking) return;
    const next = pickMention(text, caret, asking.start, name);
    typed(next.text, next.caret);
    requestAnimationFrame(() => { box2.current?.focus(); box2.current?.setSelectionRange(next.caret, next.caret); });
  }
  // *bold*, _italic_, ~strike~, `code`: the bar (or Ctrl/Cmd+B / I) wraps the selected words in the marker, and takes it off again.
  function format(style: Style) {
    const el = box2.current; if (!el) return;
    const r = toggleMark(text, el.selectionStart ?? 0, el.selectionEnd ?? 0, style);
    if (r.text === text && r.start === r.end) return;
    typed(r.text, r.end); setCaret(r.start); setSelEnd(r.end);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(r.start, r.end); });
  }
  // The box grows with what is written, up to about six lines, then scrolls.
  useLayoutEffect(() => {
    const el = box2.current; if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [text]);
  // Enter sends and Shift+Enter starts a new line on a keyboard; on a phone's keyboard Enter is a new line (the send button sends).
  function composerKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); format('b'); return; }
    if (mod && !e.shiftKey && (e.key === 'i' || e.key === 'I')) { e.preventDefault(); format('i'); return; }
    if (e.key === 'Enter' && !e.shiftKey && !mod && !matchMedia('(pointer: coarse)').matches) {
      e.preventDefault();
      if (picker.length && asking) { choose(picker[0].name); return; }   // a name is being picked: Enter takes the first match
      e.currentTarget.form?.requestSubmit();
    }
  }
  const selecting = selEnd > caret && !!text.slice(caret, selEnd).trim();

  // A message from before the chat switched to encryption cannot take an encrypted edit (its words are on the server as they were): it is not offered.
  const canEdit = (m: Message) => m.userId === me.id && (enc ? !!m.encrypted : !m.encrypted) && m.kind === 'text' && !m.deleted && !m.poll && (!m.card || m.card.type === 'link') && Date.now() - toDate(m.createdAt).getTime() < 15 * 60_000;

  // Ticks, from the members' marks: sent < delivered to everyone else < read by everyone else (only counts reads that are shared).
  const others = marks.filter(x => x.id !== me.id);
  const tick = (m: Message) => tickOf(m, others);
  const typing = typingLabel(typersOf(circle.id), t, circle.kind !== 'direct');
  // A link being written gets a preview card (asked from the server after a pause in typing), unless previews are off or an edit is open.
  const previewsOn = prefOn('previews');
  const linkPreview = useLinkPreview(editing || enc ? null : firstLink(text), previewsOn, circle.id);
  /** One line that stands for a message where its full bubble is not drawn (a quoted reply, the pinned bar). */
  const lineOf = (m: Pick<Message, 'kind' | 'body' | 'transcript'> & { card?: { type: string } | string | null; attachments?: Attachment[] }) => {
    const type = typeof m.card === 'string' ? m.card : m.card?.type;
    if (type && type !== 'link' && type !== 'status') return cardWord(type, t);
    if (m.kind === 'voice') return m.transcript || <span className="inline-flex items-center gap-1"><Icon name="mic" className="w-3.5 h-3.5" />{t.voiceWord}</span>;
    return (m.body && plainText(m.body)) || (m.attachments?.length ? <span className="inline-flex items-center gap-1"><Icon name="attach" className="w-3.5 h-3.5" />{m.attachments[0].name ?? ''}</span> : '');
  };
  /** Text with its links as links (opened in a new tab, telling the site nothing about where the click came from). */
  const linked = (text: string, key = 0) => splitLinks(text).map((part, i) => part.href
    ? <a key={`${key}-${i}`} href={part.href} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2 break-all">{part.text}</a> : part.text);
  // Jumping to a message scrolls it to the middle and flashes a ring round it, so after
  // the gallery or a search result closes you can see where you landed.
  // Opened from a reminder, a notification or a search result: show that message once it is on screen. A result can be
  // far older than the page that loads with the chat, so older pages are fetched, one at a time, until it is there —
  // up to HUNT_PAGES of them, after which the jump is dropped rather than dragging in years of history.
  const hunted = useRef(0);
  useEffect(() => { hunted.current = 0; }, [circle.id]);
  // A jump asked for while this chat is already open (a reminder's Open): look again, there is no reload to trigger it.
  const [jumpTick, setJumpTick] = useState(0);
  useEffect(() => { const on = () => setJumpTick(n => n + 1); window.addEventListener(JUMP_EVENT, on); return () => window.removeEventListener(JUMP_EVENT, on); }, []);
  useEffect(() => {
    let want = 0; try { want = Number(sessionStorage.getItem(JUMP_KEY)) || 0; } catch { /* no jump */ }
    if (!want) return;
    const drop = () => { try { sessionStorage.removeItem(JUMP_KEY); } catch { /* fine */ } };
    if (msgs.some(m => m.id === want)) { drop(); hunted.current = 0; requestAnimationFrame(() => jumpTo(want)); return; }
    if (!loaded || olderRef.current === 'loading') return;
    if (olderRef.current === 'end' || hunted.current >= HUNT_PAGES) { drop(); return; }   // the chat begins above it, or it is too far back
    hunted.current++;
    loadOlder();
  }, [msgs, loaded, loadOlder, circle.id, jumpTick]);   // eslint-disable-line react-hooks/exhaustive-deps
  const jumpTo = (id: number) => {
    const el = document.getElementById(`m${id}`);
    if (!el) return;
    // Reading something older: stop following the newest message, or the next arrival (or the next render) pulls the
    // view straight back down and the jump looks as if it never happened.
    nearBottom.current = false; followUntil.current = 0; setAtBottom(false);
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
  };

  // Every photo of the chat loaded so far, oldest first: the viewer moves through them like an album (MED-03 gallery swipe).
  // View-once, deleted and expired messages stay out; so does anything still uploading.
  const { photos, photoMessage } = useMemo(() => {
    const items: ViewerItem[] = [], owner = new Map<number, number>();
    for (const m of msgs) {
      if (m.deleted || m.viewOnce || m.expired || m.pending || !m.attachments?.length) continue;
      const when = toDate(m.createdAt).toLocaleString(intlLocale(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      for (const x of m.attachments) {
        if (x.kind !== 'image') continue;
        items.push({ key: x.id, kind: 'image', att: x, alt: x.name ?? '', name: x.name ?? 'photo.jpg', caption: `${m.userId === me.id ? t.youLabel : m.author ?? ''} · ${when}` });
        owner.set(x.id, m.id);
      }
    }
    return { photos: items, photoMessage: owner };
  }, [msgs, lang, me.id, t]);
  const closeLight = useCallback(() => setLight(null), []);

  // As in WhatsApp: the sender can delete for everyone for a limited time, a manager at any time.
  // Two days for a sender, a week for the circle's owner and admins (same rule as the server).
  const canDeleteForEveryone = (m: Message) => { if (m.sealedOn) return m.userId === me.id; const age = Date.now() - toDate(m.createdAt).getTime(); return manager && circle.kind !== 'direct' ? age < 7 * 24 * 3600_000 : m.userId === me.id && age < 48 * 3600_000; };   // a one-to-one chat has no admins

  async function deleteForEveryone(m: Message) {
    setDel(null);
    try { if (enc && e2ee) await e2ee.remove(circle.id, m.id); else await api(`/messages/${m.id}`, { method: 'DELETE' }); await refresh(true); loadPins(); }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }

  async function deleteForMe(m: Message) {
    setDel(null);
    try { await api(`/messages/${m.id}/hide`, { method: 'POST', body: {} }); setMsgs(prev => prev.filter(x => x.id !== m.id)); }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }

  async function archiveManually(m: Message) {
    try {
      const r = await api<{ storageFull?: boolean }>(`/messages/${m.id}/archive`, { method: 'POST', body: {} });
      if (r?.storageFull) setError(t.archStorageFull);   // the entry is written; the files that did not fit were left out
      await refresh(true);
    }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }
  async function withdrawArchive(m: Message) {
    try { await api(`/messages/${m.id}/archive`, { method: 'DELETE' }); await refresh(true); }
    catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }

  const badge = (m: Message) => {
    const map: Record<string, [string, string]> = {
      archived: [t.archivedBadge, 'bg-green-soft text-green'],
      // «not archived» and «rejected» are the agent's private bookkeeping: shown on every bubble they made the chat noisy
      // (owner's calm rule). The reason stays reachable from the message menu.
      pending_transcript: [t.pendingBadge, 'bg-gold/15 text-gold-dark'],
    };
    return map[m.archiveStatus];
  };

  // What is drawn: the messages, then those still in the outbox, without the ones whose time ran out, with the device's notices slotted in.
  // Ghosts whose real message has arrived are dropped here, in the same drawing that shows the real one.
  const liveGhosts: Message[] = [];
  for (const g of ghosts) {
    if (landed.current.has(g.m.id)) continue;
    const taken = new Set(landed.current.values());
    const real = msgs.find(x => x.id > g.after && x.userId === me.id && !taken.has(x.id) && g.match(x));
    if (real) { landed.current.set(g.m.id, real.id); quietIds.current.add(real.id); { const at = toDate(g.m.createdAt).getTime(); if (!riseFrom.current.has(real.id)) riseFrom.current.set(real.id, { at, into: Math.max(1, Date.now() - at) }); } if (g.preview) gifPreview.current.set(real.id, g.preview); }
    else if (g.until > Date.now()) liveGhosts.push(g.m);
  }
  // The same for a text still in the outbox whose real message came over the live connection just before the server's "got it".
  const takenNow = new Set(landed.current.values());
  const waitingShown = waiting.filter(w => {
    const after = w.cid ? queuedAfter.current.get(w.cid) : undefined;
    if (after === undefined || w.failed) return true;
    if (landed.current.has(w.id)) return false;   // matched already (React may draw the same screen twice)
    const real = msgs.find(x => x.id > after && x.userId === me.id && x.kind === 'text' && plainOrLink(x) && x.body === w.body && !takenNow.has(x.id));
    if (!real) return true;
    landed.current.set(w.id, real.id); quietIds.current.add(real.id); takenNow.add(real.id); { const at = toDate(w.createdAt).getTime(); if (!riseFrom.current.has(real.id)) riseFrom.current.set(real.id, { at, into: Math.max(1, Date.now() - at) }); }
    return false;
  });
  const thread = withNotices([...msgs, ...liveGhosts, ...waitingShown].filter(m => !m.expired && !(m.expiresAt && toDate(m.expiresAt).getTime() <= clock)), notices);
  const chosenMsgs = chosen ? thread.filter(m => chosen.has(m.id)) : [];

  // Where the "unread messages" line goes, and how many sit below it. Only other people's messages count: your own,
  // and the chat's own notices, are not news to you.
  const { id: unreadId, count: unreadCount } = requestOpen ? { id: 0, count: 0 } : unreadMark(thread, unreadFrom, me.id);
  // Opening a chat with unread messages lands on the line, not at the newest message: the person reads on from where
  // they stopped. Once per chat; scrolling or a new message takes over from there.
  useEffect(() => {
    if (!unreadId || jumpedUnread.current === circle.id) return;
    jumpedUnread.current = circle.id;
    requestAnimationFrame(() => {
      const line = wall.current?.querySelector('[data-unread-line]');
      if (!line) return;
      nearBottom.current = false; followUntil.current = 0; setAtBottom(false);
      line.scrollIntoView({ block: 'center' });
    });
  }, [unreadId, circle.id]);

  return (
    <div className="chat-root flex flex-col h-full">
      {/* The search / starred / media tools now live in the header, beside the name. */}
      {(() => {
        // A pin whose message was just deleted for everyone leaves the bar at once (the server's list follows a moment later).
        const live = pins.filter(pn => !msgs.find(m => m.id === pn.id)?.deleted);
        if (!live.length) return null;
        // In an encrypted chat the sender cannot decrypt their own message from the server's copy; the one already read on this
        // device (in the timeline) has its words, so the bar uses that when it is there.
        const pinned = live[Math.min(pinIdx, live.length - 1)]; const p = msgs.find(m => m.id === pinned.id && !m.undecryptable) ?? pinned; const pins_ = live; return (
        <button type="button" className="flex items-center gap-2 w-full text-start rounded-lg bg-gold/15 text-ink px-3 py-1.5 mb-2 text-body"
          onClick={() => { jumpTo(p.id); setPinIdx(i => (i + 1) % pins_.length); }}>
          <Icon name="pin" className="w-4 h-4 shrink-0" />
          <span className="min-w-0 flex-1"><b className="text-preview text-gold-dark">{t.pinnedLabel}{pins_.length > 1 ? ` ${Math.min(pinIdx, pins_.length - 1) + 1}/${pins_.length}` : ''}</b>
            <span className="block truncate">{lineOf(p)}</span></span>
        </button>
      ); })()}
      {/* Media is a gallery, not a strip wedged above the conversation. Picking a photo
          closes the gallery and scrolls the chat to the message it came from. */}
      {docked && sideSlot && panel && createPortal(
        <SidePanel key={panel} label={panel === 'search' ? t.searchMsgs : panel === 'starred' ? t.starredAll : t.mediaTitle} closeLabel={t.closePanel} onClose={() => setPanel(null)}>
          {panel === 'media'
            ? <MediaPanel gallery={gallery} msgs={msgs} onJump={id => jumpTo(id)} onMemory={onOpenMemory ? id => { setPanel(null); onOpenMemory(id); } : undefined} />
            : <MsgResults meId={me.id} kind={panel} circleName={circle.name} query={query} setQuery={setQuery} results={results} lineOf={lineOf} onJump={id => jumpTo(id)} />}
        </SidePanel>, sideSlot)}
      {!docked && panel === 'media' && (
        <Dialog onClose={() => setPanel(null)} label={t.media}>
          <h2 className="text-title font-bold mb-3">{t.media}</h2>
          {gallery.length === 0
            ? <p className="text-body text-muted py-6 text-center">{t.noResults}</p>
            : (
              <ul className="grid grid-cols-3 gap-1.5 max-h-[60vh] overflow-y-auto">
                {gallery.map(g => (
                  <li key={g.id}>
                    {g.kind === 'file'
                      ? <a className="flex flex-col justify-center h-full p-2 rounded-lg border border-line text-preview break-words hover:bg-green-soft" href={`/api/media/${g.id}`} download={g.name ?? 'file'}>
                          <span className="flex items-center gap-1"><Icon name="file" className="w-3.5 h-3.5 shrink-0" />{g.name}</span>
                          <span className="block text-muted">{sizeText(g.size)}</span>
                        </a>
                      : <div className="relative">
                          <button type="button" title={g.name ?? ''} className="block w-full aspect-square overflow-hidden rounded-lg bg-line hover:opacity-90 transition-opacity duration-[var(--dur-instant)]"
                            onClick={() => { setPanel(null); setTimeout(() => jumpTo(g.messageId), 120); }}>
                            <img alt={g.name ?? ''} loading="lazy" decoding="async" className="w-full h-full object-cover" {...sharpSrc(g, '(min-width: 1024px) 12vw, 33vw')} />
                          </button>
                          {g.entryId && onOpenMemory && <MemoryBadge title={shownTitle(g.entryTitle ?? '', t.archMediaTitle)} onOpen={() => { setPanel(null); onOpenMemory(g.entryId!); }} />}
                        </div>}
                  </li>
                ))}
              </ul>
            )}
          <button className="btn btn-ghost w-full mt-3" onClick={() => setPanel(null)}>{t.closePanel}</button>
        </Dialog>
      )}

      {!docked && panel && panel !== 'media' && (
        <div className="card p-3 mb-2 max-h-72 overflow-y-auto">
          {panel === 'search' && <input autoFocus className="field mb-2" value={query} placeholder={t.searchPlaceholder} onChange={e => setQuery(e.target.value)} />}
          {results.length === 0 ? <p className="text-body text-muted">{panel === 'search' && query.trim().length < 2 ? '' : t.noResults}</p> : (
            <ul className="divide-y divide-line">
              {results.map(r => (
                <li key={r.id}>
                  <button className="row-interactive w-full text-start py-2 px-1 rounded-lg" onClick={() => { setPanel(null); setTimeout(() => jumpTo(r.id), 120); }}>
                    <span className="text-preview text-muted">{r.author} · {toDate(r.createdAt).toLocaleString(intlLocale(lang), { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    <span className="block whitespace-pre-wrap break-words">{r.kind === 'voice' ? r.transcript : plainText(r.body ?? '')}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div ref={wall} data-chat-wall {...wallProps(circle.wallpaper, me.wallpaper)} className="chat-wall flex-1 overflow-y-auto [overflow-anchor:none] pb-3" onScroll={e => onWallScroll(e.currentTarget)}
        onWheel={() => { followUntil.current = 0; glide.current.on = false; }} onTouchMove={() => { followUntil.current = 0; glide.current.on = false; }} onKeyDown={() => { followUntil.current = 0; }}>
        {/* Messages start at the top of the thread. (Bottom-anchoring was tried and
            reverted: on a tall desktop window it left a large void above a short chat.) */}
        <div className="sticky top-1.5 z-[5] h-0 flex justify-center pointer-events-none" aria-hidden="true">
          {floatDay && <span className="wa-pill select-none animate-fade-in">{floatDay}</span>}
        </div>
        <div ref={content} className="flex flex-col min-h-full">
        {older === 'loading' && (
          <p role="status" className="text-center text-preview text-muted py-2 flex items-center justify-center gap-2"><Spinner className="w-3.5 h-3.5" />{t.loadingOlder}</p>
        )}
        {/* An empty conversation was a large patterned void. Say what the space is for. */}
        {loaded && thread.length === 0 && uploads.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 px-6 animate-fade-in">
            <span className={`w-14 h-14 rounded-full flex items-center justify-center ${loadFailed ? 'bg-line text-muted' : 'bg-green-soft text-green'}`}>
              <Icon name={loadFailed ? 'alert' : enc ? 'lock' : 'chats'} className="w-7 h-7" />
            </span>
            <b className={loadFailed ? 'text-ink' : 'text-green'}>{loadFailed ? t.chatLoadFailTitle : t.chatEmptyTitle}</b>
            <p className="text-body text-muted max-w-xs">{loadFailed ? t.chatLoadFailBody : t.chatEmptyBody}</p>
            {circle.kind === 'circle' && !loadFailed && (
              <p className="text-caption text-muted max-w-xs flex items-center gap-1.5 mt-1">
                <Icon name="memory" className="w-3.5 h-3.5 shrink-0" />{t.chatEmptyCircle}
              </p>
            )}
          </div>
        )}
        {thread.map((m, i) => {
          // A notice this device wrote (a key change...). Pending outbox bubbles also have very low ids, so they are told apart by `pending`.
          if (m.id <= -1e9 && !m.pending) return <NoticeLine key={m.id} n={notices[-1e9 - m.id]} names={everyName} me={me.id} circle={circle.id} group={circle.kind !== 'direct'} onCompare={() => setSafety(true)} />;
          if (m.undecryptable) return (
            <div key={m.id} id={`m${m.id}`} className={`flex mt-2 ${m.userId === me.id ? 'justify-end' : 'justify-start'}`}>
              <p className="rounded-2xl px-3 py-2 border border-dashed border-line text-muted text-body max-w-[85%] flex items-center gap-1.5" title={m.waiting ? t.e2ee.waitingMsgWhy : t.e2ee.cantReadWhy}>
                <Icon name={m.waiting ? 'clock' : 'lock'} className="w-3.5 h-3.5 shrink-0" />{m.waiting ? t.e2ee.waitingMsg : t.e2ee.cantRead}
              </p>
            </div>
          );
          if (m.kind === 'system') {
            // A day that opens with a notice ("QA Beta joined") still gets its date pill, as in WhatsApp.
            const before = thread[i - 1];
            const dayStart = !before || toDate(before.createdAt).toDateString() !== toDate(m.createdAt).toDateString();
            // A call is a small bubble on the caller's side, as WhatsApp draws it; a click calls back in a private chat.
            const cn = callNotice(m.body);
            const other = circle.kind === 'direct' ? marks.find(x => x.id !== me.id) : undefined;
            const note = cn
              ? <CallNoteBubble key={m.id} n={cn} mine={cn.caller === me.id} time={toDate(m.createdAt).toLocaleTimeString(intlLocale(lang), { hour: 'numeric', minute: '2-digit' })}
                  onCall={!CALLS_IN_UI || inCall || inGroupCall ? undefined : cn.group ? () => startGroupCall(circle.id, { title: circle.name, kind: circle.kind, photo: circle.photo }) : other && !blocked ? () => startCall(circle.id, other.name, { id: other.id, avatarAt: (other as { avatarAt?: string | null }).avatarAt ?? null }) : undefined} />
              : <p key={m.id} className="wa-pill wa-pill-note select-none text-center mx-auto w-fit max-w-[min(100%,36rem)] my-2">{systemText(m.body, t)}</p>;
            return dayStart ? <Fragment key={`d${m.id}`}><DayDivider iso={m.createdAt} lang={lang} t={t} />{note}</Fragment> : note;
          }
          const mine = m.userId === me.id;
          // Consecutive messages from the same person within five minutes are one block:
          // the name is written once and the bubbles sit close, the way a conversation reads.
          const prev = thread[i - 1];
          // A block runs until someone else writes or the day changes, as in WhatsApp (not a five-minute window, which
          // gave nearly every bubble its own tail in a slow family chat).
          const grouped = !!prev && prev.kind !== 'system' && prev.userId === m.userId && !prev.deleted && !m.deleted
            && toDate(m.createdAt).toDateString() === toDate(prev.createdAt).toDateString();
          const next = thread[i + 1];
          const lastOfGroup = !(next && next.kind !== 'system' && next.userId === m.userId && !next.deleted && !m.deleted
            && toDate(next.createdAt).toDateString() === toDate(m.createdAt).toDateString());
          const gap = grouped ? 'mt-0.5' : 'mt-3';
          // In a group or family circle, other people's messages carry their face: once, at the top of each block of
          // their messages (as in every group messenger); later bubbles of the block keep the same indent so they line up.
          const faces = circle.kind !== 'direct' && !mine;
          const who = faces ? memberById.get(m.userId ?? 0) : undefined;
          const face = faces && (grouped
            ? <span aria-hidden className="w-8 shrink-0" />
            : <button type="button" onClick={() => m.userId && openPerson(m.userId)} title={m.author ?? ''} aria-label={m.author ?? ''}
                className="self-start shrink-0 rounded-full transition-transform duration-[var(--dur-fast)] hover:scale-105">
                <PersonAvatar id={m.userId ?? 0} name={m.author ?? '?'} avatarAt={who?.avatarAt} className="w-8 h-8 text-body" />
              </button>);
          // A new calendar day gets a divider, so scrolling back has landmarks.
          const newDay = !prev || toDate(prev.createdAt).toDateString() !== toDate(m.createdAt).toDateString();
          const unreadHere = m.id === unreadId;
          // Always the same wrapper: switching between a bare row and a wrapped one (when a day line or the unread line comes
          // or goes above it) made React build the bubble again, which restarted its entrance halfway.
          const withDay = (node: React.ReactNode) => <Fragment key={`d${m.id}`}>{newDay && <DayDivider iso={m.createdAt} lang={lang} t={t} />}{unreadHere && <UnreadLine count={unreadCount} t={t} />}{node}</Fragment>;
          // As in WhatsApp: the FIRST bubble of a block carries the tail, at its top corner on the side it is anchored to
          // (styles.css draws it; logical sides, so it mirrors in Arabic). The rest of the block keeps four round corners.
          const tail = !grouped ? 'bubble-tail' : '';
          if (!mine && m.userId && blockedIds.has(m.userId) && !shownBlocked.has(m.id)) {
            return withDay(
              <p key={m.id} id={`m${m.id}`} className="mx-auto my-1 w-fit max-w-full flex items-center gap-2 text-preview text-muted rounded-full border border-dashed border-line px-3 py-1">
                <Icon name="ban" className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.blockedMsg}</span>
                <button type="button" className="underline underline-offset-2 shrink-0"
                  onClick={() => setShownBlocked(p => new Set(p).add(m.id))}>{t.blockedShow}</button>
              </p>,
            );
          }
          if (m.deleted) {
            return withDay(
              <div key={m.id} id={`m${m.id}`} className={`flex gap-2 ${gap} ${mine ? 'justify-end' : 'justify-start'}`}>
                {face}
                <p className={`msg-deleted ${mine ? 'is-mine' : ''} rounded-lg px-2.5 py-1.5 text-muted italic text-body flex items-center gap-1.5 select-none`}>
                  <Icon name="ban" className="w-3.5 h-3.5 shrink-0" />
                  {m.deletedBy === m.userId ? t.deletedMsg : t.deletedByManager}
                </p>
              </div>,
            );
          }
          const b = badge(m);
          // A voice note's machine transcript is a tool, not part of the message: shown only when asked for.
          const voiceCard = !m.viewOnce && m.kind === 'voice' && !!m.hasAudio;   // a voice note draws its own card, with its text inside it
          const whole = m.viewOnce ? '' : m.kind === 'voice' ? (voiceCard ? '' : transcribed.has(m.id) ? m.transcript : '') : m.body;
          const folded = (m.forwardCount ?? 0) >= MANY_TIMES && !openChains.has(m.id) && (whole?.length ?? 0) > CHAIN_CHARS;
          const shown = folded ? `${whole!.slice(0, CHAIN_CHARS).trimEnd()}…` : whole;
          // As in WhatsApp Web: the 😊 sits beside the bubble, the ⌄ inside its top corner (drawn by the bubble below).
          const actions = !m.pending && (
            <span className="self-center flex items-center shrink-0 px-1.5 text-muted opacity-0
              group-hover/row:opacity-100 focus-within:opacity-100 transition-opacity duration-[var(--dur-instant)]">
              <button onClick={e => { setReacting(m); setReactAt(e.currentTarget); }} aria-label={t.react} title={t.react}
                className="w-[26px] h-[26px] rounded-full flex items-center justify-center bg-[var(--color-menu,#fff)] hover:text-ink elevated-1">
                <Icon name="smile" className="w-[18px] h-[18px]" />
              </button>
            </span>
          );
          const openMenu = (a: Anchor) => { setDel(m); setDelAt(a); };
          // Over a photo (nothing above it in the bubble), the ⌄ is WhatsApp's white arrow on a soft corner shadow; painting the
          // bubble's colour there laid a green disc and a green fade over the picture.
          const onPhoto = !m.viewOnce && !!m.attachments?.some(x => x.kind === 'image' || x.kind === 'video')
            && (mine || grouped || circle.kind === 'direct') && !m.sealedOn && !m.forwardCount && !m.replyTo;
          const chevron = !m.pending && !inPick && (
            <button type="button" onClick={e => { e.stopPropagation(); openMenu((e.currentTarget.closest('.bubble-mine, .bubble-other') as HTMLElement | null) ?? e.currentTarget); }}  /* anchored to the whole bubble, as WhatsApp does: the pill and menu sit beside the message, never over it */ aria-label={t.messageMenu} title={t.messageMenu}
              className={`${onPhoto ? 'msg-chev-photo top-1 end-1' : 'msg-chev top-0.5 end-0.5'} absolute z-[1] w-6 h-6 rounded-full flex items-center justify-center opacity-0
                group-hover/row:opacity-100 focus-visible:opacity-100 transition-opacity duration-[var(--dur-instant)]`}>
              <Icon name="chevron" className={`w-5 h-5 ${onPhoto ? '' : 'opacity-60'}`} />
            </button>
          );
          const media = !m.viewOnce && !!m.attachments?.some(x => x.kind === 'image' || x.kind === 'video');
          // A GIF keeps its own shape, never cropped: a tall one is narrower (at most 22rem high), a wide one fills 20.5rem.
          const gifAtt = m.card?.type === 'gif' && m.attachments?.length === 1 && m.attachments[0].kind === 'image' && m.attachments[0].w && m.attachments[0].h ? m.attachments[0] : null;
          const gifRatio = gifAtt ? gifAtt.w! / gifAtt.h! : 0;
          // WhatsApp's photo without a caption: the picture fills the bubble inside a 3px frame, and the time and ticks
          // sit on the picture's bottom corner in white, rather than on a strip of bubble under it.
          const photoOnly = media && !shown && !m.poll && !m.failed && !m.replyTo && !m.sealedOn && !m.forwardCount
            && (!m.card || m.card.type === 'gif') && m.attachments!.every(x => x.kind === 'image')   // a video's own controls sit along its bottom
            && !(!mine && !grouped && circle.kind !== 'direct');
          // A sticker stands on its own, without a bubble round it (a bubble made it look like a pasted image).
          const bare = m.card?.type === 'sticker' && !m.replyTo && !m.forwardCount && !shown && !m.sealedOn;
          const pickable = inPick && !m.pending && m.id > 0 && !m.deleted;
          // A bubble that replaced the one drawn when it was sent carries on that bubble's rise from where it had got to.
          const risen = riseFrom.current.get(m.id), rising = risen && Date.now() - risen.at < 400 && risen.into < 280 ? risen.into : 0;
          return withDay(
            <div key={m.id} id={`m${m.id}`} onClick={pickable ? () => togglePick(m.id) : undefined}
              onContextMenu={m.pending || inPick ? undefined : e => {
                // A selection keeps the browser's own menu (copy part of a message); anything else gets the message menu.
                if (window.getSelection()?.toString()) return;
                if ((e.target as HTMLElement).closest('a, video, audio, input, textarea')) return;
                e.preventDefault(); openMenu({ x: e.clientX, y: e.clientY });
              }}
              style={rising ? { animationDelay: `-${rising}ms` } : undefined}
              className={`group/row relative flex gap-2 ${gap} ${m.reactions?.length ? 'mb-[18px]' : ''} ${rising ? 'animate-msg-in origin-bottom-right rtl:origin-bottom-left' : quietIds.current.has(m.id) ? '' : m.pending && mine ? 'animate-msg-in origin-bottom-right rtl:origin-bottom-left' : 'animate-slide-up'} ${mine ? 'justify-end' : 'justify-start'} ${inPick ? 'ps-12 -mx-[var(--wall-pad)] px-[var(--wall-pad)] py-0.5' : ''} ${pickable ? 'cursor-pointer hover:bg-[rgb(194_189_184/0.12)]' : ''} ${chosen?.has(m.id) ? 'msg-picked' : ''}`}>
              {/* Selecting, as in WhatsApp: every row gets a box at the inline start of the pane, the chosen row is tinted edge to edge. */}
              {pickable && (
                <input type="checkbox" className="check absolute start-[calc(var(--wall-pad)+0.5rem)] top-1/2 -translate-y-1/2" checked={chosen!.has(m.id)} aria-label={t.pick.one}
                  onChange={() => togglePick(m.id)} onClick={e => e.stopPropagation()} />
              )}
              {face}
              {mine && !inPick && actions}
              {/* A photo or video message has a fixed width, as in WhatsApp Web: across a wide desktop pane, 85% made a
                  single photo the size of the screen. Text keeps the flexible 85%. */}
              <div className={`group/msg relative text-body ${gifAtt ? 'w-fit max-w-[65%]' : media ? 'w-[min(65%,20.5rem)]' : voiceCard ? 'w-[min(80%,21.5rem)]' : 'max-w-[65%]'} ${bare ? 'bubble-bare w-fit' : `${tail} ${voiceCard ? 'px-2.5 pt-2 pb-1.5' : photoOnly ? 'p-[3px]' : 'pt-1.5 pb-2 ps-[9px] pe-[7px]'} ${mine ? 'bubble-mine' : 'bubble-other'}`} ${m.failed ? 'opacity-80' : ''}
                transition-opacity duration-[var(--dur-base)] ease-[var(--ease-standard)]`}>
                {!bare && chevron}
                {!mine && !grouped && !bare && circle.kind !== 'direct' && <div className="text-sender font-medium mb-0.5 select-none" style={{ color: nameColour(m.userId ?? 0) }}>{m.author}</div>}
                {m.sealedOn && <div className={`text-caption mb-0.5 flex items-center gap-1 ${mine ? 'opacity-80' : 'text-gold-dark'}`}><Icon name="lock" className="w-3 h-3" />{t.sealedOnLabel} {m.sealedOn}</div>}
                {!!m.forwardCount && <div className={`text-caption italic mb-0.5 flex items-center gap-1 ${mine ? 'opacity-80' : 'text-muted'}`}><Icon name="forward" className="w-3 h-3" />{m.forwardCount >= 5 ? t.forwardedMany : t.forwarded}</div>}
                {m.replyTo && (
                  // WhatsApp's quote: a darker tint of the bubble, a 4px bar and the name in the writer's colour (blue for You).
                  <button type="button" onClick={() => jumpTo(m.replyTo!.id)}
                    style={{ '--q': m.replyTo.author && m.replyTo.author === me.name ? 'var(--color-tick-read)' : nameColour(circle.members.find(x => x.name === m.replyTo!.author)?.id ?? 0) } as React.CSSProperties}
                    className="quote-box block w-full min-w-0 text-start mb-1 rounded-[7.5px] pe-3 pt-[5px] pb-[7px]">
                    <b className="block text-sender font-medium text-[var(--q)] truncate">{m.replyTo.author && m.replyTo.author === me.name ? t.supportYou : m.replyTo.author ?? ''}</b>
                    <span className="line-clamp-2 text-[0.825rem] leading-5 text-muted">{m.replyTo.deleted
                      ? <span className="inline-flex items-center gap-1 italic"><Icon name="ban" className="w-3 h-3" />{t.quotedDeleted}</span>
                      : (m.replyTo.text && plainText(m.replyTo.text)) || cardWord(m.replyTo.card, t) || (m.replyTo.kind === 'voice' ? <span className="inline-flex items-center gap-1"><Icon name="mic" className="w-3 h-3" />{t.voiceWord}</span> : '')}</span>
                  </button>
                )}
                {m.viewOnce && <ViewOnceBubble m={m} mine={mine} meId={me.id} />}
                {/* A voice note's audio is its own player (in an encrypted chat it travels as an attachment): never also a file box. */}
                {!m.viewOnce && !voiceCard && !!m.attachments?.length && (() => {
                  // A photo should reach the edge of its bubble; padding around it reads as a
                  // document attachment rather than an image someone sent.
                  const flush = (mine || grouped) && !m.replyTo && !m.sealedOn && !m.forwardCount
                    && m.attachments!.every(x => x.kind !== 'file');
                  return (
                  <div className={`${photoOnly ? 'overflow-hidden rounded-[6px]' : flush ? '-ms-[9px] -me-[7px] -mt-1.5 mb-1.5 overflow-hidden rounded-t-[6.5px]' : 'mb-1'} grid gap-1 ${m.attachments!.filter(x => x.kind !== 'file').length > 1 ? 'grid-cols-2' : ''}`}>
                    {m.attachments.map(x => x.kind === 'image' ? (
                      // Always the bubble's full width, as WhatsApp: a very tall photo is cropped to 4:5 and a very wide one
                      // to 2:1, instead of capping the height (which also shrank the width and left an empty strip beside it).
                      <button key={x.id} type="button" onClick={() => x.id > 0 && setLight(x.id)} className={`relative block w-full overflow-hidden bg-black/10 bg-cover bg-center ${photoOnly ? 'rounded-[6px]' : 'rounded-lg'}`}
                        style={gifAtt ? { aspectRatio: String(gifRatio), width: `min(20.5rem, ${(22 * gifRatio).toFixed(2)}rem)`, maxWidth: '100%', ...(gifPreview.current.has(m.id) ? { backgroundImage: `url(${gifPreview.current.get(m.id)})` } : {}) }
                          : { aspectRatio: x.w && x.h ? String(Math.min(2, Math.max(0.8, x.w / x.h))) : '1' }}>
                        {enc ? <MediaImg att={x} thumb alt={x.name ?? ''} className="w-full h-full object-cover" />
                          : x.id < 0 ? <img alt="" className="w-full h-full object-cover" src={ghosts.find(g => g.m.id === m.id)?.preview} />
                          : <img alt={x.name ?? ''} loading="lazy" decoding="async" className="w-full h-full object-cover" {...sharpSrc(x, '(min-width: 1024px) 22rem, 80vw')} />}
                        {m.card?.type === 'gif' && <span className="absolute bottom-1 start-1 rounded bg-black/60 text-white text-caption font-bold px-1" dir="ltr">GIF</span>}
                      </button>
                    ) : x.kind === 'video' ? (
                      <MediaVideo key={x.id} att={x} saver={prefOn('saver')} className="w-full rounded-lg max-h-96 bg-black" />
                    ) : (
                      <MediaFile key={x.id} att={x} className={`flex items-center gap-2 rounded-lg px-2 py-2 text-body ${mine ? 'bg-current/15' : 'bg-green-soft'}`}>
                        <Icon name="file" className="w-4 h-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{x.name}</span><span className="text-preview opacity-80">{sizeText(x.size)}</span>
                      </MediaFile>
                    ))}
                  </div>
                  ); })()}
                {m.card?.type === 'link' && previewsOn && <LinkCard url={m.card.url} title={m.card.title} description={m.card.description} site={m.card.site} image={m.card.image && !m.encrypted ? `/api/media/${m.card.image}` : null} mine={mine} />}
                {m.card?.type === 'status' && !m.deleted && <StatusQuote card={m.card} mine={mine} meId={me.id} />}
                {m.card?.type === 'sticker' && <StickerView pack={m.card.pack} id={m.card.id} />}
                {m.card?.type === 'contact' && <ContactCard card={m.card} mine={mine} />}
                {m.card?.type === 'location' && <LocationCard card={m.card} mine={mine} />}
                {m.card?.type === 'live' && <LiveCard card={m.card} mine={mine} mid={m.id} onChanged={refresh} />}
                {(() => {
                  const starred = starredIds.has(m.id);
                  // The words: @mentions as buttons that open a private chat, links as links.
                  const words = (s: string) => m.mentions?.length
                    ? splitMentions(s, m.mentions).map((part, k) => part.id === undefined ? linked(part.text, k)
                      : <button key={k} type="button" className="font-bold underline underline-offset-2" onClick={() => openPerson(part.id!)}>{part.text}</button>)
                    : linked(s);
                  const meta = (
                    // The interface's direction, not the message's: an Arabic message in an English interface kept "AM 10:52".
                    <span dir={LANG_INFO[lang].rtl ? 'rtl' : 'ltr'} className={`inline-flex items-center gap-1 text-caption align-bottom select-none ${photoOnly ? 'text-white' : mine ? 'opacity-70' : 'text-muted'}`}>
                      {/* WhatsApp puts "Edited" before the time. */}
                      {m.editedAt && <span>{t.edited}</span>}
                      {/* A star belongs beside the time, not floated into the text, where it
                          pushed the words around and forced the meta onto its own line. */}
                      {starred && <Icon name="star" className="w-3 h-3 shrink-0" aria-label={t.starred} />}
                      {remindedHere.has(m.id) && <Icon name="bell" className="w-3 h-3 shrink-0" aria-label={t.rem.has} />}
                      <span className="tabular-nums">{toDate(m.createdAt).toLocaleTimeString(intlLocale(lang), { hour: '2-digit', minute: '2-digit' })}</span>
                      {mine && !m.failed && <Ticks kind={tick(m)} t={t} />}
                    </span>
                  );
                  const failed = m.failed && (
                    <span className="inline-flex flex-wrap items-center gap-1.5 text-caption">
                      <span role="status" className="text-danger font-bold inline-flex items-center gap-1"><Icon name="alert" className="w-3.5 h-3.5" />{t.sendFailed}</span>
                      <button onClick={() => { if (m.cid) { setError(''); sender.retry(m.cid); } }} className="text-danger underline">{t.retrySend}</button>
                      <button onClick={() => m.cid && sender.discard(m.cid)} className="underline opacity-80">{t.discardUnsent}</button>
                    </span>
                  );
                  // A plain text message carries its time and ticks on the last line, the way a
                  // chat app does it: an invisible spacer reserves the room, and the meta is
                  // placed in it. Anything richer (media, voice, a card, a poll, an edit, an agent
                  // badge) keeps the meta on its own row, where it does not have to fight for space.
                  if (voiceCard) return (
                    <VoiceMessage m={m} mine={mine} meId={me.id} others={others.length} meta={meta} canTranscribe={!m.encrypted}
                      open={transcribed.has(m.id)} onOpen={on => setTranscribed(p => { const n = new Set(p); if (on) n.add(m.id); else n.delete(m.id); return n; })}
                      after={failed && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{failed}</div>} />
                  );
                  const inline = !!shown && !folded && m.kind !== 'voice' && !m.attachments?.length && !m.editedAt && !b && !m.poll && !m.card && !m.failed && !m.viewOnce;
                  if (inline) return (
                    <p dir="auto" data-inline className="relative whitespace-pre-wrap break-words">
                      <Formatted text={shown} leaf={words} />
                      {/* The gap the meta sits in. It has to cover everything the meta can
                          contain — a star adds width, and too small a reservation means the
                          time lands on top of the text. */}
                      <span aria-hidden className="inline-block" style={{ width: `${(mine ? 4.6 : 3.2) + (starred ? 1 : 0) + (remindedHere.has(m.id) ? 1 : 0) + 1.25}rem` }} />
                      <span className="msg-meta absolute bottom-0 end-0 leading-none pb-[0.1rem]">{meta}</span>
                    </p>
                  );
                  // A sticker: its time and ticks on a small line just under it, at its edge (never on top of the picture).
                  if (bare) return <div className="mt-1 flex justify-end leading-none">{meta}</div>;
                  if (photoOnly) return (
                    <span className="pointer-events-none absolute inset-x-[3px] bottom-[3px] h-12 rounded-b-[6px] flex items-end justify-end pe-2 pb-1.5 leading-none
                      bg-gradient-to-t from-black/45 to-transparent [text-shadow:0_1px_1px_rgb(0_0_0/0.3)]">{meta}</span>
                  );
                  return (
                    <>
                      {shown && (
                        <p dir="auto" className={`whitespace-pre-wrap break-words ${m.kind === 'voice' ? 'text-body opacity-75 mt-1.5 pt-1.5 border-t border-current/15' : ''} ${m.poll ? 'font-bold flex items-start gap-1.5' : ''}`}>
                          {m.poll && <Icon name="chart" className="w-4 h-4 mt-0.5 shrink-0" />}
                          <span><Formatted text={shown} leaf={words} /></span>
                        </p>
                      )}
                      {folded && (
                        <button type="button" className="text-preview underline underline-offset-2 opacity-80"
                          onClick={() => setOpenChains(p => new Set(p).add(m.id))}>{t.chainShow}</button>
                      )}
                      {m.poll && !m.deleted && <PollBubble m={m} meId={me.id} names={names} onError={fail} {...(enc && e2ee && m.encrypted ? { onVote: (opts: number[]) => e2ee.vote(circle.id, m.id, opts).then(() => refresh()) } : {})} />}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {failed}
                        {meta}
                        {b && (m.archiveStatus === 'archived' && circle.kind === 'circle'
                          // a small mark in the corner: this message is in the family archive; a tap opens the archive
                          ? <button type="button" onClick={onOpenArchive} title={t.archivedBadge} aria-label={t.archivedBadge} className="inline-flex items-center text-gold-dark opacity-80 hover:opacity-100"><Icon name="book" className="w-3.5 h-3.5" /></button>
                          : <button onClick={() => setOpen(open === m.id ? null : m.id)} className={`text-caption px-1.5 rounded-full ${b[1]}`}>{b[0]}</button>)}
                      </div>
                    </>
                  );
                })()}

                {/* WhatsApp hangs the reactions on the bubble's bottom edge, at its inline-end, as one small pill. */}
                {!!m.reactions?.length && (() => {
                  const groups = Object.entries(m.reactions.reduce<Record<string, number[]>>((acc, r) => ((acc[r.e] ??= []).push(r.u), acc), {}));
                  const total = m.reactions.length;
                  const mineE = m.reactions.find(r => r.u === me.id)?.e;
                  return (
                    <button type="button" className="react-chip" aria-label={groups.map(([e, u]) => `${e} ${u.length}`).join(', ')}
                      title={groups.map(([e, u]) => `${e} ${u.length}`).join('  ')}
                      onClick={() => (mineE ? react(m, mineE) : react(m, groups[0][0]))}>
                      {groups.slice(0, 3).map(([e]) => <span key={e} className="leading-none">{e}</span>)}
                      {total > 1 && <span className="text-meta text-muted tabular-nums ms-0.5">{total}</span>}
                    </button>
                  );
                })()}
                {open === m.id && m.reason && (
                  <p className="mt-1 text-preview rounded-lg bg-black/5 text-ink p-2">
                    {t.score}: {m.score} · {m.category ? t.cat[m.category] : '—'}<br />{agentReason(m.reason)}
                  </p>
                )}
              </div>
              {!mine && !inPick && actions}
            </div>,
          );
        })}
        {uploads.map(job => <PendingUpload key={job.cid} job={job} uploader={uploader} error={code => t.errors[code] ?? t.errors.generic} />)}
        </div>
        <div ref={bottom} />
        {/* Scrolled up: a way back to the newest message, rather than silently missing it.
            Sticky inside the scroller so it floats above the conversation. */}
        {!atBottom && (
          <button type="button" onClick={() => toBottom()} aria-label={t.jumpToLatest} title={t.jumpToLatest}
            className="wa-jump sticky bottom-3 float-end -me-2 z-10 w-[42px] h-[42px] rounded-full flex items-center justify-center animate-scale-in">
            <Icon name="chevron" className="w-6 h-6" />
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-body text-danger py-1">{error}</p>}
      {enc && encState !== 'ok' && <p role="status" className="text-preview rounded-lg bg-gold/15 text-ink p-2 mb-1">{encState === 'waiting' ? t.e2ee.waiting : encState === 'not_member' ? t.e2ee.notMember : encWhy === 'restored_behind' ? t.e2ee.behind : t.e2ee.stuck}{encState === 'stuck' && encWhy === 'restored_behind' && e2ee && <button type="button" className="btn !py-1 text-preview ms-2" onClick={async () => { if (await askConfirm(t.e2ee.startFreshConfirm, { danger: true })) e2ee.startFresh().catch(() => setError(t.e2ee.startFreshFailed)); }}>{t.e2ee.startFresh}</button>}</p>}
      {enc && circle.kind === 'direct' && notices.some(n => n.kind === 'gone') && <p role="status" className="text-preview rounded-lg bg-gold/15 text-ink p-2 mb-1">{t.e2ee.goneNote}</p>}
      {safety && <ChatSecuritySheet circle={circle} me={me} onClose={() => setSafety(false)} />}
      {encBusy && <p role="status" className="text-preview text-muted py-0.5">{t.e2ee.sending}</p>}
      {pinning && (
        <Dialog onClose={() => setPinning(null)} label={t.pinMessage}>
          {/* WhatsApp's "Choose how long your pin lasts": three choices, then Cancel and Pin. */}
          <SheetHead title={t.pinMessage} onClose={() => setPinning(null)} />
          <ul role="radiogroup" aria-label={t.pinMessage} className="mt-2 -mx-2">
            {([[24, t.pin24], [168, t.pin7], [720, t.pin30]] as Array<[number, string]>).map(([h, label]) => (
              <li key={h}>
                <button type="button" role="radio" aria-checked={pinHours === h} onClick={() => setPinHours(h)}
                  className="w-full h-12 px-3 rounded-lg flex items-center gap-4 text-start hover:bg-[var(--color-selected)]">
                  <span aria-hidden className={`w-5 h-5 shrink-0 rounded-full border-2 flex items-center justify-center ${pinHours === h ? 'border-[var(--color-brand)]' : 'border-[var(--color-muted)]'}`}>
                    {pinHours === h && <span className="w-2.5 h-2.5 rounded-full bg-[var(--color-brand)]" />}
                  </span>
                  <span className="text-body text-ink">{label}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex justify-end gap-2">
            <button className="btn btn-ghost" onClick={() => setPinning(null)}>{t.cancel}</button>
            <button className="btn" onClick={async () => { const m = pinning; setPinning(null); try { await api(`/messages/${m.id}/pin`, { body: { hours: pinHours } }); } catch { /* shown by the next refresh */ } loadPins(); }}>{t.pinShort}</button>
          </div>
        </Dialog>
      )}
      {reporting && (
        <Dialog onClose={() => setReporting(null)} label={t.reportTitle}>
          <h2 className="text-title font-bold">{t.reportTitle}</h2>
          {reported ? <p role="status" className="mt-3">{t.reportSent}</p> : (
            <>
              <p className="text-body text-muted mt-2">{t.reportNote}</p>
              <div className="mt-3 flex flex-col gap-2">
                {Object.entries(t.reportReasons).map(([k, label]) => (
                  <button key={k} className="btn btn-ghost" onClick={async () => {
                    try { await api(`/messages/${reporting.id}/report`, { body: { reason: k, ...(enc ? { snapshot: (reporting.body || '').slice(0, 1000) } : {}) } }); setReported(true); }
                    catch (err) { setReporting(null); setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
                  }}>{label}</button>
                ))}
              </div>
            </>
          )}
          <button className="btn btn-ghost w-full mt-3" onClick={() => setReporting(null)}>{reported ? t.closePanel : t.cancel}</button>
        </Dialog>
      )}
      {toastText && <div role="status" className="fixed z-50 bottom-28 inset-x-0 mx-auto w-fit max-w-[90vw] rounded-full bg-ink text-paper text-body px-4 py-2 elevated-2 animate-fade-in pointer-events-none">{toastText}</div>}
      {light !== null && (() => {
        const start = photos.findIndex(p => p.key === light);
        return start < 0 ? null : (
          <PhotoViewer items={photos} start={start} onClose={closeLight}
            actions={(item, close) => {
              const mid = photoMessage.get(Number(item.key));
              return mid ? <button type="button" className="h-11 px-4 rounded-full bg-white/10 text-white text-body font-bold hover:bg-white/20 inline-flex items-center gap-2"
                onClick={() => { close(); setTimeout(() => jumpTo(mid), 60); }}><Icon name="chats" className="w-4 h-4" />{t.viewer.showInChat}</button> : null;
            }} />
        );
      })()}
      {fwd && (
        <Dialog onClose={() => setFwd(null)} label={t.forward}>
          {/* WhatsApp's "Forward message to": a search, then the chats with their pictures, ticked on the far side. */}
          <SheetHead title={t.forwardTo} onClose={() => setFwd(null)} />
          {/* A chain message goes one chat at a time (the server holds the same line), so the picker allows one. */}
          {(fwd.forwardCount ?? 0) >= MANY_TIMES && <p className="mt-1 text-preview text-gold-dark bg-gold/15 rounded-lg p-2">{t.chainOne}</p>}
          <label className="mt-3 flex items-center gap-2.5 h-10 px-4 rounded-full bg-[var(--color-input)] border border-transparent focus-within:border-green">
            <Icon name="search" className="w-5 h-5 text-muted shrink-0" />
            <input type="search" autoFocus value={fwdQ} onChange={e => setFwdQ(e.target.value)} placeholder={t.searchChats} aria-label={t.searchChats}
              spellCheck={false} autoComplete="off" className="bare-input flex-1 min-w-0 bg-transparent text-body text-ink placeholder:text-muted" />
          </label>
          {(() => {
            const most = (fwd.forwardCount ?? 0) >= MANY_TIMES ? 1 : 5;
            const needle = fwdQ.trim().toLowerCase();
            const shown = needle ? fwdTargets.filter(c => c.name.toLowerCase().includes(needle)) : fwdTargets;
            return shown.length === 0 ? <p className="py-6 text-center text-preview text-muted">{t.noResults}</p> : (
              <ul className="mt-2 -mx-2 max-h-72 overflow-y-auto">
                {shown.map(c => {
                  const on = fwdPick.includes(c.id);
                  return (
                    <li key={c.id}>
                      <label className={`flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-[var(--color-selected)] ${!on && fwdPick.length >= most ? 'opacity-50' : 'cursor-pointer'}`}>
                        <Avatar name={c.name} kind={c.kind} photo={c.photo ?? null} person={c.kind === 'direct' && c.peerId ? { id: c.peerId, avatarAt: c.peerAvatarAt ?? null } : null} className="w-10 h-10 text-body" />
                        <span className="min-w-0 flex-1 truncate text-body text-ink"><bdi>{c.name}</bdi></span>
                        <input type="checkbox" className="check" checked={on} disabled={!on && fwdPick.length >= most}
                          onChange={e => setFwdPick(p => e.target.checked ? [...p, c.id] : p.filter(x => x !== c.id))} />
                      </label>
                    </li>
                  );
                })}
              </ul>
            );
          })()}
          {fwdHidden > 0 && <p className="mt-2 flex items-start gap-1.5 text-caption text-muted"><Icon name="lock" className="w-3.5 h-3.5 mt-0.5 shrink-0" />{enc ? t.fwdOnlyEncrypted : t.fwdNoEncrypted}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button className="btn btn-ghost" onClick={() => setFwd(null)}>{t.cancel}</button>
            <button className="btn" disabled={!fwdPick.length} onClick={() => (inPick ? forwardPicked(fwdPick) : doForward())}>{t.forward}{fwdPick.length > 1 ? ` (${fwdPick.length})` : ''}</button>
          </div>
        </Dialog>
      )}
      {typing && (
        <p aria-live="polite" className="text-preview text-muted py-0.5 flex items-center gap-1.5 animate-fade-in">
          <TypingDots />{typing}
        </p>
      )}
      {(replyTo || editing) && (
        // WhatsApp Web's reply strip: the same quote box a reply shows in its bubble (bar and name in the writer's colour),
        // on the message box's surface just above it, with a ✕ at the end.
        <div className={`flex items-center gap-2 ${docked ? 'mx-1 mt-1 -mb-1 pt-[5px] px-[5px] pb-1 rounded-t-[20px] bg-[var(--color-composer)]' : 'mt-1'} animate-fade-in`}>
          <span className="quote-box min-w-0 flex-1 block text-start" style={{ ['--q' as string]: editing || replyTo!.userId === me.id ? 'var(--color-tick-read)' : nameColour(replyTo!.userId ?? 0) }}>
            <span className="block text-sender font-medium text-[var(--q)] truncate">{editing ? t.editingMsg : replyTo!.userId === me.id ? t.youLabel : (replyTo!.author ?? '')}</span>
            <span className="block truncate text-[0.825rem] leading-5 text-muted">{lineOf((editing ?? replyTo)!)}</span>
          </span>
          <button type="button" aria-label={t.cancel} title={t.cancel} className="wa-icon-btn !text-muted" onClick={() => { setReplyTo(null); setEditing(null); if (editing) setText(''); }}><Icon name="x" className="w-5 h-5" /></button>
        </div>
      )}
      {inPick ? (
        // WhatsApp's selection bar, where the message box was: ✕, how many, then star, forward and the bin.
        <div className={`flex items-center gap-1 h-16 shrink-0 ${docked ? 'px-4 bg-[var(--color-rail)]' : 'px-1'} animate-fade-in`}>
          <button type="button" className="w-10 h-10 rounded-full flex items-center justify-center text-muted hover:bg-[rgb(194_189_184/0.2)]" aria-label={t.pick.cancel} title={t.pick.cancel} onClick={() => setChosen(null)}>
            <Icon name="x" className="w-5 h-5" />
          </button>
          <b className="text-body font-normal ms-3 flex-1">{chosen!.size ? t.pick.count.replace('{n}', String(chosen!.size)) : t.pick.none}</b>
          <button type="button" className="w-10 h-10 rounded-full flex items-center justify-center text-muted hover:bg-[rgb(194_189_184/0.2)] disabled:opacity-40" disabled={!chosen!.size}
            aria-label={chosenMsgs.length && chosenMsgs.every(m => starredIds.has(m.id)) ? t.pick.unstar : t.pick.star} title={chosenMsgs.length && chosenMsgs.every(m => starredIds.has(m.id)) ? t.pick.unstar : t.pick.star}
            onClick={() => starPicked(!chosenMsgs.every(m => starredIds.has(m.id)))}>
            <Icon name={chosenMsgs.length && chosenMsgs.every(m => starredIds.has(m.id)) ? 'star-fill' : 'star'} className="w-5 h-5" />
          </button>
          <button type="button" className="w-10 h-10 rounded-full flex items-center justify-center text-muted hover:bg-[rgb(194_189_184/0.2)] disabled:opacity-40" disabled={!chosenMsgs.some(canForward)}
            aria-label={t.pick.forward} title={t.pick.forward}
            onClick={() => { setFwd(chosenMsgs.find(canForward) ?? null); setFwdPick([]); loadFwdTargets(); }}>
            <Icon name="forward" className="w-5 h-5" />
          </button>
          <button type="button" className="w-10 h-10 rounded-full flex items-center justify-center text-muted hover:bg-[rgb(194_189_184/0.2)] disabled:opacity-40" disabled={!chosen!.size}
            aria-label={t.deleteWord} title={t.deleteWord} onClick={() => setDelAsk(true)}>
            <Icon name="trash" className="w-5 h-5" />
          </button>
        </div>
      ) : requestOpen ? (
        <RequestBar circle={circle} me={me} lastText={[...msgs].reverse().find(m => m.userId !== me.id && !m.deleted)?.body ?? ''}
          onAccepted={() => { setRequestOpen(false); window.dispatchEvent(new Event('thikra:chats')); }}
          onGone={() => { window.dispatchEvent(new Event('thikra:chats')); onLeave(); }} />
      ) : blocked && circle.kind === 'direct' ? (
        <div role="status" className="mt-2 mb-[max(0.75rem,env(safe-area-inset-bottom))] rounded-2xl bg-card border border-line py-2.5 px-4 flex items-center justify-center gap-3 text-body text-muted">
          <Icon name="ban" className="w-4 h-4 shrink-0" /><span>{t.blockedNote}</span>
          {onUnblock && <button type="button" className="btn btn-ghost !py-1 text-body" onClick={onUnblock}>{t.unblock}</button>}
        </div>
      ) : circle.sendPolicy === 'admins' && !manager ? (
        <p role="status" className="mt-2 text-center text-body text-muted rounded-2xl bg-card border border-line py-3 px-4 flex items-center justify-center gap-2">
          <Icon name="lock" className="w-4 h-4 shrink-0" />{t.onlyAdminsSend}
        </p>
      ) : (
        <>
          {linkPreview.found && <LinkCard url={linkPreview.found.url} title={linkPreview.found.title} description={linkPreview.found.description} site={linkPreview.found.site}
            image={linkPreview.found.image ? `/api/link-preview/image/${linkPreview.found.image}` : null} onRemove={linkPreview.dismiss} />}
          {/* What opens above the message box floats over the conversation instead of pushing it up:
              the @mention list, the attach menu, and the stickers panel. */}
          <div ref={composerRef} className={`relative ${docked ? 'shrink-0 pb-[env(safe-area-inset-bottom)]' : 'pb-[max(0.75rem,env(safe-area-inset-bottom))]'}`}>
          <div className="absolute bottom-full inset-x-0 mb-2 z-30 flex flex-col gap-2 pointer-events-none">
          {/* @mentions: the people of this group whose name matches what follows the @. */}
          {picker.length > 0 && (
            <ul role="listbox" aria-label="@" className="pointer-events-auto self-start w-[min(20rem,100%)] card elevated-3 p-1 max-h-56 overflow-y-auto animate-scale-in origin-bottom">
              {picker.map(x => (
                <li key={x.id}>
                  <button type="button" role="option" aria-selected={false} className="row-interactive w-full text-start px-2.5 py-2 rounded-xl flex items-center gap-2.5" onMouseDown={e => e.preventDefault()} onClick={() => choose(x.name)}>
                    <span className="w-8 h-8 rounded-full text-white text-body font-bold flex items-center justify-center shrink-0" style={{ background: nameColour(x.id) }} aria-hidden>{[...x.name][0]}</span>
                    <span className="truncate font-medium">{x.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {sharing === 'panel' && <div className="pointer-events-auto self-start w-[min(30rem,100%)]"><SharePanel emojiOnly={!!editing} onClose={() => setSharing(null)} onEmoji={insertEmoji} onSticker={(pack, id) => sendCard({ type: 'sticker', pack, id })} onGif={(id, w, h) => (enc ? void sendGifEncrypted(id) : sendCard({ type: 'gif', id, w, h }))} /></div>}
          </div>
          {/* WhatsApp Web's message box, measured: one 52px pill (radius 26, padding 5) 12px in from the pane's edges,
              holding 40px round buttons with 24px icons in the text colour: attach and emoji at the start, the text,
              then the mic, which becomes a green send circle once there is something to send. */}
          <form onSubmit={send} className={`relative flex items-end ${docked ? '-mx-2 pb-3 pt-1' : 'pt-2'}`}>
            {/* The formatting bar: shown while words in the box are selected. */}
            {selecting && (
              <div data-fmt-bar role="toolbar" aria-label={t.fmtBar} className="absolute bottom-full mb-1 start-24 z-10 flex items-center gap-0.5 p-1 rounded-xl bg-card border border-line elevated-2 animate-fade-in">
                {([['b', t.fmtBold, 'font-bold', 'B'], ['i', t.fmtItalic, 'italic font-serif', 'I'], ['s', t.fmtStrike, 'line-through', 'S'], ['m', t.fmtCode, 'font-mono text-preview', '{ }']] as const).map(([k, label, cls, glyph]) => (
                  <button key={k} type="button" aria-label={label} title={label} onMouseDown={e => e.preventDefault()} onClick={() => format(k)}
                    className={`w-9 h-9 rounded-lg text-ink hover:bg-green-soft hover:text-green transition-colors duration-[var(--dur-instant)] ${cls}`}>{glyph}</button>
                ))}
              </div>
            )}
            {text.length > MAX_TEXT - 500 && (
              <span role="status" className={`absolute -top-4 end-14 text-caption tabular-nums ${text.length >= MAX_TEXT ? 'text-danger font-bold' : 'text-muted'}`} dir="ltr">{text.length.toLocaleString()} / {MAX_TEXT.toLocaleString()}</span>
            )}
            <input ref={fileInput} type="file" multiple hidden accept="image/*,video/*,.pdf,.txt,.csv,.zip,.docx,.xlsx,.pptx" onChange={e => pick(e.target.files)} />
            <div className={`wa-composer relative flex-1 min-w-0 flex items-end gap-0 min-h-[52px] rounded-[26px] p-[5px] ${docked && (replyTo || editing) ? 'rounded-t-none !shadow-none' : ''}`}>
              <button ref={attachBtn} type="button" className={`wa-icon-btn ${attachMenu ? 'is-on' : ''}`}
                aria-label={t.attach} title={t.attach} aria-expanded={attachMenu} aria-haspopup="menu" onClick={() => { setSharing(null); setAttachMenu(v => !v); }}>
                <Icon name={attachMenu ? 'x' : 'plus'} className="w-6 h-6 transition-transform duration-[var(--dur-fast)]" />
              </button>
              {/* Kept while editing too (emoji only then: a sticker or GIF would be a new message, not an edit). */}
              {(
                <button type="button" className={`wa-icon-btn ${sharing === 'panel' ? 'is-on' : ''}`}
                  aria-label={t.stickersAndGifs} title={t.stickersAndGifs} aria-expanded={sharing === 'panel'}
                  onClick={() => { setAttachMenu(false); setSharing(v => (v === 'panel' ? null : 'panel')); }}>
                  <Icon name="smile" className="w-6 h-6" />
                </button>
              )}
              <textarea ref={box2} rows={1} dir="auto" className="wa-composer-text flex-1 min-w-0 resize-none max-h-[168px] overflow-y-auto" value={text} maxLength={MAX_TEXT} placeholder={t.typeMessage}
                aria-label={t.typeMessage} title={t.fmtHint}
                onChange={e => { typed(e.target.value, e.target.selectionStart ?? e.target.value.length); setSelEnd(e.target.selectionEnd ?? e.target.value.length); }}
                onKeyDown={composerKey}
                onPaste={e => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); pick(files); } }}
                onSelect={e => { setCaret(e.currentTarget.selectionStart ?? 0); setSelEnd(e.currentTarget.selectionEnd ?? 0); }}
                onBlur={() => setTimeout(() => { if (document.activeElement !== box2.current && !document.activeElement?.closest('[data-fmt-bar]')) setSelEnd(0); }, 0)} />
              {!text.trim() && !editing && !recording && (
                <button type="button" aria-pressed={onceVoice} aria-label={t.priv.viewOnceFor} title={`${t.priv.viewOnceFor}: ${t.priv.viewOnceVoice}`}
                  className={`wa-icon-btn ${onceVoice ? '!text-green' : ''}`}
                  onClick={() => setOnceVoice(v => !v)}>
                  <Icon name="once" className="w-6 h-6" />
                </button>
              )}
              {!text.trim() && !editing
                ? <VoiceRecorder inPill circleId={circle.id} drafts={media.drafts} rtl={LANG_INFO[lang as Lang]?.rtl ?? false} lang={lang} onSend={sendVoice} onActive={setRecording} onError={setError} />
                : <button className="wa-send w-10 h-10 rounded-full shrink-0 flex items-center justify-center animate-pop-in disabled:opacity-50" disabled={!text.trim()} aria-label={editing ? t.save : t.send} title={editing ? t.save : t.send}>
                    <Icon name={editing ? 'check' : 'send'} className="w-5 h-5 rtl:-scale-x-100" />
                  </button>}
            </div>
            {attachMenu && attachBtn.current && (
              <Menu at={attachBtn.current} place="above" align="start" label={t.attach} onClose={() => setAttachMenu(false)} items={[
                { icon: 'doc', tone: '#7f66ff', label: t.attachDocument, onSelect: () => { if (fileInput.current) { fileInput.current.accept = '.pdf,.txt,.csv,.zip,.docx,.xlsx,.pptx'; fileInput.current.click(); } } },
                { icon: 'image', tone: '#007bfc', label: t.attachMedia, onSelect: () => { if (fileInput.current) { fileInput.current.accept = 'image/*,video/*'; fileInput.current.click(); } } },
                { icon: 'you', tone: '#009de2', label: t.shareContact, onSelect: () => setSharing('contact') },
                { icon: 'location', tone: '#02a698', label: t.shareLocation, onSelect: () => setSharing('location') },
                ...(circle.kind !== 'direct' ? [{ icon: 'chart' as const, tone: '#ffbc38', label: t.newPoll, onSelect: () => setPolling(true) }] : []),
              ]} />
            )}
          </form>
          </div>
        </>
      )}
      {reminding && (
        <RemindSheet current={remindedHere.get(reminding.id)} onClose={() => setReminding(null)}
          onClear={() => { forgetReminder(me.id, `${circle.id}:${reminding.id}`); setReminding(null); }}
          onPick={at => {
            const m = reminding; setReminding(null);
            // On the server when it keeps reminders (they ring on every device, TAM-04); in this browser otherwise.
            void serverReminders().then(onServer => {
              if (!onServer) return void remind(me.id, { circleId: circle.id, messageId: m.id, chat: circle.name, at });
              const words = (m.body && plainText(m.body).trim().slice(0, 120)) || circle.name;
              return api('/reminders', { body: { title: words, dueAt: new Date(at).toISOString(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, circleId: circle.id, messageId: m.id } })
                .then(() => void tellUser(t.rem.saved.replace('{when}', new Date(at).toLocaleString(intlLocale(lang), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))), () => void tellUser(t.errors.generic));
            });
          }} />
      )}
      {reacting && reactAt && (
        <Popover at={reactAt} onClose={() => { setReacting(null); setReactAt(null); }} place="above" align={reacting.userId === me.id ? 'end' : 'start'}>
          <ReactBar quick={QUICK_REACTIONS} all={ALL_REACTIONS} label={t.react} more={t.react}
            mine={reacting.reactions?.find(r => r.u === me.id)?.e ?? null}
            onPick={e => { const m = reacting; setReacting(null); setReactAt(null); react(m, e); }} />
        </Popover>
      )}
      {picked && <SendSheet picked={picked} caption0={text.trim()} onClose={() => setPicked(null)} onSend={sendFiles} />}
      {sharing === 'contact' && <ContactSheet onClose={() => setSharing(null)} onSend={(name, phones) => sendCard({ type: 'contact', name, phones })} />}
      {sharing === 'location' && <LocationSheet onClose={() => setSharing(null)} onSend={(fix, label) => sendCard({ type: 'location', lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, label })}
        {...(enc ? {} : { onSendLive: (fix, minutes) => sendLive(fix, minutes) })} />}
      {polling && <PollComposer circleId={circle.id} onClose={() => setPolling(false)} onError={fail} {...(enc && e2ee ? { onCreate: (q: string, o: string[], multiple: boolean) => e2ee.sendPoll(circle.id, q, o, multiple).then(() => refresh()) } : {})} />}
      {info && (() => {
        const groups = ([[t.infoReadBy, info.readBy, 'check-double', true], [t.infoDeliveredTo, info.deliveredTo, 'check-double', false], [t.infoPending, info.pending, 'clock', false]] as const);
        const list = groups.map(([title, people, ic, read]) => people.length > 0 && (
          <section key={title} className={docked ? 'bg-paper mt-2.5 pb-2' : 'mb-3'}>
            <h3 className={`flex items-center gap-2 ${docked ? 'px-6 pt-4 pb-2 text-body text-muted' : 'text-body font-bold mb-1'}`}>
              <Icon name={ic} className={`w-[18px] h-[18px] ${read ? 'text-[var(--color-tick-read)]' : 'text-muted'}`} />{title}
            </h3>
            <ul>
              {people.map(p => (
                <li key={p.id} className={`flex items-center gap-3.5 ${docked ? 'px-6 py-2.5' : 'py-1.5 px-1'}`}>
                  <PersonAvatar id={p.id} name={p.name} className={docked ? 'w-10 h-10 text-body' : 'w-8 h-8 text-body'} />
                  <span dir="auto" className="flex-1 truncate text-body text-ink">{p.name}</span>
                  {'at' in p && p.at && <time className="text-preview text-muted shrink-0 tabular-nums" dir="auto">{infoTime(p.at, lang)}</time>}
                </li>
              ))}
            </ul>
          </section>
        ));
        if (!docked) return (
          <Dialog onClose={() => setInfo(null)} label={t.msgInfo}>
            <h2 className="text-title font-bold mb-3">{t.msgInfo}</h2>
            {list}
            <button className="btn btn-ghost w-full" onClick={() => setInfo(null)}>{t.close}</button>
          </Dialog>
        );
        // WhatsApp Web's Message info: a panel at the end of the chat, the message on the chat wall at the top, then who read it and who has it.
        const m = infoMsg;
        const words = m ? ((m.body && plainText(m.body)) || cardWord(m.card?.type, t) || (m.kind === 'voice' ? t.voiceWord
          : m.attachments?.[0]?.kind === 'image' ? t.photoWord : m.attachments?.[0]?.kind === 'video' ? t.videoWord : m.attachments?.length ? t.fileWord : '')) : '';
        return (
          <MessageInfoPanel slot={sideSlot ?? null} label={t.msgInfoMenu} closeLabel={t.closePanel} onClose={() => setInfo(null)}>
            {m && (
              <div {...wallProps(circle.wallpaper, me.wallpaper)} className="chat-wall px-6 py-8 flex justify-end">
                <div className="bubble-mine bubble-tail max-w-[85%] px-2.5 pt-1.5 pb-2 text-body">
                  <span dir="auto" className="whitespace-pre-wrap break-words line-clamp-6">{words}</span>
                  <span className="float-end ms-3 mt-1.5 translate-y-1 text-[11px] text-muted inline-flex items-center gap-1">
                    {toDate(m.createdAt).toLocaleTimeString(intlLocale(lang), { hour: 'numeric', minute: '2-digit' })}
                    {/* Tamtim's own marks: read by everyone, received by everyone, or still on its way to someone. */}
                    {(() => { const st = info.pending.length ? 'sent' : info.deliveredTo.length ? 'delivered' : 'read';
                      return <TickMark state={st} className={`w-[15px] h-[15px] ${st === 'read' ? 'text-[var(--color-tick-read)]' : ''}`} />; })()}
                  </span>
                </div>
              </div>
            )}
            {list}
          </MessageInfoPanel>
        );
      })()}
      {del && delAt && (() => {
        // WhatsApp Web's message menu: the reaction pill on top, then the actions in its order, a line, and Delete.
        // Tamtim's own actions (remind me, select, transcript, keep in Memory, report) sit where they fit.
        const m = del;
        const close = () => { setDel(null); setDelAt(null); };
        const isPinned = pins.some(p => p.id === m.id);
        const words = m.deleted || m.viewOnce ? '' : m.kind === 'voice' ? (m.transcript ?? '') : m.body;
        const canReact = !m.deleted && m.kind !== 'system' && m.id > 0;
        const items: MenuItem[] = [
          ...(!m.deleted && m.userId === me.id && m.kind !== 'system' && !m.pending ? [{ icon: 'info' as const, label: t.msgInfoMenu, onSelect: () => openInfo(m) }] : []),
          { icon: 'reply', label: t.reply, onSelect: () => { setReplyTo(m); setEditing(null); requestAnimationFrame(() => box2.current?.focus()); } },
          ...(words.trim() ? [{ icon: 'copy' as const, label: t.copy, onSelect: () => { navigator.clipboard.writeText(plainText(words)).then(() => toast(t.copied), () => {}); } }] : []),
          ...(canReact ? [{ icon: 'smile' as const, label: t.react, onSelect: () => { setReacting(m); setReactAt(delAt); } }] : []),
          ...(canForward(m) ? [{ icon: 'forward' as const, label: t.forward, onSelect: () => openForward(m) }] : []),
          ...(!m.deleted ? [isPinned
            ? { icon: 'pin' as const, label: t.unpinShort, onSelect: async () => { await api(`/messages/${m.id}/pin`, { method: 'DELETE' }).catch(() => {}); loadPins(); } }
            : { icon: 'pin' as const, label: t.pinShort, onSelect: () => setPinning(m) }] : []),
          ...(!m.deleted ? [{ icon: starredIds.has(m.id) ? 'star-fill' as const : 'star' as const, label: starredIds.has(m.id) ? t.unstar : t.star, onSelect: () => toggleStar(m) }] : []),
          ...(canEdit(m) && !m.sealedOn ? [{ icon: 'pen' as const, label: t.edit, onSelect: () => { setEditing(m); setReplyTo(null); setText(m.body); requestAnimationFrame(() => box2.current?.focus()); } }] : []),
          ...(!m.deleted && m.id > 0 && !m.pending ? [{ icon: 'check-double' as const, label: t.pick.start, onSelect: () => setChosen(new Set([m.id])) }] : []),
          ...(!m.deleted && m.kind !== 'system' && !m.pending && m.id > 0 ? [{ icon: 'bell' as const, label: remindedHere.has(m.id) ? t.rem.at.replace('{when}', '\u2068' + new Date(remindedHere.get(m.id)!.at).toLocaleString(intlLocale(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + '\u2069') : t.rem.title, onSelect: () => setReminding(m) }] : []),
          ...(m.kind === 'voice' && !!m.transcript ? [{ icon: 'file' as const, label: transcribed.has(m.id) ? t.hideTranscript : t.showTranscript, onSelect: () => setTranscribed(p => { const n = new Set(p); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; }) }] : []),
          // Documenting on request: the author of the message (text, photo, video or voice note) or a manager; the same person takes it back.
          // An author who is not a manager takes back only what was documented at their own request (the server refuses the agent's own memories).
          ...(circle.kind === 'circle' && !!circle.agentActive && !m.deleted && m.kind !== 'system' && m.id > 0 && !m.pending && !m.viewOnce && (m.userId === me.id || manager)
            ? m.archiveStatus === 'archived'
              ? (manager || String(m.reason ?? '').startsWith('agent:archivedManual') ? [{ icon: 'memory' as const, label: t.archiveWithdraw, onSelect: () => withdrawArchive(m) }] : [])
              : [{ icon: 'memory' as const, label: t.archiveThis, onSelect: () => archiveManually(m) }] : []),
          ...(m.userId !== me.id && m.kind !== 'system' && !m.deleted ? [{ icon: 'alert' as const, label: t.report, onSelect: () => { setReporting(m); setReported(false); } }] : []),
          'sep',
          { icon: 'trash', label: t.deleteWord, onSelect: () => setChosen(new Set([m.id])) },
        ];
        return (
          <Menu at={delAt} side onClose={close} label={t.messageMenu} items={items} align={m.userId === me.id ? 'end' : 'start'}
            top={canReact ? <ReactBar quick={QUICK_REACTIONS} all={ALL_REACTIONS} label={t.react} more={t.react}
              mine={m.reactions?.find(r => r.u === me.id)?.e ?? null} onPick={e => { close(); react(m, e); }} /> : undefined} />
        );
      })()}
      {delAsk && inPick && (() => {
        // WhatsApp's "Delete message?" box: everyone (red) only when every chosen message allows it, me, and Cancel.
        const all = chosenMsgs.length > 0 && chosenMsgs.every(canDeleteForEveryone);
        const sealed = chosenMsgs.some(m => m.sealedOn);
        return (
          <Dialog onClose={() => setDelAsk(false)} label={t.deleteMessage} plain>
            <h2 className="text-[1.375rem] leading-7 text-center !text-ink font-normal">{chosenMsgs.length > 1 ? t.deleteMessages.replace('{n}', String(chosenMsgs.length)) : t.deleteMessage}</h2>
            {sealed && <p className="text-preview text-muted mt-2 text-center">{t.sealedProtectedNote}</p>}
            <div className="mt-5 flex flex-col gap-2">
              {all && <button className="wa-dlg-btn wa-dlg-danger" onClick={() => { setDelAsk(false); deletePicked(true); }}>{t.deleteForEveryone}</button>}
              <button className="wa-dlg-btn" onClick={() => { setDelAsk(false); deletePicked(false); }}>{t.deleteForMe}</button>
              <button className="wa-dlg-btn wa-dlg-text" onClick={() => setDelAsk(false)}>{t.cancel}</button>
            </div>
          </Dialog>
        );
      })()}
    </div>
  );
}

// ---- archive -----------------------------------------------------------------

/** The time zone of this device, so a circle in another country gets its own midnight without anyone choosing it. */
const deviceZone = (): string | null => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };

/** The time zones offered for a circle's night review; the first families are in the Gulf. */
const ZONES = ['Asia/Dubai', 'Asia/Riyadh', 'Asia/Kuwait', 'Asia/Qatar', 'Asia/Bahrain', 'Asia/Muscat', 'Asia/Baghdad', 'Asia/Amman', 'Asia/Beirut', 'Africa/Cairo', 'Europe/Istanbul', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Manila', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles'];

function Archive({ circle, focus = 0, onFocused }: { circle: CircleDetail; focus?: number; onFocused?: () => void }) {
  const { t, lang } = useI18n();
  const [lit, setLit] = useState(0);
  const [ready, setReady] = useState(false);   // the first list has arrived   // the memory just opened from a gallery photo, outlined for a moment
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<ArchiveEntry[]>([]);
  const [importing, setImporting] = useState(false);
  const [bookYear, setBookYear] = useState(new Date().getFullYear());
  // Event memories: one person's own timeline, and the family tree the memories link to.
  const [person, setPerson] = useState(0);
  const [tree, setTree] = useState<TreePerson[]>([]);
  const [editing, setEditing] = useState<ArchiveEntry | null>(null);
  const [filter, setFilter] = useState<ArchiveFilter>({ year: 0, category: '', photos: false });
  const [waitKey, setWaitKey] = useState(0);
  useEffect(() => { api<TreePerson[]>(`/circles/${circle.id}/persons`).then(setTree).catch(() => setTree([])); }, [circle.id]);
  const load = useCallback(() => api<ArchiveEntry[]>(`/circles/${circle.id}/archive?q=${encodeURIComponent(q)}${person ? `&person=${person}` : ''}${filterQuery(filter)}`).then(r => { setRows(r); setReady(true); }), [circle.id, q, person, filter]);
  const filtered = !!(person || filter.year || filter.category || filter.photos);
  useEffect(() => { const h = setTimeout(load, 200); return () => clearTimeout(h); }, [load]);
  // Opened from a photo: show that memory, in the timeline or, for a plan or a question, in "waiting for the family".
  // If a search or a filter hides it, they are cleared first.
  useEffect(() => {
    if (!focus || !ready) return;   // an archive opened just now has no rows yet: wait for its first answer
    let gone = false;
    const show = () => {
      setLit(focus); onFocused?.();
      // the waiting card may still be loading: look for the memory a few frames running
      let tries = 0;
      const find = () => { const el = document.getElementById(`mem-${focus}`); if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); else if (tries++ < 20) setTimeout(find, 100); };
      requestAnimationFrame(find);
      setTimeout(() => setLit(0), 2500);   // always: clearing the focus re-runs this effect, which must not leave the outline on
    };
    if (rows.some(r => r.id === focus)) { show(); return () => { gone = true; }; }
    if (q || person || filtered) { setQ(''); setPerson(0); setFilter({ year: 0, category: '', photos: false }); return; }
    api<{ pending: ArchiveEntry[]; questions: ArchiveEntry[] }>(`/circles/${circle.id}/archive/waiting`)
      .then(w => { if (gone) return; if ([...w.pending, ...w.questions].some(e => e.id === focus)) show(); else onFocused?.(); })
      .catch(() => onFocused?.());
    return () => { gone = true; };
  }, [focus, rows, ready]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(id: number) { await api(`/archive/${id}`, { method: 'DELETE' }); load(); }
  async function act(id: number, what: 'decline' | 'resolve') { await api(`/archive/${id}/${what}`, { method: 'POST', body: {} }); load(); }
  // An entry made from a photo, a video or a voice note with no words has a marker as its title; the reader's own language says what it is.
  const titleOf = (e: ArchiveEntry) => shownTitle(e.title, t.archMediaTitle);
  const label = (e: ArchiveEntry) => e.kind === 'event' ? t.cat[e.category ?? 'other']
    : e.kind === 'conflict' ? (e.status === 'resolved' ? t.kinds.conflictResolved : e.status === 'faded' ? t.kinds.conflictFaded : t.kinds.conflict)
    : t.kinds[e.kind];

  // Grouped as exactly as each is known: a month, a year alone, or "date unknown" (last); never by the day it is only sorted on.
  const groupOf = (r: ArchiveEntry) => r.kind !== 'event' || !r.datePrecision || r.datePrecision === 'day' || r.datePrecision === 'month' ? r.eventDate.slice(0, 7)
    : r.datePrecision === 'year' ? r.eventDate.slice(0, 4) : 'unknown';
  // A list, not an object: an object would move a key like "2019" ahead of the months.
  const groups: Array<[string, ArchiveEntry[]]> = [];
  for (const r of rows) { const k = groupOf(r); const g = groups.find(x => x[0] === k); if (g) g[1].push(r); else groups.push([k, [r]]); }
  groups.sort((a, b) => (a[0] === 'unknown' ? 1 : 0) - (b[0] === 'unknown' ? 1 : 0));
  const month = (ym: string) => ym === 'unknown' ? t.mem.dateUnknown : ym.length === 4 ? ym
    : new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(intlLocale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' });

  const manager = circle.role === 'owner' || circle.role === 'admin';
  const years = Array.from({ length: 12 }, (_, i) => new Date().getFullYear() - i);
  const chip = 'text-caption px-2 py-0.5 rounded-full';
  const small = 'inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-preview font-bold transition-colors duration-[var(--dur-instant)]';
  return (
    <div className="tab-scroll h-full overflow-y-auto space-y-6 pb-6 pt-1">
      {/* Toolbar: the same search box as the chat list, with the import beside it. */}
      <div className="flex flex-col sm:flex-row gap-2">
        <label className="w-full sm:flex-1 shrink-0 flex items-center gap-2.5 h-11 px-4 rounded-xl bg-card border border-line elevated-1
          transition-[border-color,box-shadow] duration-[var(--dur-fast)]
          focus-within:border-green focus-within:shadow-[inset_0_0_0_1px_var(--color-green)]">
          <Icon name="search" className="w-[18px] h-[18px] text-muted shrink-0" />
          <input className="bare-input flex-1 min-w-0 bg-transparent text-ink placeholder:text-muted" type="search"
            placeholder={t.searchArchive} aria-label={t.searchArchive} value={q} onChange={e => setQ(e.target.value)} />
        </label>
        <PersonFilter people={tree} value={person} onChange={setPerson} />
        {manager && (
          <button aria-pressed={importing} onClick={() => setImporting(v => !v)}
            className={`h-11 px-4 rounded-xl border inline-flex items-center justify-center gap-2 font-bold whitespace-nowrap elevated-1
              transition-colors duration-[var(--dur-instant)]
              ${importing ? 'bg-green-soft border-green text-green' : 'bg-card border-line text-green hover:border-green/40 hover:bg-green-soft/50'}`}>
            <Icon name="upload" className="w-[18px] h-[18px]" />{t.importButton}
          </button>
        )}
      </div>

      <MemoryFilters value={filter} onChange={setFilter} />

      {importing && <div className="animate-slide-up"><Suspense fallback={null}><ImportPanel circle={circle} onDone={load} /></Suspense></div>}

      {/* Plans to confirm and the agent's questions (phase 3): first, so the family sees what waits for them. */}
      <MemoryWaiting key={waitKey} circleId={circle.id} people={tree} onChanged={load} lit={lit} />

      {/* The family story: the year picker and the reader belong together, so they share a card. */}
      <section className="rounded-2xl bg-card border border-line elevated-1 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex items-center gap-3.5 flex-1 min-w-0">
          <span className="w-12 h-12 rounded-2xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="book" className="w-6 h-6" /></span>
          <span className="flex-1 min-w-0">
            <b className="block text-ink">{circle.storyTitle || t.storyHead}</b>
            <span className="block text-body text-muted mt-0.5">{t.archStoryBody}</span>
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Picker label={t.bookYear} icon="calendar" value={bookYear} onChange={setBookYear} columns={3} align="end" className="flex-1 sm:flex-none sm:w-32"
            options={years.map(y => ({ value: y, label: String(y) }))} />
          <a className="btn h-11 !rounded-xl !px-5 flex-1 sm:flex-none" target="_blank" rel="noopener" href={`/api/circles/${circle.id}/book?year=${bookYear}&lang=${lang}`}>
            {t.archRead}<Icon name="arrow-out" className="w-4 h-4 rtl:-scale-x-100" />
          </a>
        </div>
      </section>

      <AlbumsSection circle={circle} />

      {rows.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-line bg-paper/50 px-6 py-12 flex flex-col items-center text-center gap-4 animate-fade-in">
          <div aria-hidden className="relative w-24 h-24 animate-scale-in">
            <span className="absolute inset-0 rounded-[1.75rem] rotate-6 bg-line/70 border border-line" />
            <span className="absolute inset-2 rounded-[1.4rem] bg-brand text-white flex items-center justify-center elevated-3"><Icon name="archive" className="w-9 h-9" /></span>
            <span className="absolute -top-2 -start-2 text-gold-dark animate-pulse-soft"><Icon name="sparkle" className="w-5 h-5" /></span>
          </div>
          <h3 className="text-title font-bold text-ink">{q.trim() ? t.chatNoMatch : person ? t.mem.emptyPerson : filtered ? t.albumEmptyYear : t.archEmptyTitle}</h3>
          {!q.trim() && !filtered && <p className="text-body text-muted leading-relaxed max-w-xl">{t.emptyArchive}</p>}
          {!q.trim() && !filtered && manager && !importing && (
            <button className="btn btn-ghost h-11 !rounded-xl" onClick={() => setImporting(true)}><Icon name="upload" className="w-[18px] h-[18px]" />{t.importButton}</button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {rows.length > 3 && !q.trim() && (
            // The index of the book: every event's title in order; a tap brings the event into view.
            <section aria-label={t.archIndex} className="rounded-2xl bg-card border border-line elevated-1 p-4">
              <h3 className="text-preview font-medium text-muted">{t.archIndex}</h3>
              <ol className="mt-2 space-y-1">
                {rows.map(e => (
                  <li key={e.id}>
                    <button type="button" className="w-full flex items-baseline gap-2 text-start py-1 text-body hover:text-green"
                      onClick={() => document.getElementById(`mem-${e.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>
                      <bdi className="tabular-nums text-muted shrink-0">{e.eventDate}</bdi>
                      <bdi className="truncate">{titleOf(e)}</bdi>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
          <h3 className="text-preview font-medium text-muted">{t.archEntries}</h3>
          {groups.map(([ym, list]) => (
            <section key={ym} className="space-y-3">
              <h4><span className="timeline-month">{month(ym)}</span></h4>
              <ol className="timeline space-y-3">
                {list.map(e => (
                  <li key={e.id} id={`mem-${e.id}`} className="timeline-item animate-slide-up">
                    <article className={`rounded-2xl bg-card border elevated-1 p-4 transition-shadow duration-[var(--dur-base)] ${lit === e.id ? 'border-green ring-2 ring-green' : 'border-line'}`}>
                      <div className="flex flex-wrap items-center gap-2 text-caption text-muted">
                        <span className={`${chip} bg-green-soft text-green font-bold`}>{label(e)}</span>
                        {e.pending && <span className={`${chip} bg-gold/20 text-gold-dark font-bold`}>{t.pendingBadge2}</span>}
                        {e.kind === 'event' && e.memoryStatus && e.memoryStatus !== 'completed' && <span className={`${chip} ${e.memoryStatus === 'cancelled' ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn'} font-bold`}>{t.mem.status[e.memoryStatus]}</span>}
                        <span className="inline-flex items-center gap-1"><Icon name="calendar" className="w-3.5 h-3.5" /><bdi>{e.kind === 'event' ? memoryDay(e, lang, t.mem.dateUnknown) : e.eventDate ? dayText(e.eventDate, lang) : ''}</bdi></span>
                        <span>· {e.source === 'manual' ? t.manual : t.auto}</span>
                        {/* Edit and remove are quiet icons at the end of this line, kept together: on a phone, where the line wraps, they wrap as one. */}
                        {(e.canEdit || (manager && !e.protected)) && <span className="ms-auto -my-1 -me-1 flex items-center">
                          {e.canEdit && <button onClick={() => setEditing(e)} aria-label={t.mem.edit} title={t.mem.edit}
                            className="w-8 h-8 rounded-full text-muted hover:text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]"><Icon name="pen" className="w-4 h-4" /></button>}
                          {manager && !e.protected && <button onClick={() => remove(e.id)} aria-label={t.deleteEntry} title={t.deleteEntry}
                            className="w-8 h-8 rounded-full text-muted hover:text-danger hover:bg-danger-soft flex items-center justify-center transition-colors duration-[var(--dur-instant)]"><Icon name="trash" className="w-4 h-4" /></button>}
                        </span>}
                      </div>
                      <MemoryFacts e={e} />
                      <p className="mt-2 text-ink leading-relaxed whitespace-pre-wrap break-words"><bdi>{e.summary}</bdi></p>
                      <MemoryNotes e={e} />
                      {e.kind === 'event' && <Excerpt entryId={e.id} manager={manager} />}
                      {!!e.media?.length && (
                        <div className="mt-3 space-y-2">
                          <div className="flex gap-2 overflow-x-auto">{e.media.filter(m => m.kind !== 'voice').map(m => <a key={m.id} href={`/api/album-items/${m.id}/file`} target="_blank" rel="noopener" className="shrink-0"><img alt="" loading="lazy" className="w-20 h-20 object-cover rounded-xl bg-line" src={`/api/album-items/${m.id}/file?thumb=1`} /></a>)}</div>
                          {e.media.filter(m => m.kind === 'voice').map(m => <audio key={m.id} controls preload="none" className="w-full h-9" src={`/api/album-items/${m.id}/file`} />)}
                          <p className="text-caption text-muted">{t.albumEventNote}</p>
                        </div>
                      )}
                      {e.pending && <p className="mt-2 text-preview text-muted">{t.pendingNote}</p>}
                      {e.canAct && (e.status === 'open' || e.pending) && (
                        <div className="mt-3 pt-3 border-t border-line flex flex-wrap gap-2">
                          {e.canAct && e.status === 'open' && <button onClick={() => act(e.id, 'resolve')} className={`${small} bg-green-soft text-green hover:bg-green-soft/70`}><Icon name="check" className="w-3.5 h-3.5" />{t.markResolved}</button>}
                          {e.canAct && e.pending && <button onClick={() => act(e.id, 'decline')} className={`${small} text-danger hover:bg-danger-soft`}><Icon name="ban" className="w-3.5 h-3.5" />{t.decline}</button>}
                        </div>
                      )}
                    </article>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
      {editing && <MemoryEditor entry={editing} people={tree} circle={circle} onClose={() => setEditing(null)} onSaved={() => { load(); setWaitKey(k => k + 1); }} />}
    </div>
  );
}

/** The frozen text excerpt of an event: the conversation around it, kept as text and drawn as chat bubbles. Its author or a manager can hide a line from the others. */
function Excerpt({ entryId, manager }: { entryId: number; manager: boolean }) {
  const { t } = useI18n();
  const [lines, setLines] = useState<ExcerptLine[] | null>(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => api<ExcerptLine[]>(`/archive/${entryId}/excerpt`).then(setLines).catch(() => setLines([])), [entryId]);
  useEffect(() => { load(); }, [load]);
  if (!lines?.length) return null;
  const SHOWN = 6;   // the announcing line is never further than the fifth, so it is always in view
  const shown = all ? lines : lines.slice(0, SHOWN);
  async function hide(l: ExcerptLine) { await api(`/archive/${entryId}/excerpt/${l.messageId}`, { method: 'PATCH', body: { hidden: !l.hidden } }).catch(() => {}); load(); }
  return (
    <section aria-label={t.archExcerpt} className="mt-3 rounded-xl bg-paper/60 border border-line p-2.5 space-y-1.5">
      <p className="text-caption font-bold text-muted">{t.archExcerpt}</p>
      {shown.map(l => (
        <div key={l.messageId} className={`flex flex-col items-start ${l.hidden ? 'opacity-60' : ''}`}>
          <span className="text-[11px] text-muted px-1">{l.author}{l.hidden && ` · ${t.archLineHidden}`}</span>
          <div className="flex items-center gap-1.5 max-w-full">
            <div dir="auto" className={`rounded-2xl rounded-ss-md px-3 py-1.5 text-sm bg-card border whitespace-pre-wrap break-words min-w-0 ${l.anchor ? 'border-gold' : 'border-line'}`}>{l.body}</div>
            {(l.mine || manager) && !l.anchor && (   // the line that announced the event is its title and cannot be hidden (the server refuses it)
              <button type="button" className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-muted hover:bg-line/60" onClick={() => hide(l)}
                title={l.hidden ? t.archLineShow : t.archLineHide} aria-label={l.hidden ? t.archLineShow : t.archLineHide}><Icon name={l.hidden ? 'eye' : 'mute'} className="w-3.5 h-3.5" /></button>
            )}
          </div>
        </div>
      ))}
      {lines.length > SHOWN && (
        <button type="button" className="text-xs text-green font-bold" onClick={() => setAll(v => !v)}>{all ? t.archExcerptLess : t.archExcerptMore.replace('{n}', String(lines.length - SHOWN))}</button>
      )}
    </section>
  );
}

/** A thumbnail is 320px wide: fine in a small tile, visibly soft when a tile or bubble is
 *  larger than that (or on a retina screen). srcSet lets the browser take the full photo
 *  only when the slot needs it. Videos keep the poster frame. */
function sharpSrc(x: { id: number; kind: string; thumb: number | null }, sizes: string) {
  if (x.kind === 'image' && x.thumb) return { src: `/api/media/${x.thumb}`, srcSet: `/api/media/${x.thumb} 320w, /api/media/${x.id} 1600w`, sizes };
  return { src: `/api/media/${x.thumb ?? x.id}` };
}


/** The whole chat screen before the chat itself has loaded: header, tabs, bubbles, composer. */
/**
 * The bar that stands in for the message box while a message request waits: who this is, and the four answers.
 * Accepting turns the chat into an ordinary one; declining, blocking and reporting take it out of the list.
 */
function RequestBar({ circle, me, lastText, onAccepted, onGone }: { circle: CircleDetail; me: Me; lastText: string; onAccepted: () => void; onGone: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<'' | 'accept' | 'decline' | 'block' | 'report'>('');
  const [error, setError] = useState('');
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reporting, setReporting] = useState(false);
  // A one-to-one request is from the only other person in the chat; a group invitation names whoever sent it.
  const group = circle.kind !== 'direct';
  const name = (group ? circle.requestFrom : circle.members.find(x => x.id !== me.id)?.name) ?? circle.name;
  async function answer(kind: 'accept' | 'decline' | 'block' | 'report', reason?: string) {
    setBusy(kind); setError('');
    try {
      if (kind === 'accept') { await api(`/requests/${circle.id}/accept`, { method: 'POST', body: {} }); onAccepted(); }
      else if (kind === 'report') { await api(`/requests/${circle.id}/report`, { body: { reason, ...(circle.encrypted ? { snapshot: lastText.slice(0, 1000) } : {}) } }); onGone(); }
      else { await api(`/requests/${circle.id}/decline`, { body: { block: kind === 'block' } }); onGone(); }
    } catch (err) { setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); setBusy(''); }
  }
  return (
    <section aria-label={group ? t.req.groupTitle : t.req.title} className="mt-2 mb-[max(0.75rem,env(safe-area-inset-bottom))] rounded-2xl bg-card border border-line elevated-1 p-4 animate-fade-in">
      <div className="flex items-start gap-3">
        <span aria-hidden className="w-10 h-10 rounded-xl bg-gold/15 text-gold-dark flex items-center justify-center shrink-0"><Icon name={group ? 'group' : 'envelope'} className="w-5 h-5" /></span>
        <div className="min-w-0">
          <p className="font-bold text-ink">{group ? fill(t.req.groupBanner, { name, chat: circle.name }) : fill(t.req.banner, { name })}</p>
          <p className="text-body text-muted mt-0.5">{group ? t.req.groupBannerHelp : t.req.bannerHelp}</p>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-body text-danger">{error}</p>}
      <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
        <button className="btn btn-primary inline-flex items-center justify-center gap-2" disabled={!!busy} onClick={() => answer('accept')}>{busy === 'accept' ? <Spinner /> : <Icon name="check" className="w-4 h-4" />}{t.req.accept}</button>
        <button className="btn btn-ghost inline-flex items-center justify-center gap-2" disabled={!!busy} onClick={() => answer('decline')}>{busy === 'decline' ? <Spinner /> : <Icon name="x" className="w-4 h-4" />}{t.req.decline}</button>
        <button className="btn btn-ghost text-danger inline-flex items-center justify-center gap-2" disabled={!!busy} onClick={() => setConfirmBlock(true)}><Icon name="ban" className="w-4 h-4" />{t.req.block}</button>
        <button className="btn btn-ghost text-danger inline-flex items-center justify-center gap-2" disabled={!!busy} onClick={() => setReporting(true)}><Icon name="alert" className="w-4 h-4" />{t.req.report}</button>
      </div>
      {confirmBlock && (
        <Dialog onClose={() => setConfirmBlock(false)} label={t.req.block}>
          <h2 className="text-title font-bold">{fill(t.req.blockConfirm, { name })}</h2>
          <div className="mt-4 flex gap-2">
            <button className="btn btn-danger flex-1 inline-flex items-center justify-center gap-2" disabled={!!busy} onClick={() => answer('block')}>{busy === 'block' && <Spinner />}{t.req.block}</button>
            <button className="btn btn-ghost" onClick={() => setConfirmBlock(false)}>{t.cancel}</button>
          </div>
        </Dialog>
      )}
      {reporting && (
        <Dialog onClose={() => setReporting(false)} label={t.req.report}>
          <h2 className="text-title font-bold">{fill(t.req.reportTitle, { name })}</h2>
          <p className="text-body text-muted mt-2">{t.req.reportHelp}</p>
          <div className="mt-3 flex flex-col gap-2">
            {Object.entries(t.reportReasons).map(([k, label]) => (
              <button key={k} className="btn btn-ghost" disabled={!!busy} onClick={() => answer('report', k)}>{label}</button>
            ))}
          </div>
          <button className="btn btn-ghost w-full mt-3" onClick={() => setReporting(false)}>{t.cancel}</button>
        </Dialog>
      )}
    </section>
  );
}

function ChatSkeleton({ docked }: { docked?: boolean }) {
  // The moment before a chat that was not warmed yet arrives: its plain wall, as WhatsApp. No grey bars.
  return (
    <div className={docked ? 'chat-docked flex flex-col h-full' : 'chat-phone flex flex-col h-[100dvh] py-2'} aria-busy="true">
      <div className="chat-head flex items-center gap-3 mb-3 min-h-[3.25rem]" aria-hidden />
      <div className="flex-1 min-h-0 flex flex-col"><div className="chat-root flex flex-col h-full"><div className="chat-wall flex-1 overflow-hidden" /></div></div>
    </div>
  );
}

// ---- settings ---------------------------------------------------------------

// Sizes a person reads, not a machine's. A plan of 2048 GB is two terabytes, and "5.0 GB" of free space reads like a
// measurement when it should read like an offer: whole numbers lose the pointless ".0".
const fmtBytes = (n: number) => {
  const unit = (v: number, u: string) => `${v % 1 === 0 ? v : v.toFixed(1)} ${u}`;
  if (n >= 1024 ** 4) return unit(n / 1024 ** 4, 'TB');
  if (n >= 1024 ** 3) { const gb = n / 1024 ** 3; return gb >= 1024 ? unit(gb / 1024, 'TB') : unit(gb, 'GB'); }
  if (n >= 1024 ** 2) return unit(n / 1024 ** 2, 'MB');
  return `${Math.ceil(n / 1024)} KB`;
};
/** Storage only means something once it is a number of photos. About 4 MB each, the size a modern phone makes. */
const roughPhotos = (bytes: number) => {
  const n = Math.round(bytes / (4 * 1024 ** 2));
  if (n >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`;
  if (n >= 1000) return `${Math.round(n / 1000)},000`;
  return String(n);
};

type PickedContact = { name: string; tel: string };
/** Invite people from the phone's contacts (where the browser has the Contact Picker: Chrome on Android) or by sharing the invite link. The contacts stay on the phone: nothing is uploaded, the chosen ones only open a message with the link. */
function ContactInvite({ circle }: { circle: CircleDetail }) {
  const { t } = useI18n();
  const link = `${location.origin}/#/join/${circle.inviteCode}`;
  const text = t.inviteLinkText.replace('{name}', circle.name).replace('{link}', link);
  const [picked, setPicked] = useState<PickedContact[]>([]);
  const [note, setNote] = useState('');
  const canPick = typeof navigator !== 'undefined' && 'contacts' in navigator && 'ContactsManager' in window;
  async function pick() {
    try {
      const res: Array<{ name?: string[]; tel?: string[] }> = await (navigator as any).contacts.select(['name', 'tel'], { multiple: true });
      setPicked(res.filter(c => c.tel?.length).map(c => ({ name: c.name?.[0] ?? c.tel![0], tel: c.tel![0] })));
    } catch { /* cancelled */ }
  }
  async function share() {
    const r = await shareOrCopy(text);
    if (r === 'copied' || r === 'failed') { setNote(r === 'copied' ? t.copied : t.errors.generic); setTimeout(() => setNote(''), 2000); }
  }
  const digits = (tel: string) => tel.replace(/[^\d+]/g, '');
  const intl = (tel: string) => { const d = digits(tel); return d.startsWith('+') ? d.slice(1) : d.startsWith('00') ? d.slice(2) : null; };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-ghost !rounded-xl" onClick={share}><Icon name="link" className="w-4 h-4" />{t.inviteShare}</button>
        {canPick && <button className="btn !rounded-xl" onClick={pick}><Icon name="group" className="w-4 h-4" />{t.inviteContacts}</button>}
      </div>
      {!canPick && <p className="text-preview text-muted">{t.inviteNoPicker}</p>}
      {picked.length > 0 && (
        <ul className="divide-y divide-line border border-line rounded-xl">
          {picked.map(c => { const w = intl(c.tel); return (
            <li key={c.tel} className="p-2 flex items-center gap-2 text-body">
              <span className="flex-1 min-w-0"><b className="block truncate">{c.name}</b><span className="text-preview text-muted" dir="ltr">{c.tel}</span></span>
              <a className="btn btn-ghost !py-1" href={`sms:${digits(c.tel)}?&body=${encodeURIComponent(text)}`}>{t.inviteSms}</a>
              {w && <a className="btn btn-ghost !py-1" target="_blank" rel="noopener" href={`https://wa.me/${w}?text=${encodeURIComponent(text)}`}>{t.inviteWhatsapp}</a>}
            </li>
          ); })}
        </ul>
      )}
      <p className="text-preview text-muted">{t.invitePrivacy}</p>
      {note && <p role="status" className="text-preview text-green">{note}</p>}
    </div>
  );
}

type Looked = { phone: string; e164: string; onTamtim: boolean; id?: number; name?: string; avatarAt?: string | null };
/**
 * WhatsApp's "Add members", as far as a browser can go. A browser cannot read the address book (only Chrome on
 * Android has the Contact Picker), so numbers are typed or pasted — a list, a comma-separated line, a column
 * copied out of a spreadsheet — and looked up. Those on Tamtim are chosen with a tick and added; the rest are
 * handed back as invite links to send by SMS or WhatsApp.
 */
/** A Group info block that stays one row until opened (WhatsApp's info pane is a short list; ours had forms and
 *  explainers laid out in full). The row is the block's own header, so nothing moves when it opens. */
function Fold({ icon, title, sub, children, open: start = false }: { icon: IconName; title: string; sub?: string; children: React.ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <section className="rounded-2xl bg-card border border-line elevated-1 overflow-hidden">
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} className="row-interactive w-full flex items-center gap-3 p-4 text-start">
        <span aria-hidden className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name={icon} className="w-5 h-5" /></span>
        <span className="flex-1 min-w-0"><b className="block text-ink">{title}</b>{sub && <span className="block truncate text-preview text-muted">{sub}</span>}</span>
        <Icon name="chevron" className={`w-4 h-4 text-muted shrink-0 transition-transform duration-[var(--dur-fast)] ${open ? '' : '-rotate-90 rtl:rotate-90'}`} />
      </button>
      {open && <div className="px-4 pb-4 sm:px-5 sm:pb-5 space-y-3 animate-fade-in">{children}</div>}
    </section>
  );
}

function AddMembers({ circle, reload }: { circle: CircleDetail; reload: () => void }) {
  const { t, lang } = useI18n();
  const [text, setText] = useState('');
  const [looked, setLooked] = useState<Looked[] | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<'' | 'look' | 'add'>('');
  const [error, setError] = useState('');
  const [done, setDone] = useState<string[]>([]);
  const canPick = typeof navigator !== 'undefined' && 'contacts' in navigator && 'ContactsManager' in window;
  const link = `${location.origin}/#/join/${circle.inviteCode}`;
  const inviteText = t.inviteLinkText.replace('{name}', circle.name).replace('{link}', link);

  /** Anything a person might paste: one per line, separated by commas or semicolons, with spaces and dashes inside. */
  const split = (s: string) => [...new Set(s.split(/[\n,;]+/).map(x => x.trim()).filter(x => /\d/.test(x)))].slice(0, 50);
  /**
   * The same list, each number read against this device's country, because the server will not guess a country for a
   * number that does not carry one — and most address books keep them the local way ("055 789 8998"). The phone-number
   * library is a sizeable chunk, so it is fetched when the button is pressed rather than when a chat is opened.
   */
  async function parse(s: string) {
    const list = split(s);
    if (!list.length) return list;
    const [{ normalizePhone }, { initialCountry }] = await Promise.all([import('../../core/phone'), import('./country')]);
    const country = initialCountry(lang);
    return list.map(x => normalizePhone(x, country) ?? x);
  }
  const fail = (err: unknown) => setError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic);

  async function pick() {
    try {
      const res: Array<{ tel?: string[] }> = await (navigator as any).contacts.select(['name', 'tel'], { multiple: true });
      const tels = res.flatMap(c => c.tel ?? []);
      if (tels.length) setText(prev => [...split(prev), ...tels].join('\n'));
    } catch { /* cancelled */ }
  }
  async function look() {
    setError(''); setDone([]);
    if (!split(text).length) { setError(t.addMem.none); return; }
    setBusy('look');
    try {
      const phones = await parse(text);
      const { contacts } = await api<{ contacts: Looked[] }>('/contacts/lookup', { body: { phones } });
      setLooked(contacts);
      setChosen(new Set(contacts.filter(c => c.onTamtim).map(c => c.id!)));
      if (!contacts.length) setError(t.addMem.none);
    } catch (err) { fail(err); } finally { setBusy(''); }
  }
  async function add() {
    setError(''); setBusy('add');
    try {
      const r = await api<{ added: unknown[]; invited: unknown[]; already: unknown[]; full: unknown[] }>(`/circles/${circle.id}/members`, { body: { phones: (looked ?? []).filter(c => c.onTamtim && chosen.has(c.id!)).map(c => c.e164) } });   // numbers, not ids: an id alone is refused for anyone you do not already share a chat with (they get an invitation by number)
      const said: string[] = [];
      if (r.added.length) said.push(t.addMem.resAdded.replace('{n}', String(r.added.length)));
      if (r.invited.length) said.push(t.addMem.resInvited.replace('{n}', String(r.invited.length)));
      if (r.already.length) said.push(t.addMem.resAlready.replace('{n}', String(r.already.length)));
      if (r.full.length) said.push(t.addMem.resFull.replace('{n}', String(r.full.length)));
      setDone(said);
      // Only the numbers still worth an invite stay on screen.
      setLooked(l => (l ?? []).filter(c => !c.onTamtim));
      setChosen(new Set());
      setText('');
      reload();
    } catch (err) { fail(err); } finally { setBusy(''); }
  }
  const toggle = (id: number) => setChosen(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const here = (looked ?? []).filter(c => c.onTamtim);
  const away = (looked ?? []).filter(c => !c.onTamtim);
  const digits = (tel: string) => tel.replace(/[^\d+]/g, '');
  const intl = (tel: string) => { const d = digits(tel); return d.startsWith('+') ? d.slice(1) : d.startsWith('00') ? d.slice(2) : null; };

  return (
    <Fold icon="group" title={t.addMem.head} sub={t.addMem.note}>
      <p className="text-body text-muted">{t.addMem.note}</p>
      <label className="block">
        <span className="block text-body font-medium mb-1.5">{t.addMem.numbers}</span>
        <textarea className="field min-h-24" dir="ltr" value={text} placeholder={t.addMem.ph} onChange={e => setText(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary inline-flex items-center gap-2" disabled={!!busy} onClick={look}>{busy === 'look' ? <Spinner /> : <Icon name="search" className="w-4 h-4" />}{t.addMem.check}</button>
        {canPick && <button className="btn btn-ghost !rounded-xl inline-flex items-center gap-2" disabled={!!busy} onClick={pick}><Icon name="group" className="w-4 h-4" />{t.addMem.pick}</button>}
      </div>
      {!canPick && <p className="text-preview text-muted">{t.addMem.noPicker}</p>}
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
      {done.length > 0 && <p role="status" className="text-body text-green inline-flex items-center gap-1.5"><Icon name="check" className="w-4 h-4 shrink-0" />{done.join(' · ')}</p>}

      {here.length > 0 && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-body font-medium">{t.addMem.onTamtim} ({here.length})</span>
            <button className="text-preview font-bold text-green hover:underline" onClick={() => setChosen(new Set(chosen.size === here.length ? [] : here.map(c => c.id!)))}>{t.addMem.selectAll}</button>
          </div>
          <ul className="divide-y divide-line border border-line rounded-xl">
            {here.map(c => (
              <li key={c.e164}>
                <label className="p-2.5 flex items-center gap-3 cursor-pointer hover:bg-green-soft transition-colors duration-[var(--dur-instant)]">
                  <input type="checkbox" className="w-4 h-4 accent-[var(--green)] shrink-0" checked={chosen.has(c.id!)} onChange={() => toggle(c.id!)} />
                  <PersonAvatar id={c.id!} name={c.name ?? ''} avatarAt={c.avatarAt ?? null} className="w-9 h-9 text-body" />
                  <span className="flex-1 min-w-0"><b className="block truncate">{c.name}</b><span className="block text-preview text-muted truncate" dir="ltr">{c.phone}</span></span>
                </label>
              </li>
            ))}
          </ul>
          <button className="btn btn-primary w-full mt-2 inline-flex items-center justify-center gap-2" disabled={!!busy || chosen.size === 0} onClick={add}>
            {busy === 'add' ? <Spinner /> : <Icon name="plus" className="w-4 h-4" />}{t.addMem.add.replace('{n}', String(chosen.size))}
          </button>
        </div>
      )}

      {away.length > 0 && circle.inviteCode && (
        <div>
          <span className="block text-body font-medium mb-1">{t.addMem.inviteThese} ({away.length})</span>
          <ul className="divide-y divide-line border border-line rounded-xl">
            {away.map(c => { const w = intl(c.e164); return (
              <li key={c.e164} className="p-2 flex flex-wrap items-center gap-2 text-body">
                <span className="flex-1 min-w-[6rem] truncate" dir="ltr">{c.phone}</span>
                <a className="btn btn-ghost !py-1" href={`sms:${digits(c.e164)}?&body=${encodeURIComponent(inviteText)}`}>{t.inviteSms}</a>
                {w && <a className="btn btn-ghost !py-1" target="_blank" rel="noopener" href={`https://wa.me/${w}?text=${encodeURIComponent(inviteText)}`}>{t.inviteWhatsapp}</a>}
              </li>
            ); })}
          </ul>
        </div>
      )}
      <p className="text-preview text-muted">{t.invitePrivacy}</p>
    </Fold>
  );
}

function StoryEditor({ circle, onClose }: { circle: CircleDetail; onClose: () => void }) {
  const { t, lang } = useI18n();
  const year = new Date().getFullYear();
  const [chapters, setChapters] = useState<Array<{ idx: number; title: string; text: string; source: string }> | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<{ chapters: NonNullable<typeof chapters> }>(`/circles/${circle.id}/story?year=${year}&lang=${lang}`).then(r => setChapters(r.chapters)).catch(() => setChapters([])); }, [circle.id, year, lang]);
  async function save(ch: { idx: number; title: string; text: string }) {
    setError('');
    try { await api(`/circles/${circle.id}/story/${year}/${ch.idx}`, { method: 'PUT', body: { title: ch.title, text: ch.text, lang } }); setSaved(ch.idx); setChapters(l => l?.map(x => (x.idx === ch.idx ? { ...x, source: 'edited' } : x)) ?? l); }
    catch (e) { setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); }
  }
  const set = (idx: number, patch: object) => setChapters(l => l?.map(x => (x.idx === idx ? { ...x, ...patch } : x)) ?? l);
  return (
    <Dialog onClose={onClose} label={t.storyEdit}>
      <h2 className="text-title font-bold">{t.storyEdit} · {year}</h2>
      <p className="text-preview text-muted mt-1">{t.storyEditNote}</p>
      {chapters === null ? <div className="mt-3 space-y-2"><Skeleton className="h-4 w-40" /><Skeleton className="h-3" /><Skeleton className="h-3 w-2/3" /></div>
        : chapters.length === 0 ? <p className="text-body text-muted mt-3">{t.storyNoChapters}</p> : (
        <ul className="mt-3 space-y-4 max-h-[60vh] overflow-y-auto">
          {chapters.map(ch => (
            <li key={ch.idx} className="space-y-1">
              <div className="flex items-center gap-2"><input className="field !py-1 flex-1" value={ch.title} maxLength={120} onChange={e => set(ch.idx, { title: e.target.value })} />
                <span className="text-caption px-2 py-0.5 rounded-full bg-line text-muted shrink-0">{t.storySource[ch.source] ?? ch.source}</span></div>
              <textarea className="field min-h-40" value={ch.text} onChange={e => set(ch.idx, { text: e.target.value })} />
              <div className="flex items-center gap-2"><button className="btn btn-ghost !py-1" onClick={() => save(ch)}>{t.save}</button>{saved === ch.idx && <span role="status" className="text-preview text-green inline-flex items-center gap-1"><Icon name="check" className="w-3.5 h-3.5" /> {t.saved}</span>}</div>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-body text-danger mt-2">{error}</p>}
      <button className="btn w-full mt-3" onClick={onClose}>{t.close}</button>
    </Dialog>
  );
}

function StoryCard({ circle, reload }: { circle: CircleDetail; reload: () => void }) {
  const { t, lang } = useI18n();
  const [title, setTitle] = useState(circle.storyTitle ?? '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  async function save() {
    if (title.trim() === (circle.storyTitle ?? '')) return;
    try { await api(`/circles/${circle.id}`, { method: 'PATCH', body: { storyTitle: title } }); await reload(); setMsg(t.saved); } catch { setMsg(t.errors.generic); }
  }
  async function write() {
    setBusy(true); setMsg('');
    try {
      const r = await api<{ written: number; model: boolean }>(`/circles/${circle.id}/story`, { body: { year: new Date().getFullYear(), lang } });
      setMsg(!r.model ? t.storyNoModel : !circle.agentActive ? t.storyNeedAgent : r.written > 0 ? t.storyWritten.replace('{n}', String(r.written)) : t.storyNothing);
    } catch (e) { setMsg(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); } finally { setBusy(false); }
  }
  return (
    <Fold icon="book" title={t.storyHead} sub={circle.storyTitle || t.storyNamePh}>
      <label className="block text-body font-medium">{t.storyName}
        <input className="field mt-1" value={title} maxLength={80} placeholder={t.storyNamePh} onChange={e => setTitle(e.target.value)} onBlur={save} />
      </label>
      <p className="text-preview text-muted">{t.storyNote}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn !rounded-xl" disabled={busy} onClick={write}><Icon name="sparkle" className="w-4 h-4" />{t.storyWrite}</button>
        <button className="btn btn-ghost !rounded-xl" onClick={() => setEditing(true)}><Icon name="pen" className="w-4 h-4" />{t.storyEdit}</button>
      </div>
      {editing && <StoryEditor circle={circle} onClose={() => setEditing(false)} />}
      {msg && <p role="status" className="text-body text-muted">{msg}</p>}
    </Fold>
  );
}

function StorageCard({ circle, bill, manager, onChanged }: { circle: CircleDetail; bill: Billing; manager: boolean; onChanged: () => void }) {
  // Choosing a plan is a page of its own now (web/src/Plans.tsx); this card reports the family's space and
  // links to it. What is left here is the usage picture and managing an existing subscription.
  const { t } = useI18n();
  const [paidMsg, setPaidMsg] = useState(false);
  const [err, setErr] = useState('');
  // back from Stripe's page: the plan is switched on by Stripe's message to the server a moment later, so look again shortly
  useEffect(() => {
    if (!new URLSearchParams(location.search).get('paid')) return;
    setPaidMsg(true); history.replaceState(null, '', location.pathname + location.hash);
    const timers = [2500, 6000, 12000].map(ms => setTimeout(onChanged, ms));
    return () => timers.forEach(clearTimeout);
  }, []);
  async function manage() {
    setErr('');
    try { const r = await api<{ url: string }>(`/circles/${circle.id}/billing-portal`, { body: {} }); window.location.href = r.url; }
    catch (e) { setErr(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.errors.generic); }
  }
  const pct = Math.min(100, (bill.archivedBytes / bill.quotaBytes) * 100);
  const full = bill.archivedBytes >= bill.quotaBytes, almost = !full && pct >= 80;
  return (
    <section className="rounded-2xl bg-card border border-line elevated-1 p-4 sm:p-5 space-y-2">
      <div className="flex items-center gap-3">
        <span className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="storage" className="w-5 h-5" /></span>
        <h3 className="font-bold text-ink">{t.storage}</h3>
      </div>
      <div className="h-2 rounded-full bg-line overflow-hidden" role="progressbar" aria-valuenow={bill.archivedBytes} aria-valuemax={bill.quotaBytes}>
        <div className={`h-full ${full ? 'bg-danger' : almost ? 'bg-gold' : 'bg-brand'}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="text-body">{fill(t.storUsedOf, { used: fmtBytes(bill.archivedBytes), total: fmtBytes(bill.quotaBytes) })}</p>
      {(full || almost) && <p role="status" className={`text-body rounded-lg p-2 ${full ? 'text-danger bg-danger/10' : 'text-gold-dark bg-gold/15'}`}>{full ? t.storFullMsg : t.storAlmost}</p>}
      <p className="text-body text-muted">{t.chatUsed}: <bdi dir="ltr">{fmtBytes(bill.chatBytes)}</bdi></p>
      <p className="text-body text-muted">{t.plan}: {t.plans[bill.plan]} · {t.sponsor}: {bill.sponsor ?? t.noSponsor}</p>
      <p className="text-preview text-muted">{t.storageNote}</p>
      {bill.status === 'readonly' && <p role="status" className="text-body text-gold-dark bg-gold/15 rounded-lg p-2">{t.readonlyNote}</p>}
      {bill.request?.status === 'open' && <p role="status" className="text-body text-green">{t.storRequestSent}</p>}
      {bill.request?.status === 'granted' && <p className="text-preview text-green inline-flex items-center gap-1"><Icon name="check" className="w-3.5 h-3.5" />{t.storGranted}</p>}
      {bill.request?.status === 'declined' && <p className="text-preview text-muted">{t.storDeclined}</p>}
      {paidMsg && <p role="status" className="text-body text-green bg-green-soft rounded-lg p-2">{t.payPaidThanks}</p>}
      {bill.periodEnd && bill.plan !== 'free' && <p className="text-preview text-muted">{t.payRenews}: <bdi dir="ltr">{bill.periodEnd.slice(0, 10)}</bdi></p>}
      {manager && bill.stripe && <button className="btn btn-ghost w-full" onClick={manage}>{t.payManage}</button>}
      {err && <p role="alert" className="text-body text-danger">{err}</p>}
      {manager
        ? <a className="btn w-full" href={`#/plans/${circle.id}`}>{t.storGetMore}</a>
        : <p className="text-preview text-muted">{t.storManagersOnly}</p>}

    </section>
  );
}

function Settings({ circle, me, reload, onLeft, openArchive, narrow, onOption, blocked, onBlock }: { circle: CircleDetail; me: Me; reload: () => void; onLeft: () => void; openArchive: () => void;
  /** One-to-one chat only: open the chat's own sheet for blocking, reporting or clearing (the same as the ⋮ menu). */ onOption?: (k: ChatOptionsPart) => void; blocked?: boolean; onBlock?: () => void;
  /** Rendered in the details pane beside the conversation, where the window's width says nothing useful. */ narrow?: boolean }) {
  const { t } = useI18n();
  const owner = circle.role === 'owner';
  const manager = owner || circle.role === 'admin';
  const [note, setNote] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState('');
  const [delError, setDelError] = useState('');
  const [bill, setBill] = useState<Billing | null>(null);
  useEffect(() => { api<Billing>(`/circles/${circle.id}/billing`).then(setBill).catch(() => {}); }, [circle.id]);
  const presence = usePresence(circle.kind === 'direct' ? [] : circle.members.filter(m => m.id !== me.id).map(m => m.id));

  const flash = (msg: string) => { setNote(msg); setTimeout(() => setNote(''), 1500); };
  async function patch(body: object) { await api(`/circles/${circle.id}`, { method: 'PATCH', body }); await reload(); flash(t.saved); }
  async function removeMember(uid: number) {
    await api(`/circles/${circle.id}/members/${uid}`, { method: 'DELETE' });
    if (uid === me.id) onLeft(); else reload();
  }
  async function setRole(uid: number, role: 'admin' | 'member') {
    await api(`/circles/${circle.id}/members/${uid}`, { method: 'PATCH', body: { role } }); reload();
  }
  async function transfer(uid: number) {
    if (!(await askConfirm(t.confirmTransfer))) return;
    await api(`/circles/${circle.id}/transfer`, { method: 'POST', body: { userId: uid } }); reload();
  }
  async function deleteCircle() {
    setDelError('');
    try { await api(`/circles/${circle.id}`, { method: 'DELETE', body: { confirm: typed } }); onLeft(); }
    catch (err) { setDelError(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
  }
  async function regenerate() { await api(`/circles/${circle.id}/invite/regenerate`, { method: 'POST', body: {} }); await reload(); flash(t.saved); }
  const [copied, setCopied] = useState(false);
  async function copy() {
    const code = circle.inviteCode ?? '';
    let ok = false;
    try { await navigator.clipboard.writeText(code); ok = true; } catch {
      // The clipboard API is refused when the page is not focused or not secure: the old way still copies from a click.
      const ta = document.createElement('textarea'); ta.value = code; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } ta.remove();
    }
    if (ok) { setCopied(true); setTimeout(() => setCopied(false), 2000); }
  }

  const [receipts, setReceipts] = useState(me.read_receipts === 1);
  async function setReceiptsOn(on: boolean) {
    setReceipts(on);
    try { await api('/me', { method: 'PATCH', body: { read_receipts: on } }); flash(t.saved); } catch { setReceipts(!on); }
  }

  const [sub, setSub] = useState<'members' | 'media' | 'settings'>('members');
  const inviteRef = useRef<HTMLElement>(null);
  // Asked for the invite (from the chat list): show Members and bring the invite card into view.
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<number>).detail !== circle.id) return;
      setSub('members');
      setTimeout(() => {
        const el = inviteRef.current;
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.remove('flash-ring'); void el.offsetWidth; el.classList.add('flash-ring');
      }, 60);
    };
    window.addEventListener('thikra:invite', on);
    // Mounted by that same request (the chat was not open yet): run it once now.
    // Mounted by the invite action itself (it leaves a one-time note): opening Group info any other way starts at the top.
    let asked = false; try { asked = sessionStorage.getItem('thikra_invite') === String(circle.id); sessionStorage.removeItem('thikra_invite'); } catch { /* no note */ }
    if (asked) on(new CustomEvent('thikra:invite', { detail: circle.id }));
    return () => window.removeEventListener('thikra:invite', on);
  }, [circle.id]);
  const [muteOpen, setMuteOpen] = useState(false);
  const [memberMenu, setMemberMenu] = useState<{ at: Anchor; items: MenuItem[]; name: string } | null>(null);
  const [photos, setPhotos] = useState<GalleryItem[] | null>(null);
  useEffect(() => { if (photos === null) api<GalleryItem[]>(`/circles/${circle.id}/media`).then(setPhotos).catch(() => setPhotos([])); }, [photos, circle.id]);
  async function setPref(body: object) { await api(`/circles/${circle.id}/prefs`, { method: 'PATCH', body }); await reload(); setMuteOpen(false); }
  const { lang } = useI18n();
  const when = (v: string) => toDate(v).toLocaleString(intlLocale(lang), { dateStyle: 'medium', timeStyle: 'short' });
  const muteLabel = circle.muted ? (circle.mutedUntil ? `${t.infoMutedUntil} ${when(circle.mutedUntil)}` : t.infoMutedAlways) : t.infoNotMuted;
  const direct = circle.kind === 'direct';
  const peer = direct ? circle.members.find(m => m.id !== me.id) : undefined;   // the other person in a one-to-one chat
  const sections = circle.kind === 'direct' ? (['settings'] as const) : (['members', 'media', 'settings'] as const);
  // WhatsApp's Group info is ONE scrolling list, no tabs: media first, then the chat's settings, the members, and the
  // ways out at the end. The sections keep their places in the code and are put in that order with flex `order`.
  const ORDER = { media: 'order-2', settings: 'order-3', members: 'order-4', end: 'order-5' } as const;
  const show = (k: keyof typeof ORDER, extra = 'space-y-4') => `${extra} ${ORDER[k]}`;
  void sub; void sections;

  return (
    <div className="tab-scroll h-full overflow-y-auto flex flex-col gap-4 pb-4">
      <section className="order-1 text-center pt-2 flex flex-col items-center">
        {(() => {
          const title = (
            <>
              <h3 className="mt-4 text-panel font-bold !text-ink tracking-tight break-words">{circle.name}</h3>
              {direct ? (!blocked && peer && <p className="mt-1 text-body text-muted"><PresenceLine userId={peer.id} /></p>) : (
              <p className="mt-1 text-body text-muted">{circle.kind === 'circle' ? t.infoKindCircle : circle.kind === 'group' ? t.infoKindGroup : ''}{circle.kind !== 'direct' && ' · '}{circle.members.length === 1 ? t.oneMember : t.infoMembersCount.replace('{n}', String(circle.members.length))}</p>
              )}
            </>
          );
          return circle.kind === 'direct'
            ? <><Avatar name={circle.name} kind={circle.kind} photo={circle.photo} person={(() => { const o = circle.members.find(x => x.id !== me.id); return o ? { id: o.id, avatarAt: o.avatarAt } : null; })()} className="w-20 h-20 text-panel" />{title}</>
            : <GroupFace circle={circle} canEdit={manager || circle.editPolicy === 'all'} reload={reload} onError={code => flash(t.errors[code] ?? t.errors.generic)} title={title} />;
        })()}
        {manager && !!circle.joinRequests && (
          <button className="mt-3 inline-flex items-center gap-2 h-9 px-4 rounded-full bg-gold/15 text-gold-dark text-body font-bold hover:bg-gold/25 transition-colors duration-[var(--dur-instant)]" onClick={() => setSub('settings')}>
            <Icon name="group" className="w-4 h-4" />{t.pendingRequests} ({circle.joinRequests})
          </button>
        )}
        <div className={`mt-5 w-full max-w-md grid gap-2 ${circle.kind !== 'direct' ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {([
            [circle.muted ? 'mute' : 'bell', circle.muted ? t.infoMuted : t.infoMute, !!circle.muted, () => circle.muted ? setPref({ muted: false }) : setMuteOpen(true)],
            [circle.favourite ? 'star-fill' : 'star', t.infoFavourite, !!circle.favourite, () => setPref({ favourite: !circle.favourite })],
            ...(circle.kind !== 'direct' ? [['plus', t.infoInvite, false, () => inviteRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })] as const] : []),
          ] as const).map(([ic, label, on, fn]) => (
            <button key={label} aria-pressed={on} onClick={fn}
              className={`group/qa flex flex-col items-center gap-1.5 py-3 rounded-2xl border text-body transition-[background-color,border-color,box-shadow] duration-[var(--dur-fast)]
                ${on ? 'bg-green-soft border-green/40 text-green font-bold' : 'bg-card border-line text-ink hover:border-green/40 hover:shadow-[var(--shadow-e2)]'} elevated-1`}>
              <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${on ? 'bg-brand text-white' : 'bg-green-soft text-green'}`}><Icon name={ic} className="w-[18px] h-[18px]" /></span>
              {label}
            </button>
          ))}
        </div>
      </section>
      {/* WhatsApp's contact info: the person's "About" line right under their name. */}
      {peer?.about && (
        <section className="order-1 info-about card px-4 py-3">
          <span className="block text-preview text-muted">{t.about.label}</span>
          <p className="mt-0.5 text-body text-ink break-words" dir="auto" data-about>{peer.about}</p>
        </section>
      )}
      {bill && circle.kind === 'circle' && bill.archivedBytes / bill.quotaBytes >= 0.8 && (
        <button className="order-1 text-body rounded-xl p-3 bg-gold/15 text-gold-dark text-start flex items-center gap-2" onClick={() => setSub('media')}><Icon name="alert" className="w-4 h-4 shrink-0" />{bill.archivedBytes >= bill.quotaBytes ? t.storFullMsg : t.storAlmost}</button>
      )}
      <section className={show('settings', 'rounded-2xl bg-card border border-line elevated-1 overflow-hidden')}>
        <button className="row-interactive w-full flex items-center gap-3 p-4 text-start" onClick={() => setMuteOpen(true)}>
          <span className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name={circle.muted ? 'mute' : 'bell'} className="w-5 h-5" /></span>
          <span className="flex-1 min-w-0"><b className="block text-ink">{t.infoNotifications}</b><span className="block text-preview text-muted">{t.infoNotifNote}</span></span>
          <span className="text-body text-muted shrink-0">{muteLabel}</span>
          <Icon name="chevron" className="w-4 h-4 text-muted -rotate-90 rtl:rotate-90 shrink-0" />
        </button>
      </section>
      {circle.kind === 'circle' && manager && <div className={show('settings', '')}><StoryCard circle={circle} reload={reload} /></div>}
      {circle.kind === 'circle' && (
        <section className={show('settings', 'rounded-2xl bg-card border border-line elevated-1 overflow-hidden')}>
          <h3 className="px-4 pt-4 pb-1 text-preview font-medium text-muted">{t.thekraHead}</h3>
          <ul className="divide-y divide-line">
            {([
              ['archive', t.thekraArchive, circle.agentActive ? t.agentOn : t.agentOff, openArchive, null],
              ['album', t.thekraAlbums, '', openArchive, null],
              ['book', t.bookButton, '', null, `/api/circles/${circle.id}/book?year=${new Date().getFullYear()}&lang=${lang}`],
              ['envelope', t.thekraSealed, '', null, '#/sealed'],
            ] as const).map(([ic, label, note, fn, href]) => {
              const inner = <>
                <span className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name={ic} className="w-5 h-5" /></span>
                <span className="flex-1 min-w-0 text-ink">{label}</span>
                {note && <span className="text-body text-muted shrink-0">{note}</span>}
                <Icon name={href && href.startsWith('/api') ? 'arrow-out' : 'chevron'} className={`w-4 h-4 text-muted shrink-0 ${href && href.startsWith('/api') ? 'rtl:-scale-x-100' : '-rotate-90 rtl:rotate-90'}`} />
              </>;
              return <li key={label}>{href
                ? <a className="row-interactive flex items-center gap-3 px-4 py-3" href={href} {...(href.startsWith('/api') ? { target: '_blank', rel: 'noopener' } : {})}>{inner}</a>
                : <button className="row-interactive w-full flex items-center gap-3 px-4 py-3 text-start" onClick={fn!}>{inner}</button>}</li>;
            })}
          </ul>
          <p className="px-4 py-3 text-preview text-muted border-t border-line">{t.thekraNote}</p>
        </section>
      )}
      <div className={show('settings')}>
      {manager && circle.kind !== 'direct' && <GroupRules circle={circle} patch={patch} reload={reload} />}
      {/* An encrypted group can never become a family circle (the server cannot read it, and a chat's type is fixed at creation), so it is not offered. */}
      {circle.kind === 'group' && owner && !circle.encrypted && (
        <section className="rounded-2xl bg-card border border-line elevated-1 p-4 space-y-2">
          <button className="btn w-full flex items-center justify-center gap-2" onClick={async () => {
            try { await api(`/circles/${circle.id}/convert`, { method: 'POST', body: {} }); await reload(); flash(t.saved); }
            catch (err) { flash(t.errors[err instanceof ApiError ? err.code : 'generic'] ?? t.errors.generic); }
          }}><Icon name="heart" className="w-4 h-4" />{t.convertToCircle}</button>
          <p className="text-body text-muted">{t.convertNote}</p>
        </section>
      )}
      {circle.kind === 'group' && owner && circle.encrypted && (
        <section className="rounded-2xl bg-card border border-line elevated-1 p-4 flex items-start gap-3">
          <Icon name="lock" className="w-5 h-5 text-green shrink-0 mt-0.5" />
          <p className="text-body text-muted">{t.e2ee.noConvert}</p>
        </section>
      )}
      <section className="rounded-2xl bg-card border border-line elevated-1 px-4 py-2">
        <Toggle checked={receipts} onChange={setReceiptsOn} label={t.readReceipts} note={<span className="text-body">{t.readReceiptsNote}</span>} />
      </section>
      {circle.kind === 'circle' && (
        <Fold icon="shield" title={t.agentInfoTitle}>
          <div className={`grid gap-3 ${narrow ? '' : 'md:grid-cols-2'}`}>
            <div className="rounded-xl bg-paper border border-line p-3.5 space-y-2">
              <p className="text-body font-bold text-ink flex items-center gap-1.5"><Icon name="sparkle" className="w-4 h-4 text-green" />{t.agentReadsTitle}</p>
              <ul className="text-body space-y-1.5">{t.agentReads.map(x => <li key={x} className="flex items-start gap-2"><Icon name="check" className="w-4 h-4 text-green shrink-0 mt-0.5" /><span>{x}</span></li>)}</ul>
            </div>
            <div className="rounded-xl bg-paper border border-line p-3.5 space-y-2">
              <p className="text-body font-bold text-ink flex items-center gap-1.5"><Icon name="lock" className="w-4 h-4 text-danger" />{t.agentNeverTitle}</p>
              <ul className="text-body space-y-1.5">{t.agentNever.map(x => <li key={x} className="flex items-start gap-2"><Icon name="x" className="w-4 h-4 text-danger shrink-0 mt-0.5" /><span>{x}</span></li>)}</ul>
            </div>
          </div>
        </Fold>
      )}
      {manager && !direct && (
        <section className="rounded-2xl bg-card border border-line elevated-1 p-4 sm:p-5 space-y-4">
          {circle.kind === 'circle' && <Toggle checked={!!circle.agentActive} onChange={v => patch({ agentActive: v })} label={t.agentMode} note={<span className="text-body">{t.agentModeHelp}</span>} />}
          {circle.kind === 'circle' && !!circle.agentActive && (
            <>
              <Toggle checked={circle.agentMode === 'nightly'} onChange={v => patch({ agentMode: v ? 'nightly' : 'live', ...(v && !circle.timezone && deviceZone() ? { timezone: deviceZone() } : {}) })} label={t.agentNightly} note={<span className="text-body">{t.agentNightlyHelp}</span>} />
              {circle.agentMode === 'nightly' && (
                <div>
                  <span className="block text-body font-medium mb-1.5">{t.timezoneLabel}</span>
                  <Picker label={t.timezoneLabel} value={circle.timezone ?? 'Asia/Dubai'} onChange={v => patch({ timezone: v })}
                    options={[...new Set([circle.timezone ?? 'Asia/Dubai', ...ZONES])].map(z => ({ value: z, label: z.replace('_', ' ') }))} />
                </div>
              )}
            </>
          )}
          <div className={`grid gap-4 ${narrow ? '' : 'md:grid-cols-2'}`}>
            {circle.kind === 'circle' && <div>
              <span className="block text-body font-medium mb-1.5">{t.sensitivity}</span>
              <Picker label={t.sensitivity} value={circle.sensitivity} onChange={v => patch({ sensitivity: v })}
                options={(['strict', 'medium', 'lenient'] as const).map(v => ({ value: v, label: t.sens[v] }))} />
            </div>}
            <div>
              <span className="block text-body font-medium mb-1.5">{t.invitePolicy}</span>
              <Picker label={t.invitePolicy} value={circle.invitePolicy} onChange={v => patch({ invitePolicy: v })}
                options={(['admins', 'members'] as const).map(v => ({ value: v, label: t.invitePolicies[v] }))} />
            </div>
          </div>
          <Toggle checked={circle.inviteEnabled} onChange={v => patch({ inviteEnabled: v })} label={t.inviteEnabled} />
          {/* GRP-02: how long a link lives, and what a newcomer may read. A family circle's past is never hidden. */}
          {circle.inviteEnabled && (
            <div>
              <span className="block text-body font-medium mb-1.5">{t.priv.inviteLife}</span>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t.priv.inviteLife}>
                {([null, 1, 7, 30] as Array<number | null>).map(d => {
                  const on = d === null ? !circle.inviteExpiresAt : false;
                  return <button key={String(d)} type="button" role="radio" aria-checked={on}
                    className={`btn btn-ghost !py-1 ${on ? '!border-green !text-green font-bold' : ''}`}
                    onClick={() => api(`/circles/${circle.id}/invite/expiry`, { method: 'PUT', body: { days: d } }).then(reload).catch(() => {})}>
                    {d === null ? t.priv.inviteForever : d === 1 ? t.priv.inviteDay1 : t.priv.inviteDays.replace('{n}', String(d))}
                  </button>;
                })}
              </div>
              {circle.inviteExpiresAt && <p className="mt-1 text-preview text-muted">{t.priv.inviteEndsOn.replace('{date}', toDate(circle.inviteExpiresAt).toLocaleString(intlLocale(lang), { dateStyle: 'medium', timeStyle: 'short' }))}</p>}
            </div>
          )}
          {circle.kind !== 'circle' && (
            <div>
              <span className="block text-body font-medium mb-1.5">{t.priv.historyHead}</span>
              <Picker label={t.priv.historyHead} value={circle.historyPolicy ?? 'all'} onChange={v => patch({ historyPolicy: v })}
                options={[{ value: 'all', label: t.priv.historyAll }, { value: 'since_join', label: t.priv.historySince }]} />
              <p className="mt-1 text-preview text-muted">{t.priv.historyNote}</p>
            </div>
          )}
        </section>
      )}

      </div>
      <div className={show('members')}>
      {direct ? null : circle.inviteCode ? (
        <section ref={inviteRef} className="scroll-mt-4 rounded-2xl bg-card border border-line elevated-1 p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-green-soft text-green flex items-center justify-center shrink-0"><Icon name="plus" className="w-5 h-5" /></span>
            <span className="min-w-0"><b className="block text-ink">{t.invite}</b><span className="block text-body text-muted">{t.shareCode}</span></span>
          </div>
          <div className="flex gap-2">
            <code className="flex-1 h-12 rounded-xl bg-paper border border-dashed border-line flex items-center justify-center text-title tracking-[0.2em] font-bold text-ink select-all" dir="ltr">{circle.inviteCode}</code>
            <button className={`btn btn-ghost h-12 !rounded-xl min-w-[7.5rem] transition-colors duration-[var(--dur-fast)] ${copied ? '!bg-green-soft !border-green' : ''}`} onClick={copy} aria-live="polite"><Icon name={copied ? 'check' : 'copy'} className="w-4 h-4" />{copied ? t.copied : t.copy}</button>
          </div>
          <ContactInvite circle={circle} />
          {manager && <button className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-preview font-bold text-green hover:bg-green-soft transition-colors duration-[var(--dur-instant)]" onClick={regenerate}><Icon name="refresh" className="w-3.5 h-3.5" />{t.regenerate}</button>}
        </section>
      ) : !circle.inviteEnabled && <p className="text-body text-muted text-center">{t.inviteOff}</p>}

      </div>
      <div className={show('media')}>
        {narrow && (
          // WhatsApp's chat info: the heading opens Media, links and docs beside the chat; the tiles under it are a taste.
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('thikra:chat-panel', { detail: 'media' }))}
            className="w-full -mt-1 mb-2 px-1 py-2 flex items-center gap-2 text-start rounded-lg hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]">
            <span className="flex-1 text-body text-muted">{t.mediaTitle}</span>
            {photos && photos.length > 0 && <span className="text-preview text-muted tabular-nums">{photos.length}</span>}
            <Icon name="chevron" className="w-4 h-4 text-muted -rotate-90 rtl:rotate-90" />
          </button>
        )}
        {photos === null ? <GridSkeleton tiles={6} className="grid-cols-3 gap-1" />
          : photos.length === 0 ? <p className="text-body text-muted text-center">{t.infoMediaNone}</p> : (
          <ul className={`grid gap-1.5 ${narrow ? 'grid-cols-3' : 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6'}`}>
            {(narrow ? photos.slice(0, 3) : photos).map(g => (
              <li key={g.id}>{g.kind === 'file'
                ? <a className="h-full min-h-24 flex flex-col items-center justify-center gap-1.5 p-2 rounded-xl border border-line bg-card text-preview text-center break-all hover:bg-green-soft transition-colors duration-[var(--dur-instant)]" href={`/api/media/${g.id}`} download={g.name ?? 'file'}><Icon name="file" className="w-6 h-6 text-green" /><span className="line-clamp-2">{g.name}</span></a>
                : <a className="group/m relative block aspect-square overflow-hidden rounded-xl bg-line" href={`/api/media/${g.id}`} target="_blank" rel="noopener">
                    <img alt={g.name ?? ''} loading="lazy" decoding="async" className="w-full h-full object-cover transition-transform duration-[var(--dur-slow)] ease-[var(--ease-standard)] group-hover/m:scale-105" {...sharpSrc(g, '(min-width: 1280px) 14vw, (min-width: 1024px) 18vw, (min-width: 640px) 25vw, 33vw')} />
                    {g.kind === 'video' && <span className="absolute bottom-1.5 start-1.5 w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center"><Icon name="play" className="w-3 h-3" /></span>}
                  </a>}</li>
            ))}
          </ul>
        )}
      {bill && circle.kind === 'circle' && <StorageCard circle={circle} bill={bill} manager={manager} onChanged={() => api<Billing>(`/circles/${circle.id}/billing`).then(setBill).catch(() => {})} />}

      </div>
      <div className={show('members')}>
      {circle.kind !== 'direct' && (manager || circle.invitePolicy === 'members') && <AddMembers circle={circle} reload={reload} />}
      {/* WhatsApp's member list: a row per person (photo, name, their about line), the role as a small tag at the end,
          and what you can do to them in a menu from the row (click, or right-click), not a line of underlined links. */}
      {!direct && <section className="card py-2 mt-3">
        <h3 className="px-4 pt-2 pb-1 text-body text-muted">{memberCount(circle.members.length, lang, t.members)}</h3>
        <ul>
          {[...circle.members].sort((x, y) => Number(y.id === me.id) - Number(x.id === me.id)).map(m => {
            const self = m.id === me.id;
            const canRemove = m.role !== 'owner' && (self || owner || (manager && m.role === 'member'));
            const actions: MenuItem[] = [
              ...(!self ? [{ icon: 'chats' as const, label: t.messagePrivately, onSelect: () => { api<{ id: number }>('/direct', { body: { userId: m.id } }).then(r => { location.hash = `/circle/${r.id}`; }).catch(() => {}); } }] : []),
              ...(owner && !self && m.role !== 'owner' ? [
                { icon: 'key' as const, label: m.role === 'admin' ? t.demote : t.promote, onSelect: () => setRole(m.id, m.role === 'admin' ? 'member' : 'admin') },
                { icon: 'forward' as const, label: t.transferOwner, onSelect: () => transfer(m.id) },
              ] : []),
              ...(canRemove ? ['sep' as const, { icon: (self ? 'arrow-out' : 'x') as 'x', label: self ? t.leave : t.remove, danger: true, onSelect: async () => { if (await askConfirm(self ? t.infoExitNote : t.removeAsk.replace('{name}', m.name), { danger: true, confirmLabel: self ? t.leave : t.remove })) removeMember(m.id); } }] : []),
            ];
            const open = (at: Anchor) => actions.length && setMemberMenu({ at, items: actions, name: m.name });
            return (
              <li key={m.id}>
                <div role={actions.length ? 'button' : undefined} tabIndex={actions.length ? 0 : undefined}
                  className={`flex items-center gap-3 px-4 py-2.5 ${actions.length ? 'row-interactive cursor-pointer' : ''}`}
                  onClick={e => open(e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e.currentTarget); } }}
                  onContextMenu={e => { if (!actions.length) return; e.preventDefault(); open({ x: e.clientX, y: e.clientY }); }}>
                  <span className="relative shrink-0">
                    <PersonAvatar id={m.id} name={m.name} avatarAt={m.avatarAt} className="w-10 h-10 text-body" />
                    {!self && presence.get(m.id)?.online && <span role="img" aria-label={t.online} title={t.online} className="absolute bottom-0 end-0 w-3 h-3 rounded-full bg-green ring-2 ring-[var(--color-card)]" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-title text-ink"><bdi>{self ? t.youLabel : m.name}</bdi></span>
                    {/* Isolated, not dir="auto" on the line: an Arabic About was pushed to the far edge, away from the name it belongs to. */}
                    {m.about && <span className="block text-preview text-muted truncate" title={m.about} data-about><bdi>{m.about}</bdi></span>}
                  </span>
                  {m.role === 'owner' && <span className="shrink-0 text-caption px-1.5 py-0.5 rounded bg-gold/15 text-gold-dark">{t.owner}</span>}
                  {m.role === 'admin' && <span className="shrink-0 text-caption px-1.5 py-0.5 rounded bg-green-soft text-green">{t.roleAdmin}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      </section>}
      {memberMenu && <Menu at={memberMenu.at} label={memberMenu.name} items={memberMenu.items} align="end" onClose={() => setMemberMenu(null)} />}
      {circle.kind === 'circle' && <PeoplePanel circle={circle} manager={manager} />}
      </div>
<div className={show('end')}>
      {/* WhatsApp's ways out at the end of Group info: plain rows, a red icon and red words, no red slab of a button. */}
      {direct && onOption && (
        // WhatsApp's end of Contact info: block, report, clear, each a plain red row that opens the same sheet as the ⋮ menu.
        <section className="card overflow-hidden" aria-label={t.dangerZone}>
          <button className="danger-row" onClick={async () => {
            // WhatsApp asks one short question here; unblocking needs none.
            if (!onBlock) { onOption('block'); return; }
            if (blocked || await askConfirm(t.req.blockConfirm.replace('{name}', circle.name), { danger: true, confirmLabel: t.block })) onBlock();
          }}><Icon name="ban" className="w-5 h-5 shrink-0" /><span>{blocked ? t.unblock : t.block} <bdi>{circle.name}</bdi></span></button>
          <button className="danger-row" onClick={() => onOption('report')}><Icon name="alert" className="w-5 h-5 shrink-0" /><span>{t.priv.reportHead} <bdi>{circle.name}</bdi></span></button>
          <button className="danger-row" onClick={() => onOption('clear')}><Icon name="trash" className="w-5 h-5 shrink-0" />{t.clearChat}</button>
          {owner && <button className="danger-row" onClick={() => { setDeleting(true); setTyped(''); setDelError(''); }}><Icon name="trash" className="w-5 h-5 shrink-0" />{circle.kind === 'circle' ? t.deleteCircle : t.deleteGroup}</button>}
        </section>
      )}
      {!direct && (owner || circle.role !== 'owner') && (
        <section className="card overflow-hidden" aria-label={t.dangerZone}>
          {circle.kind !== 'direct' && circle.role !== 'owner' && (
            <button className="danger-row" onClick={async () => { if (await askConfirm(t.infoExitNote, { danger: true })) removeMember(me.id); }}>
              <Icon name="arrow-out" className="w-5 h-5 shrink-0 rtl:-scale-x-100" />{t.infoExit}
            </button>
          )}
          {owner && (
            <button className="danger-row" onClick={() => { setDeleting(true); setTyped(''); setDelError(''); }}>
              <Icon name="trash" className="w-5 h-5 shrink-0" />{circle.kind === 'circle' ? t.deleteCircle : t.deleteGroup}
            </button>
          )}
        </section>
      )}
      {deleting && (
        <Dialog onClose={() => setDeleting(false)} label={circle.kind === 'circle' ? t.deleteCircle : t.deleteGroup}>
          <h2 className="text-title font-bold text-danger">{circle.kind === 'circle' ? t.deleteCircle : t.deleteGroup}</h2>
          <p className="text-body text-muted mt-2">{circle.kind === 'circle' ? t.deleteCircleWarn : t.deleteGroupWarn}</p>
          <p className="font-bold my-2">{circle.name}</p>
          <input className="field" autoFocus value={typed} onChange={e => setTyped(e.target.value)} aria-label={circle.name} />
          {delError && <p role="alert" className="text-body text-danger mt-2">{delError}</p>}
          <div className="mt-4 flex gap-2">
            <button className="btn btn-ghost flex-1" onClick={() => setDeleting(false)}>{t.cancel}</button>
            <button className="btn !bg-red-700 flex-1" disabled={typed.trim() !== circle.name} onClick={deleteCircle}>{t.deleteForever}</button>
          </div>
        </Dialog>
      )}

      {circle.createdAt && <p className="text-preview text-muted text-center">{t.infoCreated} {toDate(circle.createdAt).toLocaleDateString(intlLocale(lang), { dateStyle: 'long' })}</p>}
      </div>
      {/* One Notifications box for mute and for what to be told about: the same one the ⋮ menu opens. */}
      {muteOpen && <ChatOptions circle={circle} meId={me.id} reload={reload} onClose={() => setMuteOpen(false)} focus="notify" />}
      {note && <p role="status" className="order-6 text-center text-body text-green">{note}</p>}
    </div>
  );
}

/** "2 عضو" is not Arabic: two is its own word, 3 to 10 take the plural, 11 and up the singular with -an. Other languages: "{n} members". */
function memberCount(n: number, lang: Lang, members: string): string {
  if (lang !== 'ar') return `${n} ${members}`;
  if (n === 2) return 'عضوان';
  const k = n % 100;
  return k >= 3 && k <= 10 ? `${n} أعضاء` : `${n} عضواً`;
}

/** The panel at the end of the chat that WhatsApp opens for Message info; Esc or ✕ closes it. */
function MessageInfoPanel({ slot, label, closeLabel, onClose, children }: { slot: HTMLElement | null; label: string; closeLabel: string; onClose: () => void; children: React.ReactNode }) {
  if (!slot) return null;
  return createPortal(<SidePanel label={label} closeLabel={closeLabel} onClose={onClose}>{children}</SidePanel>, slot);
}

/** WhatsApp Web's panel at the end of a chat: ✕ and its name in a bar, then what it holds. Esc closes it. */
function SidePanel({ label, closeLabel, onClose, children }: { label: string; closeLabel: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"], [role="menu"]')) { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <aside aria-label={label} className="side-panel w-[380px] xl:w-[400px] shrink-0 flex flex-col min-h-0 border-s border-line bg-paper animate-slide-in [--slide-from:0.75rem]">
      <div className="h-[60px] shrink-0 px-4 flex items-center gap-6 bg-[var(--color-rail)] border-b border-line">
        <button onClick={onClose} aria-label={closeLabel} title={closeLabel}
          className="w-9 h-9 shrink-0 rounded-full text-ink hover:bg-[var(--color-selected)] flex items-center justify-center transition-colors duration-[var(--dur-instant)]">
          <Icon name="x" className="w-5 h-5" />
        </button>
        <b className="min-w-0 flex-1 truncate text-title font-medium text-ink">{label}</b>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
    </aside>
  );
}

/** A short date the way WhatsApp's search lists it: the time today, Yesterday, the weekday this week, else the date. */
function shortDay(iso: string, lang: Lang, t: { yesterday: string }) {
  const d = toDate(iso), now = new Date(), loc = intlLocale(lang);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return d.toLocaleTimeString(loc, { hour: 'numeric', minute: '2-digit' });
  if (diff === 1) return t.yesterday;
  if (diff < 7) return d.toLocaleDateString(loc, { weekday: 'long' });
  return d.toLocaleDateString(loc, { day: 'numeric', month: 'numeric', year: 'numeric' });
}

/** The words that matched, in green, as WhatsApp marks them in its search results. */
function marked(text: string, q: string) {
  const n = q.trim();
  if (n.length < 2) return text;
  const i = text.toLocaleLowerCase().indexOf(n.toLocaleLowerCase());
  if (i < 0) return text;
  const from = Math.max(0, i - 40), lead = from > 0 ? '…' : '';
  return <>{lead}{text.slice(from, i)}<b className="font-semibold text-[var(--color-brand)]">{text.slice(i, i + n.length)}</b>{text.slice(i + n.length)}</>;
}

/** Search messages, or this chat's starred messages: the box at the top (search only), then one row per message. */
function MsgResults({ meId, kind, circleName, query, setQuery, results, lineOf, onJump }: {
  meId: number; kind: 'search' | 'starred'; circleName: string; query: string; setQuery: (q: string) => void; results: Message[];
  lineOf: (m: Message) => React.ReactNode; onJump: (id: number) => void;
}) {
  const { t, lang } = useI18n();
  const short = kind === 'search' && query.trim().length < 2;
  return (
    <>
      {kind === 'search' && (
        <div className="sticky top-0 z-10 bg-paper px-3 py-2 border-b border-line">
          <label className="flex items-center gap-3 h-10 px-4 rounded-lg bg-[var(--color-input)] border border-transparent focus-within:border-[var(--color-brand)]">
            <Icon name="search" className="w-[18px] h-[18px] text-muted shrink-0" />
            <input autoFocus type="search" value={query} placeholder={t.search} aria-label={t.searchMsgs} spellCheck={false} autoComplete="off"
              onChange={e => setQuery(e.target.value)} className="bare-input flex-1 min-w-0 bg-transparent text-body text-ink placeholder:text-muted" />
          </label>
        </div>
      )}
      {short
        ? <p className="px-10 pt-14 text-center text-body text-muted">{t.searchHint.replace('{name}', circleName)}</p>
        : results.length === 0
          ? kind === 'starred'
            ? <div className="px-10 pt-14 flex flex-col items-center text-center gap-3">
                <span className="w-16 h-16 rounded-full bg-green-soft text-green flex items-center justify-center"><Icon name="star" className="w-8 h-8" /></span>
                <p className="text-body text-muted">{t.starredNone}</p>
              </div>
            : <p className="px-10 pt-14 text-center text-body text-muted">{t.noResults}</p>
          : (
            <ul>
              {results.map(r => {
                const line = lineOf(r);
                return (
                  <li key={r.id}>
                    <button type="button" onClick={() => onJump(r.id)}
                      className="w-full text-start px-6 py-3 border-b border-line hover:bg-[var(--color-selected)] transition-colors duration-[var(--dur-instant)]">
                      <span className="block text-preview text-muted tabular-nums" dir="auto">{shortDay(r.createdAt, lang, t)}</span>
                      <span dir="auto" className="block text-body text-ink line-clamp-2 break-words">
                        {(r.userId === meId || r.author) && <span className="text-muted"><bdi>{r.userId === meId ? t.youLabel : r.author}</bdi>: </span>}
                        {typeof line === 'string' ? marked(line, kind === 'search' ? query : '') : line}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
    </>
  );
}

/** "This month", then each earlier month by name, as WhatsApp heads its media. */
function byMonth<T extends { createdAt: string }>(items: T[], lang: Lang, thisMonth: string) {
  const now = new Date(), out: Array<{ title: string; items: T[] }> = [];
  for (const it of items) {
    const d = toDate(it.createdAt);
    const title = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() ? thisMonth
      : d.toLocaleDateString(intlLocale(lang), d.getFullYear() === now.getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' });
    const last = out[out.length - 1];
    if (last && last.title === title) last.items.push(it); else out.push({ title, items: [it] });
  }
  return out;
}

/** Media, links and docs: three tabs, each grouped by month, newest first. Picking one shows it in the chat. */
/** On a gallery photo kept with a memory: a small label that opens the event (its title as the tooltip). */
function MemoryBadge({ title, onOpen }: { title: string; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onOpen} title={title} aria-label={`${t.inEvent}: ${title}`} data-testid="gallery-memory"
      className="absolute top-1 start-1 max-w-[85%] inline-flex items-center gap-1 h-6 px-2 rounded-full bg-black/60 text-white text-caption font-bold hover:bg-black/75">
      <Icon name="calendar" className="w-3 h-3 shrink-0" /><span className="truncate">{t.inEvent}</span>
    </button>
  );
}

function MediaPanel({ gallery, msgs, onJump, onMemory }: { gallery: GalleryItem[]; msgs: Message[]; onJump: (id: number) => void; onMemory?: (entryId: number) => void }) {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState<'media' | 'docs' | 'links'>('media');
  const newest = <T extends { createdAt: string }>(a: T[]) => [...a].sort((x, y) => toDate(y.createdAt).getTime() - toDate(x.createdAt).getTime());
  const media = newest(gallery.filter(g => g.kind !== 'file'));
  const docs = newest(gallery.filter(g => g.kind === 'file'));
  const links = useMemo(() => newest(msgs.flatMap(m => {
    if (m.deleted || !m.body) return [];
    const seen = new Set<string>();
    return splitLinks(plainText(m.body)).filter(p => p.href && !seen.has(p.href) && seen.add(p.href))
      .map(p => ({ id: `${m.id}-${p.href}`, href: p.href!, messageId: m.id, createdAt: m.createdAt,
        title: m.card && typeof m.card === 'object' && m.card.type === 'link' && m.card.url.replace(/\/$/, '') === p.href!.replace(/\/$/, '') ? m.card.title : '' }));
  })), [msgs]);   // eslint-disable-line react-hooks/exhaustive-deps
  const tabs = [['media', t.mediaTabs.media], ['docs', t.mediaTabs.docs], ['links', t.mediaTabs.links]] as const;
  const head = (title: string) => <h3 className="px-6 pt-5 pb-3 text-preview font-medium text-muted">{title}</h3>;
  const empty = (word: string) => <p className="px-10 pt-14 text-center text-body text-muted">{word}</p>;
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  return (
    <>
      <div role="tablist" aria-label={t.mediaTitle} className="sticky top-0 z-10 flex bg-paper border-b border-line">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex-1 h-12 text-body font-medium border-b-[3px] transition-colors duration-[var(--dur-instant)] ${tab === k ? 'border-[var(--color-brand)] text-[var(--color-brand)]' : 'border-transparent text-muted hover:text-ink'}`}>{label}</button>
        ))}
      </div>
      {tab === 'media' && (media.length === 0 ? empty(t.noMedia) : byMonth(media, lang, t.facet.month).map(g => (
        <section key={g.title}>
          {head(g.title)}
          <ul className="grid grid-cols-3 gap-1 px-4">
            {g.items.map(it => (
              <li key={it.id} className="relative">
                <button type="button" title={it.name ?? ''} onClick={() => onJump(it.messageId)}
                  className="relative block w-full aspect-square overflow-hidden rounded-md bg-line hover:opacity-90 transition-opacity duration-[var(--dur-instant)]">
                  <img alt={it.name ?? ''} loading="lazy" decoding="async" className="w-full h-full object-cover" {...sharpSrc(it, '120px')} />
                  {it.kind === 'video' && <span className="absolute bottom-1 start-1 w-6 h-6 rounded-full bg-black/50 text-white flex items-center justify-center"><Icon name="play" className="w-3 h-3" /></span>}
                </button>
                {it.entryId && onMemory && <MemoryBadge title={shownTitle(it.entryTitle ?? '', t.archMediaTitle)} onOpen={() => onMemory(it.entryId!)} />}
              </li>
            ))}
          </ul>
        </section>
      )))}
      {tab === 'docs' && (docs.length === 0 ? empty(t.noDocs) : byMonth(docs, lang, t.facet.month).map(g => (
        <section key={g.title}>
          {head(g.title)}
          <ul className="px-4 space-y-2">
            {g.items.map(it => (
              <li key={it.id} className="flex items-center gap-3 rounded-lg bg-[var(--color-input)] px-3 py-2.5">
                <span className="w-10 h-10 shrink-0 rounded-md bg-paper text-muted flex items-center justify-center"><Icon name="file" className="w-5 h-5" /></span>
                <button type="button" onClick={() => onJump(it.messageId)} className="min-w-0 flex-1 text-start">
                  <span dir="auto" className="block truncate text-body text-ink">{it.name ?? t.fileWord}</span>
                  <span className="block text-preview text-muted">{sizeText(it.size)} · {toDate(it.createdAt).toLocaleDateString(intlLocale(lang))}</span>
                </button>
                <a href={`/api/media/${it.id}`} download={it.name ?? 'file'} aria-label={t.download} title={t.download}
                  className="w-9 h-9 shrink-0 rounded-full text-muted hover:bg-[var(--color-selected)] flex items-center justify-center"><Icon name="down" className="w-5 h-5" /></a>
              </li>
            ))}
          </ul>
        </section>
      )))}
      {tab === 'links' && (links.length === 0 ? empty(t.noLinks) : byMonth(links, lang, t.facet.month).map(g => (
        <section key={g.title}>
          {head(g.title)}
          <ul className="px-4 space-y-2">
            {g.items.map(it => (
              <li key={it.id} className="flex items-center gap-3 rounded-lg bg-[var(--color-input)] px-3 py-2.5">
                <span className="w-10 h-10 shrink-0 rounded-md bg-paper text-muted flex items-center justify-center"><Icon name="link" className="w-5 h-5" /></span>
                <button type="button" onClick={() => onJump(it.messageId)} className="min-w-0 flex-1 text-start">
                  <span dir="auto" className="block truncate text-body text-ink">{it.title || host(it.href)}</span>
                  <span dir="ltr" className="block truncate text-preview text-[var(--color-brand)]">{it.href}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )))}
    </>
  );
}
