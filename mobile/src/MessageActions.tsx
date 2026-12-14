import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { ALL_REACTIONS, QUICK_REACTIONS } from '../../core/reactions.ts';
import { plainText } from '../../core/format';
import { forget, presets, remind, useReminders } from './reminders';
import { api, type Chat, type Msg } from './api';
import { getE2ee } from './e2ee';
import { askConfirm, toast } from './feedback';
import { Icon, type IconName } from './icons';
import { t, locale } from './i18n';
import { Avatar, Button, Sheet } from './ui';
import { dur, font, move, NATIVE_DRIVER, radius, space, usePalette } from './theme';

/**
 * What a long press on a message offers.
 *
 * The web shows these on hover, which a phone does not have, so the whole set lives behind
 * a long press — the gesture every messenger has trained people to try. The quick
 * reactions sit over the message and a short list under it, as in WhatsApp; what is wanted less often is under More.
 */
export function MessageActions(
  { msg, mine, meId, kind, pinned, onClose, onReply, onEdit, onChanged, onForward, onPinsChanged, circleId, enc = false, manager = false, onInfo, chatName, onSelect, children }:
  { /** The message itself, as the chat draws it. */ children?: ReactNode; msg: Msg | null; mine: boolean; meId: number; kind: 'circle' | 'group' | 'direct'; pinned: boolean; circleId: number; enc?: boolean; manager?: boolean; onInfo?: (m: Msg) => void; chatName?: string; onSelect?: (m: Msg) => void;
    onClose: () => void; onReply: (m: Msg) => void; onEdit: (m: Msg) => void; onChanged: () => void;
    onForward: (m: Msg) => void; onPinsChanged: () => void },
) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  // The same sheet, second page: how long to pin for (the web's three choices).
  // The sheet's second page: how long to pin for, when to be reminded, or every reaction.
  const [page, setPage] = useState<'pin' | 'remind' | 'emoji' | 'report' | 'more' | 'delete' | null>(null);
  const reminders = useReminders(meId);
  // What to do once this sheet has fully gone: iOS will not show another sheet or an alert
  // while this one is still closing, so the forward picker and notices wait for onClosed.
  const later = useRef<(() => void) | null>(null);
  const closed = () => { const f = later.current; later.current = null; f?.(); };
  useEffect(() => { if (!msg) setPage(null); }, [msg]);

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); onChanged(); later.current = after ?? null; } catch (e) { console.warn('[actions]', (e as Error)?.message); later.current = () => toast(t.failed); } finally { setBusy(false); onClose(); }
  };
  const m = msg;
  // In an encrypted chat a reaction and a delete-for-everyone are encrypted control messages (the server cannot read
  // which emoji, or tell which message is gone); pins, stars and delete-for-me are this person's own markers, as on the web.
  const e2ee = enc ? getE2ee() : null;
  const react = (id: number, emoji: string | null) => (enc ? e2ee!.react(circleId, id, emoji) : api(`/messages/${id}/react`, { body: { emoji: emoji ?? '' } }));
  const removeForAll = (id: number) => (enc ? e2ee!.remove(circleId, id) : api(`/messages/${id}`, { method: 'DELETE' }));
  const mineReaction = m?.reactions?.find(r => r.u === meId)?.e;
  // A message can be edited by its author for fifteen minutes, which is the server's rule.
  const minutes = m ? (Date.now() - new Date(String(m.createdAt).replace(' ', 'T') + 'Z').getTime()) / 60000 : 0;
  const canEdit = !!m && mine && m.kind === 'text' && minutes < 15;
  // The server forwards text only; the agent can only read words (a voice note's transcript).
  const canForward = !!m && m.kind === 'text' && !!m.body;
  // Delete for everyone, the web's rule: your own for 48 hours; a group's managers anyone's for 7 days; never someone
  // else's in a one-to-one chat (it has no managers).
  const age = m ? Date.now() - new Date(String(m.createdAt).replace(' ', 'T') + (String(m.createdAt).includes('Z') ? '' : 'Z')).getTime() : 0;
  const canDeleteAll = !!m && (manager && kind !== 'direct' ? age < 7 * 24 * 3600_000 : mine && age < 48 * 3600_000);
  const canArchive = !enc && !!m && kind === 'circle' && m.archiveStatus !== 'archived' && !!(m.kind === 'voice' ? m.transcript : m.body);

  const reminded = !!m && reminders.some(r => r.id === `${circleId}:${m.id}`);
  const forAll = canDeleteAll && (!enc || !!e2ee);
  const deleteForAll = () => {
    if (!m) return;
    // Asked first, as on the web; the question comes once this menu has gone (iOS shows one window at a time).
    later.current = async () => {
      if (!(await askConfirm({ title: t.deleteForEveryone, body: t.deleteForEveryoneNote, ok: t.deleteForEveryone, danger: true }))) return;
      try { await removeForAll(m.id); onChanged(); } catch { toast(t.failed); }
    };
    onClose();
  };
  const rows: ReactNode = !m ? null : page === 'pin' ? (
    ([[24, t.pin24], [168, t.pin7], [720, t.pin30]] as Array<[number, string]>).map(([h, label]) => (
      <MenuItem key={h} icon="clock" label={label} onPress={() => run(() => api(`/messages/${m.id}/pin`, { body: { hours: h } }), onPinsChanged)} />
    ))
  ) : page === 'remind' ? (
    <>
      {/* Kept on this phone and rung as a notification; the message's words go nowhere. */}
      <Text style={{ ...font.regular, fontSize: 13, lineHeight: 17, color: p.muted, paddingHorizontal: space.lg, paddingVertical: 10 }}>{t.rem.note}</Text>
      {presets(new Date()).map(x => (
        <MenuItem key={x.k} icon="clock" label={t.rem[x.k]} onPress={() => {
          const when = new Date(x.at).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' });
          void remind(meId, { circleId, messageId: m.id, chat: chatName ?? '', at: x.at }).then(rings => toast(rings ? t.rem.saved.replace('{when}', when) : t.remNoNotifications));
          onClose();
        }} />
      ))}
      {reminded && <MenuItem icon="x" label={t.rem.cancel} danger onPress={() => { void forget(meId, `${circleId}:${m.id}`); onClose(); }} />}
    </>
  ) : page === 'report' ? (
    // Why (the web's five reasons). In an encrypted chat the server cannot read the message, so the reporter's own copy goes with it.
    (Object.entries(t.reportReasons) as Array<[string, string]>).map(([k, label]) => (
      <MenuItem key={k} label={label} onPress={() => run(() => api(`/messages/${m.id}/report`, { body: { reason: k, ...(enc ? { snapshot: (m.body || '').slice(0, 1000) } : {}) } }), () => toast(t.reportSent))} />
    ))
  ) : page === 'delete' ? (
    <>
      {forAll && <MenuItem icon="trash" label={t.deleteForEveryone} danger onPress={deleteForAll} />}
      <MenuItem icon="trash" label={t.deleteForMe} danger onPress={() => run(() => api(`/messages/${m.id}/hide`, { body: {} }))} />
      <MenuItem icon="x" label={t.cancel} onPress={() => setPage(null)} />
    </>
  ) : page === 'more' ? (
    <>
      {onSelect && m.id > 0 && <MenuItem icon="check" label={t.pick.start} onPress={() => { onSelect(m); onClose(); }} />}
      {pinned
        ? <MenuItem icon="pin" label={t.unpinMessage} onPress={() => run(() => api(`/messages/${m.id}/pin`, { method: 'DELETE' }), onPinsChanged)} />
        : <MenuItem icon="pin" label={t.pinMessage} onPress={() => setPage('pin')} />}
      {m.id > 0 && <MenuItem icon="bell" label={reminded ? t.rem.has : t.rem.title} onPress={() => setPage('remind')} />}
      {canArchive && <MenuItem icon="sparkle" label={t.archiveThis} onPress={() => run(() => api(`/messages/${m.id}/archive`, { body: {} }), () => toast(t.archiveQueued))} />}
      {!mine && <MenuItem icon="alert" label={t.report} danger onPress={() => setPage('report')} />}
    </>
  ) : (
    <>
      <MenuItem icon="reply" label={t.reply} onPress={() => { onReply(m); onClose(); }} />
      {canForward && <MenuItem icon="forward" label={t.forward} onPress={() => { later.current = () => onForward(m); onClose(); }} />}
      {!!(m.body || m.transcript) && <MenuItem icon="copy" label={t.copy} onPress={() => { void Clipboard.setStringAsync(m.body || m.transcript || ''); onClose(); toast(t.copied); }} />}
      {canEdit && <MenuItem icon="pen" label={t.edit} onPress={() => { onEdit(m); onClose(); }} />}
      {mine && onInfo && <MenuItem icon="info" label={t.msgInfo} onPress={() => { later.current = () => onInfo(m); onClose(); }} />}
      <MenuItem icon={m.starred ? 'star-fill' : 'star'} label={m.starred ? t.unstar : t.star} onPress={() => run(() => api(`/messages/${m.id}/star`, { body: { on: !m.starred } }))} />
      <MenuItem icon="trash" label={t.deleteWord} danger onPress={() => setPage('delete')} />
      <MenuItem icon="more" label={t.moreActions} gap onPress={() => setPage('more')} />
    </>
  );
  return (
    <Lifted open={!!m} onClose={onClose} onClosed={closed} mine={mine} message={children}
      top={m && (page === 'emoji' ? (
        // Every reaction the app allows (the shared list), in a grid; one per person, the same one again takes it off.
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 2, padding: space.sm, borderRadius: 24, backgroundColor: p.menu }}>
          {ALL_REACTIONS.map(e => (
            <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => run(() => react(m.id, e === mineReaction && enc ? null : e))}
              style={({ pressed }) => [{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }, (pressed || mineReaction === e) && { backgroundColor: p.pressed }]}>
              <Text style={{ fontSize: 25 }}>{e}</Text>
            </Pressable>
          ))}
        </View>
      ) : !page && (
        // The six people actually use. Tapping the one you already chose takes it off.
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 1, paddingHorizontal: 7, height: 54, borderRadius: 27, backgroundColor: p.menu }}>
          {QUICK_REACTIONS.map(e => (
            <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => run(() => react(m.id, e === mineReaction && enc ? null : e))}
              style={({ pressed }) => [{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' }, mineReaction === e && { backgroundColor: p.pressed }, pressed && { transform: [{ scale: 1.2 }] }]}>
              <Text style={{ fontSize: 28 }}>{e}</Text>
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" accessibilityLabel={t.moreReactions} onPress={() => setPage('emoji')} style={({ pressed }) => ({ width: 36, height: 36, marginStart: 3, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.line : p.pressed })}>
            <Icon name="plus" size={20} color={p.muted} />
          </Pressable>
        </View>
      ))}
      menu={page === 'emoji' ? null : rows} />
  );
}

/** One line of the message menu: the words, and its icon at the end. */
function MenuItem({ icon, label, onPress, danger, gap }: { icon?: IconName; label: string; onPress: () => void; danger?: boolean; /** Set apart from what is above it. */ gap?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 45, paddingHorizontal: space.lg, borderTopWidth: gap ? 6 : 0, borderTopColor: p.pressed }, pressed && { backgroundColor: p.pressed }]}>
      <Text numberOfLines={2} style={{ flex: 1, fontSize: 16.5, ...font.regular, color: danger ? p.danger : p.ink }}>{label}</Text>
      {icon && <Icon name={icon} size={21} color={danger ? p.danger : p.ink} />}
    </Pressable>
  );
}

/** The chat blurred, with one message lifted out of it: reactions over it, its menu under it, all on the message's own side. */
function Lifted({ open, onClose, onClosed, mine, top, message, menu }: { open: boolean; onClose: () => void; onClosed: () => void; mine: boolean; top: ReactNode; message: ReactNode; menu: ReactNode }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const v = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(open);
  // What was last shown stays drawn while it fades out (the message is already gone from the screen's state by then).
  const last = useRef({ mine, top, message, menu }); if (open) last.current = { mine, top, message, menu };
  const slideIn = () => { move(v, 1, { damping: 20, stiffness: 260, mass: 0.8 }).start(); };
  useEffect(() => {
    if (open) { setShown(true); return; }
    if (!shown) return;
    Animated.timing(v, { toValue: 0, duration: dur.instant, useNativeDriver: NATIVE_DRIVER }).start(({ finished }) => {
      if (!finished) return;
      setShown(false);
      setTimeout(onClosed, Platform.OS === 'ios' ? 350 : 0);   // iOS needs a beat before it will present anything else
    });
  }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return null;
  const x = last.current, side = x.mine ? 'flex-end' as const : 'flex-start' as const;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} onShow={slideIn} statusBarTranslucent navigationBarTranslucent>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: v }]}>
        {Platform.OS === 'ios' && <BlurView intensity={28} tint="dark" style={StyleSheet.absoluteFill} />}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: Platform.OS === 'ios' ? 'rgba(0,0,0,0.25)' : 'rgba(0,0,0,0.6)' }]} />
      </Animated.View>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingTop: inset.top + space.lg, paddingBottom: inset.bottom + space.lg, paddingHorizontal: space.md }}>
        <Pressable accessibilityLabel={t.close} onPress={onClose} style={StyleSheet.absoluteFill} />
        <Animated.View style={{ gap: space.sm, opacity: v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 1] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }] }} pointerEvents="box-none">
          {!!x.top && <View style={{ alignSelf: side, maxWidth: '100%' }}>{x.top}</View>}
          <View pointerEvents="none" style={{ maxHeight: height * 0.34, overflow: 'hidden', paddingHorizontal: 4 }}>{x.message}</View>
          {!!x.menu && <View style={{ alignSelf: side, width: 252, borderRadius: 14, overflow: 'hidden', backgroundColor: p.menu }}>{x.menu}</View>}
        </Animated.View>
      </ScrollView>
    </Modal>
  );
}

/**
 * Forward a message to up to five chats (the server's limit), the web's picker on a phone:
 * every chat you are in, tick the ones it should go to, then send.
 */
export function ForwardSheet({ msg, onClose, enc = false }: { msg: Msg | null; onClose: () => void; enc?: boolean }) {
  const p = usePalette();
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [pick, setPick] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!msg) { setPick([]); return; }
    // Words from an encrypted chat go only to encrypted chats, and a readable chat's only to readable ones (the web's rule).
    api<Chat[]>('/circles').then(l => setChats(l.filter(c => !c.archived && !!c.encrypted === enc))).catch(() => setChats([]));
  }, [msg]);
  const toggle = (id: number) => setPick(cur => cur.includes(id) ? cur.filter(x => x !== id) : cur.length >= 5 ? cur : [...cur, id]);
  async function send() {
    if (!msg || !pick.length || busy) return;
    setBusy(true);
    try {
      if (enc) { const e2ee = getE2ee(); if (!e2ee) throw new Error('not_ready'); for (const to of pick) await e2ee.sendText(to, msg.body); }
      else await api(`/messages/${msg.id}/forward`, { body: { circles: pick } });
      onClose(); toast(t.forwardSent);
    }
    catch (e) { console.warn('[forward]', (e as Error)?.message); toast(t.failed); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={!!msg} onClose={onClose} title={t.forwardTo}>
      {!!msg && (
        <View style={{ padding: space.sm, borderRadius: radius.md, backgroundColor: p.fill, marginBottom: space.sm }}>
          <Text numberOfLines={2} style={{ ...font.regular, fontSize: 14, color: p.muted }}>{plainText(msg.body)}</Text>
        </View>
      )}
      {(chats ?? []).map(c => {
        const on = pick.includes(c.id);
        return (
          <Pressable key={c.id} onPress={() => toggle(c.id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.md },
              pressed && { backgroundColor: p.pressed }]}>
            <Avatar name={c.name} kind={c.kind} size={40} />
            <Text numberOfLines={1} style={{ flex: 1, ...font.medium, fontSize: 16, color: p.ink }}>{c.name}</Text>
            <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: on ? p.green : p.line, backgroundColor: on ? p.green : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {on && <Icon name="check" size={14} color={p.onBrand} />}
            </View>
          </Pressable>
        );
      })}
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
        <Button label={t.cancel} kind="ghost" onPress={onClose} style={{ flex: 1 }} />
        <Button label={pick.length ? `${t.forward} (${pick.length})` : t.forward} onPress={send} busy={busy} disabled={!pick.length} style={{ flex: 1 }} />
      </View>
    </Sheet>
  );
}

/** Who has the message: read by, delivered to, not yet (with times), for the author, as the web's Info shows it. */
export function InfoSheet({ msg, onClose }: { msg: Msg | null; onClose: () => void }) {
  const p = usePalette();
  type Person = { id: number; name: string; at?: string | null };
  const [info, setInfo] = useState<{ readBy: Person[]; deliveredTo: Person[]; pending: Person[] } | null>(null);
  useEffect(() => { setInfo(null); if (msg) api(`/messages/${msg.id}/info`).then(setInfo).catch(() => setInfo({ readBy: [], deliveredTo: [], pending: [] })); }, [msg]);
  const when = (iso?: string | null) => (iso ? new Date(String(iso).replace(' ', 'T') + (String(iso).includes('Z') ? '' : 'Z')).toLocaleString(locale(), { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }) : '');
  const group = (title: string, icon: 'check-double' | 'check' | 'clock', people: Person[], tint: string) => people.length > 0 && (
    <View style={{ marginBottom: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: space.xs }}>
        <Icon name={icon} size={16} color={tint} />
        <Text style={{ ...font.medium, fontSize: 14, color: p.ink }}>{title} · {people.length}</Text>
      </View>
      {people.map(x => (
        <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 }}>
          <Avatar name={x.name} size={32} />
          <Text style={{ flex: 1, ...font.regular, fontSize: 15, color: p.ink }} numberOfLines={1}>{x.name}</Text>
          {!!x.at && <Text style={{ ...font.regular, fontSize: 12, color: p.muted }}>{when(x.at)}</Text>}
        </View>
      ))}
    </View>
  );
  return (
    <Sheet open={!!msg} onClose={onClose} title={t.msgInfo}>
      {!info ? <Text style={{ color: p.muted, paddingVertical: space.lg, textAlign: 'center' }}>…</Text> : (
        <>
          {group(t.infoReadBy, 'check-double', info.readBy, p.read)}
          {group(t.infoDeliveredTo, 'check-double', info.deliveredTo, p.muted)}
          {group(t.infoPending, 'clock', info.pending, p.muted)}
        </>
      )}
      <Button label={t.close} kind="ghost" onPress={onClose} style={{ marginBottom: space.sm }} />
    </Sheet>
  );
}
