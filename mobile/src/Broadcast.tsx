// Broadcast lists, the phone's counterpart of web/src/Broadcast.tsx: a saved list of people; a message to the list goes
// to each person as their own private message (they never see who else got it). With encryption on, it goes to the
// ENCRYPTED private chat with each person, encrypted on this phone one by one, never to a readable chat. A retry after a
// failure uses the same ids, so nobody gets the message twice.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { api, ApiError } from './api';
import { useE2ee } from './e2ee';
import { askConfirm } from './feedback';
import { t } from './i18n';
import { Icon } from './icons';
import { Avatar, Sheet } from './ui';
import { elevation, font, radius, space, usePalette } from './theme';

interface ListRow { id: number; name: string; count: number }
interface Person { id: number; name: string; via?: string }
type View_ = { kind: 'lists' } | { kind: 'edit'; id: number | null } | { kind: 'send'; id: number; name: string };
const uuid = () => (globalThis.crypto as Crypto).randomUUID();

export function BroadcastLists({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePalette();
  const { on: encOn, e2ee } = useE2ee();
  const [lists, setLists] = useState<ListRow[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [view, setView] = useState<View_>({ kind: 'lists' });
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [pick, setPick] = useState<number[]>([]);
  const [text, setText] = useState('');
  const [batch, setBatch] = useState<string | null>(null);
  const sentTo = useRef(new Set<string>());
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => setError((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);
  const load = useCallback(() => api<ListRow[]>('/broadcast-lists').then(setLists).catch(() => setLists([])), []);
  useEffect(() => {
    if (!open) return;
    setView({ kind: 'lists' }); setError('');
    void load(); api<Person[]>('/people').then(setPeople).catch(() => {});
  }, [open, load]);
  const note = encOn ? t.e2ee.broadcastNote : t.priv.broadcastNote;

  async function edit(id: number | null) {
    setError(''); setName(''); setPick([]);
    if (id !== null) {
      try { const l = await api<{ name: string; members: Array<{ id: number }> }>(`/broadcast-lists/${id}`); setName(l.name); setPick(l.members.map(m => m.id)); }
      catch (e) { fail(e); return; }
    }
    setView({ kind: 'edit', id });
  }
  async function save() {
    setError('');
    if (!name.trim()) return;
    if (!pick.length) { setError(t.priv.broadcastNoPeople); return; }
    try {
      if (view.kind === 'edit' && view.id !== null) await api(`/broadcast-lists/${view.id}`, { method: 'PATCH', body: { name: name.trim(), members: pick } });
      else await api('/broadcast-lists', { body: { name: name.trim(), members: pick } });
      await load(); setView({ kind: 'lists' });
    } catch (e) { fail(e); }
  }
  async function remove(id: number) {
    if (!(await askConfirm({ title: t.priv.broadcastDelete, ok: t.priv.broadcastDelete, danger: true }))) return;
    try { await api(`/broadcast-lists/${id}`, { method: 'DELETE' }); await load(); setView({ kind: 'lists' }); } catch (e) { fail(e); }
  }
  async function send() {
    if (view.kind !== 'send' || !text.trim() || busy) return;
    setBusy(true); setError('');
    const id = batch ?? uuid(); setBatch(id);
    try {
      if (encOn && !e2ee) { setError(t.encSetup); return; }   // encryption on but this phone is not ready: never fall back to readable chats
      const { chats } = await api<{ chats: Array<{ userId: number; circleId: number }> }>(`/broadcast-lists/${view.id}/chats`, { body: encOn ? { encrypted: true } : {} });
      let trouble = false;
      for (const c of chats) {
        const key = `${id}:${c.userId}`, cid = `bc-${id}-${c.userId}`;
        if (sentTo.current.has(key)) continue;   // already has this one: a retry never sends twice
        try {
          if (encOn && e2ee) { await e2ee.startChat(c.circleId); await e2ee.sendText(c.circleId, text.trim(), { cid }); }
          else await api(`/circles/${c.circleId}/messages`, { body: { body: text.trim(), client_msg_id: cid } });
          sentTo.current.add(key);
        } catch (e) { if (!(e instanceof ApiError && e.code === 'blocked')) trouble = true; }   // a block is left out in silence
      }
      if (trouble) { setError(t.failed); return; }   // same batch kept: sending again delivers only what is missing
      setText(''); setBatch(null); setDone(true);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  const title = view.kind === 'edit' ? (view.id === null ? t.priv.broadcastNew : name || t.priv.broadcast) : view.kind === 'send' ? view.name : t.priv.broadcast;
  const field = { borderWidth: 1, borderColor: p.line, borderRadius: 25, paddingHorizontal: space.lg, fontSize: 16, fontFamily: font.regular, color: p.ink, backgroundColor: p.paper } as const;
  const primary = (label: string, onPress: () => void, disabled?: boolean, icon?: 'send' | 'check') => (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }}
      style={({ pressed }) => [{ flex: 1, minHeight: 52, borderRadius: 26, backgroundColor: p.brand, flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }, elevation(p, 1)]}>
      {busy && icon === 'send' ? <ActivityIndicator color="#fff" /> : icon ? <Icon name={icon} size={19} color="#fff" /> : null}
      <Text style={{ fontFamily: font.heavy, fontSize: 15.5, color: '#fff' }}>{label}</Text>
    </Pressable>
  );
  const ghost = (label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ minHeight: 52, paddingHorizontal: space.lg, borderRadius: 26, borderWidth: 1, borderColor: p.line, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: font.heavy, fontSize: 15.5, color: p.green }}>{label}</Text>
    </Pressable>
  );

  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md }}>
        {view.kind !== 'lists' ? (
          <Pressable onPress={() => setView({ kind: 'lists' })} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={6}
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: p.paper, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="arrow-back" size={20} color={p.ink} />
          </Pressable>
        ) : (
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#b7832a', alignItems: 'center', justifyContent: 'center' }}><Icon name="megaphone" size={22} color="#fff" /></View>
        )}
        <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontFamily: font.heavy, fontSize: 22, color: p.ink }}>{title}</Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={6}
          style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: pressed ? p.line : p.paper, alignItems: 'center', justifyContent: 'center' })}>
          <Icon name="x" size={20} color={p.ink} />
        </Pressable>
      </View>
      <Text style={{ fontFamily: font.regular, fontSize: 13, lineHeight: 19, color: p.muted, marginBottom: space.md }}>{note}</Text>

      {view.kind === 'lists' && (
        <View style={{ gap: space.sm, paddingBottom: space.sm }}>
          {!lists && <ActivityIndicator color={p.green} style={{ marginVertical: space.lg }} />}
          {lists && lists.length === 0 && <Text style={{ fontFamily: font.regular, fontSize: 15, color: p.muted, textAlign: 'center', paddingVertical: space.lg }}>{t.priv.broadcastEmpty}</Text>}
          {(lists ?? []).map(l => (
            <View key={l.id} style={[{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: p.card, borderWidth: 1, borderColor: p.line }, elevation(p, 1)]}>
              <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name="megaphone" size={20} color={p.green} /></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ fontFamily: font.heavy, fontSize: 15.5, color: p.ink }}>{l.name}</Text>
                <Text style={{ fontFamily: font.regular, fontSize: 12.5, color: p.muted }}>{l.count === 1 ? t.oneMember : t.infoMembersCount.replace('{n}', String(l.count))}</Text>
              </View>
              <Pressable onPress={() => { void edit(l.id); }} accessibilityRole="button" accessibilityLabel={t.editWord} hitSlop={4}
                style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' }}><Icon name="pen" size={19} color={p.green} /></Pressable>
              <Pressable onPress={() => { setText(''); setDone(false); setError(''); setBatch(null); sentTo.current.clear(); setView({ kind: 'send', id: l.id, name: l.name }); }}
                accessibilityRole="button" accessibilityLabel={t.priv.broadcastSend}
                style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}><Icon name="send" size={18} color="#fff" /></Pressable>
            </View>
          ))}
          {!!error && <Text accessibilityRole="alert" style={{ fontFamily: font.medium, fontSize: 14, color: p.danger }}>{error}</Text>}
          <Pressable onPress={() => { void edit(null); }} accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 52, borderRadius: 26, borderWidth: 1.5, borderStyle: 'dashed', borderColor: p.gold, backgroundColor: pressed ? p.paper : 'transparent', marginTop: space.xs })}>
            <Icon name="plus" size={18} color={p.green} /><Text style={{ fontFamily: font.heavy, fontSize: 15, color: p.green }}>{t.priv.broadcastNew}</Text>
          </Pressable>
        </View>
      )}

      {view.kind === 'edit' && (
        <View style={{ gap: space.sm, paddingBottom: space.sm }}>
          <TextInput value={name} onChangeText={setName} maxLength={60} autoFocus placeholder={t.priv.broadcastName} placeholderTextColor={p.muted} accessibilityLabel={t.priv.broadcastName} style={[field, { minHeight: 50 }]} />
          <Text style={{ fontFamily: font.heavy, fontSize: 14, color: p.ink, marginTop: space.sm }}>{t.priv.broadcastPeople}{pick.length ? ` · ${pick.length}` : ''}</Text>
          {people.length === 0 && <Text style={{ fontFamily: font.regular, fontSize: 14, color: p.muted }}>{t.priv.broadcastNoOne}</Text>}
          <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {people.map(x => {
              const on = pick.includes(x.id), full = !on && pick.length >= 100;
              return (
                <Pressable key={x.id} disabled={full} onPress={() => setPick(l => (on ? l.filter(y => y !== x.id) : [...l, x.id]))} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: full }}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.md, backgroundColor: pressed ? p.greenSoft : 'transparent', opacity: full ? 0.5 : 1 })}>
                  <View style={{ width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: on ? p.brand : p.muted, backgroundColor: on ? p.brand : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                    {on && <Icon name="check" size={15} color="#fff" />}
                  </View>
                  <Avatar name={x.name} size={36} />
                  <Text numberOfLines={1} style={{ flex: 1, fontFamily: font.medium, fontSize: 15, color: p.ink }}>{x.name}</Text>
                  {!!x.via && <Text numberOfLines={1} style={{ maxWidth: 120, fontFamily: font.regular, fontSize: 12, color: p.muted }}>{x.via}</Text>}
                </Pressable>
              );
            })}
          </ScrollView>
          {!!error && <Text accessibilityRole="alert" style={{ fontFamily: font.medium, fontSize: 14, color: p.danger }}>{error}</Text>}
          <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
            {primary(t.save, () => { void save(); }, !name.trim(), 'check')}
          </View>
          {view.id !== null && (
            <Pressable onPress={() => { void remove(view.id!); }} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', paddingVertical: space.sm }}>
              <Icon name="trash" size={17} color={p.danger} /><Text style={{ fontFamily: font.heavy, fontSize: 14, color: p.danger }}>{t.priv.broadcastDelete}</Text>
            </Pressable>
          )}
        </View>
      )}

      {view.kind === 'send' && (
        <View style={{ gap: space.sm, paddingBottom: space.sm }}>
          <TextInput value={text} onChangeText={v => { setText(v); setDone(false); }} multiline maxLength={4000} autoFocus placeholder={t.priv.broadcastWrite} placeholderTextColor={p.muted}
            accessibilityLabel={t.priv.broadcastWrite} style={[field, { minHeight: 110, maxHeight: 200, borderRadius: radius.lg, paddingTop: 14, paddingBottom: 14, textAlignVertical: 'top' }]} />
          {!!error && <Text accessibilityRole="alert" style={{ fontFamily: font.medium, fontSize: 14, color: p.danger }}>{error}</Text>}
          {done && (
            <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="check" size={18} color={p.green} /><Text style={{ fontFamily: font.heavy, fontSize: 14, color: p.green }}>{t.priv.broadcastSent}</Text>
            </View>
          )}
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            {primary(t.priv.broadcastSend, () => { void send(); }, busy || !text.trim(), 'send')}
            {ghost(t.back, () => setView({ kind: 'lists' }))}
          </View>
        </View>
      )}
    </Sheet>
  );
}
