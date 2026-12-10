import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ALL_REACTIONS, QUICK_REACTIONS } from '../../core/reactions.ts';
import { plainText } from '../../core/format';
import { forget, presets, remind, useReminders } from './reminders';
import { api, type Chat, type Msg } from './api';
import { getE2ee } from './e2ee';
import { askConfirm, toast } from './feedback';
import { Icon, type IconName } from './icons';
import { cardWord, t, locale } from './i18n';
import { alignOwn } from './textDir';
import { Avatar, Button, Sheet, SheetRow } from './ui';
import { font, radius, space, usePalette } from './theme';

/**
 * What a long press on a message offers.
 *
 * The web shows these on hover, which a phone does not have, so the whole set lives behind
 * a long press — the gesture every messenger has trained people to try. The quick
 * reactions sit along the top of the sheet where a thumb lands first.
 */
export function MessageActions(
  { msg, mine, meId, kind, pinned, onClose, onReply, onEdit, onChanged, onForward, onPinsChanged, circleId, enc = false, manager = false, onInfo, chatName, onSelect }:
  { msg: Msg | null; mine: boolean; meId: number; kind: 'circle' | 'group' | 'direct'; pinned: boolean; circleId: number; enc?: boolean; manager?: boolean; onInfo?: (m: Msg) => void; chatName?: string; onSelect?: (m: Msg) => void;
    onClose: () => void; onReply: (m: Msg) => void; onEdit: (m: Msg) => void; onChanged: () => void;
    onForward: (m: Msg) => void; onPinsChanged: () => void },
) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  // The same sheet, second page: how long to pin for (the web's three choices).
  // The sheet's second page: how long to pin for, when to be reminded, or every reaction.
  const [page, setPage] = useState<'pin' | 'remind' | 'emoji' | 'report' | null>(null);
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

  return (
    <Sheet open={!!m} onClose={onClose} onClosed={closed} title={page === 'pin' ? t.pinMessage : page === 'remind' ? t.rem.title : page === 'report' ? t.report : undefined}>
      {m && page === 'pin' && (
        <>
          {([[24, t.pin24], [168, t.pin7], [720, t.pin30]] as Array<[number, string]>).map(([h, label]) => (
            <SheetRow key={h} icon="clock" label={label} onPress={() => run(() => api(`/messages/${m.id}/pin`, { body: { hours: h } }), onPinsChanged)} />
          ))}
        </>
      )}
      {m && page === 'remind' && (
        <>
          {/* Kept on this phone and rung as a notification; the message's words go nowhere. */}
          <Text style={{ ...font.regular, fontSize: 13, color: p.muted, marginBottom: space.sm }}>{t.rem.note}</Text>
          {presets(new Date()).map(x => (
            <SheetRow key={x.k} icon="clock" label={t.rem[x.k]} onPress={() => {
              const when = new Date(x.at).toLocaleString(locale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' });
              void remind(meId, { circleId, messageId: m.id, chat: chatName ?? '', at: x.at }).then(rings => toast(rings ? t.rem.saved.replace('{when}', when) : t.remNoNotifications));
              onClose();
            }} />
          ))}
          {reminders.some(r => r.id === `${circleId}:${m.id}`) && <SheetRow icon="x" label={t.rem.cancel} danger onPress={() => { void forget(meId, `${circleId}:${m.id}`); onClose(); }} />}
        </>
      )}
      {m && page === 'report' && (
        // Why (the web's five reasons). In an encrypted chat the server cannot read the message, so the reporter's own copy goes with it.
        <>
          {(Object.entries(t.reportReasons) as Array<[string, string]>).map(([k, label]) => (
            <SheetRow key={k} icon="alert" label={label} onPress={() => run(() => api(`/messages/${m.id}/report`, { body: { reason: k, ...(enc ? { snapshot: (m.body || '').slice(0, 1000) } : {}) } }), () => toast(t.reportSent))} />
          ))}
        </>
      )}
      {m && page === 'emoji' && (
        // Every reaction the app allows (the shared list), in a grid; one per person, the same one again takes it off.
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4, paddingBottom: space.sm }}>
          {ALL_REACTIONS.map(e => (
            <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => run(() => react(m.id, e === mineReaction && enc ? null : e))}
              style={({ pressed }) => [{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }, (pressed || mineReaction === e) && { backgroundColor: p.greenSoft }]}>
              <Text style={{ fontSize: 24 }}>{e}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {m && !page && (
        <>
          {/* Which message this is about: its first lines (or what it is, for a photo, voice note, card). */}
          <View style={{ marginBottom: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, backgroundColor: p.paper, borderStartWidth: 3, borderStartColor: p.green }}>
            {!!m.author && <Text numberOfLines={1} style={{ fontSize: 12, ...font.heavy, color: p.green }}>{mine ? t.you : m.author}</Text>}
            <Text numberOfLines={2} style={{ fontSize: 14, ...font.regular, color: p.muted, ...alignOwn(m.body) }}>{previewOf(m)}</Text>
          </View>
          {/* The six people actually use. Tapping the one you already chose takes it off. */}
          {/* Each circle shrinks to fit a narrow phone (seven at 50 pt need ~400 pt with the sheet's padding). */}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 4, paddingVertical: space.sm, paddingHorizontal: space.xs, marginBottom: space.sm }}>
            {QUICK_REACTIONS.map(e => (
              <Pressable key={e} accessibilityRole="button" accessibilityLabel={e} onPress={() => run(() => react(m.id, e === mineReaction && enc ? null : e))}
                style={({ pressed }) => [{ flex: 1, maxWidth: 50, aspectRatio: 1, borderRadius: 25, alignItems: 'center', justifyContent: 'center', backgroundColor: p.paper },
                  (pressed || mineReaction === e) && { backgroundColor: p.greenSoft, transform: [{ scale: 1.08 }] }]}>
                <Text style={{ fontSize: 26 }}>{e}</Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" accessibilityLabel={t.moreReactions} onPress={() => setPage('emoji')}
              style={({ pressed }) => [{ flex: 1, maxWidth: 50, aspectRatio: 1, borderRadius: 25, alignItems: 'center', justifyContent: 'center', backgroundColor: p.paper }, pressed && { backgroundColor: p.greenSoft }]}>
              <Icon name="plus" size={22} color={p.muted} />
            </Pressable>
          </View>
          {/* The four everyone reaches for, as big tiles; the rest grouped below; deleting and reporting apart, in red. */}
          <View style={{ flexDirection: 'row', gap: space.sm, marginBottom: space.md }}>
            <QuickTile icon="reply" label={t.reply} onPress={() => { onReply(m); onClose(); }} />
            {canForward && <QuickTile icon="forward" label={t.forward} onPress={() => { later.current = () => onForward(m); onClose(); }} />}
            {!!(m.body || m.transcript) && <QuickTile icon="copy" label={t.copy} onPress={() => { void Clipboard.setStringAsync(m.body || m.transcript || ''); onClose(); toast(t.copied); }} />}
            <QuickTile icon={m.starred ? 'star-fill' : 'star'} label={m.starred ? t.unstar : t.star} onPress={() => run(() => api(`/messages/${m.id}/star`, { body: { on: !m.starred } }))} />
          </View>
          <ActionGroup>
            {onSelect && m.id > 0 && <SheetRow icon="check" label={t.pick.start} onPress={() => { onSelect(m); onClose(); }} />}
            {mine && onInfo && <SheetRow icon="check-double" label={t.msgInfo} onPress={() => { later.current = () => onInfo(m); onClose(); }} />}
            {pinned
              ? <SheetRow icon="pin" label={t.unpinMessage} onPress={() => run(() => api(`/messages/${m.id}/pin`, { method: 'DELETE' }), onPinsChanged)} />
              : <SheetRow icon="pin" label={t.pinMessage} onPress={() => setPage('pin')} />}
            {m.id > 0 && <SheetRow icon="bell" label={reminders.some(r => r.id === `${circleId}:${m.id}`) ? t.rem.has : t.rem.title} onPress={() => setPage('remind')} />}
            {canArchive && <SheetRow icon="sparkle" label={t.archiveThis} onPress={() => run(() => api(`/messages/${m.id}/archive`, { body: {} }), () => toast(t.archiveQueued))} />}
            {canEdit && <SheetRow icon="pen" label={t.edit} onPress={() => { onEdit(m); onClose(); }} />}
            <SheetRow icon="hide" label={t.deleteForMe} onPress={() => run(() => api(`/messages/${m.id}/hide`, { body: {} }))} />
          </ActionGroup>
          {((canDeleteAll && (!enc || e2ee)) || !mine) && (
            <ActionGroup>
              {canDeleteAll && (!enc || e2ee) && <SheetRow icon="trash" label={t.deleteForEveryone} danger onPress={() => {
                // Asked first, as on the web; the question comes once this sheet has gone (iOS shows one sheet at a time).
                later.current = async () => {
                  if (!(await askConfirm({ title: t.deleteForEveryone, body: t.deleteForEveryoneNote, ok: t.deleteForEveryone, danger: true }))) return;
                  try { await removeForAll(m.id); onChanged(); } catch { toast(t.failed); }
                };
                onClose();
              }} />}
              {!mine && <SheetRow icon="alert" label={t.report} danger onPress={() => setPage('report')} />}
            </ActionGroup>
          )}
        </>
      )}
    </Sheet>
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
        <View style={{ padding: space.sm, borderRadius: radius.md, backgroundColor: p.paper, marginBottom: space.sm }}>
          <Text numberOfLines={2} style={{ ...font.regular, fontSize: 14, color: p.muted }}>{plainText(msg.body)}</Text>
        </View>
      )}
      {(chats ?? []).map(c => {
        const on = pick.includes(c.id);
        return (
          <Pressable key={c.id} onPress={() => toggle(c.id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.md },
              pressed && { backgroundColor: p.greenSoft }]}>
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
          {group(t.infoReadBy, 'check-double', info.readBy, '#0b7fb3')}
          {group(t.infoDeliveredTo, 'check-double', info.deliveredTo, p.muted)}
          {group(t.infoPending, 'clock', info.pending, p.muted)}
        </>
      )}
      <Button label={t.close} kind="ghost" onPress={onClose} style={{ marginBottom: space.sm }} />
    </Sheet>
  );
}

/** One line about a message for the top of its menu: its words, or what it is. */
function previewOf(m: Msg): string {
  const text = plainText(m.body || m.transcript || '').trim();
  if (text) return text;
  if (m.kind === 'voice') return t.voice;
  const a = m.attachments?.[0];
  if (a) return a.kind === 'image' ? t.photo : a.kind === 'video' ? t.attachVideo : a.name || t.attachFile;
  return cardWord((m as { card?: string | null }).card) || t.photo;
}

/** One of the four big actions at the top of the message menu. */
function QuickTile({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [{ flex: 1, alignItems: 'center', gap: 6, paddingVertical: space.md, borderRadius: 16, backgroundColor: pressed ? p.greenSoft : p.paper },
        pressed && { transform: [{ scale: 0.97 }] }]}>
      <Icon name={icon} size={22} color={p.green} />
      <Text numberOfLines={1} style={{ fontSize: 12.5, ...font.medium, color: p.ink }}>{label}</Text>
    </Pressable>
  );
}

/** A few menu rows on one soft card. */
function ActionGroup({ children }: { children: ReactNode }) {
  const p = usePalette();
  return <View style={{ borderRadius: 18, backgroundColor: p.paper, paddingVertical: 4, paddingHorizontal: 2, marginBottom: space.md }}>{children}</View>;
}
