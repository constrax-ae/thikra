// Everything you starred, from every chat, newest first (the web's StarredAll in Starred.tsx). A star could otherwise
// only be found again inside the chat it was made in. Choosing one opens its chat on the message.
// Encrypted chats are not listed: the server holds only ciphertext, so their stars stay in that chat's star filter.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { plainText } from '../../core/format';
import { api } from './api';
import { Icon } from './icons';
import { iso, locale, t } from './i18n';
import { space, usePalette } from './theme';
import { Muted, Txt } from './ui';

export interface StarHit {
  id: number; kind: 'text' | 'voice' | 'system'; body: string; transcript: string | null; createdAt: string;
  author: string | null; circleId: number; circleName: string; attachment: 'image' | 'video' | 'file' | null;
}

const when = (s: string) => new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);

export function StarredAll({ onOpen }: { onOpen: (m: StarHit) => void }) {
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
  if (!rows.length) return <View style={{ gap: space.sm, paddingVertical: space.sm }}><Muted>{skipped > 0 ? t.starredNoneHere : t.starredAllNone}</Muted>{encNote}</View>;
  return (
    <View style={{ gap: space.sm }}>
      <View>
        {rows.map((m, i) => (
          <Pressable key={m.id} onPress={() => onOpen(m)} accessibilityRole="button"
            style={({ pressed }) => [{ paddingVertical: 10, paddingHorizontal: 4, gap: 2, borderRadius: 12 },
              i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }, pressed && { backgroundColor: p.greenSoft }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="star-fill" size={14} color={p.goldDark} />
              <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{m.circleName}</Txt>
              <Muted style={{ fontSize: 12 }}>{when(m.createdAt).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' })}</Muted>
            </View>
            <Muted numberOfLines={1} style={{ paddingStart: 22 }}>
              {m.author ? <Text style={{ color: p.ink }}>{iso(m.author)}: </Text> : null}
              {m.kind === 'voice' ? (m.transcript || t.voice)
                : m.body ? plainText(m.body)
                : m.attachment === 'image' ? t.photo : m.attachment === 'video' ? t.attachVideo : t.attachFile}
            </Muted>
          </Pressable>
        ))}
      </View>
      {encNote}
    </View>
  );
}
