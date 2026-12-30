import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { ALL_REACTIONS, QUICK_REACTIONS } from '../../core/reactions.ts';
import { plainText } from '../../core/format';
import { forget, presets, remind, useReminders } from './reminders';
import { api, ApiError, type Chat, type Msg } from './api';
import { getE2ee } from './e2ee';
import { toast } from './feedback';
import { Icon, type IconName } from './icons';
import { t, locale } from './i18n';
import { Avatar, Button, DropMenu, PageBar, Sheet, type DropItem } from './ui';
import { cardEdge, dur, font, move, NATIVE_DRIVER, radius, space, useIsDark, usePalette } from './theme';

/**
 * What a long press on a message offers.
 *
 * The web shows these on hover, which a phone does not have, so the whole set lives behind
 * a long press — the gesture every messenger has trained people to try. The quick
 * reactions sit over the message and a short list under it, as in WhatsApp; what is wanted less often is under More.
 */
export function MessageActions(
  { msg, mine, meId, kind, pinned, onClose, onReply, onEdit, onChanged, onForward, onPinsChanged, circleId, enc = false, manager = false, agentOn = false, onInfo, chatName, onSelect, children, at }:
  { /** The message itself, as the chat draws it. */ children?: ReactNode;
    /** Android: where the message is on screen (its row), to mark it in place. */ at?: { y: number; h: number } | null; msg: Msg | null; mine: boolean; meId: number; kind: 'circle' | 'group' | 'direct'; pinned: boolean; circleId: number; enc?: boolean; manager?: boolean; /** The family's Memory keeper is on: documenting on request is offered. */ agentOn?: boolean; onInfo?: (m: Msg) => void; chatName?: string; onSelect?: (m: Msg) => void;
    onClose: () => void; onReply: (m: Msg) => void; onEdit: (m: Msg) => void; onChanged: () => void;
    onForward: (m: Msg) => void; onPinsChanged: () => void },
) {
  const p = usePalette();
  // The reaction you already chose sits on a grey round, as in WhatsApp (QA #35); `pressed` was the menu's own colour in dark mode.
  const chosenBg = useIsDark() ? p.mutedFill : p.line;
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
    try { await fn(); onChanged(); later.current = after ?? null; } catch (e) { console.warn('[actions]', (e as Error)?.message); const why = (e instanceof ApiError ? (t.errors as Record<string, string>)[e.code] : undefined) ?? t.failed; later.current = () => toast(why); } finally { setBusy(false); onClose(); }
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
  // Not a message sent while the chat was encrypted, once encryption is off: its words are locked in it (the server refuses).
  const canEdit = !!m && mine && m.kind === 'text' && minutes < 15 && !(m.encrypted && !enc);
  // The server forwards text only; the agent can only read words (a voice note's transcript).
  // An old message from when the chat was encrypted is passed on as its words only (its files stay locked).
  const canForward = !!m && forwardable(m, enc);
  // Delete for everyone, the web's rule: your own for 48 hours; a group's managers anyone's for 7 days; never someone
  // else's in a one-to-one chat (it has no managers).
  const age = m ? Date.now() - new Date(String(m.createdAt).replace(' ', 'T') + (String(m.createdAt).includes('Z') ? '' : 'Z')).getTime() : 0;
  const canDeleteAll = !!m && (manager && kind !== 'direct' ? age < 7 * 24 * 3600_000 : mine && age < 48 * 3600_000);
  // Documenting on request, the web's rule: the author of the message (text, photo, video or voice note) or a manager,
  // in a family whose Memory keeper is on; the same person takes it back.
  const archived = m?.archiveStatus === 'archived';
  // What the server will take: words (or a voice note's transcript), or a photo, a video or a voice note; never a view-once one.
  const hasNews = !!m && !m.viewOnce && (!!m.body || !!m.transcript || m.kind === 'voice' || !!m.attachments?.some(a => a.kind === 'image' || a.kind === 'video'));
  // Taking it back: a manager any time; the author only what was documented at someone's request (not what the agent wrote itself).
  const canArchive = !enc && !!m && kind === 'circle' && agentOn && m.kind !== 'system' && !m.deleted && m.id > 0 && !m.pending
    && (archived ? manager || (mine && !!m.reason?.startsWith('agent:archivedManual')) : (mine || manager) && hasNews);
  const archive = () => {
    if (!m) return;
    let full = false;
    void run(async () => { const r = await api<{ storageFull?: boolean }>(`/messages/${m.id}/archive`, { body: {} }); full = !!r?.storageFull; },
      () => toast(full ? t.archStorageFull : t.archiveQueued));   // the entry is written; the files that did not fit were left out
  };
  const withdraw = () => { if (m) void run(() => api(`/messages/${m.id}/archive`, { method: 'DELETE' })); };

  const reminded = !!m && reminders.some(r => r.id === `${circleId}:${m.id}`);
  const forAll = canDeleteAll && (!enc || !!e2ee);
  const deleteForAll = () => {
    if (!m) return;
    // The Delete page (for everyone / for me / cancel) is already the question, as in WhatsApp: no second one (QA #21).
    later.current = async () => { try { await removeForAll(m.id); onChanged(); } catch { toast(t.failed); } };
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
      {canArchive && (archived ? <MenuItem icon="book" label={t.archiveWithdraw} onPress={withdraw} /> : <MenuItem icon="book" label={t.archiveThis} onPress={archive} />)}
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
  // Android (WhatsApp for Android): the chat's top bar turns into the message's actions, reactions sit over the message,
  // and what is wanted less often is under ⋮. The second pages (pin for how long, delete for whom...) stay as menus.
  if (Platform.OS === 'android' && m && (page === null || page === 'more')) {
    const bar: Array<[IconName, string, () => void]> = [
      ['reply', t.reply, () => { onReply(m); onClose(); }],
      [m.starred ? 'star-fill' : 'star', m.starred ? t.unstar : t.star, () => { void run(() => api(`/messages/${m.id}/star`, { body: { on: !m.starred } })); }],
      ['trash', t.deleteWord, () => setPage('delete')],
      ...(canForward ? [['forward', t.forward, () => { later.current = () => onForward(m); onClose(); }] as [IconName, string, () => void]] : []),
      ...(m.body || m.transcript ? [['copy', t.copy, () => { void Clipboard.setStringAsync(m.body || m.transcript || ''); onClose(); toast(t.copied); }] as [IconName, string, () => void]] : []),
    ];
    const extra: DropItem[] = [
      ...(mine && onInfo ? [{ label: t.msgInfo, onPress: () => { later.current = () => onInfo(m); onClose(); } }] : []),
      ...(canEdit ? [{ label: t.edit, onPress: () => { onEdit(m); onClose(); } }] : []),
      ...(onSelect && m.id > 0 ? [{ label: t.pick.start, onPress: () => { onSelect(m); onClose(); } }] : []),
      pinned ? { label: t.unpinMessage, onPress: () => { void run(() => api(`/messages/${m.id}/pin`, { method: 'DELETE' }), onPinsChanged); } } : { label: t.pinMessage, onPress: () => setPage('pin') },
      ...(m.id > 0 ? [{ label: reminded ? t.rem.has : t.rem.title, onPress: () => setPage('remind') }] : []),
      ...(canArchive ? [archived ? { label: t.archiveWithdraw, onPress: withdraw } : { label: t.archiveThis, onPress: archive }] : []),
      ...(!mine ? [{ label: t.report, danger: true, onPress: () => setPage('report') }] : []),
    ];
    return (
      <TopBarActions open onClose={onClose} onClosed={closed} mine={mine} message={children} bar={bar} at={at ?? null}
        more={page === 'more'} onMore={() => setPage(page === 'more' ? null : 'more')} extra={extra}
        reactions={(
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 1, paddingHorizontal: 7, height: 54, borderRadius: 27, backgroundColor: p.menu }}>
            {QUICK_REACTIONS.map(e => (
              <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => run(() => react(m.id, e === mineReaction && enc ? null : e))}
                style={({ pressed }) => [{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' }, mineReaction === e && { backgroundColor: chosenBg }, pressed && { transform: [{ scale: 1.2 }] }]}>
                <Text style={{ fontSize: 28 }}>{e}</Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" accessibilityLabel={t.moreReactions} onPress={() => setPage('emoji')} style={({ pressed }) => ({ width: 36, height: 36, marginStart: 3, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.line : p.pressed })}>
              <Icon name="plus" size={20} color={p.muted} />
            </Pressable>
          </View>
        )} />
    );
  }
  return (
    <Lifted open={!!m} onClose={onClose} onClosed={closed} mine={mine} message={children}
      top={m && (page === 'emoji' ? (
        // Every reaction the app allows (the shared list), in a grid; one per person, the same one again takes it off.
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 2, padding: space.sm, borderRadius: 24, backgroundColor: p.menu }}>
          {ALL_REACTIONS.map(e => (
            <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => run(() => react(m.id, e === mineReaction && enc ? null : e))}
              style={({ pressed }) => [{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }, mineReaction === e ? { backgroundColor: chosenBg } : pressed && { backgroundColor: p.pressed }]}>
              <Text style={{ fontSize: 25 }}>{e}</Text>
            </Pressable>
          ))}
        </View>
      ) : !page && (
        // The six people actually use. Tapping the one you already chose takes it off.
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 1, paddingHorizontal: 7, height: 54, borderRadius: 27, backgroundColor: p.menu }}>
          {QUICK_REACTIONS.map(e => (
            <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => run(() => react(m.id, e === mineReaction && enc ? null : e))}
              style={({ pressed }) => [{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' }, mineReaction === e && { backgroundColor: chosenBg }, pressed && { transform: [{ scale: 1.2 }] }]}>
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

/** Android's message actions: a top bar over the chat's own (close, how many, the actions, ⋮), the message held in view. */
function TopBarActions({ open, onClose, onClosed, mine, message, reactions, bar, extra, more, onMore, at }: { open: boolean; onClose: () => void; onClosed: () => void; mine: boolean; message: ReactNode; reactions: ReactNode;
  /** Where the message is: marked there with a green band and the reactions just above it, the chat left undimmed (WhatsApp). */ at: { y: number; h: number } | null;
  bar: Array<[IconName, string, () => void]>; extra: DropItem[]; more: boolean; onMore: () => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => { move(v, 1, { damping: 22, stiffness: 300, mass: 0.8 }).start(); return () => { setTimeout(onClosed, 0); }; }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const side = mine ? 'flex-end' as const : 'flex-start' as const;
  return (
    <Modal visible={open} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {!at && <Animated.View style={[StyleSheet.absoluteFill, { opacity: v, backgroundColor: 'rgba(0,0,0,0.32)' }]} />}
      {at && <Animated.View pointerEvents="none" style={{ position: 'absolute', start: 0, end: 0, top: at.y, height: at.h, opacity: v, backgroundColor: 'rgba(0,160,80,0.26)' }} />}
      <Pressable accessibilityLabel={t.close} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View style={{ paddingTop: inset.top, backgroundColor: p.card, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingHorizontal: space.xs }}>
          <BarButton icon="arrow-back" label={t.back} onPress={onClose} />
          <Text style={{ flex: 1, marginStart: space.md, fontSize: 20, ...font.medium, color: p.ink }}>1</Text>
          {bar.map(([icon, label, go]) => <BarButton key={label} icon={icon} label={label} onPress={go} />)}
          <BarButton icon="more-v" label={t.moreActions} onPress={onMore} />
        </View>
      </View>
      {at ? (
        // Just above the message, or under it when it is too close to the top bar to fit above.
        <Animated.View pointerEvents="box-none" style={{ position: 'absolute', start: space.sm, end: space.sm, alignItems: side,
          top: at.y - 54 - 6 >= inset.top + 60 + 6 ? at.y - 54 - 6 : Math.min(at.y + at.h + 6, height - inset.bottom - 54 - 6),
          opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }] }}>
          {reactions}
        </Animated.View>
      ) : (
        <View pointerEvents="box-none" style={{ flex: 1, justifyContent: 'center', paddingHorizontal: space.md, paddingBottom: inset.bottom + space.xl }}>
          <Animated.View pointerEvents="box-none" style={{ gap: space.sm, opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }}>
            <View style={{ alignSelf: side, maxWidth: '100%' }}>{reactions}</View>
            <View pointerEvents="none" style={{ maxHeight: height * 0.4, overflow: 'hidden', paddingHorizontal: 4 }}>{message}</View>
          </Animated.View>
        </View>
      )}
      <DropMenu open={more} onClose={onMore} items={extra} />
    </Modal>
  );
}

function BarButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={2}
      style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.pressed : 'transparent' })}>
      <Icon name={icon} size={22} color={p.ink} />
    </Pressable>
  );
}

/** The chat blurred, with one message lifted out of it: reactions over it, its menu under it, all on the message's own side. */
function Lifted({ open, onClose, onClosed, mine, top, message, menu }: { open: boolean; onClose: () => void; onClosed: () => void; mine: boolean; top: ReactNode; message: ReactNode; menu: ReactNode }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const v = useRef(new Animated.Value(0)).current;
  // The lifted message and its menu: gone in a blink when closing, before the blur goes, so no half-faded copy of the
  // menu is left over the chat (QA #20).
  const solid = useRef(new Animated.Value(1)).current;
  const [shown, setShown] = useState(open);
  // What was last shown stays drawn while it fades out (the message is already gone from the screen's state by then).
  const last = useRef({ mine, top, message, menu }); if (open) last.current = { mine, top, message, menu };
  const slideIn = () => { move(v, 1, { damping: 20, stiffness: 260, mass: 0.8 }).start(); };
  useEffect(() => {
    if (open) { solid.setValue(1); setShown(true); return; }
    if (!shown) return;
    Animated.timing(solid, { toValue: 0, duration: 80, useNativeDriver: NATIVE_DRIVER }).start();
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
        <Animated.View style={{ gap: space.sm, opacity: Animated.multiply(solid, v.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 1, 1] })), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) }] }} pointerEvents="box-none">
          {!!x.top && <View style={{ alignSelf: side, maxWidth: '100%' }}>{x.top}</View>}
          <View pointerEvents="none" style={{ maxHeight: height * 0.34, overflow: 'hidden', paddingHorizontal: 4 }}>{x.message}</View>
          {!!x.menu && <View style={{ alignSelf: side, width: 252, borderRadius: 14, overflow: 'hidden', backgroundColor: p.menu }}>{x.menu}</View>}
        </Animated.View>
      </ScrollView>
    </Modal>
  );
}

/** What can be passed on, as WhatsApp allows and the server copies: text, photos, videos, files and voice notes; not polls,
 *  view-once, deleted messages or cards. In an encrypted chat (or one sent while encrypted) only words travel. */
export function forwardable(m: Msg, enc = false): boolean {
  if (m.deleted || m.viewOnce || m.poll || (m.card && m.card.type !== 'link')) return false;
  if (enc || m.encrypted) return m.kind === 'text' && !!m.body && !m.attachments?.length;
  return (m.kind === 'text' && (!!m.body || !!m.attachments?.length)) || m.kind === 'voice';
}

/**
 * Forward a message to up to five chats (the server's limit), the web's picker on a phone:
 * every chat you are in, tick the ones it should go to, then send.
 */
export function ForwardSheet({ msg, onClose, enc = false }: { msg: Msg | Msg[] | null; onClose: () => void; enc?: boolean }) {
  const p = usePalette();
  // One message, or several chosen in the chat (sent in the order they were written).
  const list = !msg ? [] : Array.isArray(msg) ? [...msg].sort((a, b) => a.id - b.id) : [msg];
  // A chain message (forwarded five times or more) goes to one chat at a time, as WhatsApp does; the server says the same.
  const max = list.some(m => (m.forwardCount ?? 0) >= 5) ? 1 : 5;
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [pick, setPick] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!msg) { setPick([]); return; }
    // Words from an encrypted chat go only to encrypted chats, and a readable chat's only to readable ones (the web's rule).
    api<Chat[]>('/circles').then(l => setChats(l.filter(c => !c.archived && !!c.encrypted === enc))).catch(() => setChats([]));
  }, [msg]);
  const toggle = (id: number) => setPick(cur => cur.includes(id) ? cur.filter(x => x !== id) : max === 1 ? [id] : cur.length >= max ? cur : [...cur, id]);
  async function send() {
    if (!list.length || !pick.length || busy) return;
    setBusy(true);
    try {
      for (const m of list) {
        if (enc) { const e2ee = getE2ee(); if (!e2ee) throw new Error('not_ready'); for (const to of pick) await e2ee.sendText(to, m.body); }
        // Sent while the chat was encrypted (encryption since switched off): the server cannot copy it, so this phone sends its words.
        else if (m.encrypted) { for (const to of pick) await api(`/circles/${to}/messages`, { body: { body: m.body, client_msg_id: `fwd-${m.id}-${to}-${Date.now()}` } }); }
        else await api(`/messages/${m.id}/forward`, { body: { circles: pick } });
      }
      onClose(); toast(t.forwardSent);
    }
    catch (e) { console.warn('[forward]', (e as Error)?.message); toast(t.failed); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={list.length > 0} onClose={onClose} title={t.forwardTo}>
      {list.length > 0 && (
        <View style={{ padding: space.sm, borderRadius: radius.md, backgroundColor: p.fill, marginBottom: space.sm }}>
          <Text numberOfLines={2} style={{ ...font.regular, fontSize: 14, color: p.muted }}>
            {list.length > 1 ? t.pick.count.replace('{n}', String(list.length)) : plainText(list[0].body) || (list[0].kind === 'voice' ? t.voice : t.photo)}
          </Text>
        </View>
      )}
      {max === 1 && <Text style={{ ...font.regular, fontSize: 13, color: p.goldDark, marginBottom: space.sm }}>{t.chainOneChat}</Text>}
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
  const inset = useSafeAreaInsets();
  type Person = { id: number; name: string; at?: string | null };
  const [info, setInfo] = useState<{ readBy: Person[]; deliveredTo: Person[]; pending: Person[] } | null>(null);
  useEffect(() => { setInfo(null); if (msg) api(`/messages/${msg.id}/info`).then(setInfo).catch(() => setInfo({ readBy: [], deliveredTo: [], pending: [] })); }, [msg]);
  const when = (iso?: string | null) => (iso ? new Date(String(iso).replace(' ', 'T') + (String(iso).includes('Z') ? '' : 'Z')).toLocaleString(locale(), { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }) : '');
  // WhatsApp's Message info: a page, the message itself on the chat's wall at the top, then who read it, who has it, and
  // who does not yet, each a group of its own with the time.
  const group = (title: string, icon: 'check-double' | 'check' | 'clock', people: Person[], tint: string) => people.length > 0 && (
    <View style={{ borderRadius: 14, backgroundColor: p.card, overflow: 'hidden', ...cardEdge(p) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space.md, minHeight: 46 }}>
        <Icon name={icon} size={18} color={tint} />
        <Text style={{ flex: 1, ...font.medium, fontSize: 16, color: p.ink }}>{title}</Text>
        <Text style={{ ...font.regular, fontSize: 14, color: p.muted }}>{people.length}</Text>
      </View>
      {people.map(x => (
        <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
          <Avatar name={x.name} size={36} />
          <Text style={{ flex: 1, ...font.regular, fontSize: 16, color: p.ink }} numberOfLines={1}>{x.name}</Text>
          {!!x.at && <Text style={{ ...font.regular, fontSize: 13, color: p.muted }}>{when(x.at)}</Text>}
        </View>
      ))}
    </View>
  );
  const words = msg ? (msg.kind === 'voice' ? t.voice : msg.body ? plainText(msg.body) : msg.attachments?.length ? t.photo : '') : '';
  return (
    <Modal visible={!!msg} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: p.inset, paddingTop: inset.top }}>
        <PageBar title={t.msgInfo} onBack={onClose} />
        <ScrollView contentContainerStyle={{ paddingBottom: inset.bottom + space.xxl, gap: space.lg }}>
          <View style={{ backgroundColor: p.wall, paddingVertical: space.xl, paddingHorizontal: space.md }}>
            {msg && (
              <View style={{ alignSelf: 'flex-end', maxWidth: '82%', borderRadius: 14, paddingHorizontal: 10, paddingTop: 6, paddingBottom: 5, backgroundColor: p.mine }}>
                {!!words && <Text numberOfLines={8} style={{ ...font.regular, fontSize: 16, lineHeight: 21, color: p.mineInk }}>{words}</Text>}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 3, marginTop: 1 }}>
                  <Text style={{ ...font.regular, fontSize: 11, color: p.mineMuted }}>{when(msg.createdAt)}</Text>
                  <Icon name={info?.readBy.length ? 'check-double' : 'check'} size={14} color={info?.readBy.length && !info.deliveredTo.length && !info.pending.length ? p.read : p.mineMuted} />
                </View>
              </View>
            )}
          </View>
          <View style={{ paddingHorizontal: space.lg, gap: space.lg }}>
            {!info ? <ActivityIndicator color={p.green} /> : (
              <>
                {group(t.infoReadBy, 'check-double', info.readBy, p.read)}
                {group(t.infoDeliveredTo, 'check-double', info.deliveredTo, p.muted)}
                {group(t.infoPending, 'clock', info.pending, p.muted)}
              </>
            )}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
