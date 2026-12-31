import { router } from 'expo-router';
import { watchSettingsPage } from './nav';
import { callingCode, flagEmoji } from '../../core/phone.ts';
import { deviceCountry, withCountry } from './country';
import { alignOwn } from './textDir';
import { e2eeProblem, useE2ee } from './e2ee';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, BackHandler, Easing, Linking, Platform, Pressable, Share, StyleSheet, View } from 'react-native';
import { TextInput } from './Text';
import { Notices } from './Notices';
import { AboutCard, EmailCard, PushCard, SessionsPanel } from './AccountExtras';
import { LinkDevice } from './LinkDevice';
import { StarredAll } from './Starred';
import { TAB_SPACE } from './Tabs';
import { StorageByChat } from './Storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { setPreviewsLocal } from './Cards';
import { api, apiForm, ApiError, avatarSource, openRemote, type Audience, type Me } from './api';
import * as ImagePicker from 'expo-image-picker';
import { hasCamera } from './Attach';
import { FORWARD, Icon } from './icons';
import { API_URL } from './config';
import { alignStart, isRtl, LANG_INFO, lang, locale, t, useLang, ltr } from './i18n';
import { LangSheet } from './Language';
import { CodeBoxes } from './CodeBoxes';
import { setPref, usePrefs, type TextSize, type ThemePref } from './prefs';
import { Avatar, Badge, Button, Card, ChoiceRows, Group, Muted, PageBar, PlainGroups, Row, Sheet, SheetRow, ToggleRow, Txt, FormScroll } from './ui';
import { askConfirm, toast } from './feedback';
import { dur, font, NATIVE_DRIVER, radius, space, usePalette } from './theme';
import { openReminders } from './RemindersPage';
import { AdminsPage } from './Admins';
import { AdminGate, AdminHub, type AdminSection } from './AdminKit';
import { AdminOverview } from './AdminOverview';
import { AdminAudit } from './AdminAudit';
import { AdminReports } from './AdminReports';
import { AdminSupport } from './AdminSupport';
import { AdminPeople } from './AdminPeople';
import { AdminFamilies } from './AdminFamilies';

type Field = 'last_seen_privacy' | 'photo_privacy' | 'about_privacy' | 'group_add_privacy';
type Page = 'home' | 'profile' | 'about' | 'starred' | 'devices' | 'account' | 'email' | 'number' | 'data' | 'privacy' | Field | 'blocked' | 'chats' | 'notifications' | 'storage' | 'help' | 'admin' | 'admins' | 'adm_overview' | 'adm_support' | 'adm_reports' | 'adm_people' | 'adm_families' | 'adm_audit';
/** The admin hub's sections and the settings page each one opens. */
const ADMIN_PAGE: Record<AdminSection, Page> = { overview: 'adm_overview', support: 'adm_support', reports: 'adm_reports', people: 'adm_people', families: 'adm_families', audit: 'adm_audit', staff: 'admins' };
/** The page each one goes back to, where that is not the list itself. */
const PARENT: Partial<Record<Page, Page>> = { about: 'profile', email: 'account', number: 'account', data: 'account', last_seen_privacy: 'privacy', photo_privacy: 'privacy', about_privacy: 'privacy', group_add_privacy: 'privacy', blocked: 'privacy',
  admins: 'admin', adm_overview: 'admin', adm_support: 'admin', adm_reports: 'admin', adm_people: 'admin', adm_families: 'admin', adm_audit: 'admin' };
interface Case { id: number; subject: string; status: 'open' | 'answered' | 'closed'; messages: Array<{ fromStaff: number; body: string }> }

/**
 * Settings, laid out as WhatsApp's: you at the top, then blocks of plain rows, each opening a full page of its own.
 */
export function Account({ me, onChanged, onSignedOut, onSealed, onBack }: { me: Me; onChanged: () => void; onSignedOut: () => void; onSealed: () => void; /** Android: Settings is a page behind the chat list, with a way back. */ onBack?: () => void }) {
  const { on: e2eeOn } = useE2ee();   // the row shows only where the server has encryption on
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const prefs = usePrefs();
  const current = useLang();
  const [page, setPage] = useState<Page>('home');
  const [pinOpen, setPinOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  /** A family opened from a person's page in the admin area. */
  const [focusFamily, setFocusFamily] = useState<number | null>(null);
  // Opened from the chat list's ⋮ (Linked devices, Starred messages): back goes to the chat list again, as in WhatsApp.
  const fromChats = useRef<Page | null>(null);
  const back = () => {
    if (fromChats.current && fromChats.current === page) { fromChats.current = null; setPage('home'); router.navigate('/'); return; }
    setPage(PARENT[page] ?? 'home');
  };
  useEffect(() => watchSettingsPage(pg => { fromChats.current = pg; setPage(pg); }), []);
  useEffect(() => {
    if (page === 'home') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => sub.remove();
  }, [page]);   // eslint-disable-line react-hooks/exhaustive-deps
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => { slide.setValue(1); Animated.timing(slide, { toValue: 0, duration: dur.quick, easing: Easing.out(Easing.cubic), useNativeDriver: NATIVE_DRIVER }).start(); }, [page, slide]);
  const [receipts, setReceipts] = useState(!!me.read_receipts);
  const [preview, setPreview] = useState(!!me.push_preview);
  const [keepArchived, setKeepArchived] = useState(me.keep_archived !== 0);
  // Link previews (plan §15). It belongs to the account, so the choice follows the person to the web; this phone
  // also keeps it where Cards.previewsOn() looks, so a card stops being asked for and shown at once.
  const [previews, setPreviews] = useState(me.link_previews !== 0);
  useEffect(() => { setReceipts(!!me.read_receipts); setPreview(!!me.push_preview); setKeepArchived(me.keep_archived !== 0); setPreviews(me.link_previews !== 0); setPreviewsLocal(me.link_previews !== 0); }, [me]);
  // Circles you deleted, restorable for 90 days (the web's "Recently deleted").
  const [deleted, setDeleted] = useState<Array<{ id: number; name: string; daysLeft: number }>>([]);
  const loadDeleted = () => api<Array<{ id: number; name: string; daysLeft: number }>>('/me/deleted-circles').then(setDeleted).catch(() => {});
  useEffect(() => { void loadDeleted(); }, []);
  async function restore(id: number) {
    try { await api(`/circles/${id}/restore`, { method: 'POST', body: {} }); await loadDeleted(); onChanged(); }
    catch { Alert.alert(t.failed); }
  }

  const save = async (body: Record<string, unknown>, undo: () => void) => {
    try { await api('/me', { method: 'PATCH', body }); onChanged(); } catch { undo(); }
  };
  // Asked first (#20): it sits just above "Delete my account" at the end of a long page, and one stray tap while
  // scrolling used to sign out. The server is told, but never kept waiting on: 4 s at most, then this phone signs out.
  async function signOut() {
    if (!(await askConfirm({ title: t.logoutTitle, body: t.logoutBody, ok: t.logout, danger: true }))) return;
    // The server is told on the way out, not waited for: the request leaves now with this session, and the session itself
    // is cleared a moment later (session.tsx). Waiting on it kept a blank screen up for seconds (T34).
    void api('/auth/logout', { body: {} }).catch(() => {});
    onSignedOut();
  }
  function confirmDelete() {
    Alert.alert(t.deleteTitle, t.deleteWarn, [
      { text: t.cancel, style: 'cancel' },
      { text: t.deleteConfirm, style: 'destructive', onPress: async () => {
        try { await api('/me', { method: 'DELETE' }); onSignedOut(); }
        catch (e) { Alert.alert(e instanceof ApiError && e.code === 'owns_circles' ? t.deleteOwns : t.failed); }
      } },
    ]);
  }
  const themes: Array<{ value: ThemePref; label: string }> = [{ value: 'system', label: t.themeSystem }, { value: 'light', label: t.themeLight }, { value: 'dark', label: t.themeDark }];
  const sizes: Array<{ value: TextSize; label: string }> = [{ value: 'normal', label: t.sizeNormal }, { value: 'large', label: t.sizeLarge }, { value: 'xlarge', label: t.sizeXLarge }];

  const audiences: Array<[Field, string, string | undefined]> = [['last_seen_privacy', t.lastSeenTitle, t.lastSeenNote], ['photo_privacy', t.privPhoto, undefined], ['about_privacy', t.privAbout, undefined], ['group_add_privacy', t.privGroups, t.privGroupsNote]];
  const audienceWord = { everyone: t.lastSeenEveryone, family: t.lastSeenFamily, nobody: t.lastSeenNobody };
  const audiencePage = (f: Field) => () => {
    const [, , note] = audiences.find(a => a[0] === f)!;
    return <AudiencePage me={me} field={f} note={note} onChanged={onChanged} />;
  };
  const devicesRow = e2eeOn || e2eeProblem() === 'device_revoked';

  const droid = Platform.OS === 'android';
  const admin = (inner: ReactNode) => <AdminGate me={me} onChanged={onChanged}>{inner}</AdminGate>;
  const pages: Record<Page, [string, () => ReactNode]> = {
    home: [t.settingsTab, () => (
      <>
        {Platform.OS !== 'android' && !onBack ? (
          // WhatsApp's "You" page on the iPhone: the edit button in the corner, then the picture large and the name under it.
          <View style={{ alignItems: 'center', gap: space.sm, marginTop: -space.sm }}>
            <View style={{ alignSelf: 'stretch', alignItems: 'flex-end' }}>
              <Pressable onPress={() => setPage('profile')} accessibilityRole="button" accessibilityLabel={t.editWord} hitSlop={8}
                style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : p.card })}>
                <Icon name="pen" size={20} color={p.ink} />
              </Pressable>
            </View>
            <Pressable onPress={() => setPage('profile')} accessibilityRole="imagebutton" accessibilityLabel={`${t.profilePhoto}, ${me.name}`}>
              <Avatar name={me.name} size={128} photo={avatarSource(me.id, me.avatar_at)} />
            </Pressable>
            <Txt weight="heavy" numberOfLines={1} style={{ fontSize: 28, lineHeight: 34, marginTop: space.xs }}>{me.name}</Txt>
            <Txt numberOfLines={2} style={[{ fontSize: 16, color: p.muted, textAlign: 'center' }, !me.about && { writingDirection: 'ltr' }]}>{me.about || ltr(prettyPhone(me.phone))}</Txt>
          </View>
        ) : (
        <Group>
          <Pressable onPress={() => setPage('profile')} accessibilityRole="button" accessibilityLabel={`${t.profilePhoto}, ${me.name}`} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: 13 }, pressed && { backgroundColor: p.pressed }]}>
            <Avatar name={me.name} size={62} photo={avatarSource(me.id, me.avatar_at)} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Txt numberOfLines={1} style={{ fontSize: 21, lineHeight: 27 }}>{me.name}</Txt>
              {/* 'left' is the starting side in either direction: React Native swaps it in a right-to-left layout. */}
              <Txt numberOfLines={1} style={[{ fontSize: 15, color: p.muted }, !me.about && { writingDirection: 'ltr', textAlign: 'left' }]}>{me.about || ltr(prettyPhone(me.phone))}</Txt>
            </View>
            {Platform.OS !== 'android' && <Icon name="chevron" size={18} color={p.muted} rotate={FORWARD} />}
          </Pressable>
        </Group>
        )}
        <Group>
          <Row icon="star" label={t.rowStarred} sub={droid ? t.setSub.starred : undefined} onPress={() => setPage('starred')} />
          <Row icon="clock" label={t.rmd.title} onPress={() => openReminders()} />
          <Row icon="phone" label={t.linkedDevices} sub={droid ? t.setSub.devices : undefined} onPress={() => setPage('devices')} />
        </Group>
        <Group>
          <Row icon="key" label={t.rowAccount} sub={droid ? t.setSub.account : undefined} onPress={() => setPage('account')} />
          <Row icon="lock" label={t.rowPrivacy} sub={droid ? t.setSub.privacy : undefined} onPress={() => setPage('privacy')} />
          <Row icon="chats" label={t.tabChats} sub={droid ? t.setSub.chats : undefined} onPress={() => setPage('chats')} />
          <Row icon="bell" label={t.rowNotifications} sub={droid ? t.setSub.notifications : undefined} onPress={() => setPage('notifications')} />
          <Row icon="storage" label={t.rowStorage} sub={droid ? t.setSub.storage : undefined} onPress={() => setPage('storage')} />
          <Row icon="globe" label={t.languageTitle} value={LANG_INFO[current].name} onPress={() => setLangOpen(true)} />
        </Group>
        {deleted.length > 0 && (
          // Circles you deleted, restorable for 90 days (the web's "Recently deleted").
          <Group title={t.recentlyDeleted}>
            {deleted.map(d => <Row key={d.id} label={d.name} sub={`${d.daysLeft} ${t.daysLeftWord}`} onPress={() => { void restore(d.id); }} right={<Txt color="green">{t.restore}</Txt>} />)}
          </Group>
        )}
        {/* Only for the admin team (the server sets admin_role); everyone else never sees the row. */}
        {!!me.admin_role && <Group><Row icon="shield" label={t.admPanel} sub={droid ? t.admRoles[me.admin_role] : undefined} value={droid ? undefined : t.admRoles[me.admin_role]} onPress={() => setPage('admin')} /></Group>}
        <Group>
          <Row icon="help" label={t.rowHelp} sub={droid ? t.setSub.help : undefined} onPress={() => setPage('help')} />
          <Row icon="heart" label={t.rowInvite} onPress={() => { void Share.share({ message: `${t.inviteFriendText}${API_URL}` }); }} />
        </Group>
        <Muted style={{ textAlign: 'center', fontSize: 12.5, marginTop: droid ? space.xl : 0, writingDirection: isRtl ? 'rtl' : 'ltr' }}>{t.aboutApp}</Muted>
      </>
    )],
    profile: [t.profilePhoto, () => <Profile me={me} onChanged={onChanged} onAbout={() => setPage('about')} />],
    about: [t.aboutLabel, () => <AboutCard me={me} onChanged={onChanged} />],
    starred: [t.rowStarred, () => <StarredAll onOpen={m => router.push({ pathname: '/chat/[id]', params: { id: String(m.circleId), m: String(m.id) } })} />],
    devices: [t.linkedDevices, () => (
      <>
        {/* As WhatsApp: Link a device first, then the devices; the encryption details stay one row away, at the foot. */}
        {e2eeOn && <LinkDevice />}
        <SessionsPanel onSignedOut={onSignedOut} />
        {/* Also when this phone was removed on another device: My devices is where it starts fresh. */}
        {devicesRow && <Group><Row icon="key" label={t.e2ee.devicesTitle} sub={e2eeOn ? t.encPrivate : t.e2ee.startFresh} onPress={() => router.push('/devices')} /></Group>}
      </>
    )],
    account: [t.rowAccount, () => (
      <>
        <Group>
          <Row icon="envelope" label={t.emailLabel} value={me.email ?? undefined} onPress={() => setPage('email')} />
          <Row icon="shield" label={t.pinTitle} value={me.has_pin ? t.on : t.off} onPress={() => setPinOpen(true)} />
          <Row icon="phone" label={t.changeMyNumber} onPress={() => setPage('number')} />
          <Row icon="file" label={t.rowRights} onPress={() => setPage('data')} />
        </Group>
        <Group>
          <Row danger icon="arrow-back" label={t.logout} onPress={() => { void signOut(); }} />
          <Row danger icon="trash" label={t.deleteTitle} onPress={confirmDelete} />
        </Group>
      </>
    )],
    // One door for the whole admin area: it stays mounted while moving between the admin pages, so the PIN is asked once.
    admin: [t.admPanel, () => admin(<AdminHub onOpen={sec => { setFocusFamily(null); setPage(ADMIN_PAGE[sec]); }} />)],
    admins: [t.admTabs.staff, () => admin(<AdminsPage me={me} onChanged={onChanged} />)],
    adm_overview: [t.admTabs.overview, () => admin(<AdminOverview />)],
    adm_support: [t.admTabs.support, () => admin(<AdminSupport />)],
    adm_reports: [t.admTabs.reports, () => admin(<AdminReports />)],
    adm_people: [t.admTabs.people, () => admin(<AdminPeople onFamily={id => { setFocusFamily(id); setPage('adm_families'); }} />)],
    adm_families: [t.admTabs.families, () => admin(<AdminFamilies focus={focusFamily} />)],
    adm_audit: [t.admTabs.audit, () => admin(<AdminAudit />)],
    email: [t.emailLabel, () => <EmailCard me={me} onChanged={onChanged} />],
    number: [t.changeMyNumber, () => <ChangeNumber onDone={onChanged} />],
    data: [t.rowRights, () => <DataRights />],
    privacy: [t.rowPrivacy, () => (
      <>
        <Group>{audiences.map(([f, title]) => <Row key={f} label={title} value={audienceWord[me[f] ?? 'everyone']} onPress={() => setPage(f)} />)}</Group>
        <Group>
          <ToggleRow label={t.readReceipts} note={t.readReceiptsNote} value={receipts} onChange={v => { setReceipts(v); void save({ read_receipts: v }, () => setReceipts(!v)); }} />
          <ToggleRow label={t.linkPreviews} note={t.linkPreviewsNote} value={previews}
            onChange={v => { setPreviews(v); setPreviewsLocal(v); void save({ link_previews: v }, () => { setPreviews(!v); setPreviewsLocal(!v); }); }} />
        </Group>
        <Group><Row label={t.blockedPeople} onPress={() => setPage('blocked')} /></Group>
      </>
    )],
    last_seen_privacy: [t.lastSeenTitle, audiencePage('last_seen_privacy')], photo_privacy: [t.privPhoto, audiencePage('photo_privacy')],
    about_privacy: [t.privAbout, audiencePage('about_privacy')], group_add_privacy: [t.privGroups, audiencePage('group_add_privacy')],
    blocked: [t.blockedPeople, () => <Blocked />],
    chats: [t.tabChats, () => (
      <>
        <ChoiceRows title={t.theme} value={prefs.theme} options={themes.map(x => [x.value, x.label])} onPick={v => void setPref('theme', v)} />
        <ChoiceRows title={t.textSize} value={prefs.textSize} options={sizes.map(x => [x.value, x.label])} onPick={v => void setPref('textSize', v)} note={t.appearanceNote} />
        <Group>
          <ToggleRow label={t.keepArchived} note={t.keepArchivedNote} value={keepArchived} onChange={v => { setKeepArchived(v); void save({ keep_archived: v }, () => setKeepArchived(!v)); }} />
          <ToggleRow label={t.voiceNext.label} note={t.voiceNext.note} value={prefs.voiceNext} onChange={v => void setPref('voiceNext', v)} />
          <ToggleRow label={t.animations} note={t.animationsNote} value={prefs.motion} onChange={v => void setPref('motion', v)} />
        </Group>
      </>
    )],
    notifications: [t.rowNotifications, () => (
      <>
        <PushCard />
        <Group><ToggleRow label={t.pushPreview} note={t.pushPreviewNote} value={preview} onChange={v => { setPreview(v); void save({ push_preview: v }, () => setPreview(!v)); }} /></Group>
      </>
    )],
    storage: [t.rowStorage, () => <StorageByChat />],
    help: [t.rowHelp, () => <Group><View style={{ padding: space.lg }}><Support /></View></Group>],
  };
  const [title, draw] = pages[page];

  return (
    <PlainGroups>
    <View style={{ flex: 1, backgroundColor: droid ? p.paper : p.inset, paddingTop: inset.top }}>
      {page !== 'home' ? <PageBar title={title} onBack={back} /> : onBack ? <PageBar title={title} onBack={onBack} /> : droid && (
        // Android's You tab: its title in the top bar, as the other tabs' ("Chats", "Updates").
        <View style={{ minHeight: 56, justifyContent: 'center', paddingHorizontal: space.lg }}>
          <Txt weight="regular" accessibilityRole="header" style={{ fontSize: 22, lineHeight: 30 }}>{title}</Txt>
        </View>
      )}
      <Animated.View style={{ flex: 1, opacity: slide.interpolate({ inputRange: [0, 1], outputRange: [1, 0.4] }), transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [0, isRtl ? -60 : 60] }) }] }}>
        <FormScroll key={page} contentContainerStyle={{ paddingTop: space.md, paddingHorizontal: space.lg, paddingBottom: space.xxl + (onBack ? 0 : TAB_SPACE) + (droid && onBack ? inset.bottom : 0), gap: droid ? space.sm : space.xl }}>
          {/* The big page title on both phones, as WhatsApp's tab pages have (QA #40). */}
          {page === 'home' && !onBack && !droid && <Txt weight="heavy" accessibilityRole="header" style={{ fontSize: 33, lineHeight: 41, letterSpacing: -0.4, marginBottom: -space.sm }}>{title}</Txt>}
          {page === 'home' && <Notices />}
          {draw()}
        </FormScroll>
      </Animated.View>
      <PinSheet open={pinOpen} hasPin={!!me.has_pin} onClose={() => setPinOpen(false)} onDone={() => { setPinOpen(false); onChanged(); }} />
      <LangSheet open={langOpen} onClose={() => setLangOpen(false)} signedIn />
    </View>
    </PlainGroups>
  );
}

/** One privacy question on its own page, with the same three answers everywhere: everyone, my family, nobody. */
function AudiencePage({ me, field, note, onChanged }: { me: Me; field: Field; note?: string; onChanged: () => void }) {
  const saved = me[field] ?? 'everyone';
  const [value, setValue] = useState<Audience>(saved);
  useEffect(() => { setValue(saved); }, [saved]);
  async function pick(next: Audience) {
    const before = value; setValue(next);
    try { await api('/me', { method: 'PATCH', body: { [field]: next } }); onChanged(); } catch { setValue(before); toast(t.failed); }
  }
  return <ChoiceRows note={note} value={value} onPick={v => { void pick(v); }} options={[['everyone', t.lastSeenEveryone], ['family', t.lastSeenFamily], ['nobody', t.lastSeenNobody]]} />;
}

/** Everyone you blocked, each with the way back. */
function Blocked() {
  const [rows, setRows] = useState<Array<{ id: number; name: string }> | null>(null);
  const load = () => api<Array<{ id: number; name: string }>>('/me/blocks').then(setRows).catch(() => setRows([]));
  useEffect(() => { void load(); }, []);
  if (!rows) return null;
  if (!rows.length) return <Muted style={{ textAlign: 'center', paddingVertical: space.xxl }}>{t.lastSeenNobody}</Muted>;
  return <Group>{rows.map(x => <Row key={x.id} label={x.name} right={<Txt color="green">{t.unblock}</Txt>} onPress={() => { api(`/users/${x.id}/block`, { body: { on: false } }).then(load).catch(() => toast(t.failed)); }} />)}</Group>;
}

/** Turn on, change or remove the two-step PIN (the web's Account section). */
function PinSheet({ open, hasPin, onClose, onDone }: { open: boolean; hasPin: boolean; onClose: () => void; onDone: () => void }) {
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');   // the new PIN a second time: a typo here would lock the next sign-in
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setCurrent(''); setPin(''); setAgain(''); setError(''); } }, [open]);
  const differ = again.length === 6 && again !== pin;
  async function go(remove = false) {
    setBusy(true); setError('');
    try {
      if (remove) await api('/me/pin/remove', { body: { pin: current } });
      else await api('/me/pin', { body: { pin, ...(hasPin ? { current } : {}) } });
      toast(remove ? t.pinRemoved : t.pinSaved);
      onDone();
    } catch { setError(t.pinWrong); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title={hasPin ? t.pinChange : t.pinTurnOn}>
      <View style={{ gap: space.lg, paddingBottom: space.sm }}>
        {hasPin && <View style={{ gap: space.sm }}><Muted>{t.pinCurrent}</Muted><CodeBoxes secure value={current} onChange={setCurrent} label={t.pinCurrent} invalid={!!error} /></View>}
        <View style={{ gap: space.sm }}><Muted>{t.pinNew}</Muted><CodeBoxes secure value={pin} onChange={v => { setPin(v); if (v.length < 6) setAgain(''); }} label={t.pinNew} autoFocus={!hasPin} /></View>
        {/* Shown once the new PIN is complete, and focused then: two rows wanting the keyboard at once gave it to the
            second, so the first digits went into "again" (T39). */}
        {pin.length === 6 && <View style={{ gap: space.sm }}><Muted>{t.pinAgain}</Muted><CodeBoxes secure value={again} onChange={setAgain} label={t.pinAgain} invalid={differ} /></View>}
        {differ && <Txt size="small" color="danger">{t.pinDiffer}</Txt>}
        {!!error && <Txt size="small" color="danger">{error}</Txt>}
        <Button label={t.save} onPress={() => go(false)} busy={busy} disabled={pin.length < 6 || again !== pin || (hasPin && current.length < 6)} />
        {hasPin && <Button label={t.pinTurnOff} kind="ghost" onPress={() => go(true)} disabled={current.length < 6} />}
      </View>
    </Sheet>
  );
}

// The team's answer to a report is titled by the server in the language the person had then ("Your report" / "بلاغك");
// shown in the language used now, as the rest of the screen is.
const REPORT_TITLES = new Set(['Your report', 'بلاغك']);
const caseTitle = (subject: string) => (REPORT_TITLES.has(subject) ? t.yourReport : subject);

/** Write to the team and read their answers. Only what you write here is sent. */
function Support() {
  const p = usePalette();
  const [cases, setCases] = useState<Case[]>([]);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<Record<number, string>>({});
  const load = () => api<Case[]>('/support').then(setCases).catch(() => {});
  async function answer(id: number) {
    const text = (reply[id] ?? '').trim(); if (!text) return;
    try { await api(`/support/${id}/reply`, { body: { body: text } }); setReply(x => ({ ...x, [id]: '' })); await load(); }
    catch { setMsg(t.failed); }
  }
  useEffect(() => { load(); }, []);
  async function send() {
    setBusy(true); setMsg('');
    try { await api('/support', { body: { subject, body } }); setSubject(''); setBody(''); setMsg(t.supportSent); load(); }
    catch (e) { setMsg(e instanceof ApiError && e.code === 'too_many_open' ? t.supportTooMany : t.failed); }
    finally { setBusy(false); }
  }
  const input = { borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, paddingVertical: 12, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill };
  return (
    <View style={{ gap: space.md, paddingBottom: space.sm }}>
      {/* The line opens with the Latin word Tamtim, which would otherwise make Urdu and Persian read it left to right. */}
      <Muted style={{ writingDirection: isRtl ? 'rtl' : 'ltr' }}>{t.aboutApp}</Muted>
      <Txt weight="medium">{t.supportWrite}</Txt>
      <TextInput style={[input, alignStart()]} value={subject} onChangeText={setSubject} placeholder={t.supportSubject} maxLength={80} placeholderTextColor={p.muted} />
      <TextInput style={[input, { minHeight: 100, textAlignVertical: 'top' }]} value={body} onChangeText={setBody} placeholder={t.supportBody} multiline maxLength={2000} placeholderTextColor={p.muted} />
      <Button label={t.supportSend} icon="send" onPress={send} busy={busy} disabled={!subject.trim() || !body.trim()} />
      {!!msg && <Txt size="small" color="green">{msg}</Txt>}
      {cases.map(k => (
        <View key={k.id} style={{ borderRadius: radius.md + 2, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, padding: space.md, gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Txt weight="medium" style={{ flex: 1 }} numberOfLines={1}>{caseTitle(k.subject)}</Txt>
            <Badge tone={k.status === 'answered' ? 'good' : k.status === 'closed' ? 'neutral' : 'warn'}>{t.supportStatus[k.status]}</Badge>
          </View>
          {k.messages.map((m, i) => (
            <View key={i} style={{ padding: space.sm, borderRadius: radius.sm, backgroundColor: m.fromStaff ? p.greenSoft : p.fill, gap: 2 }}>
              <Muted style={{ fontSize: 11 }}>{m.fromStaff ? t.supportTeam : t.supportYou}</Muted>
              <Txt size="small" style={alignOwn(m.body)}>{m.body}</Txt>
            </View>
          ))}
          {/* Answer the team on the same case, as on the web. */}
          {k.status !== 'closed' && (
            <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
              <TextInput style={[[input, { flex: 1, paddingVertical: 10 }], alignStart()]} value={reply[k.id] ?? ''} onChangeText={v => setReply(x => ({ ...x, [k.id]: v }))}
                placeholder={t.supportReply} placeholderTextColor={p.muted} maxLength={2000} />
              <Button label={t.send} onPress={() => { void answer(k.id); }} disabled={!(reply[k.id] ?? '').trim()} style={{ minWidth: 84 }} />
            </View>
          )}
        </View>
      ))}
    </View>
  );
}

/** Move the account to a new number: a code goes to the new number, and confirming it switches over. */
function ChangeNumber({ onDone }: { onDone: () => void }) {
  const p = usePalette();
  const [step, setStep] = useState<'idle' | 'code'>('idle');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [dev, setDev] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => setError(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);
  async function request() {
    setError(''); setBusy(true);
    try { const r = await api<{ devCode?: string }>('/me/phone/request', { body: { phone: withCountry(phone.trim()), lang } }); setDev(r.devCode ?? ''); setStep('code'); }
    catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function confirm(value: string) {
    setError(''); setBusy(true);
    try { await api('/me/phone/confirm', { body: { phone: withCountry(phone.trim()), code: value } }); setDone(true); setStep('idle'); setPhone(''); setCode(''); onDone(); }
    catch (e) { fail(e); setCode(''); } finally { setBusy(false); }
  }
  const input = { height: 50, borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill, writingDirection: 'ltr' as const, textAlign: 'left' as const };
  return (
    <Card style={{ gap: space.sm }}>
      <Txt weight="medium">{t.changeMyNumber}</Txt>
      {done && <Txt size="small" color="green">{t.numberChanged}</Txt>}
      {step === 'idle' ? (
        <>
          <TextInput style={input} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder={`${flagEmoji(deviceCountry())} +${callingCode(deviceCountry())} …`} placeholderTextColor={p.muted}
            accessibilityLabel={t.newNumber} autoComplete="off" textContentType="none" />
          <Button label={t.sendNewCode} icon="send" onPress={() => { void request(); }} busy={busy} disabled={phone.replace(/\D/g, '').length < 8} />
        </>
      ) : (
        <>
          <Muted>{t.codeSentTo} <Txt size="small" weight="medium" style={{ writingDirection: 'ltr' }}>{ltr(phone)}</Txt></Muted>
          <CodeBoxes value={code} label={t.verificationCode} disabled={busy} onChange={v => { setCode(v); if (v.length === 6) void confirm(v); }} />
          {!!dev && (
            <Pressable onPress={() => { setCode(dev); void confirm(dev); }} style={{ alignSelf: 'flex-start' }}>
              <Muted style={{ fontSize: 12 }}>{t.devCodeHint}: <Txt size="small" weight="heavy" style={{ writingDirection: 'ltr' }}>{ltr(dev)}</Txt></Muted>
            </Pressable>
          )}
          <Button label={t.back} kind="ghost" onPress={() => { setStep('idle'); setCode(''); setError(''); }} />
        </>
      )}
      {!!error && <Txt size="small" color="danger">{error}</Txt>}
      <Muted style={{ fontSize: 12 }}>{t.changeNumberNote}</Muted>
    </Card>
  );
}

interface DataReq { id: number; kind: 'export' | 'delete'; status: string; dueAt: string; response: string | null }
/**
 * Your data: a copy right now (downloaded and handed to the share sheet: save to Files, mail it…),
 * and the formal requests the law gives you (a copy, or erasure), answered by staff with a due date.
 */
function DataRights() {
  const [list, setList] = useState<DataReq[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => api<DataReq[]>('/me/data-requests').then(setList).catch(() => {});
  useEffect(() => { void load(); }, []);
  async function exportNow() {
    setBusy(true); setMsg('');
    // The server sends a .zip (your messages, files and archive): the name must say so, or iOS offers to open it as text.
    try { await openRemote('/api/me/export', `tamtim-my-data-${new Date().toISOString().slice(0, 10)}.zip`, `export-${Date.now()}`); }
    catch (e) { console.warn('[export]', (e as Error)?.message); setMsg(t.failed); } finally { setBusy(false); }
  }
  async function request(kind: 'export' | 'delete') {
    setMsg('');
    try { await api('/me/data-requests', { body: { kind } }); setMsg(t.rightsSent); await load(); }
    catch (e) { setMsg(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.failed); }
  }
  return (
    <Card style={{ gap: space.sm }}>
      <Txt weight="medium">{t.rowRights}</Txt>
      <Button label={t.exportData} icon="down" kind="ghost" onPress={() => { void exportNow(); }} busy={busy} />
      <Muted style={{ fontSize: 12, lineHeight: 18 }}>{t.rightsNote}</Muted>
      <Button label={t.rightsExport} kind="ghost" onPress={() => { void request('export'); }} />
      <Button label={t.rightsDelete} kind="ghost" onPress={() => { void askConfirm({ title: t.rightsDelete, body: t.rightsNote, ok: t.rightsDelete, danger: true }).then(yes => { if (yes) void request('delete'); }); }} />
      {!!msg && <Txt size="small" color="green">{msg}</Txt>}
      {list.map(r => (
        <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Txt size="small" weight="medium" style={{ flex: 1 }}>{t.rightsKind[r.kind] ?? r.kind}</Txt>
          <Badge tone={r.status === 'done' ? 'good' : r.status === 'rejected' ? 'neutral' : 'warn'}>{t.rightsStatus[r.status] ?? r.status}</Badge>
          {r.status === 'open' && <Muted style={{ fontSize: 11 }}>{t.rightsDue} {ltr(r.dueAt.slice(0, 10))}</Muted>}
        </View>
      ))}
    </Card>
  );
}

/** The phone number the way people write it (+92 307 2208866), not as stored (+923072208866). */
function prettyPhone(raw?: string | null) {
  if (!raw) return '';
  try {
    // Loaded here, not at start-up: the library is only needed on this page and at sign-in.
    const { parsePhoneNumberFromString } = require('libphonenumber-js/min') as typeof import('libphonenumber-js/min');
    return parsePhoneNumberFromString(raw)?.formatInternational() ?? raw;
  } catch { return raw; }
}

/**
 * Your own page: the picture (tap to change it), then your name, your About line and your number. The picture is chosen
 * from the camera or the library, cropped square by iOS, and sent to the server, which shows it to whom you allow.
 */
function Profile({ me, onChanged, onAbout }: { me: Me; onChanged: () => void; onAbout: () => void }) {
  const p = usePalette();
  const [photoOpen, setPhotoOpen] = useState(false);
  const [nameOpen, setNameOpen] = useState(false);
  const [name, setName] = useState(me.name);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<{ uri: string } | null>(null);   // the new picture at once, before the server has it
  useEffect(() => { setName(me.name); }, [me.name]);
  const since = me.created_at ? new Date(`${me.created_at.replace(' ', 'T')}Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric' }) : '';
  const photo = shown ?? avatarSource(me.id, me.avatar_at);

  async function pick(from: 'camera' | 'library') {
    try {
      if (from === 'camera') {
        if (!hasCamera()) { Alert.alert(t.noCamera); return; }
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) { Alert.alert(t.cameraOffTitle, t.cameraOffBody, [{ text: t.cancel, style: 'cancel' }, { text: t.openSettings, onPress: () => { void Linking.openSettings(); } }]); return; }
      }
      const opts: ImagePicker.ImagePickerOptions = {
        mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      };
      // The picker opens over this sheet (iOS will not present while a sheet is closing), then the sheet closes.
      const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      setPhotoOpen(false);
      if (r.canceled || !r.assets[0]) return;
      const a = r.assets[0];
      setShown({ uri: a.uri }); setBusy(true);
      const form = new FormData();
      form.append('file', { uri: a.uri, name: 'avatar.jpg', type: a.mimeType ?? 'image/jpeg' } as unknown as Blob);
      await apiForm('/me/avatar', form);
      onChanged();
    } catch (e) {
      console.warn('[avatar]', (e as Error)?.message);
      setShown(null); Alert.alert(t.errors[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);
    } finally { setBusy(false); }
  }
  async function removePhoto() {
    setPhotoOpen(false); setShown(null);
    try { await api('/me/avatar', { method: 'DELETE' }); onChanged(); } catch { Alert.alert(t.failed); }
  }
  async function saveName() {
    const v = name.trim(); if (!v || v === me.name) { setNameOpen(false); return; }
    try { await api('/me', { method: 'PATCH', body: { name: v } }); setNameOpen(false); onChanged(); } catch { Alert.alert(t.failed); }
  }

  return (
    <>
      <View style={{ alignItems: 'center', gap: space.sm }}>
        <Pressable onPress={() => setPhotoOpen(true)} accessibilityRole="button" accessibilityLabel={t.profilePhoto} disabled={busy}>
          <Avatar name={me.name} size={124} photo={photo} />
          {busy && <View style={[StyleSheet.absoluteFill, { borderRadius: 62, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' }]}><ActivityIndicator color="#fff" /></View>}
        </Pressable>
        <Pressable onPress={() => setPhotoOpen(true)} accessibilityRole="button" hitSlop={8}><Txt color="green" style={{ fontSize: 16 }}>{t.edit}</Txt></Pressable>
      </View>
      <Group title={t.name}><Row label={me.name} onPress={() => setNameOpen(true)} /></Group>
      <Group title={t.aboutLabel} note={t.aboutHint}><Row label={me.about || t.aboutPlaceholder} onPress={onAbout} /></Group>
      <Group title={t.phone.replace(/\s*\(.*\)$/, '')} note={since ? t.memberSince.replace('{d}', since) : undefined}><Row label={ltr(prettyPhone(me.phone))} /></Group>

      <Sheet open={photoOpen} onClose={() => setPhotoOpen(false)} title={t.profilePhoto}>
        <SheetRow icon="camera" label={t.takePhoto} onPress={() => { void pick('camera'); }} />
        <SheetRow icon="image" label={t.choosePhoto} onPress={() => { void pick('library'); }} />
        {!!me.avatar_at && <SheetRow icon="trash" danger label={t.removePhoto} onPress={() => { void removePhoto(); }} />}
      </Sheet>
      <Sheet open={nameOpen} onClose={() => setNameOpen(false)} title={t.editName}>
        <View style={{ gap: space.md, paddingBottom: space.sm }}>
          <TextInput value={name} onChangeText={setName} maxLength={60} autoFocus placeholder={t.name} placeholderTextColor={p.muted}
            style={[{ height: 50, borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, fontSize: 17, ...font.regular, color: p.ink, backgroundColor: p.fill }, alignStart()]} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label={t.cancel} kind="ghost" onPress={() => { setName(me.name); setNameOpen(false); }} style={{ flex: 1 }} />
            <Button label={t.saveName} onPress={() => { void saveName(); }} disabled={!name.trim()} style={{ flex: 1 }} />
          </View>
        </View>
      </Sheet>
    </>
  );
}
