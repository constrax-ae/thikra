// Everything you starred, from every chat, newest first (the web's StarredAll in Starred.tsx). A star could otherwise
// only be found again inside the chat it was made in. Choosing one opens its chat on the message.
// Encrypted chats are not listed: the server holds only ciphertext, so their stars stay in that chat's star filter.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { plainText } from '../../core/format';
import { api, mediaSource } from './api';
import { FORWARD, Icon } from './icons';
import { iso, locale, t } from './i18n';
import { space, usePalette } from './theme';
import { Avatar, Muted, Txt } from './ui';
import { useMe } from './session';

export interface StarHit {
  id: number; kind: 'text' | 'voice' | 'system'; body: string; transcript: string | null; createdAt: string;
  author: string | null; circleId: number; circleName: string; attachment: 'image' | 'video' | 'file' | null; preview?: number | null; userId?: number | null;
}

const when = (s: string) => new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

export function StarredAll({ onOpen }: { onOpen: (m: StarHit) => void }) {
  const me = useMe();
  const p = usePalette();
  const [rows, setRows] = useState<StarHit[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api<{ results: StarHit[]; skipped: number }>('/starred').then(r => { setRows(r.results); setSkipped(r.skipped); }).catch(() => setFailed(true));
  }, []);

  if (failed) return <Muted>{t.failed}</Muted>;
  if (rows === null) return <ActivityIndicator color={p.green} accessibilityLabel={t.loading} style={{ paddingVertical: space.lg }} />;
  // Stars in an encrypted chat exist too, but the server cannot read those messages to show them: say so rather than
  // "nothing starred", and point to where they are.
  const encNote = skipped > 0 && <Muted style={{ fontSize: 12.5 }}>{t.starredSkipped.replace('{n}', String(skipped))}</Muted>;
  if (!rows.length) return <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xxl, paddingHorizontal: space.lg }}><Icon name="star" size={46} color={p.muted} strokeWidth={1.2} /><Muted style={{ textAlign: 'center', fontSize: 15, lineHeight: 21 }}>{skipped > 0 ? t.starredNoneHere : t.starredAllNone}</Muted>{encNote}</View>;
  return (
    <View>
      {rows.map((m, i) => {
        const text = m.kind === 'voice' ? (m.transcript || '') : m.body ? plainText(m.body) : '';
        const what = m.kind === 'voice' ? t.voice : m.attachment === 'image' ? t.photo : m.attachment === 'video' ? t.attachVideo : m.attachment ? t.attachFile : '';
        const icon = m.kind === 'voice' ? 'mic' : m.attachment === 'image' ? 'image' : m.attachment === 'video' ? 'video' : 'file';
        const d = when(m.createdAt);
        const own = m.userId === me.id;   // your own message in your green bubble, as in the chat
        const photo = !!m.preview && !text;
        // Nothing the server could read (an old encrypted message): said in grey, not an empty bubble.
        const blank = !text && !what && !m.preview;
        const time = d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
        return (
          // WhatsApp's starred list: plain rows on the page, who › where and the date on top, the message in its bubble under it.
          <Pressable key={m.id} onPress={() => onOpen(m)} accessibilityRole="button"
            style={({ pressed }) => ({ paddingVertical: space.md, gap: 8, backgroundColor: pressed ? p.pressed : undefined,
              borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderTopColor: p.line })}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Avatar name={m.author ?? m.circleName} size={26} round />
              <Txt numberOfLines={1} weight="medium" style={{ flexShrink: 1, fontSize: 15 }}>{m.author ? iso(m.author) : m.circleName}</Txt>
              {!!m.author && m.author !== m.circleName && <><Icon name="chevron" size={12} color={p.muted} rotate={FORWARD} /><Muted numberOfLines={1} style={{ flexShrink: 1, fontSize: 14 }}>{iso(m.circleName)}</Muted></>}
              <View style={{ flex: 1 }} />
              <Muted style={{ fontSize: 13 }}>{d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })}</Muted>
              <Icon name="chevron" size={14} color={p.muted} rotate={FORWARD} />
            </View>
            {/* Someone else's bubble is white; on Android's white page it takes the light grey, or it would not show. */}
            <View style={{ alignSelf: 'flex-start', maxWidth: '86%', marginStart: 34, borderRadius: 12, overflow: 'hidden', backgroundColor: own ? p.mine : p.other === p.inset ? p.fill : p.other,
              ...(photo ? { padding: 3 } : { paddingHorizontal: 10, paddingTop: 6, paddingBottom: 5 }) }}>
              {/* A photo or video shows itself, with its time on the picture, as in the chat. */}
              {m.preview ? (
                <View style={{ width: 230, height: 172, borderRadius: 9, overflow: 'hidden', backgroundColor: p.line, alignItems: 'center', justifyContent: 'center', marginBottom: photo ? 0 : 5 }}>
                  <Image source={mediaSource(`/api/media/${m.preview}`)} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityLabel={what} />
                  {m.attachment === 'video' && <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={18} color="#fff" /></View>}
                  {photo && (
                    <View style={{ position: 'absolute', end: 6, bottom: 5, flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 9, backgroundColor: 'rgba(0,0,0,0.35)' }}>
                      <Icon name="star-fill" size={10} color="#fff" />
                      <Txt style={{ fontSize: 11, color: '#fff' }}>{time}</Txt>
                    </View>
                  )}
                </View>
              ) : !!what && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name={icon} size={16} color={own ? p.mineMuted : p.muted} /><Txt style={{ fontSize: 15, color: own ? p.mineMuted : p.muted }}>{what}</Txt></View>}
              {blank && <Txt style={{ fontSize: 15, fontStyle: 'italic', color: own ? p.mineMuted : p.muted }}>{t.starredUnreadable}</Txt>}
              {!!text && <Txt numberOfLines={6} style={{ fontSize: 16, lineHeight: 21, color: own ? p.mineInk : p.ink }}>{text}</Txt>}
              {!photo && (
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 3, marginTop: 1 }}>
                  <Icon name="star-fill" size={10} color={own ? p.mineMuted : p.muted} />
                  <Txt style={{ fontSize: 11, color: own ? p.mineMuted : p.muted }}>{time}</Txt>
                </View>
              )}
            </View>
          </Pressable>
        );
      })}
      <View style={{ paddingTop: space.md }}>{encNote}</View>
    </View>
  );
}
