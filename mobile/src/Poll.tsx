// Polls, the phone's counterpart of web/src/Poll.tsx. A poll is a message whose text is the question, with options
// beside it. Tap an option to vote (again to take it back; several if the poll allows), live counts with a bar, the
// voters' names on the count, and the person who made it can close it. In an encrypted chat the poll and each vote are
// encrypted messages from this device (core e2ee engine: sendPoll / vote); the server never sees them.
import { useState } from 'react';
import { alignOwn } from './textDir';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { api, ApiError, type Msg } from './api';
import { getE2ee } from './e2ee';
import { askConfirm, toast } from './feedback';
import { t } from './i18n';
import { Icon } from './icons';
import { Sheet, Toggle } from './ui';
import { elevation, font, radius, space, usePalette, type Palette } from './theme';

const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);

export function PollBubble({ msg, mine, meId, circleId, p, onChanged }: { msg: Msg; mine: boolean; meId: number; circleId: number; p: Palette; onChanged: () => void }) {
  const poll = msg.poll!;
  const [busy, setBusy] = useState<number | null>(null);
  const [open, setOpen] = useState<number | null>(null);   // the option whose voters are listed
  const chosen = new Set(poll.options.filter(o => o.voters.includes(meId)).map(o => o.id));
  const total = Math.max(1, poll.voters);
  const ink = mine ? p.mineInk : p.ink, soft = mine ? p.mineMuted : p.muted;

  async function vote(id: number) {
    if (poll.closed || busy !== null) return;
    const next = new Set(poll.multiple ? chosen : []);
    if (chosen.has(id)) next.delete(id); else next.add(id);
    setBusy(id);
    try {
      if (msg.encrypted) { const e = getE2ee(); if (!e) throw new Error('not_ready'); await e.vote(circleId, msg.id, [...next]); }
      else await api(`/messages/${msg.id}/vote`, { body: { options: [...next] } });
      onChanged();
    } catch (e) { fail(e); }
    finally { setBusy(null); }
  }
  async function close() {
    if (!(await askConfirm({ title: t.pollClose, ok: t.pollClose }))) return;
    try { await api(`/messages/${msg.id}/poll/close`, { body: {} }); onChanged(); } catch (e) { fail(e); }
  }

  return (
    <View style={{ minWidth: 240, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon name="chart" size={14} color={soft} />
        <Text style={{ fontSize: 12, fontFamily: font.medium, color: soft }}>{poll.multiple ? t.pollSeveral : t.pollOne}</Text>
      </View>
      <Text style={{ fontSize: 17, lineHeight: 24, fontFamily: font.heavy, color: ink, ...alignOwn(msg.body) }}>{msg.body}</Text>
      {poll.options.map(o => {
        const on = chosen.has(o.id);
        const share = o.voters.length / total;
        return (
          <View key={o.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
              <Pressable onPress={() => { void vote(o.id); }} disabled={poll.closed || busy !== null}
                accessibilityRole={poll.multiple ? 'checkbox' : 'radio'} accessibilityState={{ checked: on, disabled: poll.closed }} accessibilityLabel={`${o.text}, ${o.voters.length}`}
                style={({ pressed }) => ({ flex: 1, minHeight: 44, borderRadius: radius.md, borderWidth: 1.5, borderColor: on ? p.green : `${ink}22`, overflow: 'hidden', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
                {/* The share of the vote, as a bar behind the text. */}
                <View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, width: `${Math.round(share * 100)}%`, backgroundColor: on ? `${p.green}2e` : `${ink}14` }} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: 8 }}>
                  <View style={{ width: 20, height: 20, borderRadius: poll.multiple ? 6 : 10, borderWidth: 2, borderColor: on ? p.green : soft, backgroundColor: on ? p.green : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                    {busy === o.id ? <ActivityIndicator size="small" color={on ? '#fff' : p.green} style={{ transform: [{ scale: 0.6 }] }} /> : on ? <Icon name="check" size={13} color="#fff" /> : null}
                  </View>
                  <Text style={{ flex: 1, fontSize: 15, fontFamily: on ? font.heavy : font.medium, color: ink, ...alignOwn(o.text) }}>{o.text}</Text>
                </View>
              </Pressable>
              <Pressable onPress={() => setOpen(open === o.id ? null : o.id)} disabled={!o.voters.length} hitSlop={6}
                accessibilityRole="button" accessibilityLabel={t.pollVoters.replace('{n}', String(o.voters.length))} accessibilityState={{ expanded: open === o.id }}
                style={{ minWidth: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: open === o.id ? `${ink}14` : 'transparent' }}>
                <Text style={{ fontSize: 14, fontFamily: font.heavy, color: o.voters.length ? ink : soft, fontVariant: ['tabular-nums'] }}>{o.voters.length}</Text>
              </Pressable>
            </View>
            {open === o.id && o.voters.length > 0 && (
              <Text style={{ fontSize: 13, fontFamily: font.regular, color: soft, paddingHorizontal: 4, paddingTop: 4 }}>
                {o.voters.map(id => (id === meId ? t.pollYou : poll.names?.[id] ?? '…')).join(t.listSep)}
              </Text>
            )}
          </View>
        );
      })}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <Text style={{ fontSize: 12, fontFamily: font.medium, color: soft }}>{t.pollVoters.replace('{n}', String(poll.voters))}</Text>
        {poll.closed && <><Text style={{ color: soft }}>·</Text><Icon name="lock" size={12} color={soft} /><Text style={{ fontSize: 12, fontFamily: font.medium, color: soft }}>{t.pollClosed}</Text></>}
        {!poll.closed && mine && !msg.encrypted && (
          <Pressable onPress={() => { void close(); }} accessibilityRole="button" hitSlop={8} style={{ marginStart: 'auto' }}>
            <Text style={{ fontSize: 13, fontFamily: font.heavy, color: p.green, textDecorationLine: 'underline' }}>{t.pollClose}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** The sheet for making a poll: a question, 2 to 12 options, one answer or several. */
export function PollComposer({ open, circleId, enc, onClose, onSent }: { open: boolean; circleId: number; enc: boolean; onClose: () => void; onSent: () => void }) {
  const p = usePalette();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [busy, setBusy] = useState(false);
  const filled = options.map(o => o.trim()).filter(Boolean);
  const ready = !!question.trim() && filled.length >= 2 && new Set(filled).size === filled.length;
  const reset = () => { setQuestion(''); setOptions(['', '']); setMultiple(false); setBusy(false); };

  async function create() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      if (enc) { const e = getE2ee(); if (!e) throw new Error('not_ready'); await e.sendPoll(circleId, question.trim(), filled, multiple); }
      else await api(`/circles/${circleId}/polls`, { body: { question: question.trim(), options: filled, multiple, client_msg_id: crypto.randomUUID() } });
      reset(); onSent(); onClose();
    } catch (e) { fail(e); setBusy(false); }
  }
  const field = { minHeight: 50, borderWidth: 1, borderColor: p.line, borderRadius: 25, paddingHorizontal: space.lg, fontSize: 16, fontFamily: font.regular, color: p.ink, backgroundColor: p.paper } as const;
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.lg }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#6b5aa6', alignItems: 'center', justifyContent: 'center' }}><Icon name="chart" size={22} color="#fff" /></View>
        <Text accessibilityRole="header" style={{ flex: 1, fontFamily: font.heavy, fontSize: 24, color: p.ink }}>{t.newPoll}</Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.cancel} hitSlop={6}
          style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: pressed ? p.line : p.paper, alignItems: 'center', justifyContent: 'center' })}>
          <Icon name="x" size={20} color={p.ink} />
        </Pressable>
      </View>
      <Text style={{ fontFamily: font.medium, fontSize: 14, color: p.muted, marginBottom: 6 }}>{t.pollQuestion}</Text>
      <TextInput value={question} onChangeText={setQuestion} placeholder={t.pollAsk} placeholderTextColor={p.muted} maxLength={300} multiline accessibilityLabel={t.pollQuestion}
        style={[field, { paddingTop: 14, paddingBottom: 14, maxHeight: 110 }]} />
      <Text style={{ fontFamily: font.medium, fontSize: 14, color: p.muted, marginTop: space.lg, marginBottom: 6 }}>{t.pollOptions}</Text>
      <View style={{ gap: space.sm }}>
        {options.map((o, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <TextInput value={o} onChangeText={v => setOptions(cur => cur.map((x, j) => (j === i ? v : x)))} maxLength={100}
              placeholder={t.pollOption.replace('{n}', String(i + 1))} placeholderTextColor={p.muted} accessibilityLabel={t.pollOption.replace('{n}', String(i + 1))} style={[field, { flex: 1 }]} />
            {options.length > 2 && (
              <Pressable onPress={() => setOptions(cur => cur.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel={t.pollRemoveOption} hitSlop={6}
                style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="x" size={18} color={p.muted} />
              </Pressable>
            )}
          </View>
        ))}
        {options.length < 12 && (
          <Pressable onPress={() => setOptions(cur => [...cur, ''])} accessibilityRole="button"
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, minHeight: 50, borderRadius: 25, borderWidth: 1.5, borderStyle: 'dashed', borderColor: p.gold, backgroundColor: pressed ? p.paper : 'transparent' })}>
            <Icon name="plus" size={18} color={p.green} />
            <Text style={{ fontFamily: font.medium, fontSize: 15, color: p.green }}>{t.pollAddOption}</Text>
          </Pressable>
        )}
      </View>
      <View style={{ marginTop: space.md }}><Toggle value={multiple} onChange={setMultiple} label={t.pollMultiple} /></View>
      <Pressable onPress={() => { void create(); }} disabled={!ready || busy} accessibilityRole="button" accessibilityState={{ disabled: !ready || busy }}
        style={({ pressed }) => [{ marginTop: space.md, marginBottom: space.sm, minHeight: 54, borderRadius: 27, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: space.sm, opacity: ready ? 1 : 0.45, transform: [{ scale: pressed ? 0.98 : 1 }] }, elevation(p, 1)]}>
        {busy ? <ActivityIndicator color="#fff" /> : <><Icon name="send" size={20} color="#fff" /><Text style={{ fontFamily: font.heavy, fontSize: 16, color: '#fff' }}>{t.pollCreate}</Text></>}
      </Pressable>
    </Sheet>
  );
}
