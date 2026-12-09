// The emoji tab of the sticker panel (the web's web/src/EmojiTab.tsx, on the shared core/emoji.ts). A tap puts the emoji
// in the message box (with the saved skin tone, if it has tones). A long press on an emoji that has tones opens a row
// above the grid: the plain one and five tones; tapping one sends it and remembers the tone on this phone.
import { useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Storage } from 'expo-sqlite/kv-store';
import { EMOJI_GROUPS, TONES, addRecent, applyTone, readTone, withTone, type EmojiItem } from '../../core/emoji';
import { isRtl, t } from './i18n';
import { elevation, font, radius, space, usePalette } from './theme';

const TONE_KEY = 'tamtim-skin-tone', RECENT_KEY = 'tamtim_recent_emoji';
const get = (k: string) => { try { return Storage.getItemSync(k); } catch { return null; } };
const set = (k: string, v: string) => { try { Storage.setItemSync(k, v); } catch { /* not remembered */ } };
const readRecent = (): string[] => { try { const v = JSON.parse(get(RECENT_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x: unknown) => typeof x === 'string') : []; } catch { return []; } };

export function EmojiTab({ onPick, width }: { onPick: (emoji: string) => void; width: number }) {
  const p = usePalette();
  const { fontScale } = useWindowDimensions();
  const [group, setGroup] = useState(EMOJI_GROUPS[0]!.id);
  const [tone, setTone] = useState(() => readTone(get(TONE_KEY)));
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [toning, setToning] = useState<EmojiItem | null>(null);
  const cellW = width / 8;
  const size = Math.min(28, cellW * 0.62) / Math.max(1, fontScale);   // the grid stays eight wide at any text size

  const send = (e: string) => { const r = addRecent(recent, e); setRecent(r); set(RECENT_KEY, JSON.stringify(r)); onPick(e); };
  const choose = (item: EmojiItem, k: number) => { setTone(k); set(TONE_KEY, String(k)); setToning(null); send(withTone(item.e, k)); };

  const head = (label: string) => (
    <Text style={{ fontSize: 12, fontFamily: font.heavy, letterSpacing: isRtl ? 0 : 0.8, textTransform: 'uppercase', color: p.muted, marginTop: space.md, marginBottom: space.sm }}>{label}</Text>
  );
  const cell = (item: EmojiItem, shown: string, key: string) => (
    <Pressable key={key} onPress={() => send(applyTone(item, tone))} onLongPress={item.tone ? () => setToning(item) : undefined} delayLongPress={420}
      accessibilityRole="button" accessibilityLabel={shown} accessibilityHint={item.tone ? t.skinTone : undefined}
      style={({ pressed }) => ({ width: cellW, height: cellW, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md,
        backgroundColor: pressed || toning?.e === item.e ? p.greenSoft : 'transparent' })}>
      <Text style={{ fontSize: size }}>{shown}</Text>
    </Pressable>
  );
  const g = EMOJI_GROUPS.find(x => x.id === group) ?? EMOJI_GROUPS[0]!;
  const cats = t.emojiCats as Record<string, string>;
  return (
    <View>
      <View accessibilityRole="tablist" accessibilityLabel={t.emojiTab} style={{ flexDirection: 'row', marginTop: space.sm, borderBottomWidth: 1, borderColor: p.line }}>
        {EMOJI_GROUPS.map(x => (
          <Pressable key={x.id} onPress={() => { setGroup(x.id); setToning(null); }} accessibilityRole="tab" accessibilityState={{ selected: x.id === g.id }} accessibilityLabel={cats[x.id] ?? x.id}
            style={{ flex: 1, height: 44, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderColor: x.id === g.id ? p.green : 'transparent', opacity: x.id === g.id ? 1 : 0.6 }}>
            <Text style={{ fontSize: 20 / Math.max(1, fontScale) }}>{x.icon}</Text>
          </Pressable>
        ))}
      </View>
      {toning && (
        <View accessibilityRole="radiogroup" accessibilityLabel={t.skinTone}
          style={[{ flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: 2, padding: 4, marginTop: space.sm, borderRadius: radius.lg, backgroundColor: p.card, borderWidth: 1, borderColor: p.line }, elevation(p, 2)]}>
          {TONES.map((_, k) => (
            <View key={k} style={{ flexDirection: 'row', alignItems: 'center' }}>
              {k === 1 && <View style={{ width: 1, height: 24, backgroundColor: p.line, marginHorizontal: 2 }} />}
              <Pressable onPress={() => choose(toning, k)} accessibilityRole="radio" accessibilityState={{ selected: k === tone }} accessibilityLabel={withTone(toning.e, k)}
                style={({ pressed }) => ({ width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed || k === tone ? p.greenSoft : 'transparent' })}>
                <Text style={{ fontSize: 24 / Math.max(1, fontScale) }}>{withTone(toning.e, k)}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {recent.length > 0 && <>{head(t.recentlyUsed)}<View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{recent.slice(0, 16).map(e => cell({ e }, e, `r-${e}`))}</View></>}
      {head(cats[g.id] ?? g.id)}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{g.items.map(i => cell(i, applyTone(i, tone), i.e))}</View>
    </View>
  );
}
