import { StatusBar } from 'expo-status-bar';
import { setAppNightMode } from '../modules/tamtim-night';
import { API_URL } from '../src/config';
import { configurePush } from '../modules/tamtim-push';
import { NavigationBar } from 'expo-navigation-bar';
import { useEffect, useState } from 'react';
import { Appearance, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import * as SplashScreen from 'expo-splash-screen';
import { Stack, router } from 'expo-router';
import { devStartRoute } from '../src/platform/devSignIn';
import * as Notifications from 'expo-notifications';

// A reminder that rings while the app is open still shows as a banner (it is what the person asked for).
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
import { SessionProvider, useSession } from '../src/session';
import { FeedbackHost } from '../src/feedback';
import { useIsDark, usePalette } from '../src/theme';
import { usePrefs } from '../src/prefs';
import { loadLang, useLang } from '../src/i18n';
import { INTRO_COLORS } from '../../core/brand-intro.ts';
import { Intro } from '../src/Intro';
import { CallScreen } from '../src/calls';
import { OngoingCall } from '../src/OngoingCall';
import { GroupCallScreen } from '../src/groupCalls';
import { SteadyInsets } from '../src/immersive';

// Keep the native splash (the logo on a plain page) up until the session and the language are known, so the
// app never flashes a blank frame before its first screen.
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ fade: true, duration: 350 });

/**
 * Tamtim for the phone: every screen is a route (tamtim://chat/12 opens that chat from a notification, a reminder or a
 * link). The three tabs are the web's three places, chats, memory, you; a chat or the sealed letters open over them
 * with the platform's own push transition and swipe-back, and Android's back key unwinds one screen at a time.
 */
export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {/* Keyboard moves are followed frame by frame on both systems (react-native-keyboard-controller). */}
        <SteadyInsets><KeyboardProvider><SessionProvider><Shell /></SessionProvider></KeyboardProvider></SteadyInsets>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Shell() {
  const p = usePalette();
  const dark = useIsDark();
  // A theme chosen in the app is handed to the system too, so the windows it draws follow it: on Android a sheet's own
  // navigation bar took the phone's light setting (a light strip under a dark sheet); the keyboard and alerts likewise.
  // "Follow the system" hands it back.
  const { theme } = usePrefs();
  // On Android 12+ the system itself is told as well (modules/tamtim-night): a sheet's window and the start screen read
  // the system's setting, not React Native's, and stayed light under a dark app.
  useEffect(() => { Appearance.setColorScheme(theme === 'system' ? 'unspecified' : theme); setAppNightMode(theme); }, [theme]);
  const { me } = useSession();
  // Android draws chat notifications natively (modules/tamtim-push): it needs the server for Reply / Mark as read and the reader's language.
  // The app's own language (it can differ from the account's): the notification's Reply / Mark as read match what the app shows.
  const uiLang = useLang();
  useEffect(() => { if (me) configurePush(API_URL, uiLang); }, [uiLang, !!me]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The text is in the phone's own font (theme.ts), so there is no font to wait for.
  const lang = useLang();
  const [langReady, setLangReady] = useState(false);
  useEffect(() => { loadLang().finally(() => setLangReady(true)); }, []);

  const ready = me !== undefined && langReady;
  // The animated splash plays once, over the first screen, as the app opens.
  const [cover, setCover] = useState(true);
  useEffect(() => { if (ready) SplashScreen.hideAsync().catch(() => {}); }, [ready]);
  // A tapped notification (a reminder) opens what it points at: tamtim://chat/12?m=345 → that chat, at that message.
  const lastTap = Notifications.useLastNotificationResponse();
  useEffect(() => {
    const data = lastTap?.notification.request.content.data as { url?: unknown; circle?: unknown } | undefined;
    if (!ready || !me || !data) return;
    // A message notification names its chat; a reminder carries a full address.
    if (typeof data.url === 'string' && data.url.startsWith('tamtim://')) { router.push(data.url.replace('tamtim://', '/') as never); return; }
    // The server's own reminders (TAM-05) and status mentions (TAM-10) carry the web's address: the same screen here.
    if (typeof data.url === 'string' && data.url.startsWith('/#/reminders')) { router.push('/reminders'); return; }
    if (typeof data.url === 'string' && data.url.startsWith('/#/updates')) { router.navigate('/updates'); return; }
    // A missed call's Call back button (iPhone: modules/tamtim-voip MessageActions) opens the chat and dials; Message and a
    // plain tap just open it.
    const callBack = lastTap?.actionIdentifier === 'callback';
    if (typeof data.circle === 'number' && data.circle > 0) router.push({ pathname: '/chat/[id]', params: { id: String(data.circle), ...(callBack ? { open: 'callback' } : {}) } });
  }, [lastTap, ready, !!me]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Development: open the screen asked for once signed in (platform/devSignIn.ts).
  useEffect(() => { const r = ready && me ? devStartRoute() : null; if (r) setTimeout(() => router.push(r as never), 400); }, [ready, !!me]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Both system bars follow the app's own theme (it can differ from the phone's). On Android the navigation bar's
  // contrast scrim takes its light or dark shade from this style; iPhone has no navigation bar, so it does nothing there.
  const bar = <><StatusBar style={dark ? 'light' : 'dark'} /><NavigationBar style={dark ? 'light' : 'dark'} /></>;
  if (!ready) {
    // Behind the native splash; the same picture, in case the splash lifts first.
    // The plain paper colour of the native splash and of the opening animation, so nothing swaps or flashes before it plays.
    return <View style={{ flex: 1, backgroundColor: dark ? INTRO_COLORS.dark.paper : INTRO_COLORS.light.paper }} />;
  }

  // Keyed on the language: a change redraws every screen in the new language (and direction) at once.
  return (
    <View key={lang} style={{ flex: 1, backgroundColor: p.paper }}>
      {bar}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.paper }, animation: 'default', gestureEnabled: true }}>
        <Stack.Protected guard={!!me}>
          <Stack.Screen name="(tabs)" />
          {/* In a chat, a sideways drag on a message is "reply" (as in WhatsApp): iOS 26's whole-screen swipe-back is turned
              off here, and going back is the edge swipe or the back button. */}
          <Stack.Screen name="chat/[id]" options={{ fullScreenGestureEnabled: false }} />
          <Stack.Screen name="contacts" options={{ animation: 'slide_from_bottom' }} />
          <Stack.Screen name="sealed" options={{ animation: 'slide_from_bottom' }} />
          <Stack.Screen name="family/[id]" />
          <Stack.Screen name="devices" />
          <Stack.Screen name="reminders" />
        </Stack.Protected>
        <Stack.Protected guard={!me}>
          <Stack.Screen name="login" options={{ animation: 'fade' }} />
        </Stack.Protected>
      </Stack>
      <FeedbackHost />
      {/* A voice call, over everything (TAM-08). */}
      {!!me && <CallScreen />}
      {/* Android: the pinned "Ongoing voice call" and the microphone kept off screen (nothing on iPhone). */}
      {!!me && <OngoingCall />}
      {!!me && <GroupCallScreen />}
      {/* The brand opening (Naser): the logo pieces fly in and settle; a tap skips it. */}
      {cover && <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}><Intro dark={dark} onDone={() => setCover(false)} /></View>}
    </View>
  );
}
