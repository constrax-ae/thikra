import { Platform } from 'react-native';
import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/unstable-native-tabs';
import { Tabs as TabBar, type Tab } from '../../src/Tabs';
import { useSession } from '../../src/session';
import { useNewStatuses } from '../../src/statusDot';
import { usePalette } from '../../src/theme';
import { useTabFace } from '../../src/tabAvatar';
import { isRtl, t } from '../../src/i18n';

// WhatsApp's iPhone order: Updates, Calls, Family (WhatsApp's Communities, with its three-people icon), Chats next to last (where it opens) and You last, with your own photo.
// The system sizes each tab to its label: room either side spreads three tabs across the bar as WhatsApp's five fill it.
const wide = (label: string) => `\u2002${label}\u2002`;

export const unstable_settings = { initialRouteName: 'index' };

// Route name ↔ tab. The chat list is the index route, so tamtim:// opens on it.
const tabOf: Record<string, Tab> = { index: 'chats', updates: 'updates', memory: 'family', calls: 'calls', you: 'settings' };
const routeOf: Record<Tab, string> = { chats: 'index', updates: 'updates', family: 'memory', calls: 'calls', settings: 'you' };

/** Android: the same five tabs as the iPhone, drawn with the app's own bar, with a quick cross-fade between them. */
export default function TabsLayout() {
  const p = usePalette();
  const { unread, me } = useSession();
  const newStatus = useNewStatuses(!!me);
  const face = useTabFace(me?.id, me?.avatar_at, p.ink);
  // The iPhone: the system's own tab bar, so it is the iOS 26 Liquid Glass bar WhatsApp has, with its glass lens that
  // slides and bends the light between tabs (a drawn copy never moves like it).
  if (Platform.OS === 'ios') {
    return (
      <NativeTabs tintColor={p.ink} iconColor={{ default: p.muted, selected: p.ink }} badgeBackgroundColor={p.brand}
        labelStyle={{ default: { color: p.muted }, selected: { color: p.ink } }} minimizeBehavior="never"
        // Before iOS 26 the bar goes clear whenever it thinks the page is scrolled to its end, and it cannot see the
        // app's lists, so it stayed clear and rows showed through the icons (iOS 16). WhatsApp's bar there is frosted
        // glass with a hairline on top; iOS 26 draws its own glass and ignores all three.
        disableTransparentOnScrollEdge blurEffect="systemChromeMaterial" shadowColor={p.line}
        // The language is the app's own, not the phone's, so iOS does not mirror its bar by itself: in Arabic the tabs run
        // right to left, Updates on the right, as WhatsApp's do.
        unstable_nativeProps={{ direction: isRtl ? 'rtl' : 'ltr' }}>
        <NativeTabs.Trigger name="updates">
          <NativeTabs.Trigger.Icon sf={{ default: 'circle.dashed', selected: 'circle.dashed.inset.filled' }} />
          <NativeTabs.Trigger.Label>{wide(t.tabUpdates)}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="calls">
          <NativeTabs.Trigger.Icon sf={{ default: 'phone', selected: 'phone.fill' }} />
          <NativeTabs.Trigger.Label>{wide(t.callsTitle)}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="memory">
          <NativeTabs.Trigger.Icon sf={{ default: 'person.3', selected: 'person.3.fill' }} />
          <NativeTabs.Trigger.Label>{wide(t.tabFamily)}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Icon sf={{ default: 'bubble.left.and.bubble.right', selected: 'bubble.left.and.bubble.right.fill' }} />
          <NativeTabs.Trigger.Label>{wide(t.tabChats)}</NativeTabs.Trigger.Label>
          {!!unread && <NativeTabs.Trigger.Badge>{unread > 99 ? '99+' : String(unread)}</NativeTabs.Trigger.Badge>}
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="you">
          {face
            ? <NativeTabs.Trigger.Icon src={{ default: face.normal, selected: face.selected }} renderingMode="original" />
            : <NativeTabs.Trigger.Icon sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }} />}
          <NativeTabs.Trigger.Label>{wide(t.tabYou)}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    );
  }
  return (
    <Tabs
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: p.paper } }}
      tabBar={({ state, navigateToTab }) => (
        <TabBar tab={tabOf[state.routes[state.index].name] ?? 'chats'} unread={unread} newStatus={newStatus} me={me}
          onPick={t => { const r = state.routes.find(x => x.name === routeOf[t]); if (r) navigateToTab(r.key); }} />
      )}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="updates" />
      <Tabs.Screen name="memory" options={{ sceneStyle: { backgroundColor: p.inset } }} />
      <Tabs.Screen name="calls" />
      <Tabs.Screen name="you" options={{ sceneStyle: { backgroundColor: p.inset } }} />
    </Tabs>
  );
}
