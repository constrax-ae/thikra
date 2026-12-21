import { Animated, Platform, StyleSheet, useColorScheme, type TextStyle, type ViewStyle } from 'react-native';
import { motionOn, textScale, usePrefs } from './prefs';

/**
 * WhatsApp's own colours, light and dark (the client's decision, 11 Dec 2026). The values are the ones WhatsApp Web
 * ships in its stylesheet; its name for each is in the comment. See-through ones are written as the solid colour they
 * make on the surface they sit on, because parts of the app add an alpha of their own to a hex. The web app uses the same.
 *
 * `green` is for TEXT and icons; `brand` is for fills, with `onBrand` on top (white in light, near-black in dark).
 * Text on a `greenSoft` fill is `onSoft`. Gold is Tamtim's own and belongs to the family archive only.
 */
const light = {
  paper: '#ffffff',        // background-wash-plain: lists and chats
  inset: '#f7f5f3',        // background-wash-inset: pages made of cards (settings, Memory)
  card: '#ffffff',         // surface-default
  menu: '#ffffff',         // surface-elevated-default: a menu floating over the chat
  bar: '#f7f5f3',          // surface-nav-bar: the iPhone's tab bar
  fill: '#f7f5f3',         // surface-emphasized: search box, fields, quiet buttons inside a card
  pressed: '#f0eeec',      // surface-highlight: a row under the finger
  line: '#e5e5e5',         // lines-divider
  chipLine: '#cfd1d3',     // the edge of a filter chip (WhatsApp for Android draws them outlined)
  ink: '#0a0a0a',          // content-default
  muted: '#666666',        // content-deemphasized
  green: '#1b8755',        // content-action-emphasized
  greenSoft: '#d9fdd3',    // accent-deemphasized: the chosen filter
  onSoft: '#15603e',       // accent-emphasized
  brand: '#1daa61', onBrand: '#ffffff',   // accent, content-on-accent
  deep: '#15603e',         // a large dark green card that carries white text
  mutedFill: '#757778',
  gold: '#c79a3b', goldDark: '#7a5a13',
  danger: '#ea0038', dangerSoft: '#fde8eb', dangerFill: '#ea0038',   // secondary-negative
  focus: '#1daa61',
  mine: '#d9fdd3', mineEdge: '#d9fdd3', other: '#ffffff', otherEdge: '#ffffff',   // bubble-surface-outgoing / incoming
  mineInk: '#0a0a0a', mineMuted: '#576554',
  wall: '#f5f1eb', wallInk: '#eae0d3',    // chat-background-wallpaper, chat-foreground-wallpaper
  composer: '#ffffff',     // chat-surface-composer
  tray: '#f7f5f3',         // chat-surface-tray: the strip the message box sits on, and the attach panel
  note: '#fff0d4', noteInk: '#665f52',   // bubble-surface-e2e: the encryption note at the top of a chat
  voiceAccent: '#1b8755', voiceAccentInk: '#ffffff',
  tick: '#1daa61',         // the unread number and its time
  blue: '#007bfc',         // a swipe action
  read: '#007bfc',         // content-read: two blue ticks
  shadow: '#000000',
};

const dark: typeof light = {
  paper: '#0a0a0a', inset: '#0a0a0a', card: '#161717', menu: '#242626', bar: '#1d1f1f', fill: '#242626', pressed: '#242626', line: '#2d2e2e', chipLine: '#3b3d3d',
  ink: '#fafafa', muted: '#959393',
  green: '#21c063', greenSoft: '#103529', onSoft: '#d9fdd3', brand: '#21c063', onBrand: '#0a0a0a', deep: '#103529',
  mutedFill: '#424445',
  gold: '#e8a33d', goldDark: '#ffd279',
  danger: '#fb5061', dangerSoft: '#321622', dangerFill: '#fb5061',
  focus: '#21c063',
  mine: '#144d37', mineEdge: '#144d37', other: '#242626', otherEdge: '#242626',
  mineInk: '#fafafa', mineMuted: '#a1b8af',
  wall: '#161717', wallInk: '#222323',
  composer: '#242626', tray: '#161717', note: '#1d1f1f', noteInk: '#ffd279',
  voiceAccent: '#21c063', voiceAccentInk: '#0a0a0a',
  tick: '#21c063', blue: '#007bfc', read: '#53bdeb', shadow: '#000000',
};

export type Palette = typeof light;

/**
 * Each phone's own WhatsApp: on the iPhone the settings, info and inner pages are grey (inset) with white cards, as iOS
 * draws grouped pages; WhatsApp for Android has no grey pages, every screen is plain white with lines between its parts.
 * So on Android the inset page is the plain one, and every screen there has the same background. Dark is one colour already.
 */
// WhatsApp for Android's grey for second lines, times and icons (measured on the phone: #5b6368).
const androidLight: Palette = { ...light, inset: light.paper, muted: '#5b6368' };
const lightHere = Platform.OS === 'android' ? androidLight : light;

/**
 * The edge of a card that lies on a page. On the iPhone the grey page around it is enough; on Android the page is the
 * card's own white, so a hairline marks it. Spread it into a card's style: `{ backgroundColor: p.card, ...cardEdge(p) }`.
 */
export const cardEdge = (p: Palette): ViewStyle =>
  (Platform.OS === 'android' ? { borderWidth: StyleSheet.hairlineWidth, borderColor: p.line } : {});

/** Follows the phone's setting, unless the person chose a theme for this device. */
export function usePalette(): Palette {
  const system = useColorScheme();
  const { theme } = usePrefs();
  const isDark = theme === 'system' ? system === 'dark' : theme === 'dark';
  return isDark ? dark : lightHere;
}

/** True when the dark palette is in use, for the few places that need to know. */
export function useIsDark(): boolean {
  const system = useColorScheme();
  const { theme } = usePrefs();
  return theme === 'system' ? system === 'dark' : theme === 'dark';
}

/** The type scale at the size this device asked for. Someone who needs larger text needs
 *  it everywhere, not only where a designer remembered. */
export function useText() {
  const { textSize } = usePrefs();
  const k = textScale(textSize);
  return {
    caption: Math.round(text.caption * k), small: Math.round(text.small * k),
    body: Math.round(text.body * k), bodyLg: Math.round(text.bodyLg * k),
    title: Math.round(text.title * k), display: Math.round(text.display * k),
  };
}

/** For the few places outside a component that need a colour before render. */
export const palettes = { light: lightHere, dark };

// Spacing, radius and type follow the web's scale so the two apps feel like one product.
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, pill: 999 };
export const text = {
  caption: 11, small: 13, body: 16, bodyLg: 17, title: 20, display: 28,
};

/**
 * The phone's own font, as WhatsApp uses (the client's choice, 10 Dec 2026): San Francisco (with SF Arabic) on the
 * iPhone, Roboto (with Noto Arabic) on Android. No fontFamily is named, so the system picks it for each script, and the
 * weight says how heavy: regular 400, medium 500, bold 600 (the calm "bold" the web uses), heavy 700.
 * Spread it into a style: `{ ...font.medium, fontSize: 15 }`.
 * Text and TextInput come from ./Text, never from react-native: it keeps every script and both phones drawn alike.
 */
export const font = {
  regular: { fontWeight: '400' }, medium: { fontWeight: '500' }, bold: { fontWeight: '600' }, heavy: { fontWeight: '700' },
} as const satisfies Record<string, TextStyle>;

/** Three elevation levels, as on the web's --shadow-e1..e3. */
export const elevation = (p: Palette, level: 1 | 2 | 3) => ({
  shadowColor: p.shadow,
  shadowOpacity: level === 1 ? 0.06 : level === 2 ? 0.09 : 0.14,
  shadowRadius: level === 1 ? 3 : level === 2 ? 10 : 24,
  shadowOffset: { width: 0, height: level === 1 ? 1 : level === 2 ? 4 : 10 },
  elevation: level === 1 ? 1 : level === 2 ? 3 : 8,
});

/**
 * Whether animations run on the native driver. Off: on Expo Go 58 (RN 0.88, new
 * architecture) a native-driven animation started when a view mounts never reached its end
 * value on the iPhone simulator, so faded-in screens stayed invisible and sheets stayed
 * off-screen. These are small fades and slides; the JS driver runs them smoothly.
 */
export const NATIVE_DRIVER = false;

/** How long a motion lasts. Short enough to feel instant, long enough to be followed. Zero with animations off (Appearance). */
export const dur = {
  get instant() { return motionOn() ? 120 : 0; },
  get quick() { return motionOn() ? 180 : 0; },
  get normal() { return motionOn() ? 260 : 0; },
  get slow() { return motionOn() ? 400 : 0; },
};

/** A spring to `toValue`, or a jump there with animations off. */
export const move = (v: Animated.Value, toValue: number, spring: Omit<Animated.SpringAnimationConfig, 'toValue' | 'useNativeDriver'> = {}) =>
  motionOn() ? Animated.spring(v, { toValue, useNativeDriver: NATIVE_DRIVER, ...spring }) : Animated.timing(v, { toValue, duration: 0, useNativeDriver: NATIVE_DRIVER });

/** A member's name colour. Stable per person, so the same cousin is the same colour every time. */
// WhatsApp's profile colours (components-profile-photo-content-*), readable as text in each theme.
const nameColors = ['#855538', '#0063cb', '#1b8755', '#c4532d', '#d42a66', '#5e47de', '#b80531', '#027eb5', '#028377', '#9d6c2c'];
const nameColorsDark = ['#dba685', '#53a6fd', '#25d366', '#fc9775', '#ff72a1', '#a791ff', '#fb5061', '#53bdeb', '#42c7b8', '#ffd279'];
export const colorOf = (id: number | null, isDark = false) =>
  (isDark ? nameColorsDark : nameColors)[Math.abs(id ?? 0) % nameColors.length];
