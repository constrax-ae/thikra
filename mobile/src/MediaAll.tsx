// A chat's "All media" on Android, as WhatsApp for Android draws it: Photos / Videos / Docs chips to narrow it, the items in
// three edge-to-edge columns with thin gaps, under RECENT, LAST WEEK, LAST MONTH and then month names. Documents are tiles
// too (their name and a file mark). A photo opens the photo viewer, a video plays, a document opens.
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { mediaSource, openFile, type Attachment } from './api';
import { toDate } from './Bubble';
import { PhotoViewer } from './CircleSettings';
import { toast } from './feedback';
import { fmtDate } from './fmt';
import { t } from './i18n';
import { Icon, type IconName } from './icons';
import { font, space, usePalette } from './theme';
import { NetImage } from './NetImage';
import { Muted, Txt } from './ui';
import { VideoPlayer } from './VideoPlayer';

export interface MediaItem { id: number; kind: 'image' | 'video' | 'file'; name: string | null; thumb: number | null; w: number | null; h: number | null;
  createdAt?: string; author?: string | null }

type Kind = MediaItem['kind'];
const DAY = 86_400_000;

/** Which heading an item sits under, by how long ago it was shared. */
function when(createdAt: string | undefined, now: number): string {
  if (!createdAt) return t.mediaRecent;
  const d = toDate(createdAt);
  const ago = now - d.getTime();
  if (ago < 7 * DAY) return t.mediaRecent;
  if (ago < 14 * DAY) return t.mediaLastWeek;
  if (ago < 31 * DAY) return t.mediaLastMonth;
  return fmtDate(d, { month: 'long', year: 'numeric' });
}

export function MediaAll({ media }: { media: MediaItem[] | null }) {
  const p = usePalette();
  const { width } = useWindowDimensions();
  const [only, setOnly] = useState<Kind | null>(null);
  const [photo, setPhoto] = useState<MediaItem | null>(null);
  const [video, setVideo] = useState<MediaItem | null>(null);
  const gap = 2;
  const w = Math.floor((width - gap * 2) / 3);
  // Newest first, as the server sends them, cut into runs under one heading each.
  const groups = useMemo(() => {
    const now = Date.now();
    const out: Array<{ title: string; items: MediaItem[] }> = [];
    for (const m of media ?? []) {
      if (only && m.kind !== only) continue;
      const title = when(m.createdAt, now);
      const last = out[out.length - 1];
      if (last && last.title === title) last.items.push(m); else out.push({ title, items: [m] });
    }
    return out;
  }, [media, only]);
  const chips: Array<[Kind, IconName, string]> = [['image', 'image', t.mediaPhotos], ['video', 'video', t.mediaVideos], ['file', 'file', t.mediaDocs]];

  const tile = (m: MediaItem) => (
    <Pressable key={m.id} accessibilityRole={m.kind === 'file' ? 'button' : 'imagebutton'} accessibilityLabel={m.kind === 'file' ? m.name ?? t.attachFile : m.kind === 'video' ? t.attachVideo : t.photo}
      onPress={() => {
        if (m.kind === 'image') setPhoto(m);
        else if (m.kind === 'video') setVideo(m);
        else openFile(m.id, m.name ?? t.attachFile).catch(() => toast(t.failed));
      }}
      style={({ pressed }) => ({ width: w, height: w, backgroundColor: m.kind === 'file' ? p.card : p.line, opacity: pressed ? 0.85 : 1 })}>
      {m.kind === 'file' ? (
        <View style={{ flex: 1, padding: 10, justifyContent: 'space-between', borderWidth: StyleSheet.hairlineWidth, borderColor: p.line }}>
          <Txt numberOfLines={4} style={{ fontSize: 15, lineHeight: 20 }}>{m.name ?? t.attachFile}</Txt>
          <Icon name="file" size={20} color={p.muted} />
        </View>
      ) : (
        <>
          {/* The full picture (a tile is about 360 real pixels wide, the small thumbnail would be soft), drawn at the tile's size:
              decoded whole, the grid took 90 MB of the phone's memory as it opened. */}
          <NetImage source={mediaSource(`/api/media/${m.kind === 'video' ? (m.thumb ?? m.id) : m.id}`)} style={{ width: '100%', height: '100%' }} />
          {m.kind === 'video' && (
            <View style={{ position: 'absolute', top: '50%', left: '50%', marginTop: -18, marginLeft: -18, width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="play" size={16} color="#fff" />
            </View>
          )}
        </>
      )}
    </Pressable>
  );

  return (
    // The page's own padding is undone: WhatsApp's grid runs to both edges.
    <View style={{ marginHorizontal: -space.lg, marginTop: -space.lg }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingVertical: 10 }}
        style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
        {chips.map(([k, icon, label]) => {
          const on = only === k;
          return (
            <Pressable key={k} onPress={() => setOnly(on ? null : k)} accessibilityRole="button" accessibilityState={{ selected: on }}
              style={({ pressed }) => ({ height: 36, paddingHorizontal: 12, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1,
                borderColor: on ? p.greenSoft : p.chipLine, backgroundColor: on ? p.greenSoft : pressed ? p.pressed : p.paper })}>
              <Icon name={icon} size={18} color={on ? p.onSoft : p.muted} />
              <Txt style={{ fontSize: 15, ...(on ? font.medium : font.regular), color: on ? p.onSoft : p.ink }}>{label}</Txt>
            </Pressable>
          );
        })}
      </ScrollView>
      {media !== null && groups.length === 0 && <Muted style={{ textAlign: 'center', paddingVertical: space.xxl * 2 }}>{t.infoMediaNone}</Muted>}
      {groups.map(g => (
        <View key={g.title}>
          <Txt style={{ fontSize: 14, letterSpacing: 0.4, textTransform: 'uppercase', color: p.muted, paddingHorizontal: 12, paddingTop: 16, paddingBottom: 8, ...font.medium }}>{g.title}</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>{g.items.map(tile)}</View>
        </View>
      ))}
      <PhotoViewer item={photo && mediaSource(`/api/media/${photo.id}`)} onClose={() => setPhoto(null)} />
      <VideoPlayer att={video as Attachment | null} from={video?.createdAt ? { author: video.author ?? null, createdAt: video.createdAt } : undefined} onClose={() => setVideo(null)} />
    </View>
  );
}
