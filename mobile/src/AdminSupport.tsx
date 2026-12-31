// The admin area's Support page (You → Admin → Support), as the web's admin "Support" tab: what people wrote to the team,
// the conversation of each case, a reply (with ready replies) and closing it. The server audits every case that is read.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, View } from 'react-native';
import { TextInput } from './Text';
import { api } from './api';
import { codeOf, Gate, SkLine, useAdmin, words } from './AdminKit';
import { excerpt } from '../../core/excerpt.ts';
import { toast } from './feedback';
import { Icon } from './icons';
import { iso, lang, ltr, t } from './i18n';
import { font, radius, space, usePalette } from './theme';
import { Badge, Button, FadeIn, Group, Muted, Sheet, SheetRow, Skeleton, Txt } from './ui';

type Status = 'open' | 'answered' | 'closed';
interface SCase { id: number; subject: string; status: Status; person: string; phone: string; updatedAt: string; messages: number }
interface SDetail { id: number; subject: string; status: Status; person: string; phone: string; lang: string; messages: Array<{ fromStaff: number; body: string; createdAt: string }> }
interface Template { id: string; ar: string; en: string }

const FILTERS = ['open', 'answered', 'closed', 'all'] as const;
type Filter = typeof FILTERS[number];
const tone = (s: Status) => (s === 'open' ? 'warn' : s === 'answered' ? 'good' : 'neutral') as 'warn' | 'good' | 'neutral';
const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase();

export function AdminSupport() {
  const p = usePalette();
  const { refused } = useAdmin();
  const refusedRef = useRef(refused); refusedRef.current = refused;
  const [list, setList] = useState<SCase[] | null>(null);
  /** Why the list failed to load ('' when it did not). */
  const [gate, setGate] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [sheet, setSheet] = useState(false);
  /** The row that was tapped: the sheet's title while the conversation loads. */
  const [picked, setPicked] = useState<SCase | null>(null);
  const [detail, setDetail] = useState<SDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState<'' | 'send' | 'close'>('');
  const listAsk = useRef(0);
  /** The case on screen: an answer for another one, arriving late, is dropped. */
  const openId = useRef(0);
  const filterNow = useRef<Filter>(filter); filterNow.current = filter;

  const load = useCallback(async () => {
    const f = filterNow.current, ask = ++listAsk.current;
    try {
      const rows = await api<SCase[]>(`/admin/support${f === 'all' ? '' : `?status=${f}`}`);
      if (ask !== listAsk.current) return;
      setList(rows); setGate('');
    } catch (e) {
      if (ask !== listAsk.current) return;
      const c = codeOf(e); if (!refusedRef.current(c)) setGate(c);
    }
  }, []);
  useEffect(() => { setList(null); setGate(''); void load(); }, [filter, load]);
  // Ready replies are a convenience: the reply box works without them, so a failure here only hides the button.
  useEffect(() => {
    api<Template[]>('/admin/support/templates').then(setTemplates).catch(e => { const c = codeOf(e); if (!refusedRef.current(c)) toast(words(c)); });
  }, []);

  /** `again`: the conversation is already on screen (after a reply), so a failure is said in a toast. */
  async function read(id: number, again = false) {
    setDetailError('');
    try { const d = await api<SDetail>(`/admin/support/${id}`); if (openId.current === id) setDetail(d); }
    catch (e) { const c = codeOf(e); if (!refusedRef.current(c) && openId.current === id) { if (again) toast(words(c)); else setDetailError(words(c)); } }
  }
  function show(k: SCase) {
    openId.current = k.id;
    setPicked(k); setDetail(null); setText(''); setError(''); setChoosing(false); setSheet(true);
    void read(k.id);
  }
  const shut = () => { openId.current = 0; setSheet(false); };

  async function send() {
    if (!detail || !text.trim() || busy) return;
    const id = detail.id;
    Keyboard.dismiss();
    setBusy('send'); setError('');
    try {
      await api(`/admin/support/${id}/reply`, { body: { body: text } });
      if (openId.current === id) { setText(''); setChoosing(false); }
      await Promise.all([openId.current === id ? read(id, true) : null, load()]);
    }
    catch (e) { const c = codeOf(e); if (!refused(c)) { if (openId.current === id) setError(words(c)); else toast(words(c)); } }
    finally { setBusy(''); }
  }
  async function close() {
    if (!detail || busy) return;
    const id = detail.id;
    Keyboard.dismiss();
    setBusy('close'); setError('');
    try {
      await api(`/admin/support/${id}/close`, { body: {} });
      if (openId.current === id) shut();
      await load();
    }
    catch (e) { const c = codeOf(e); if (!refused(c)) { if (openId.current === id) setError(words(c)); else toast(words(c)); } }
    finally { setBusy(''); }
  }

  const filters = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="radiogroup">
      {FILTERS.map(f => {
        const on = f === filter, label = f === 'all' ? t.albumAll : t.supportStatus[f];
        return (
          <Pressable key={f} onPress={() => setFilter(f)} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={label}
            style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.lg, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
              borderColor: on ? p.green : p.line, backgroundColor: on ? p.greenSoft : pressed ? p.pressed : 'transparent' })}>
            <Txt weight={on ? 'bold' : 'regular'} style={{ fontSize: 14.5, color: on ? p.onSoft : p.ink }}>{label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );

  const cases = gate ? (
    <Gate icon="shield" title={words(gate)} body={t.admLoadFailed}>
      <Button label={t.tryAgain} kind="soft" onPress={() => { setGate(''); void load(); }} />
    </Gate>
  ) : !list ? (
    // The real case's shape: the person's initial, the subject with its status beside it, then who wrote and how many messages.
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      <Group>
        {[0, 1, 2, 3].map(i => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 66, paddingHorizontal: space.lg, paddingVertical: 10 }}>
            <Skeleton height={42} width={42} radius={21} />
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <SkLine flex w={i % 2 ? '58%' : '74%'} h={13} box={22} /><Skeleton height={20} width={62} radius={10} />
              </View>
              <SkLine w={i % 2 ? '66%' : '52%'} h={10} box={18} />
            </View>
          </View>
        ))}
      </Group>
    </View>
  ) : list.length === 0 ? (
    <Group>
      <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl, paddingHorizontal: space.lg }}>
        <Icon name="envelope" size={24} color={p.muted} />
        <Muted style={{ textAlign: 'center' }}>{t.admNoSupport}</Muted>
      </View>
    </Group>
  ) : (
    <Group>
      {list.map(k => (
        <Pressable key={k.id} onPress={() => show(k)} accessibilityRole="button" accessibilityLabel={[k.subject, t.supportStatus[k.status], k.person, k.phone, String(k.messages)].filter(Boolean).join(', ')}
          style={({ pressed }) => pressed && { backgroundColor: p.pressed }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 66, paddingHorizontal: space.lg, paddingVertical: 10 }}>
            <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: p.greenSoft }}>
              <Txt weight="bold" style={{ fontSize: 17, color: p.onSoft }}>{initial(k.person)}</Txt>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Txt weight="medium" numberOfLines={1} style={{ flex: 1, fontSize: 16 }}>{k.subject}</Txt>
                <Badge tone={tone(k.status)}>{t.supportStatus[k.status]}</Badge>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Muted numberOfLines={1} style={{ flexShrink: 1, fontSize: 13.5 }}>{[iso(k.person), k.phone ? ltr(k.phone) : ''].filter(Boolean).join(' · ')}</Muted>
                <Icon name="chats" size={13} color={p.muted} />
                <Muted style={{ fontSize: 13 }}>{String(k.messages)}</Muted>
              </View>
            </View>
          </View>
        </Pressable>
      ))}
    </Group>
  );

  const input = { minHeight: 96, maxHeight: 200, borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' as const, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill };

  return (
    <FadeIn style={{ gap: space.lg }}>
      {filters}
      {cases}
      <Sheet open={sheet} onClose={shut} title={detail?.subject ?? picked?.subject}>
        {!detail && (detailError ? (
          <View style={{ gap: space.md, paddingBottom: space.sm }}>
            <Txt color="danger" accessibilityLiveRegion="polite">{detailError}</Txt>
            <Button label={t.tryAgain} kind="soft" onPress={() => { if (picked) void read(picked.id); }} />
          </View>
        ) : (
          // The conversation's shape: who wrote, their message, the team's answer, the reply box and its two buttons.
          <View style={{ gap: space.sm, paddingBottom: space.sm }} accessibilityRole="progressbar" accessibilityLabel={t.loading}>
            <SkLine w="56%" h={10} box={18} />
            {[0, 1].map(i => (
              <View key={i} style={{ padding: space.md, gap: 2, borderRadius: radius.md, backgroundColor: p.fill }}>
                <SkLine w="28%" h={9} box={17} /><SkLine w={i ? '62%' : '90%'} h={11} box={22} />{!i && <SkLine w="48%" h={11} box={22} />}
              </View>
            ))}
            <View style={{ gap: space.sm, marginTop: space.sm }}>
              <Skeleton height={96} radius={radius.md + 2} />
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <View style={{ flex: 1 }}><Skeleton height={50} radius={radius.md + 2} /></View><Skeleton height={50} width={84} radius={radius.md + 2} />
              </View>
            </View>
          </View>
        ))}
        {detail && (
          <View style={{ gap: space.sm, paddingBottom: space.sm }}>
            <Muted style={{ fontSize: 13.5 }}>{[iso(detail.person), detail.phone ? ltr(detail.phone) : '', detail.lang].filter(Boolean).join(' · ')}</Muted>
            {detail.messages.map((m, i) => (
              <View key={i} style={{ padding: space.md, gap: 2, borderRadius: radius.md, backgroundColor: m.fromStaff ? p.greenSoft : p.fill }}>
                <Muted style={{ fontSize: 12.5, ...(m.fromStaff ? { color: p.onSoft } : null) }}>{m.fromStaff ? t.supportTeam : iso(detail.person)}</Muted>
                <Txt selectable style={{ fontSize: 15, lineHeight: 22, color: m.fromStaff ? p.onSoft : p.ink }}>{m.body}</Txt>
              </View>
            ))}
            {detail.status !== 'closed' && (
              <View style={{ gap: space.sm, marginTop: space.sm }}>
                {templates.length > 0 && (
                  <Pressable onPress={() => { Keyboard.dismiss(); setChoosing(v => !v); }} accessibilityRole="button" accessibilityState={{ expanded: choosing }} accessibilityLabel={t.admTemplate}
                    style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, borderRadius: radius.md + 2, borderWidth: 1, borderColor: p.line, backgroundColor: pressed ? p.pressed : p.fill })}>
                    <Txt style={{ flex: 1, fontSize: 15.5 }}>{t.admTemplate}</Txt>
                    <Icon name={choosing ? 'chevron-up' : 'chevron-down'} size={16} color={p.muted} />
                  </Pressable>
                )}
                {/* Picking a ready reply fills the box, in the language of the person who wrote. */}
                {choosing && templates.map(x => <SheetRow key={x.id} label={excerpt(lang !== 'ar' ? x.en : x.ar, 60)} onPress={() => { setText(detail.lang === 'en' ? x.en : x.ar); setChoosing(false); }} />)}
                <TextInput style={input} value={text} onChangeText={setText} multiline maxLength={2000} placeholder={t.supportReply} placeholderTextColor={p.muted} accessibilityLabel={t.supportReply} />
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <Button label={t.supportSend} icon="send" busy={busy === 'send'} disabled={!text.trim() || !!busy} onPress={() => { void send(); }} style={{ flex: 1 }} />
                  <Button label={t.admClose} kind="ghost" busy={busy === 'close'} disabled={!!busy} onPress={() => { void close(); }} />
                </View>
              </View>
            )}
            {!!error && <Txt size="small" color="danger" accessibilityLiveRegion="polite">{error}</Txt>}
          </View>
        )}
      </Sheet>
    </FadeIn>
  );
}
