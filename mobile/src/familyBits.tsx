// The pieces of a family's rows, shared by the Family tab (Memory.tsx) and a family's page (FamilyPage.tsx).
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';
import { plainText } from '../../core/format';
import type { Chat } from './api';
import { cardWord, num, t, countText } from './i18n';
import { fmtDate } from './fmt';
import { Icon, type IconName } from './icons';
import { Muted, Txt } from './ui';
import { useMotion } from './prefs';
import { font, space, usePalette } from './theme';

/** A dot that breathes while the agent is documenting, and sits still and grey when it is off. */
export function AgentDot({ on }: { on: boolean }) {
  const p = usePalette();
  const [v] = useState(() => new Animated.Value(1));
  const moving = useMotion();
  useEffect(() => {
    if (!on || !moving) { v.setValue(1); return; }   // off, or animations off: a steady dot
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 0.35, duration: 900, useNativeDriver: true }),   // endless: kept off the JS thread
      Animated.timing(v, { toValue: 1, duration: 900, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [on, v, moving]);
  return <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: on ? p.brand : p.line, opacity: on ? v : 1 }} />;
}


/** One line of a family's section, as a community's groups are drawn: picture, name, a grey line, the time. */
export function FamilyRow({ face, title, line, time, unread = 0, muted, dot, onPress, last }: { face: ReactNode; title: string; line: string; time?: string; unread?: number; muted?: boolean; dot?: boolean; onPress: () => void; last?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: pressed ? p.pressed : undefined, borderRadius: 12 })}>
      {face}
      <View style={{ flex: 1, minWidth: 0, minHeight: 72, justifyContent: 'center', gap: 2, borderBottomWidth: last || Platform.OS === 'android' ? 0 : StyleSheet.hairlineWidth, borderBottomColor: p.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <Txt weight="medium" numberOfLines={1} style={{ flex: 1, fontSize: 17 }}>{title}</Txt>
          {!!time && <Txt style={{ fontSize: 14, color: unread && !muted ? p.green : p.muted }}>{time}</Txt>}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {dot !== undefined && <AgentDot on={dot} />}
          <Muted numberOfLines={1} style={{ flex: 1, fontSize: 15 }}>{line}</Muted>
          {muted && <Icon name="mute" size={16} color={p.muted} />}
          {unread > 0 && (
            <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: muted ? p.mutedFill : p.tick }}>
              <Txt style={{ fontSize: 12, color: p.onBrand, ...font.bold }}>{unread > 99 ? '99+' : unread}</Txt>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}


/** The round mark of a family's own part (its letters, its archive), as WhatsApp marks a community's announcements. */
export function Mark({ icon }: { icon: IconName }) {
  const p = usePalette();
  return <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={24} color={p.onSoft} /></View>;
}


/** The family chat's last message in a few words. An encrypted one cannot be read here, so it says only that there is one. */
export function lastLine(c: Chat): string {
  if (!c.lastKind) return (c.members ?? 1) === 1 ? t.oneMember : countText(c.members ?? 1, t.membersN);
  const who = c.lastFromMe ? `${t.you}: ` : c.lastAuthor ? `${c.lastAuthor}: ` : '';
  const what = c.lastKind === 'encrypted' ? t.encNewMessage : c.lastKind === 'deleted' ? t.deletedPreview : c.lastKind === 'voice' ? t.voice
    : c.lastKind === 'image' ? t.photo : c.lastKind === 'video' ? t.attachVideo : c.lastKind === 'file' ? t.attachFile : plainText(c.lastText ?? '') || cardWord(c.lastKind) || '';
  return c.lastKind === 'encrypted' ? what : who + what;
}


/** Today's time, Yesterday, a weekday this week, else the date: the same words the chat list writes. */
export function whenShort(iso: string): string {
  const d = new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z');
  const now = new Date();
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 864e5);   // whole calendar days, not hours: 11pm last night is yesterday
  if (diff <= 0) return fmtDate(d, { hour: 'numeric', minute: '2-digit' });
  if (diff === 1) return t.yesterday;
  if (diff < 7) return fmtDate(d, { weekday: 'long' });
  return fmtDate(d, { day: 'numeric', month: 'numeric', year: 'numeric' });
}

