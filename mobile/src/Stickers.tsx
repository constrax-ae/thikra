// Stickers and GIFs, the phone's counterpart of the web's StickerView / SharePanel (web/src/Cards.tsx).
// Stickers are the app's own packs (core/stickers.ts): one travels as { pack, id } and every app draws it from that
// list, so nothing is uploaded and nothing outside the app is fetched (and an encrypted chat can send it inside the
// encrypted message). GIF search goes through our own server; without a provider key it says so; encrypted chats
// cannot send GIFs (the server would have to fetch them), as on the web.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from './Text';
import { EmojiTab } from './EmojiTab';
import { Storage } from 'expo-sqlite/kv-store';
import { STICKER_PACKS, findSticker } from '../../core/stickers';
import { api, mediaSource } from './api';
import { t } from './i18n';
import { Icon } from './icons';
import { elevation, font, radius, space, usePalette } from './theme';

/** A sticker: a greeting badge (emoji over the words), or one large face. */
export function StickerView({ pack, id, small }: { pack: string; id: string; small?: boolean }) {
  const p = usePalette();
  const s = findSticker(pack, id);
  if (!s) return <Icon name="sticker" size={24} color={p.muted} />;
  if (!s.text) return <Text accessibilityRole="image" accessibilityLabel={s.id} style={{ fontSize: small ? 30 : 76, lineHeight: small ? 36 : 90 }}>{s.emoji}</Text>;
  // As in WhatsApp: a cut-out on the chat's own background, no card behind it. The words carry a white edge (the die-cut
  // sticker look), so they read on the light and the dark wallpaper alike.
  const size = small ? 76 : 150;
  return (
    <View accessibilityRole="image" accessibilityLabel={s.text}
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', gap: small ? 0 : 2 }}>
      <Text style={{ fontSize: small ? 34 : 72, lineHeight: small ? 40 : 84 }}>{s.emoji}</Text>
      <Outlined text={s.text} size={small ? 12 : 21} line={small ? 15 : 27} edge={small ? 1.2 : 2.2} />
    </View>
  );
}

/** Green words with a white edge: the same words drawn in white a little off to every side, then the green on top. */
function Outlined({ text, size, line, edge }: { text: string; size: number; line: number; edge: number }) {
  const base = { ...font.heavy, fontSize: size, lineHeight: line, textAlign: 'center' as const, writingDirection: 'rtl' as const };
  const ring = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
  return (
    <View style={{ alignSelf: 'stretch' }}>
      {ring.map(([x, y], i) => (
        <Text key={i} aria-hidden numberOfLines={2} style={[base, { position: 'absolute', left: 0, right: 0, color: '#ffffff', transform: [{ translateX: x * edge }, { translateY: y * edge }] }]}>{text}</Text>
      ))}
      <Text numberOfLines={2} style={[base, { color: '#1f4d3f' }]}>{text}</Text>
    </View>
  );
}

interface GifItem { id: string; title: string; w: number; h: number }
const recent = <T,>(key: string): T[] => { try { const v = JSON.parse(Storage.getItemSync(key) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const remember = <T,>(key: string, item: T, same: (a: T, b: T) => boolean) => {
  try { Storage.setItemSync(key, JSON.stringify([item, ...recent<T>(key).filter(x => !same(x, item))].slice(0, 12))); } catch { /* not remembered */ }
};

/** Under the message box, where the keyboard was, so the chat stays in view. */
export function SharePanel({ height, enc, onSticker, onGif, onEmoji }:
  { height: number; enc: boolean; onSticker: (pack: string, id: string) => void; onGif: (id: string) => void;
    /** An emoji goes into the message box (the panel stays open for more), as on the web. */ onEmoji: (e: string) => void }) {
  const p = usePalette();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<'emoji' | 'stickers' | 'gifs'>('emoji');
  const [q, setQ] = useState('');
  const [gifs, setGifs] = useState<{ configured: boolean; items: GifItem[] } | null>(null);
  const [recentStickers] = useState(() => recent<{ pack: string; id: string }>('tamtim_recent_stickers'));
  const recentGifs = recent<GifItem>('tamtim_recent_gifs');
  useEffect(() => {
    if (tab !== 'gifs' || enc) return;
    let gone = false;
    const timer = setTimeout(() => {
      api<{ configured: boolean; items: GifItem[] }>(`/gifs?q=${encodeURIComponent(q.trim())}`)
        .then(r => { if (!gone) setGifs(r); }).catch(() => { if (!gone) setGifs({ configured: true, items: [] }); });
    }, q ? 350 : 0);
    return () => { gone = true; clearTimeout(timer); };
  }, [tab, q, enc]);

  const sticker = (pack: string, id: string) => { remember('tamtim_recent_stickers', { pack, id }, (a, b) => a.pack === b.pack && a.id === b.id); onSticker(pack, id); };
  const gif = (g: GifItem) => { remember('tamtim_recent_gifs', g, (a, b) => a.id === b.id); onGif(g.id); };
  const inner = width - space.md * 2;
  const head = (label: string) => <Text style={{ fontSize: 13, ...font.medium, color: p.muted, marginTop: space.md, marginBottom: space.sm }}>{label}</Text>;
  const tile = (pack: string, id: string, label: string, words: boolean) => (
    <Pressable key={`${pack}/${id}`} onPress={() => sticker(pack, id)} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ width: words ? inner / 4 : inner / 8, height: words ? inner / 4 : inner / 8, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md,
        backgroundColor: pressed ? p.pressed : 'transparent', transform: [{ scale: pressed ? 0.92 : 1 }] })}>
      <StickerView pack={pack} id={id} small />
    </Pressable>
  );
  const gifCell = inner / 3 - 4;
  const gifGrid = (list: GifItem[]) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {list.map(g => (
        <Pressable key={g.id} onPress={() => gif(g)} accessibilityRole="button" accessibilityLabel={g.title || 'GIF'}
          style={({ pressed }) => ({ width: gifCell, height: gifCell, borderRadius: radius.md, overflow: 'hidden', backgroundColor: p.line, opacity: pressed ? 0.8 : 1 })}>
          <Image source={mediaSource(`/api/gifs/${g.id}/preview`)} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
        </Pressable>
      ))}
    </View>
  );

  // The switch between emoji, GIFs and stickers: on top on the iPhone, along the foot on Android (WhatsApp for Android).
  const bottomTabs = Platform.OS === 'android';
  const tabs = (
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', alignSelf: 'center', padding: 2, marginTop: bottomTabs ? 4 : 2, marginBottom: 4, borderRadius: 10, backgroundColor: p.pressed }}>
          {(['emoji', 'gifs', 'stickers'] as const).map(k => (
            <Pressable key={k} onPress={() => setTab(k)} accessibilityRole="tab" accessibilityState={{ selected: tab === k }}
              style={[{ height: 30, minWidth: 84, paddingHorizontal: space.md, borderRadius: 8, alignItems: 'center', justifyContent: 'center' }, tab === k && { backgroundColor: p.composer, ...elevation(p, 1) }]}>
              {/* Every label in the same fixed line box, centred: "GIF" (Latin) and the Arabic labels are drawn by different
                  fonts whose letters sit at different heights, and without it "GIF" stood higher than the others. */}
              <Text style={{ ...font.medium, fontSize: 14, lineHeight: 19, height: 19, textAlignVertical: 'center', includeFontPadding: false, color: tab === k ? p.ink : p.muted }}>{k === 'emoji' ? t.emojiTab : k === 'stickers' ? t.stickersTab : t.gifsTab}</Text>
            </Pressable>
          ))}
        </View>
  );
  return (
    <View style={{ height, backgroundColor: p.tray }}>
      {!bottomTabs && tabs}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: space.md, paddingBottom: space.xl }} keyboardShouldPersistTaps="handled">
        {tab === 'emoji' ? <EmojiTab onPick={onEmoji} width={inner} /> : tab === 'stickers' ? (
          <>
            {recentStickers.filter(x => findSticker(x.pack, x.id)).length > 0 && (
              <>{head(t.recentlyUsed)}<View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{recentStickers.filter(x => findSticker(x.pack, x.id)).slice(0, 8).map(x => tile(x.pack, x.id, findSticker(x.pack, x.id)?.text || x.id, true))}</View></>
            )}
            {STICKER_PACKS.map(pk => {
              const words = pk.items.some(x => x.text);
              return (
                <View key={pk.id}>
                  {head((t.packNames as Record<string, string>)[pk.id] ?? pk.id)}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{pk.items.map(x => tile(pk.id, x.id, x.text || x.id, words))}</View>
                </View>
              );
            })}
          </>
        ) : enc || (gifs && !gifs.configured) ? (
          <View accessibilityRole="text" style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xl * 2, paddingHorizontal: space.xl }}>
            <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={enc ? 'lock' : 'image'} size={26} color={p.green} /></View>
            <Text style={{ ...font.regular, fontSize: 15, color: p.muted, textAlign: 'center', lineHeight: 22 }}>{enc ? t.noGifEnc : t.gifsNotSetUp}</Text>
          </View>
        ) : (
          <View style={{ paddingTop: space.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, height: 40, paddingHorizontal: space.md, borderRadius: 12, backgroundColor: p.composer, marginBottom: space.sm }}>
              <Icon name="search" size={18} color={p.muted} />
              <TextInput value={q} onChangeText={setQ} placeholder={t.searchGifs} placeholderTextColor={p.muted} accessibilityLabel={t.searchGifs}
                style={{ flex: 1, fontSize: 16, ...font.regular, color: p.ink }} returnKeyType="search" autoCorrect={false} />
            </View>
            {!q && recentGifs.length > 0 && <>{head(t.recentlyUsed)}<View style={{ marginBottom: space.sm }}>{gifGrid(recentGifs)}</View></>}
            {!gifs ? <ActivityIndicator color={p.green} style={{ marginTop: space.xl }} />
              : gifs.items.length ? gifGrid(gifs.items) : <Text style={{ ...font.regular, color: p.muted, padding: space.sm }}>{t.noResults}</Text>}
            <Text style={{ fontSize: 10, ...font.regular, color: p.muted, textAlign: 'center', marginTop: space.sm }}>{t.poweredByGiphy}</Text>
          </View>
        )}
      </ScrollView>
      {bottomTabs && tabs}
    </View>
  );
}
