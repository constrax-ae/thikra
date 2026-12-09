import { Tabs } from 'expo-router';
import { Tabs as TabBar, type Tab } from '../../src/Tabs';
import { useSession } from '../../src/session';
import { usePalette } from '../../src/theme';

// Route name ↔ tab. The chat list is the index route, so tamtim:// opens on it.
const tabOf: Record<string, Tab> = { index: 'chats', memory: 'memory', you: 'you' };
const routeOf: Record<Tab, string> = { chats: 'index', memory: 'memory', you: 'you' };

/** The three tabs, drawn with the app's own bar (the web's icons, labels and soft pill), with a quick cross-fade between them. */
export default function TabsLayout() {
  const p = usePalette();
  const { unread } = useSession();
  return (
    <Tabs
      screenOptions={{ headerShown: false, animation: 'fade', sceneStyle: { backgroundColor: p.paper } }}
      tabBar={({ state, navigateToTab }) => (
        <TabBar tab={tabOf[state.routes[state.index].name] ?? 'chats'} unread={unread}
          onPick={t => { const r = state.routes.find(x => x.name === routeOf[t]); if (r) navigateToTab(r.key); }} />
      )}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="memory" />
      <Tabs.Screen name="you" />
    </Tabs>
  );
}
