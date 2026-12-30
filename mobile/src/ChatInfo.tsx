// A chat's info page, laid out as WhatsApp's: the picture and name, quick buttons, then blocks of plain rows, each opening
// its own page. One page for a person, a group and a family circle; what a kind does not have is simply not there.
// The rules (who may change what) are the server's; only what it allows is shown.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
// Android: the window no longer shrinks for the keyboard (KeyboardProvider), so a box low on a page here (the report's note)
// stayed behind it; this scroller lifts the box being typed in, with room for the button under it (Report). iPhone keeps its ScrollView.
const InfoScroll = (Platform.OS === 'android' ? KeyboardAwareScrollView : ScrollView) as typeof ScrollView;
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, avatarSource, mediaSource, openBook, openFile, type Chat, type CircleDetail, type Me, type Member, type Msg } from './api';
import { openDirect } from './e2ee';
import { AddMembers } from './Contacts';
import { ConvertCard, PeoplePanel, StorageCard } from './CircleExtras';
import { ChatStorage } from './Storage';
import { DeleteCircleSheet, EncTile, InviteCard, InviteLife, MemberSheet, PhotoViewer } from './CircleSettings';
import { GroupFace, GroupRules } from './Groups';
import { ReportPage, WallpaperPage } from './ChatOptions';
import { Viewer, type ViewerItem } from './Viewer';
import { exportChat } from './exportChat';
import { EventBadge, LinksList, MediaAll } from './MediaAll';
import { askConfirm, toast } from './feedback';
import { iso, isRtl, lang, num, t, countText } from './i18n';
import { Icon, type IconName } from './icons';
import { openChat } from './nav';
import { dur, NATIVE_DRIVER, space, usePalette } from './theme';
import { AppSwitch, Avatar, BandGroups, ChoiceRows, Group, Muted, bandColor, Picker, Row, Segmented, SettingsSkeleton, Sheet, SheetRow, ToggleRow, Txt } from './ui';

/** The time zone of this phone, so a family in another country gets its own midnight without anyone choosing it. */
const deviceZone = (): string | null => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };
/** The time zones offered for a family's night review (the web's list; the first families are in the Gulf). */
const ZONES = ['Asia/Dubai', 'Asia/Riyadh', 'Asia/Kuwait', 'Asia/Qatar', 'Asia/Bahrain', 'Asia/Muscat', 'Asia/Baghdad', 'Asia/Amman', 'Asia/Beirut', 'Africa/Cairo', 'Europe/Istanbul', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Manila', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Los_Angeles'];

export type InfoPage = 'home' | 'media' | 'notify' | 'wallpaper' | 'timer' | 'permissions' | 'invite' | 'add' | 'agent' | 'people' | 'storage' | 'report';
interface Media { id: number; kind: 'image' | 'video' | 'file'; name: string | null; thumb: number | null; w: number | null; h: number | null; createdAt?: string; author?: string | null;
  /** The memory this photo is kept with, when the viewer may see it (the web's "Event" badge). */ entryId?: number | null; entryTitle?: string | null }
interface Common { id: number; kind: 'circle' | 'group'; name: string; photo: number | null; members: number }
const ios = Platform.OS !== 'android';
const TIMERS: Array<[number | null, 'off' | 'd1' | 'd7' | 'd90']> = [[null, 'off'], [86400, 'd1'], [604800, 'd7'], [7776000, 'd90']];

/** The words over each page. */
/** Clear chat (hidden for me alone), after asking: from the info page and from the chat's ⋮ › More. */
export async function clearChatAsk(circleId: number, onCleared: () => void): Promise<void> {
  if (!(await askConfirm({ title: t.priv.clearHead, body: t.priv.clearConfirm, ok: t.priv.clearHistory, danger: true }))) return;
  try { await api(`/circles/${circleId}/clear`, { body: {} }); onCleared(); } catch { toast(t.failed); }
}

/** WhatsApp's Export chat: the conversation as a .txt (files named, not included), handed to the share sheet. */
export async function exportChatNow(circleId: number, name: string, meId: number): Promise<void> {
  try {
    const w = { you: t.you, deleted: t.priv.exportDeleted, photo: t.priv.exportPhoto, video: t.priv.exportVideo, voice: t.priv.exportVoice,
      file: t.priv.exportDoc, omitted: t.priv.exportOmitted, location: t.priv.exportLocation, contact: t.priv.exportContact, poll: t.priv.exportPoll };
    if (!(await exportChat(circleId, t.priv.exportFile.replace('{name}', name), meId, w))) toast(t.priv.exportEmpty);
  } catch (e) { console.warn('[export chat]', e); toast(t.failed); }
}

export function infoTitle(page: InfoPage, kind: Chat['kind']): string {
  return ({ home: kind === 'direct' ? t.contactInfo : kind === 'group' ? t.groupInfo : t.circleInfo, media: Platform.OS === 'android' ? t.allMedia : t.infoMedia, notify: t.infoNotifications, wallpaper: t.priv.wallpaper, timer: t.priv.disappearing,
    permissions: t.groupPermissions, invite: t.infoInvite, add: t.contacts.addHead, agent: t.agentMode, people: t.peopleTitle, storage: t.rowStorage, report: t.priv.reportHead })[page];
}

export function ChatInfo({ chat, detail, me, page, setPage, onPast, reload, presenceLine, blocked, onBlock, onLock, onSearch, onChat, onSecurity, onStarred, onCleared, onLeft, onOpenArchive, onOpenMemory, onSealed, encMedia, msgs }: {
  chat: Chat; detail: CircleDetail | null; me: Me; page: InfoPage; setPage: (p: InfoPage) => void; /** Android: told when the big picture scrolls out of sight. */ onPast?: (past: boolean) => void; reload: () => void; presenceLine?: string; blocked?: boolean; onBlock?: () => void; onLock: (lock: boolean) => void;
  onSearch: () => void; onChat: () => void; onSecurity: () => void; onStarred: () => void; onCleared: () => void; onLeft?: () => void; onOpenArchive: () => void; /** A gallery photo kept with a memory opens that memory in the archive. */ onOpenMemory?: (entryId: number) => void; onSealed?: () => void;
  /** An encrypted chat's photos and videos, already decrypted in the open chat: the server's list holds only ciphertext (T24). */ encMedia?: ViewerItem[];
  /** The chat's loaded messages: the Links tab is read from them, as on the web. */ msgs?: Msg[];
}) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const [prefs, setPrefs] = useState({ muted: !!chat.muted, favourite: !!chat.favourite });
  const [member, setMember] = useState<Member | null>(null);
  const [muting, setMuting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [picker, setPicker] = useState<null | 'sens' | 'policy' | 'history' | 'tz'>(null);
  const [media, setMedia] = useState<Media[] | null>(null);
  const [common, setCommon] = useState<Common[]>([]);
  const [face, setFace] = useState(false);
  const other = detail?.kind === 'direct' ? detail.members.find(m => m.id !== me.id) : undefined;
  useEffect(() => { if (detail) setPrefs({ muted: !!detail.muted, favourite: !!detail.favourite }); }, [detail?.muted, detail?.favourite]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { api<Media[]>(`/circles/${chat.id}/media`).then(setMedia).catch(() => setMedia([])); }, [chat.id]);
  useEffect(() => { if (other) api<Common[]>(`/users/${other.id}/common`).then(setCommon).catch(() => {}); }, [other?.id]);
  // Each page comes in from the side it will leave by, and starts at its top.
  const slide = useRef(new Animated.Value(0)).current;
  const scroll = useRef<{ scrollTo: (o: { y: number; animated: boolean }) => void } | null>(null);
  const pastRef = useRef(false);
  useEffect(() => { pastRef.current = false; }, [page]);
  useEffect(() => {
    slide.setValue(1); scroll.current?.scrollTo({ y: 0, animated: false });
    Animated.timing(slide, { toValue: 0, duration: dur.quick, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE_DRIVER }).start();
  }, [page, slide]);

  const [exporting, setExporting] = useState(false);
  if (!detail) return <View style={{ flex: 1, backgroundColor: p.inset }}><SettingsSkeleton /></View>;
  const d = detail;
  const direct = d.kind === 'direct', family = d.kind === 'circle';
  const manager = d.role === 'owner' || d.role === 'admin';
  const canAdd = !direct && (manager || d.invitePolicy === 'members');
  const oops = () => toast(t.failed);
  const patch = async (body: Record<string, unknown>) => { try { await api(`/circles/${chat.id}`, { method: 'PATCH', body }); reload(); } catch { oops(); } };
  async function pref(body: Record<string, unknown>) {
    setMuting(false);
    setPrefs(x => ({ ...x, ...(body as object) }));   // answer the tap at once
    try { await api(`/circles/${chat.id}/prefs`, { method: 'PATCH', body }); reload(); } catch { setPrefs({ muted: !!d.muted, favourite: !!d.favourite }); oops(); }
  }
  /** Remove someone, or yourself (leaving): the server's rules decide who may. */
  async function removeMember(uid: number) {
    try { await api(`/circles/${chat.id}/members/${uid}`, { method: 'DELETE' }); if (uid === me.id) onLeft?.(); else reload(); }
    catch (e) { Alert.alert((e as { code?: string })?.code === 'owner_cannot_leave' ? t.ownerCannotLeave : t.failed); }
  }
  const clear = () => clearChatAsk(chat.id, onCleared);
  async function exportIt() {
    if (exporting) return;
    setExporting(true);
    try { await exportChatNow(chat.id, d.name, me.id); } finally { setExporting(false); }
  }
  const photo = other ? avatarSource(other.id, other.avatarAt) : undefined;
  const shown = chat.encrypted ? encMedia?.length ?? 0 : media?.length ?? 0;
  const timer = t.priv[TIMERS.find(([s]) => s === (d.disappearSeconds ?? null))?.[1] ?? 'off'];
  const quick: Array<[IconName, string, () => void]> = [
    ['chats', t.messageBtn, onChat],
    ...(canAdd ? [['plus', t.contacts.addHead, () => setPage('add')] as [IconName, string, () => void]] : []),
    [prefs.muted ? 'mute' : 'bell', prefs.muted ? t.infoMuted : t.infoMute, () => (prefs.muted ? void pref({ muted: false }) : setMuting(true))],
    ['search', t.searchInChat, onSearch],
  ];
  const nameLine = (
    <View style={{ alignItems: 'center', gap: 2, marginTop: space.sm }}>
      <Txt weight="bold" numberOfLines={2} style={{ fontSize: 25, lineHeight: 32, textAlign: 'center' }}>{d.name}</Txt>
      {direct ? !!presenceLine && <Txt style={{ fontSize: 15.5, color: p.muted }}>{presenceLine}</Txt>
        : <Txt style={{ fontSize: 15.5, color: p.muted }}>{family ? t.infoKindCircle : t.infoKindGroup} · {d.members.length === 1 ? t.oneMember : countText(d.members.length, t.membersN)}</Txt>}
    </View>
  );
  // You first, then whoever runs the place, then everyone by name.
  const rank = (m: Member) => (m.id === me.id ? 0 : m.role === 'owner' ? 1 : m.role === 'admin' ? 2 : 3);
  const people = [...d.members].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));

  const home = () => (
    <>
      {/* Android (WhatsApp): the picture, name and quick buttons are one white block at the top, the sections below it. */}
      <View style={ios ? { gap: space.xl } : { gap: space.lg, backgroundColor: p.card, marginHorizontal: -space.lg, marginTop: -space.lg, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.lg, borderBottomWidth: 8, borderBottomColor: bandColor(p) }}>
      <View style={{ alignItems: 'center' }}>
        {direct ? (
          <>
            <Pressable onPress={() => setFace(true)} disabled={!photo} accessibilityRole="imagebutton" accessibilityLabel={d.name}><Avatar name={d.name} size={124} photo={photo} /></Pressable>
            {nameLine}
          </>
        ) : <GroupFace circle={d} canEdit={manager || d.editPolicy === 'all'} reload={reload} title={nameLine} />}
      </View>

      {!ios ? (
        // WhatsApp for Android: grey pills with a dark icon, the word under each, the row centred.
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: quick.length > 3 ? 4 : 24 }}>
          {quick.map(([ic, label, go]) => (
            <Pressable key={ic} onPress={go} accessibilityRole="button" accessibilityLabel={label} style={{ width: 78, alignItems: 'center', gap: 8 }}>
              {({ pressed }) => (<>
                <View style={{ width: 64, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : p.fill }}>
                  <Icon name={ic} size={24} color={p.ink} />
                </View>
                <Txt numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 14, color: p.ink }}>{label}</Txt>
              </>)}
            </Pressable>
          ))}
        </View>
      ) : (
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {quick.map(([ic, label, go]) => (
          <Pressable key={ic} onPress={go} accessibilityRole="button" accessibilityLabel={label}
            style={({ pressed }) => ({ flex: 1, alignItems: 'center', gap: 5, paddingVertical: 11, paddingHorizontal: 4, borderRadius: 14, backgroundColor: pressed ? p.pressed : ios ? p.card : 'transparent', borderWidth: ios ? 0 : 1, borderColor: p.line })}>
            <Icon name={ic} size={24} color={p.green} />
            <Txt numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontSize: 13, color: ios ? p.green : p.ink }}>{label}</Txt>
          </Pressable>
        ))}
      </View>
      )}
      </View>

      {!!other?.about && (
        <Group>
          <View style={{ paddingHorizontal: space.lg, paddingVertical: 11, gap: 2 }}>
            {/* Aligned by what they wrote, as the web's dir="auto": Arabic on the right even in an English layout. */}
            <Txt style={[{ fontSize: 17, lineHeight: 23 }, !isRtl && /^[^A-Za-z]*[\u0590-\u08FF]/.test(other.about) ? { textAlign: 'right', writingDirection: 'rtl' } : undefined]}>{other.about}</Txt>
            <Muted style={{ fontSize: 13.5 }}>{t.aboutLabel}</Muted>
          </View>
        </Group>
      )}

      {family && (
        <Group>
          <Row icon="archive" label={t.archiveTab} value={d.agentActive ? t.on : t.off} onPress={onOpenArchive} />
          <Row icon="sparkle" label={t.agentMode} value={d.agentActive ? t.on : t.off} onPress={() => setPage('agent')} />
          <Row icon="you" label={t.peopleTitle} onPress={() => setPage('people')} />
          <Row icon="book" label={t.bookButton} onPress={() => { openBook(chat.id, new Date().getFullYear(), lang).catch(oops); }} right={<Icon name="arrow-out" size={18} color={p.muted} />} />
          {onSealed && <Row icon="envelope" label={t.thekraSealed} onPress={onSealed} />}
        </Group>
      )}

      <Group>
        <Row icon="image" label={Platform.OS === 'android' ? t.mediaLinksDocs : t.infoMedia} value={shown ? String(shown) : undefined} onPress={() => setPage('media')} />
        <Row icon="star" label={t.rowStarred} onPress={onStarred} />
      </Group>

      <Group>
        <Row icon="bell" label={t.infoNotifications} value={prefs.muted ? t.infoMuted : undefined} onPress={() => setPage('notify')} />
        <Row icon="palette" label={t.priv.wallpaper} onPress={() => setPage('wallpaper')} />
      </Group>

      <Group>
        {!family && <Row icon="clock" label={t.priv.disappearing} value={timer} onPress={() => setPage('timer')} />}
        {/* As WhatsApp's: a switch, with what it does under it. */}
        <Row icon="lock" label={t.lockChatRow} sub={t.lockChatSub} onPress={() => onLock(!d.locked)}
          // The switch only shows the state: a tap on the row (or on it) opens the lock sheet first, and the switch turns on
          // once the chat is really locked, instead of flicking on and back while the sheet comes up.
          right={<View pointerEvents="none"><AppSwitch value={!!d.locked} label={t.lockChatRow} /></View>} />
        {manager && !direct && <Row icon="shield" label={t.groupPermissions} value={d.joinRequests ? String(d.joinRequests) : undefined} onPress={() => setPage('permissions')} />}
        {family && <Row icon="storage" label={t.rowStorage} onPress={() => setPage('storage')} />}
        {/* Encryption switched off: an ordinary private chat or group has no encryption details or safety number to show. */}
        {(chat.encrypted || family) && <Row icon="key" label={chat.encrypted ? t.encPrivate : t.e2ee.headerMore} sub={chat.encrypted ? (direct ? t.e2ee.headerDirect : t.e2ee.headerGroup) : family ? t.e2ee.headerCircle : undefined} onPress={onSecurity} />}
      </Group>

      {common.length > 0 && (
        <Group title={t.groupsInCommon}>
          {common.map(g => (
            <Pressable key={g.id} accessibilityRole="button" accessibilityLabel={g.name}
              onPress={() => openChat({ id: g.id, kind: g.kind, name: g.name, photo: g.photo, members: g.members, unread: 0, muted: false, pinned: false, lastText: '', lastKind: null, lastAt: '', lastAuthor: null, lastFromMe: false })}
              style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: 9 }, pressed && { backgroundColor: p.pressed }]}>
              <Avatar name={g.name} kind={g.kind} round size={40} photo={g.photo ? mediaSource(`/api/media/${g.photo}`) : undefined} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt numberOfLines={1} style={{ fontSize: 17 }}>{g.name}</Txt>
                <Muted>{g.members === 1 ? t.oneMember : countText(g.members, t.membersN)}</Muted>
              </View>
            </Pressable>
          ))}
        </Group>
      )}

      {!direct && (
        <Group title={d.members.length === 1 ? t.infoMembers : countText(d.members.length, t.membersN)}>
          {canAdd && <Row icon="plus-circle" action label={t.contacts.addHead} onPress={() => setPage('add')} />}
          {canAdd && <Row icon="link" action label={t.infoInvite} onPress={() => setPage('invite')} />}
          {people.map(m => (
            <Pressable key={m.id} onPress={() => setMember(m)} accessibilityRole="button" accessibilityLabel={m.name}
              style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 58, paddingHorizontal: space.md, paddingVertical: 7 }, pressed && { backgroundColor: p.pressed }]}>
              <Avatar name={m.name} size={42} photo={avatarSource(m.id, m.avatarAt)} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Txt numberOfLines={1} style={{ fontSize: 17 }}>{m.id === me.id ? t.you : m.name}</Txt>
                {!!m.about && <Muted numberOfLines={1}>{m.about}</Muted>}
              </View>
              {m.role !== 'member' && <Txt style={{ fontSize: 13, color: p.muted }}>{m.role === 'owner' ? t.owner : t.admin}</Txt>}
            </Pressable>
          ))}
        </Group>
      )}

      {d.kind === 'group' && d.role === 'owner' && <ConvertCard circleId={chat.id} onDone={reload} />}

      <Group>
        {/* Each with its icon, in line with Block and Report below (they were bare green and red words further left), as in WhatsApp. */}
        <Row icon={prefs.favourite ? 'heart-fill' : 'heart'} label={prefs.favourite ? t.removeFavourite : t.addFavourite} onPress={() => { void pref({ favourite: !prefs.favourite }); }} />
        <Row icon="upload" label={t.priv.exportHead} onPress={() => { void exportIt(); }} />
        <Row danger icon="trash" label={t.priv.clearHead} onPress={() => { void clear(); }} />
      </Group>
      <Group>
        {other && onBlock && <Row danger icon="ban" label={`${blocked ? t.unblock : t.block} ${iso(d.name)}`} onPress={onBlock} />}
        {/* Leaving, for everyone but the owner (an owner hands the circle over first); the owner may delete it, confirmed by typing its name. */}
        {!direct && d.role !== 'owner' && <Row danger icon="arrow-back" label={t.leaveCircle} onPress={() => { void askConfirm({ title: t.leaveCircle, body: t.leaveNote, ok: t.leaveCircle, danger: true }).then(yes => { if (yes) void removeMember(me.id); }); }} />}
        {!direct && d.role === 'owner' && <Row danger icon="trash" label={family ? t.deleteCircle : t.deleteGroup} onPress={() => setDeleting(true)} />}
        <Row danger icon="alert" label={other ? t.priv.reportPerson.replace('{name}', iso(d.name)) : t.priv.reportChat} onPress={() => setPage('report')} />
      </Group>
    </>
  );

  const pages: Record<InfoPage, () => ReactNode> = {
    home,
    media: () => (Platform.OS === 'android' && !chat.encrypted ? <MediaAll media={media} msgs={msgs} onOpenMemory={onOpenMemory} /> : <MediaPage chat={chat} media={media} encMedia={encMedia} msgs={msgs} onOpenMemory={onOpenMemory} />),
    notify: () => (
      <>
        <Group note={t.infoNotifNote}><Row icon={prefs.muted ? 'mute' : 'bell'} label={t.infoMute} value={prefs.muted ? t.infoMuted : t.infoNotMuted} onPress={() => (prefs.muted ? void pref({ muted: false }) : setMuting(true))} /></Group>
        <View style={{ gap: space.sm }}>
          <ChoiceRows value={d.notify ?? 'all'} onPick={k => { void pref({ notify: k }); }}
            options={[['all', t.priv.notifyAll], ...(direct ? [] : [['mentions', t.priv.notifyMentions] as ['mentions', string]]), ['none', t.priv.notifyNone]]} />
          <Muted style={{ fontSize: 13, paddingHorizontal: ios ? space.lg : 0 }}>{t.priv.notifyNote}</Muted>
        </View>
      </>
    ),
    wallpaper: () => <WallpaperPage circle={d} reload={reload} />,
    timer: () => (
      <View style={{ gap: space.md }}>
        <Muted style={{ lineHeight: 20 }}>{t.priv.disappearingNote}</Muted>
        <ChoiceRows value={d.disappearSeconds ?? null} disabled={!direct && !manager} options={TIMERS.map(([s, k]) => [s, t.priv[k]] as [number | null, string])}
          onPick={s => { api(`/circles/${chat.id}/disappearing`, { method: 'PUT', body: { seconds: s } }).then(reload).catch(oops); }} />
        {!direct && !manager && <Muted>{t.priv.disappearingAdmins}</Muted>}
      </View>
    ),
    permissions: () => (
      <>
        <GroupRules circle={d} patch={patch} reload={reload} />
        <Group note={d.kind === 'group' ? t.priv.historyNote : undefined}>
          <Row label={t.invitePolicy} value={t.invitePolicies[d.invitePolicy]} onPress={() => setPicker('policy')} />
          {d.kind === 'group' && <Row label={t.priv.historyHead} value={d.historyPolicy === 'since_join' ? t.priv.historySince : t.priv.historyAll} onPress={() => setPicker('history')} />}
        </Group>
      </>
    ),
    invite: () => (
      <>
        {d.inviteCode ? <InviteCard chat={chat} detail={d} manager={manager} reload={reload} /> : <Muted style={{ textAlign: 'center' }}>{t.noInviteCode}</Muted>}
        {manager && (
          <Group>
            <ToggleRow value={d.inviteEnabled} onChange={v => { void patch({ inviteEnabled: v }); }} label={t.inviteEnabled} />
            {d.inviteEnabled && (
              <View style={{ gap: space.sm, padding: space.lg }}>
                <Txt>{t.priv.inviteLife}</Txt>
                <InviteLife expiresAt={d.inviteExpiresAt ?? null} onPick={days => { api(`/circles/${chat.id}/invite/expiry`, { method: 'PUT', body: { days } }).then(reload).catch(oops); }} />
              </View>
            )}
          </Group>
        )}
      </>
    ),
    add: () => <Group><View style={{ padding: space.lg }}><AddMembers chat={chat} detail={d} reload={reload} startOpen /></View></Group>,
    agent: () => (
      <>
        <Group note={manager ? undefined : t.managersOnly}>
          {manager ? <ToggleRow value={!!d.agentActive} onChange={v => { void patch({ agentActive: v }); }} label={t.agentMode} note={t.agentModeHelp} />
            : <Row label={t.agentMode} value={d.agentActive ? t.on : t.off} />}
          {manager && <Row label={t.sensitivity} value={{ strict: t.sensStrict, medium: t.sensMedium, lenient: t.sensLenient }[d.sensitivity]} onPress={() => setPicker('sens')} />}
          {/* Documenting once a night, after the family's own midnight: a family with no zone yet takes this phone's when it is switched on. */}
          {manager && d.kind === 'circle' && !!d.agentActive && (
            <ToggleRow value={d.agentMode === 'nightly'} label={t.agentNightly} note={t.agentNightlyHelp}
              onChange={v => { const z = deviceZone(); void patch({ agentMode: v ? 'nightly' : 'live', ...(v && !d.timezone && z ? { timezone: z } : {}) }); }} />
          )}
          {manager && d.kind === 'circle' && !!d.agentActive && d.agentMode === 'nightly' && (
            <Row label={t.timezoneLabel} value={(d.timezone ?? 'Asia/Dubai').replace(/_/g, ' ')} onPress={() => setPicker('tz')} />
          )}
        </Group>
        <Group title={t.agentReadsTitle}>{t.agentReads.map(x => <Row key={x} label={x} right={<Icon name="check" size={18} color={p.green} />} />)}</Group>
        <Group title={t.agentNeverTitle}>{t.agentNever.map(x => <Row key={x} label={x} right={<Icon name="x" size={18} color={p.danger} />} />)}</Group>
      </>
    ),
    people: () => <PeoplePanel circle={d} manager={manager} />,
    storage: () => <><StorageCard circle={d} manager={manager} /><ChatStorage circleId={d.id} /></>,
    report: () => <ReportPage circle={d} other={other} onDone={() => setPage('home')} />,
  };

  return (
    <View style={{ flex: 1, backgroundColor: p.inset, overflow: 'hidden' }}>
      <Animated.View style={{ flex: 1, opacity: slide.interpolate({ inputRange: [0, 1], outputRange: [1, 0.4] }), transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, isRtl ? -60 : 60] }) }] }}>
        <InfoScroll ref={scroll as never} keyboardShouldPersistTaps="handled" scrollEventThrottle={32} {...(Platform.OS === 'android' ? { bottomOffset: 84 } as object : {})}
          onScroll={onPast && page === 'home' ? e => { const past = e.nativeEvent.contentOffset.y > 190; if (past !== pastRef.current) { pastRef.current = past; onPast(past); } } : undefined}
          contentContainerStyle={{ padding: space.lg, gap: ios ? space.xl : page === 'home' ? 0 : space.md, paddingBottom: inset.bottom + space.xxl }}>{page === 'home' ? <BandGroups>{pages.home()}</BandGroups> : pages[page]()}</InfoScroll>
      </Animated.View>

      <MemberSheet member={member} detail={d} meId={me.id} onClose={() => setMember(null)}
        onMessage={async uid => {
          try { const r = await openDirect({ userId: uid }); const who = d.members.find(x => x.id === uid);
            openChat({ id: r.id, kind: 'direct', name: who?.name ?? '', unread: 0, muted: false, pinned: false, lastText: '', lastKind: null, lastAt: '', lastAuthor: null, lastFromMe: false });
          } catch { oops(); }
        }}
        onRole={(uid, role) => { api(`/circles/${chat.id}/members/${uid}`, { method: 'PATCH', body: { role } }).then(reload).catch(oops); }}
        onTransfer={uid => { api(`/circles/${chat.id}/transfer`, { body: { userId: uid } }).then(reload).catch(oops); }}
        onRemove={uid => { void removeMember(uid); }} />
      <DeleteCircleSheet open={deleting} name={d.name} group={d.kind === 'group'} onClose={() => setDeleting(false)}
        onDelete={async typed => { await api(`/circles/${chat.id}`, { method: 'DELETE', body: { confirm: typed } }); setDeleting(false); onLeft?.(); }} />
      <Sheet open={muting} onClose={() => setMuting(false)} title={t.muteChat}>
        <SheetRow label={t.mute8h} onPress={() => { void pref({ muted: true, muteHours: 8 }); }} />
        <SheetRow label={t.mute1w} onPress={() => { void pref({ muted: true, muteHours: 168 }); }} />
        <SheetRow label={t.muteAlways} onPress={() => { void pref({ muted: true }); }} />
      </Sheet>
      <Picker open={picker === 'sens'} onClose={() => setPicker(null)} title={t.sensitivity} value={d.sensitivity}
        options={[{ value: 'strict', label: t.sensStrict }, { value: 'medium', label: t.sensMedium }, { value: 'lenient', label: t.sensLenient }]} onPick={v => { void patch({ sensitivity: v }); }} />
      <Picker open={picker === 'tz'} onClose={() => setPicker(null)} title={t.timezoneLabel} value={d.timezone ?? 'Asia/Dubai'}
        options={[...new Set([d.timezone ?? 'Asia/Dubai', ...ZONES])].map(z => ({ value: z, label: z.replace(/_/g, ' ') }))} onPick={v => { void patch({ timezone: v }); }} />
      <Picker open={picker === 'policy'} onClose={() => setPicker(null)} title={t.invitePolicy} value={d.invitePolicy}
        options={(['admins', 'members'] as const).map(v => ({ value: v, label: t.invitePolicies[v] }))} onPick={v => { void patch({ invitePolicy: v }); }} />
      <Picker open={picker === 'history'} onClose={() => setPicker(null)} title={t.priv.historyHead} value={d.historyPolicy ?? 'all'}
        options={[{ value: 'all', label: t.priv.historyAll }, { value: 'since_join', label: t.priv.historySince }]} onPick={v => { void patch({ historyPolicy: v }); }} />
      <PhotoViewer item={face && photo ? photo : null} onClose={() => setFace(false)} />
    </View>
  );
}

/** What was shared here: photos and videos three to a row, and the documents as a list. */
function MediaPage({ chat, media, encMedia, msgs, onOpenMemory }: { chat: Chat; media: Media[] | null; encMedia?: ViewerItem[]; msgs?: Msg[]; onOpenMemory?: (entryId: number) => void }) {
  const p = usePalette();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<'media' | 'files' | 'links'>('media');
  const [viewing, setViewing] = useState<Media | null>(null);
  const [encViewing, setEncViewing] = useState(-1);
  const w = Math.floor((width - space.lg * 2 - 4) / 3), tile = { width: w, height: w };
  const files = (media ?? []).filter(m => m.kind === 'file'), pics = (media ?? []).filter(m => m.kind !== 'file');
  const none = <Muted style={{ textAlign: 'center', paddingVertical: space.xxl * 2 }}>{t.infoMediaNone}</Muted>;
  const play = <View style={{ position: 'absolute', left: 6, bottom: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={11} color="#fff" /></View>;
  const encPhotos = (encMedia ?? []).filter(x => x.att.kind === 'image');
  return (
    <View style={{ gap: space.lg }}>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'media', label: t.infoMedia }, ...(chat.encrypted ? [] : [{ value: 'files' as const, label: t.mediaDocs }]), { value: 'links', label: t.mediaLinks }]} />
      {tab === 'links' ? <LinksList msgs={msgs ?? []} /> : chat.encrypted ? (!encMedia?.length ? none : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>
          {encMedia.map(it => <View key={it.att.id} style={tile}><EncTile item={it} onPress={() => { if (it.att.kind === 'image') setEncViewing(encPhotos.findIndex(x => x.att.id === it.att.id)); }} /></View>)}
        </View>
      )) : media === null ? null : tab === 'files' ? (!files.length ? none : (
        <Group>{files.map(f => <Row key={f.id} icon="file" label={f.name ?? t.attachFile} onPress={() => { openFile(f.id, f.name ?? t.attachFile).catch(() => toast(t.failed)); }} />)}</Group>
      )) : !pics.length ? none : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>
          {pics.map(m => (
            <Pressable key={m.id} onPress={() => m.kind === 'image' && setViewing(m)} accessibilityRole="imagebutton" accessibilityLabel={m.kind === 'video' ? t.attachVideo : t.photo} style={[tile, { backgroundColor: p.line }]}>
              {/* The full photo, not the 320px thumbnail: a grid tile on a phone is ~360 real pixels wide. */}
              <Image source={mediaSource(`/api/media/${m.kind === 'video' ? (m.thumb ?? m.id) : m.id}`)} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
              {m.kind === 'video' && play}
              {!!m.entryId && <EventBadge title={m.entryTitle} onOpen={onOpenMemory ? () => onOpenMemory(m.entryId!) : undefined} />}
            </Pressable>
          ))}
        </View>
      )}
      <PhotoViewer item={viewing && mediaSource(`/api/media/${viewing.id}`)} onClose={() => setViewing(null)} />
      {encViewing >= 0 && <Viewer items={encPhotos} start={encViewing} onClose={() => setEncViewing(-1)} />}
    </View>
  );
}
