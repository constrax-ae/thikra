// Polls, the phone's counterpart of web/src/Poll.tsx. A poll is a message whose text is the question, with options
// beside it. Tap an option to vote (again to take it back; several if the poll allows), live counts with a bar, the
// voters' names on the count, and the person who made it can close it. In an encrypted chat the poll and each vote are
// encrypted messages from this device (core e2ee engine: sendPoll / vote); the server never sees them.
import { useState } from 'react';
import { alignOwn } from './textDir';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';
import { api, ApiError, type Msg } from './api';
import { getE2ee } from './e2ee';
import { askConfirm, toast } from './feedback';
import { alignStart, t } from './i18n';
import { Icon } from './icons';
import { Group, Page, ToggleRow } from './ui';
import { font, space, usePalette, type Palette } from './theme';

const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);

export function PollBubble({ msg, mine, meId, circleId, p, onChanged }: { msg: Msg; mine: boolean; meId: number; circleId: number; p: Palette; onChanged: () => void }) {
  const poll = msg.poll!;
  const [busy, setBusy] = useState<number | null>(null);
  const [open, setOpen] = useState(false);   // the voters are listed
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

  const bar = mine ? p.voiceAccent : p.brand;
  return (
    <View style={{ minWidth: 250, gap: 10, paddingTop: 2 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 17, lineHeight: 23, ...font.bold, color: ink, ...alignOwn(msg.body) }}>{msg.body}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Icon name={poll.closed ? 'lock' : poll.multiple ? 'check-double' : 'check'} size={15} color={soft} />
          <Text style={{ fontSize: 13, ...font.regular, color: soft }}>{poll.closed ? t.pollClosed : poll.multiple ? t.pollSeveral : t.pollOne}</Text>
        </View>
      </View>
      {poll.options.map(o => {
        const on = chosen.has(o.id);
        const share = o.voters.length / total;
        return (
          <Pressable key={o.id} onPress={() => { void vote(o.id); }} disabled={poll.closed || busy !== null}
            accessibilityRole={poll.multiple ? 'checkbox' : 'radio'} accessibilityState={{ checked: on, disabled: poll.closed }} accessibilityLabel={`${o.text}, ${o.voters.length}`}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 3, opacity: pressed ? 0.7 : 1 })}>
            <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: on ? bar : soft, backgroundColor: on ? bar : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {busy === o.id ? <ActivityIndicator size="small" color={on ? p.onBrand : bar} style={{ transform: [{ scale: 0.6 }] }} /> : on ? <Icon name="check" size={13} color={p.onBrand} strokeWidth={2.6} /> : null}
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm }}>
                <Text style={{ flex: 1, fontSize: 16, lineHeight: 21, ...font.regular, color: ink, ...alignOwn(o.text) }}>{o.text}</Text>
                <Text style={{ fontSize: 14, lineHeight: 21, ...font.regular, color: ink, fontVariant: ['tabular-nums'] }}>{o.voters.length}</Text>
              </View>
              {/* The share of the vote. */}
              <View style={{ height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: `${ink}14` }}><View style={{ width: `${Math.round(share * 100)}%`, height: 8, borderRadius: 4, backgroundColor: bar }} /></View>
              {open && o.voters.length > 0 && <Text style={{ fontSize: 13, lineHeight: 18, ...font.regular, color: soft }}>{o.voters.map(id => (id === meId ? t.pollYou : poll.names?.[id] ?? '…')).join(t.listSep)}</Text>}
            </View>
          </Pressable>
        );
      })}
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: space.xl, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: `${ink}26`, paddingTop: 9, paddingBottom: 2 }}>
        {/* Who chose what, under each answer. */}
        <Pressable onPress={() => setOpen(v => !v)} disabled={!poll.voters} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={8}>
          <Text style={{ fontSize: 15.5, ...font.medium, color: poll.voters ? p.green : soft }}>{t.pollVoters.replace('{n}', String(poll.voters))}</Text>
        </Pressable>
        {!poll.closed && mine && !msg.encrypted && (
          <Pressable onPress={() => { void close(); }} accessibilityRole="button" hitSlop={8}><Text style={{ fontSize: 15.5, ...font.medium, color: p.green }}>{t.pollClose}</Text></Pressable>
        )}
      </View>
    </View>
  );
}

/** The page for making a poll: a question, 2 to 12 options, one answer or several. */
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
  // On Android the page and the group are both plain white (WhatsApp for Android), so each field has a line under it.
  const field = { minHeight: 48, paddingHorizontal: space.lg, paddingVertical: 12, fontSize: 17, ...font.regular, color: p.ink,
    ...(Platform.OS === 'android' ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line } : {}) } as const;
  return (
    <Page open={open} onClose={() => { reset(); onClose(); }} title={t.newPoll} action={t.send} onAction={() => { void create(); }} off={!ready} busy={busy}>
      <Group title={t.pollQuestion}>
        <TextInput value={question} onChangeText={setQuestion} placeholder={t.pollAsk} placeholderTextColor={p.muted} maxLength={300} multiline autoFocus accessibilityLabel={t.pollQuestion} selectionColor={p.brand} style={[[field, { paddingTop: 13, maxHeight: 120 }], alignStart()]} />
      </Group>
      <Group title={t.pollOptions}>
        {options.map((o, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <TextInput value={o} maxLength={100} selectionColor={p.brand}
              // The last place filled in makes room for one more, up to twelve.
              onChangeText={v => setOptions(cur => { const n = cur.map((x, j) => (j === i ? v : x)); return v.trim() && i === n.length - 1 && n.length < 12 ? [...n, ''] : n; })}
              placeholder={t.pollOption.replace('{n}', String(i + 1))} placeholderTextColor={p.muted} accessibilityLabel={t.pollOption.replace('{n}', String(i + 1))} style={[[field, { flex: 1 }], alignStart()]} />
            {options.length > 2 && !!o && (
              <Pressable onPress={() => setOptions(cur => cur.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel={t.pollRemoveOption} hitSlop={6} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="x" size={17} color={p.muted} />
              </Pressable>
            )}
          </View>
        ))}
      </Group>
      <Group><ToggleRow value={multiple} onChange={setMultiple} label={t.pollMultiple} /></Group>
    </Page>
  );
}
