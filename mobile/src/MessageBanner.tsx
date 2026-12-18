// A message in another chat while one chat is open: a banner slides down at the top, as WhatsApp's in-app notification
// does (QA #16). A tap opens that chat; it goes by itself after a few seconds. Not for muted or locked chats, and not for
// your own messages (sent from another device).
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';
import Reanimated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { plainText } from '../../core/format';
import { api, avatarSource, mediaSource, type Chat } from './api';
import { t } from './i18n';
import { Text } from './Text';
import { Avatar } from './ui';
import { elevation, font, space, usePalette } from './theme';

const POLL_MS = 8000;

export function MessageBanner({ current, onOpen }: { current: number; onOpen?: (c: Chat) => void }) {
  const p = usePalette();
  const [shown, setShown] = useState<Chat | null>(null);
  const known = useRef<Map<number, string> | null>(null);
  useEffect(() => {
    let on = true;
    const look = async () => {
      if (AppState.currentState !== 'active') return;
      const rows = await api<Chat[]>('/circles').catch(() => null);
      if (!rows || !on) return;
      const before = known.current;
      known.current = new Map(rows.map(c => [c.id, c.lastAt]));
      if (!before) return;   // the first look only learns where everything stands
      const fresh = rows.filter(c => c.id !== current && !c.muted && !c.locked && !c.request && !c.archived && !c.lastFromMe && c.unread > 0 && before.get(c.id) !== c.lastAt);
      if (fresh.length) setShown(fresh.sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1))[0]);
    };
    void look();
    const timer = setInterval(() => { void look(); }, POLL_MS);
    return () => { on = false; clearInterval(timer); };
  }, [current]);
  useEffect(() => {
    if (!shown) return;
    const tm = setTimeout(() => setShown(null), 4000);
    return () => clearTimeout(tm);
  }, [shown]);
  if (!shown) return null;
  const c = shown;
  const text = c.lastKind === 'image' ? t.photo : c.lastKind === 'video' ? t.attachVideo : c.lastKind === 'voice' ? t.voice : c.lastKind === 'file' ? t.attachFile
    : (c.lastKind !== 'encrypted' && plainText(c.lastText ?? '')) || t.encNewMessage;   // 'New message'
  const who = c.kind !== 'direct' && c.lastAuthor ? `${c.lastAuthor}: ` : '';
  return (
    <Reanimated.View entering={FadeInUp.duration(220)} exiting={FadeOutUp.duration(180)} style={{ position: 'absolute', top: 6, start: space.sm, end: space.sm, zIndex: 20 }}>
      <Pressable onPress={() => { setShown(null); onOpen?.(c); }} accessibilityRole="button" accessibilityLiveRegion="polite"
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: 10, borderRadius: 16, backgroundColor: p.menu, opacity: pressed ? 0.85 : 1 }, elevation(p, 3)]}>
        <Avatar name={c.name} kind={c.kind} size={36}
          photo={c.kind === 'direct' ? (c.peerId ? avatarSource(c.peerId, c.peerAvatarAt) : undefined) : c.photo ? mediaSource(`/api/media/${c.photo}`) : undefined} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontSize: 15, ...font.bold, color: p.ink }}>{c.name}</Text>
          <Text numberOfLines={1} style={{ fontSize: 14, ...font.regular, color: p.muted }}>{who}{text}</Text>
        </View>
      </Pressable>
    </Reanimated.View>
  );
}
