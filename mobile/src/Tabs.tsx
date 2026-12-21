import { useEffect, useRef } from 'react';
import { Avatar } from './ui';
import { avatarSource } from './api';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from './icons';
import { t } from './i18n';
import { font, move, usePalette } from './theme';

export type Tab = 'chats' | 'updates' | 'family' | 'memories' | 'settings';
const ios = Platform.OS !== 'android';

/**
 * The bar along the bottom, laid out as WhatsApp lays it out on each phone: on the iPhone flat grey with the current
 * icon filled in black; on Android white with a pale green pill. Five tabs on both, the last one your own photo.
 */
export function Tabs({ tab, onPick, unread, newStatus, me }: { tab: Tab; onPick: (t: Tab) => void; unread?: number; /** Someone has a status I have not seen: a green dot on Updates. */ newStatus?: boolean;
  me?: { id: number; name: string; avatar_at?: string | null } | null }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const family: [Tab, IconName, IconName, string] = ['family', 'home', 'home-fill', t.tabFamily];
  const chats: [Tab, IconName, IconName, string] = ['chats', 'chats', 'chats-fill', t.tabChats];
  const updates: [Tab, IconName, IconName, string] = ['updates', 'status', 'status-fill', t.tabUpdates];
  const memories: typeof family = ['memories', 'sparkle', 'sparkle', t.memoryTitle];
  const you: typeof family = ['settings', 'you', 'you', t.tabYou];
  // WhatsApp for Android's order, Chats first; the same five tabs as the iPhone's, You last with your photo.
  const items = [chats, updates, family, memories, you];
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: p.paper, paddingBottom: Math.max(inset.bottom, 8), paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line }}>
      {items.map(([k, icon, filled, label]) => <Item key={k} on={tab === k} icon={tab === k ? filled : icon} label={label} onPress={() => onPick(k)} badge={k === 'chats' ? unread : 0} dot={k === 'updates' && !!newStatus && tab !== 'updates'}
        face={k === 'settings' && me ? { name: me.name, photo: me.avatar_at ? avatarSource(me.id, me.avatar_at) : undefined } : undefined} />)}
    </View>
  );
}

/** Room the iPhone's floating system tab bar takes over the bottom of a tab's page, so the last row can scroll clear of it. */
export const TAB_SPACE = ios ? 96 : 0;

function Item({ on, icon, label, onPress, badge, dot, face }: { on: boolean; icon: IconName; label: string; onPress: () => void; badge?: number; dot?: boolean;
  /** The You tab: your round photo in place of an icon, ringed when chosen (as WhatsApp's). */ face?: { name: string; photo?: ReturnType<typeof avatarSource> } }) {
  const p = usePalette();
  const v = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => { move(v, on ? 1 : 0, { speed: 20, bounciness: 6 }).start(); }, [on, v]);
  const ink = on ? (ios ? p.ink : p.onSoft) : ios ? p.muted : p.ink;
  return (
    <Pressable onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={label}
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: ios ? 1 : 4, minHeight: 48 }}>
      <View style={{ width: 64, height: 32, alignItems: 'center', justifyContent: 'center' }}>
        {/* The pill is absolutely positioned, so the icon needs its own positioned layer above
            it: a browser paints positioned layers over plain content (the web build hid the icon). */}
        {!ios && <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 0, borderRadius: 16, backgroundColor: p.greenSoft, opacity: v, transform: [{ scaleX: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }]} />}
        <View style={{ position: 'relative', zIndex: 1 }}>
          {face?.photo ? (
            <View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: on ? 1.5 : 0, borderColor: ink, alignItems: 'center', justifyContent: 'center' }}>
              <Avatar name={face.name} size={on ? 22 : 26} photo={face.photo} />
            </View>
          ) : <Icon name={icon} size={26} color={ink} cut={ios ? p.bar : p.greenSoft} />}
        </View>
        {dot && !badge && <View accessibilityLabel={t.stRecent} style={{ position: 'absolute', zIndex: 2, top: 1, right: 14, width: 10, height: 10, borderRadius: 5, backgroundColor: p.brand }} />}
        {!!badge && (
          <View style={{ position: 'absolute', zIndex: 2, top: -2, right: 6, minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: p.onBrand, fontSize: 11, ...font.bold }}>{badge > 99 ? '99+' : badge}</Text>
          </View>
        )}
      </View>
      <Text numberOfLines={1} style={{ fontSize: ios ? 11 : 12.5, ...(on ? font.bold : font.medium), color: ios && !on ? p.muted : p.ink }}>{label}</Text>
    </Pressable>
  );
}
