import { Children, createContext, isValidElement, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import { BlurView } from 'expo-blur';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { NetImage } from './NetImage';
import { ActivityIndicator, Alert, Animated, Dimensions, Easing, Image, Keyboard, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Switch, View, type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Text, TextInput } from './Text';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FocusedInputEvents, KeyboardAwareScrollView, KeyboardEvents } from 'react-native-keyboard-controller';
import { TextInput as RNTextInput } from 'react-native';
import { FORWARD, Icon, type IconName } from './icons';
import { isRtl, t } from './i18n';
import { useMotion } from './prefs';
import { cardEdge, dur, elevation, font, move, radius, space, useIsDark, useText, usePalette, type Palette, NATIVE_DRIVER } from './theme';

/**
 * The controls every screen shares — the phone's copy of the web's design system
 * (web/src/styles.css + States.tsx). One place for type, buttons, avatars, sheets and
 * loading states, so every screen looks like the same product as the website.
 */

type Size = keyof ReturnType<typeof useText>;
type Weight = keyof typeof font;
type Tone = keyof Palette;

// ---- text ----------------------------------------------------------------------------

/** All text goes through here so the font, scale (large-text setting) and colour tokens apply. */
export function Txt(
  { children, size = 'body', weight = 'regular', color = 'ink', style, ...rest }:
  { children?: ReactNode; size?: Size; weight?: Weight; color?: Tone; style?: StyleProp<TextStyle> }
  & Omit<React.ComponentProps<typeof Text>, 'style' | 'children'>,
) {
  const p = usePalette();
  const type = useText();
  return (
    <Text style={[{ ...font[weight], fontSize: type[size], color: p[color] as string, lineHeight: Math.round(type[size] * 1.4) }, style]} {...rest}>
      {children}
    </Text>
  );
}

export function Title({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Txt size="display" weight="medium" style={[{ letterSpacing: isRtl ? 0 : -0.4 }, style]}>{children}</Txt>;
}

export function Muted({ children, style, ...rest }: { children: ReactNode; style?: StyleProp<TextStyle> } & Omit<React.ComponentProps<typeof Text>, 'style' | 'children'>) {
  return <Txt size="small" color="muted" style={style} {...rest}>{children}</Txt>;
}

/** The small uppercase label over a heading ("YOUR PEOPLE"). */
export function Eyebrow({ children, color = 'muted', style }: { children: ReactNode; color?: Tone; style?: StyleProp<TextStyle> }) {
  return <Txt size="caption" weight="heavy" color={color} style={[{ textTransform: 'uppercase', letterSpacing: isRtl ? 0 : 1.6 }, style]}>{children}</Txt>;
}

/** A page title block: eyebrow, big heading, optional action on the end. */
export function PageHeader({ eyebrow, title, action, sub }: { eyebrow?: string; title: string; action?: ReactNode; sub?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.md }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        {!!eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <Title style={{ marginTop: 2 }}>{title}</Title>
        {!!sub && <Muted style={{ marginTop: 4 }}>{sub}</Muted>}
      </View>
      {action}
    </View>
  );
}

/**
 * The header of the three main screens (Chats, Memory, You): the app icon, a small eyebrow
 * and the page title, with an optional action on the end. One component so the three can
 * never drift apart.
 */
export function AppHeader({ eyebrow, title, action, sub }: { eyebrow: string; title: string; action?: ReactNode; sub?: string }) {
  return (
    <View style={{ gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Eyebrow>{eyebrow}</Eyebrow>
          <Txt weight="heavy" accessibilityRole="header" numberOfLines={1} style={{ fontSize: 32, letterSpacing: isRtl ? 0 : -0.4, lineHeight: 40 }}>{title}</Txt>
        </View>
        {action}
      </View>
      {!!sub && <Muted style={{ fontSize: 15, lineHeight: 21 }}>{sub}</Muted>}
    </View>
  );
}

// ---- motion --------------------------------------------------------------------------

/** Fades and lifts its children in when they first mount (the web's animate-slide-up).
 *  `delay` staggers a list. Runs on the native driver, so it stays smooth while JS works. */
export function FadeIn({ children, style, from = 8 }: { children: ReactNode;
  /** Ignored: parts of a screen used to come in one after another, which read as "still loading" (10 Dec). A screen now
   *  appears all at once, in one short fade. Kept so the callers need not change. */ delay?: number; style?: StyleProp<ViewStyle>; from?: number }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: dur.quick, easing: Easing.bezier(0.16, 0.84, 0.44, 1), useNativeDriver: NATIVE_DRIVER }).start();
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

/** A Pressable that dips slightly when touched — the press is visible even under a thumb. */
export function Press(
  { children, onPress, onLongPress, style, disabled, scaleTo = 0.97, label, role = 'button', selected, hitSlop }:
  {
    children: ReactNode; onPress?: () => void; onLongPress?: () => void; style?: StyleProp<ViewStyle>;
    disabled?: boolean; scaleTo?: number; label?: string; role?: 'button' | 'tab' | 'link'; selected?: boolean; hitSlop?: number;
  },
) {
  const s = useRef(new Animated.Value(1)).current;
  const to = (v: number) => move(s, v, { speed: 40, bounciness: 4 }).start();
  // How the control sits in its row (flex: 1, width, margins…) belongs on the outer Pressable;
  // on the inner view a "flex: 1" button shrank to its label instead of sharing the row.
  const flat = StyleSheet.flatten(style) ?? {};
  const outer: ViewStyle = {};
  for (const k of OUTER_KEYS) if (flat[k] !== undefined) (outer as any)[k] = flat[k];
  const inner: Record<string, unknown> = { ...flat };
  for (const k of OUTER_KEYS) if (k !== 'width' && k !== 'minWidth' && k !== 'maxWidth') delete (inner as any)[k];   // a fixed size stays on the visible view too
  if (outer.flex !== undefined || outer.alignSelf === 'stretch') inner.flexGrow = 1;   // only a flexible control fills its outer box
  return (
    <Pressable
      onPress={disabled ? undefined : onPress} onLongPress={disabled ? undefined : onLongPress} delayLongPress={320}
      onPressIn={() => to(scaleTo)} onPressOut={() => to(1)} disabled={disabled}
      accessibilityRole={role} accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, selected }}
      hitSlop={hitSlop} style={outer}>
      <Animated.View style={[inner, { transform: [{ scale: s }] }, disabled && { opacity: 0.5 }]}>{children}</Animated.View>
    </Pressable>
  );
}

/** Layout keys that place a control within its parent (they go on Press's outer Pressable). */
const OUTER_KEYS = ['flex', 'flexGrow', 'flexShrink', 'flexBasis', 'alignSelf', 'width', 'minWidth', 'maxWidth',
  'margin', 'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'marginStart', 'marginEnd', 'marginHorizontal', 'marginVertical',
  'position', 'top', 'bottom', 'left', 'right', 'start', 'end'] as const;

// ---- buttons -------------------------------------------------------------------------

type ButtonKind = 'primary' | 'ghost' | 'danger' | 'soft';

export function Button(
  { label, onPress, kind = 'primary', busy, disabled, style, icon }:
  { label: string; onPress: () => void; kind?: ButtonKind; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; icon?: IconName },
) {
  const p = usePalette();
  const off = disabled || busy;
  const fill = kind === 'primary' ? p.brand : kind === 'danger' ? p.dangerFill : kind === 'soft' ? p.greenSoft : p.card;
  const ink = kind === 'soft' ? p.onSoft : kind === 'ghost' ? p.green : p.onBrand;
  return (
    <Press onPress={onPress} disabled={off} label={label}
      style={[
        { minHeight: 50, borderRadius: 25, paddingHorizontal: space.lg, flexDirection: 'row',
          alignItems: 'center', justifyContent: 'center', gap: space.sm, backgroundColor: kind === 'ghost' ? p.fill : fill },
        style,
      ]}>
      {busy ? <ActivityIndicator size="small" color={ink} /> : icon ? <Icon name={icon} size={19} color={ink} /> : null}
      <Text style={{ color: ink, fontSize: 16.5, ...font.bold }}>{label}</Text>
    </Press>
  );
}

/** A square icon button, 44pt so a thumb can hit it. `tone` picks plain, soft-tinted or filled. */
export function IconButton(
  { name, onPress, label, tone = 'plain', size = 44, active, style }:
  { name: IconName; onPress: () => void; label: string; tone?: 'plain' | 'soft' | 'brand'; size?: number; active?: boolean; style?: StyleProp<ViewStyle> },
) {
  const p = usePalette();
  const bg = tone === 'brand' ? p.brand : tone === 'soft' || active ? p.greenSoft : 'transparent';
  const fg = tone === 'brand' ? p.onBrand : active || tone === 'soft' ? p.onSoft : p.muted;
  return (
    <Press onPress={onPress} label={label} hitSlop={6} scaleTo={0.92}
      style={[{ width: size, height: size, borderRadius: size * 0.32, alignItems: 'center', justifyContent: 'center', backgroundColor: bg },
        tone === 'brand' && elevation(p, 2), style]}>
      {/* A way back on the iPhone is its chevron, in ink, as every iPhone page has it (the arrow is Android's). */}
      {name === 'arrow-back' && Platform.OS !== 'android'
        ? <View style={{ transform: [{ rotate: isRtl ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={Math.round(size * 0.66)} color={p.ink} strokeWidth={2} /></View>
        : <Icon name={name} size={Math.round(size * 0.48)} color={fg} />}
    </Press>
  );
}

/** A coloured square holding an icon: the lead of a settings row, a card, a feature. */
export function IconTile({ name, size = 40, tone = 'soft' }: { name: IconName; size?: number; tone?: 'soft' | 'brand' | 'danger' | 'gold' }) {
  const p = usePalette();
  const bg = tone === 'brand' ? p.brand : tone === 'danger' ? p.dangerSoft : tone === 'gold' ? '#c79a3b22' : p.greenSoft;
  const fg = tone === 'brand' ? p.onBrand : tone === 'danger' ? p.danger : tone === 'gold' ? p.goldDark : p.onSoft;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={Math.round(size * 0.5)} color={fg} />
    </View>
  );
}

// ---- input ---------------------------------------------------------------------------

export function Field(
  { value, onChange, placeholder, label, invalid, icon, clearable, onCard, ...rest }:
  { value: string; onChange: (v: string) => void; placeholder?: string; label?: string; invalid?: boolean; icon?: IconName; clearable?: boolean;
    /** On a grey grouped page the grey box would vanish: there it is white (dark grey in dark mode), as WhatsApp's are. */ onCard?: boolean }
  & Omit<React.ComponentProps<typeof TextInput>, 'value' | 'onChangeText' | 'onChange' | 'style'>,
) {
  const p = usePalette();
  const type = useText();
  return (
    <View style={{ gap: 6 }}>
      {!!label && <Txt size="small" weight="medium" style={{ color: p.muted }}>{label}</Txt>}
      <View style={[
        // As WhatsApp draws a text box: plain grey, no outline (a search box is the shorter one of the chat list). Only a
        // wrong answer gets a red edge.
        icon === 'search' ? { height: 40, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: 12, paddingHorizontal: space.md, backgroundColor: onCard ? p.card : p.fill }
        : { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderWidth: invalid ? 1.5 : 0, borderRadius: 12,
          paddingHorizontal: space.md, backgroundColor: onCard ? p.card : p.fill, borderColor: p.danger },
      ]}>
        {icon && <Icon name={icon} size={18} color={p.muted} />}
        <TextInput
          value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={p.muted}
          accessibilityLabel={label ?? placeholder} aria-invalid={invalid}

          style={{ flex: 1, minHeight: icon === 'search' ? 40 : 48, fontSize: type.body, ...font.regular, color: p.ink, paddingVertical: icon === 'search' ? 0 : 10, textAlign: isRtl ? 'right' : 'left', ...({ outlineStyle: 'none' } as object) }}
          {...rest}
        />
        {clearable && !!value && (
          <Pressable onPress={() => onChange('')} accessibilityRole="button" accessibilityLabel={t.clearSearch} hitSlop={10}
            style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: p.line }}>
            <Icon name="x" size={14} color={p.muted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

// ---- small pieces --------------------------------------------------------------------

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'brand' }) {
  const p = usePalette();
  const bg = tone === 'good' ? p.greenSoft : tone === 'warn' ? '#c79a3b2e' : tone === 'bad' ? p.dangerSoft : tone === 'brand' ? p.brand : p.line;
  const fg = tone === 'bad' ? p.danger : tone === 'warn' ? p.goldDark : tone === 'brand' ? p.onBrand : tone === 'neutral' ? p.muted : p.onSoft;
  return (
    <View style={{ paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: bg }}>
      <Text style={{ fontSize: 11, ...font.heavy, color: fg }}>{children}</Text>
    </View>
  );
}

/** A switch. The iPhone's own; on Android WhatsApp's: an outlined track with a grey "−" thumb when off, a green track
 *  with a white ✓ thumb when on, sliding between them. Without onChange it only shows the state (its row handles the tap). */
export function AppSwitch({ value, onChange, label, style }: { value: boolean; onChange?: (v: boolean) => void; label: string; style?: StyleProp<ViewStyle> }) {
  const p = usePalette();
  const v = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: value ? 1 : 0, duration: 160, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [value, v]);
  if (Platform.OS !== 'android') {
    return <Switch value={value} onValueChange={onChange} accessibilityLabel={label} style={style}
      trackColor={{ true: p.brand, false: p.line }} thumbColor="#ffffff" ios_backgroundColor={p.line} {...({ activeThumbColor: '#ffffff' } as object)} />;
  }
  const edge = p.paper === '#ffffff' ? '#8d9599' : '#8696a0';
  return (
    <Pressable onPress={onChange ? () => onChange(!value) : undefined} disabled={!onChange} hitSlop={8} accessibilityRole="switch" accessibilityLabel={label}
      accessibilityState={{ checked: value }} style={style}>
      <Animated.View style={{ width: 52, height: 32, borderRadius: 16, borderWidth: 2, justifyContent: 'center',
        borderColor: v.interpolate({ inputRange: [0, 1], outputRange: [edge, p.brand] }),
        backgroundColor: v.interpolate({ inputRange: [0, 1], outputRange: [p.paper === '#ffffff' ? p.fill : p.card, p.brand] }) }}>
        <Animated.View style={{ width: 24, height: 24, borderRadius: 12, marginStart: 2, alignItems: 'center', justifyContent: 'center',
          backgroundColor: v.interpolate({ inputRange: [0, 1], outputRange: [edge, '#ffffff'] }),
          transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, isRtl ? -20 : 20] }) }] }}>
          {value ? <Icon name="check" size={16} color={p.brand} strokeWidth={2.6} /> : <View style={{ width: 8, height: 2, borderRadius: 1, backgroundColor: '#ffffff' }} />}
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

export function Toggle({ value, onChange, label, note }: { value: boolean; onChange: (v: boolean) => void; label: string; note?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingVertical: space.xs }}>
      <View style={{ flex: 1, paddingVertical: 5 }}>
        <Txt style={{ fontSize: 17, lineHeight: 22 }}>{label}</Txt>
        {!!note && <Muted style={{ marginTop: 1, fontSize: 13.5, lineHeight: 18 }}>{note}</Muted>}
      </View>
      <AppSwitch value={value} onChange={onChange} label={label} style={{ alignSelf: 'center' }} />
    </View>
  );
}

/**
 * The avatar, with the web's meaning: a family circle is the brand fill with a gold ring
 * (shown by its shape), a group is a rounded square with the group glyph, a
 * person is a circle with their initial.
 */
export function Avatar({ name, size = 48, kind = 'direct', photo, round: _round }: { name: string; size?: number; kind?: 'circle' | 'group' | 'direct';
  /** Kept for callers: every picture is round now, as in WhatsApp. */ round?: boolean;
  /** A person's or a group's picture: shown over the grey outline, which stays behind it while it loads. */
  photo?: { uri: string; headers?: Record<string, string> } }) {
  return (
    <View accessibilityLabel={name || undefined} style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}>
      <Silhouette size={size} many={kind !== 'direct'} />
      {photo && <NetImage source={photo} style={[StyleSheet.absoluteFill, { width: size, height: size }]} />}
    </View>
  );
}

/** WhatsApp's picture for someone with none: a grey circle with a person (or two, for a group) in a paler grey. */
export function Silhouette({ size, many }: { size: number; many?: boolean }) {
  const dark = useIsDark();
  // Quiet, as WhatsApp's are: a picture still to come, not a face that shouts.
  const bg = dark ? '#2c2e2e' : '#dfe5e7', fig = dark ? '#5d6262' : '#ffffff';
  // A group: the plain outline of people, the same drawing as WhatsApp's own people icon, on the same grey.
  if (many) return <View style={{ width: size, height: size, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}><Icon name="group" size={size * 0.62} color={dark ? "#8a8f8f" : "#ffffff"} strokeWidth={1.6} /></View>;
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Rect width="100" height="100" fill={bg} />
      <Circle cx="50" cy="40" r="17" fill={fig} />
      <Path d="M17 102 C17 79 31 67 50 67 C69 67 83 79 83 102 Z" fill={fig} />
    </Svg>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const p = usePalette();
  return <View style={[{ backgroundColor: p.card, borderRadius: 14, ...cardEdge(p) }, padded && { padding: space.lg }, style]}>{children}</View>;
}

/** A small uppercase heading over a group of rows ("MY FAMILY"). */
export function SectionLabel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ paddingHorizontal: space.xs, marginBottom: space.sm }, style]}><Eyebrow>{children}</Eyebrow></View>;
}

/**
 * A block of plain rows, the way each phone's own settings (and WhatsApp's) draw them: on the iPhone a rounded white card
 * with thin lines between its rows; on Android the rows run the full width with space between blocks.
 */
/**
 * Android: WhatsApp for Android draws every page as one plain white list, with a thin line between blocks and grey
 * headings, never grey bands. That is the default there now (the client's choice, 16 Dec 2026: one background on every
 * screen); this wrapper stays for the places that name it.
 */
const PlainCtx = createContext<boolean | 'band'>(Platform.OS === 'android');
export function PlainGroups({ children }: { children: ReactNode }) {
  return <PlainCtx.Provider value={Platform.OS === 'android'}>{children}</PlainCtx.Provider>;
}
/** Android: sections split by a wide grey band instead of a line, as WhatsApp's contact and group info. */
export function BandGroups({ children }: { children: ReactNode }) {
  return <PlainCtx.Provider value={Platform.OS === 'android' ? 'band' : false}>{children}</PlainCtx.Provider>;
}
/** The grey band between sections on Android's info pages (WhatsApp's #f7f5f3; darker than the rows in dark mode). */
export const bandColor = (p: Palette) => (p.paper === '#ffffff' ? p.fill : p.paper);

export function Group({ children, title, note, style }: { children: ReactNode; title?: string; note?: string; style?: StyleProp<ViewStyle> }) {
  const p = usePalette();
  const ios = Platform.OS !== 'android';
  const plain = useContext(PlainCtx);
  const rows = Children.toArray(children);
  if (plain) {
    return (
      <View style={[{ marginHorizontal: -space.lg, paddingBottom: space.sm }, plain === 'band' ? { backgroundColor: p.card, borderBottomWidth: 8, borderBottomColor: bandColor(p) } : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }, style]}>
        {!!title && <Txt style={{ fontSize: 14, color: p.muted, paddingHorizontal: space.lg + 2, paddingTop: space.md, paddingBottom: 4, ...font.medium }}>{title}</Txt>}
        {rows}
        {!!note && <Muted style={{ fontSize: 13.5, lineHeight: 19, paddingHorizontal: space.lg + 2, paddingTop: 4 }}>{note}</Muted>}
      </View>
    );
  }
  return (
    <View style={style}>
      {!!title && ios && <Txt style={{ fontSize: 13.5, color: p.muted, paddingHorizontal: space.lg, paddingBottom: 7 }}>{title}</Txt>}
      <View style={{ backgroundColor: p.card, borderRadius: ios ? 14 : 0, overflow: 'hidden', marginHorizontal: ios ? 0 : -space.lg }}>
        {/* Android (WhatsApp): a section's title sits inside its white block, in small grey type. */}
        {!!title && !ios && <Txt style={{ fontSize: 14, color: p.muted, paddingHorizontal: space.lg + 2, paddingTop: space.md, paddingBottom: 2, ...font.medium }}>{title}</Txt>}
        {rows.map((r, i) => <View key={i}>{r}{ios && i < rows.length - 1 && <View style={{ height: StyleSheet.hairlineWidth, marginStart: isValidElement<{ icon?: unknown }>(r) && r.props.icon ? 54 : space.lg, backgroundColor: p.line }} />}</View>)}
      </View>
      {!!note && <Muted style={{ fontSize: 13, lineHeight: 18, paddingHorizontal: ios ? space.lg : 0, paddingTop: 7 }}>{note}</Muted>}
    </View>
  );
}

/** One plain row: a line icon (none for a red action without one), the label, what it is set to, and a chevron when it opens something. */
export function Row({ icon, label, sub, value, onPress, danger, action, right, a11y }: { icon?: IconName; label: string; sub?: string; value?: string; onPress?: () => void; danger?: boolean;
  /** What a screen reader says for a row whose meaning is partly in `right` (a badge). */ a11y?: string;
  /** Does something rather than opens something: green words, no chevron. */ action?: boolean; right?: ReactNode }) {
  const p = usePalette();
  const ink = danger ? p.danger : action ? p.green : p.ink;
  // Android (WhatsApp for Android): no chevrons, and what a row is set to is written under its name.
  const android = Platform.OS === 'android';
  const under = android ? [sub, value].filter(Boolean).join(' · ') : sub;
  const inner = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: android ? space.lg + 4 : space.md, minHeight: android ? 56 : 50, paddingHorizontal: android ? space.lg + 2 : space.lg, paddingVertical: android ? 11 : 9 }}>
      {icon && <View style={{ width: 26, alignItems: 'center' }}><Icon name={icon} size={23} color={danger || action ? ink : p.muted} /></View>}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt style={{ fontSize: android ? 16.5 : 17, lineHeight: 22, color: ink }}>{label}</Txt>
        {!!under && <Muted style={{ fontSize: android ? 14 : 13.5, lineHeight: android ? 19 : 18 }}>{under}</Muted>}
      </View>
      {!android && !!value && <Txt numberOfLines={1} style={{ fontSize: 16, color: p.muted, maxWidth: '45%' }}>{value}</Txt>}
      {right ?? (!android && onPress && !danger && !action ? <Icon name="chevron" size={17} color={p.muted} rotate={FORWARD} /> : null)}
    </View>
  );
  if (!onPress) return a11y ? <View accessible accessibilityLabel={a11y}>{inner}</View> : inner;
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={a11y ?? (value ? `${label}: ${value}` : label)} style={({ pressed }) => pressed && { backgroundColor: p.pressed }}>{inner}</Pressable>;
}

/** The bar over an inner page: back, and what the page is. */
export function PageBar({ title, onBack }: { title: string; onBack: () => void }) {
  const p = usePalette();
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 50, paddingHorizontal: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line },
      // Android's top bar (WhatsApp for Android): taller, no line under it, the title in plain large type.
      Platform.OS === 'android' && { minHeight: 60, gap: space.lg, borderBottomWidth: 0 }]}>
      <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={10}
        style={({ pressed }) => [{ width: 34, height: 44, alignItems: 'center', justifyContent: 'center' }, Platform.OS === 'android' && { width: 44, borderRadius: 22, backgroundColor: pressed ? p.pressed : 'transparent' }]}>
        {Platform.OS === 'android' ? <Icon name="arrow-back" size={24} color={p.ink} /> : <View style={{ transform: [{ rotate: isRtl ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={30} color={p.ink} strokeWidth={2} /></View>}
      </Pressable>
      <Txt weight={Platform.OS === 'android' ? 'medium' : 'bold'} accessibilityRole="header" numberOfLines={1} style={{ flex: 1, fontSize: Platform.OS === 'android' ? 21 : 18 }}>{title}</Txt>
    </View>
  );
}

/** A page that slides up over the screen to make something: Cancel, what it is, and the word that does it. */
export function Page({ open, onClose, title, action, onAction, off, busy, children }: { open: boolean; onClose: () => void; title: string; action: string; onAction: () => void; off?: boolean; busy?: boolean; children: ReactNode }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const ios = Platform.OS !== 'android';
  return (
    <Modal visible={open} animationType="slide" presentationStyle={ios ? 'pageSheet' : 'fullScreen'} onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: p.inset, paddingTop: ios ? 0 : inset.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: space.lg }}>
          <Pressable onPress={onClose} accessibilityRole="button" hitSlop={10} style={{ flex: 1 }}><Txt color="green" style={{ fontSize: 17 }}>{t.cancel}</Txt></Pressable>
          <Txt weight="bold" accessibilityRole="header" numberOfLines={1} style={{ fontSize: 17 }}>{title}</Txt>
          <Pressable onPress={onAction} disabled={off || busy} accessibilityRole="button" accessibilityState={{ disabled: !!(off || busy) }} hitSlop={10} style={{ flex: 1, alignItems: 'flex-end' }}>
            {busy ? <ActivityIndicator size="small" color={p.green} /> : <Txt weight="bold" style={{ fontSize: 17, color: off ? p.muted : p.green }}>{action}</Txt>}
          </Pressable>
        </View>
        <FormScroll contentContainerStyle={{ padding: space.lg, gap: space.xl, paddingBottom: inset.bottom + space.xxl }}>{children}</FormScroll>
      </View>
      {sheetExtras?.(open)}
    </Modal>
  );
}

/**
 * A scrolling page with boxes to fill in. The keyboard never hides the box being typed in: on Android the app's keyboard
 * handling (KeyboardProvider) means the window is no longer shrunk for the keyboard, so a plain ScrollView left the lower
 * boxes (a reminder's notes, a sealed letter's title, a link code) behind it; this scrolls that box into view above it.
 * On iPhone it is the ScrollView with the system's keyboard insets, as before.
 */
export function FormScroll({ children, ...rest }: ComponentProps<typeof ScrollView>) {
  if (Platform.OS === 'ios') return <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets {...rest}>{children}</ScrollView>;
  return <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" bottomOffset={space.lg} {...(rest as object)}>{children}</KeyboardAwareScrollView>;
}

/** A switch as one row of a Group. */
export function ToggleRow({ label, note, value, onChange }: { label: string; note?: string; value: boolean; onChange: (v: boolean) => void }) {
  return <View style={{ paddingHorizontal: space.lg }}><Toggle label={label} note={note} value={value} onChange={onChange} /></View>;
}

/** Choices where one is on, as rows with a tick. */
export function ChoiceRows<T extends string | number | null>({ options, value, onPick, disabled, title, note }: { title?: string; note?: string; options: Array<[T, string]>; value: T; onPick: (v: T) => void; disabled?: boolean }) {
  const p = usePalette();
  return (
    <Group title={title} note={note}>
      {options.map(([v, label]) => (
        <Pressable key={String(v)} onPress={() => onPick(v)} disabled={disabled} accessibilityRole="radio" accessibilityState={{ checked: v === value, disabled }}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingHorizontal: space.lg, opacity: disabled ? 0.5 : 1 }, pressed && { backgroundColor: p.pressed }]}>
          <Txt style={{ flex: 1, fontSize: 17 }}>{label}</Txt>
          {v === value && <Icon name="check" size={21} color={p.green} />}
        </Pressable>
      ))}
    </Group>
  );
}

/** One row of a settings list: icon tile, label (and a note), an optional value, a chevron. */
export function ListRow(
  { icon, label, note, value, onPress, danger, right, last }:
  { icon: IconName; label: string; note?: string; value?: string; onPress?: () => void; danger?: boolean; right?: ReactNode; last?: boolean },
) {
  const p = usePalette();
  const inner = (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingHorizontal: space.lg, paddingVertical: space.sm },
      !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }]}>
      <IconTile name={icon} size={36} tone={danger ? 'danger' : 'soft'} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Txt color={danger ? 'danger' : 'ink'} style={{ fontSize: 16, ...font.medium }}>{label}</Txt>
        {!!note && <Muted style={{ marginTop: 1, fontSize: 13 }}>{note}</Muted>}
      </View>
      {!!value && <Muted>{value}</Muted>}
      {right ?? (onPress ? <Icon name="chevron" size={18} color={p.muted} rotate={FORWARD} /> : null)}
    </View>
  );
  if (!onPress) return inner;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => pressed && { backgroundColor: p.pressed }}>{inner}</Pressable>
  );
}

/** A two-to-four way switch (Members / Media / Settings). */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignSelf: 'center', padding: 4, gap: 4, borderRadius: radius.pill, backgroundColor: p.card, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line }}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={[{ paddingHorizontal: space.lg + 2, height: 36, borderRadius: radius.pill, justifyContent: 'center' }, on && [{ backgroundColor: p.brand }, elevation(p, 1)]]}>
            <Txt size="small" weight={on ? 'heavy' : 'medium'} style={{ color: on ? p.onBrand : p.muted }}>{o.label}</Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A filter tab on the chat list: tinted when on, with an optional count. */
export function Chip({ label, on, count, onPress, onLayout }: { label: string; on: boolean; count?: number; onPress: () => void; onLayout?: (e: LayoutChangeEvent) => void }) {
  const p = usePalette();
  if (Platform.OS === 'android') {
    // WhatsApp for Android: outlined chips, 32 tall; the chosen one light green with a green-grey edge (measured on the phone).
    return (
      <Pressable onPress={onPress} onLayout={onLayout} accessibilityRole="button" accessibilityState={{ selected: on }} hitSlop={{ top: 8, bottom: 8 }}
        style={({ pressed }) => [{ height: 32, paddingHorizontal: 12, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1,
          borderColor: on ? (p.paper === '#ffffff' ? '#b1cfb0' : p.greenSoft) : p.chipLine, backgroundColor: on ? p.greenSoft : pressed ? p.pressed : p.paper }]}>
        <Txt style={{ fontSize: 15, ...(on ? font.medium : font.regular), color: on ? p.onSoft : p.muted }}>{label}</Txt>
        {!!count && <Txt style={{ fontSize: 13, ...font.medium, color: on ? p.onSoft : p.muted }}>{count > 99 ? '99+' : count}</Txt>}
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onPress} onLayout={onLayout} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={({ pressed }) => [{ height: 34, paddingHorizontal: 14, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', gap: 6,
        backgroundColor: on ? p.greenSoft : p.fill, opacity: pressed ? 0.8 : 1 }]}>
      <Txt size="small" weight={on ? 'heavy' : 'medium'} style={{ color: on ? p.onSoft : p.muted }}>{label}</Txt>
      {!!count && (
        <View style={{ minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? '#ffffff33' : p.fill }}>
          <Text style={{ fontSize: 11, ...font.heavy, color: on ? p.onSoft : p.muted }}>{count > 99 ? '99+' : count}</Text>
        </View>
      )}
    </Pressable>
  );
}

// ---- states --------------------------------------------------------------------------

/** One grey bar that breathes while content loads (the web's shimmer). */
export function Skeleton({ height = 16, width = '100%', radius: r = radius.sm }: { height?: number; width?: number | `${number}%`; radius?: number }) {
  const p = usePalette();
  const v = useRef(new Animated.Value(0.45)).current;
  const moving = useMotion();
  useEffect(() => {
    if (!moving) { v.setValue(0.6); return; }   // animations off: a still placeholder
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 0.9, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),   // endless: kept off the JS thread
      Animated.timing(v, { toValue: 0.45, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [v, moving]);
  return <Animated.View style={{ height, width, borderRadius: r, backgroundColor: p.line, opacity: v }} />;
}

/** The chat list while it loads: the real row's shape, so nothing jumps when it arrives. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading} style={{ paddingVertical: space.sm, gap: space.lg }}>
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md }}>
          <Skeleton height={50} width={50} radius={16} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton height={14} width="55%" />
            <Skeleton height={12} width="80%" />
          </View>
          <Skeleton height={10} width={36} />
        </View>
      ))}
    </View>
  );
}

/** A card-shaped placeholder: the real card's surface, border and radius, with bars inside. */
function SkelCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const p = usePalette();
  return <View style={[{ backgroundColor: p.card, borderRadius: radius.lg + 2, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, padding: space.md + 2 }, style]}>{children}</View>;
}

/**
 * The chat list while it loads, laid out like the real one: a section label, chat rows (a 50pt
 * rounded avatar, the name with its time, the preview), a second section, the invite card.
 */
export function ChatListSkeleton() {
  // Measured from the real list (Chats.tsx): rows use the same margins and padding as `s.row`, a family circle's
  // avatar is a rounded square (radius 0.3 x size) and a chat's is round; the filter chips sit above the first label.
  const row = (w1: `${number}%`, w2: `${number}%`, i: number, round: boolean) => (
    <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: space.sm, paddingHorizontal: space.md, paddingVertical: space.md }}>
      <Skeleton width={50} height={50} radius={round ? 25 : 15} />
      <View style={{ flex: 1, gap: 8 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Skeleton height={15} width={w1} /><Skeleton height={10} width={46} /></View>
        <Skeleton height={12} width={w2} />
      </View>
    </View>
  );
  // the real section label: a caption-size line (about 15pt tall) with space.md above and space.sm below
  const label = (w: number) => <View style={{ paddingHorizontal: space.lg + 4, marginTop: space.md + 4, marginBottom: space.sm + 5, height: 15, justifyContent: 'center' }}><Skeleton height={10} width={w} /></View>;
  // Android: the list as it now is, one run of rows with round pictures under pill-shaped chips (no headings, no cards).
  if (Platform.OS === 'android') {
    return (
      <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: space.lg, marginTop: space.sm + 3, marginBottom: space.sm }}>
          {[56, 104, 116, 90].map((w, i) => <Skeleton key={i} height={34} width={w} radius={17} />)}
        </View>
        {(['42%', '36%', '40%', '34%', '44%', '38%', '30%'] as const).map((w, i) => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg, paddingHorizontal: space.lg, minHeight: 70 }}>
            <Skeleton width={52} height={52} radius={26} />
            <View style={{ flex: 1, gap: 9 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Skeleton height={15} width={w} /><Skeleton height={10} width={46} /></View>
              <Skeleton height={12} width={i % 2 ? '70%' : '60%'} />
            </View>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
      <View style={{ flexDirection: 'row', gap: 4, paddingHorizontal: space.lg, marginTop: space.sm + 3 }}>
        {[44, 70, 92, 84].map((w, i) => <Skeleton key={i} height={36} width={w} radius={radius.md} />)}
      </View>
      {label(80)}
      {row('42%', '62%', 0, false)}
      {label(54)}
      {row('36%', '70%', 1, false)}{row('40%', '76%', 2, true)}{row('34%', '72%', 3, true)}
      <View style={{ padding: space.lg, paddingTop: space.md }}>
        <SkelCard style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Skeleton width={44} height={44} radius={13} />
          <View style={{ flex: 1, gap: 8 }}><Skeleton height={14} width="55%" /><Skeleton height={11} width="40%" /></View>
        </SkelCard>
      </View>
    </View>
  );
}

/**
 * Memory and Archive while they load: the summary card, a month label, then timeline moments
 * on the gold rail — each a card with the category pill and date, two lines, the author line.
 */
export function TimelineSkeleton({ summary = true, rows = 3 }: { summary?: boolean; rows?: number }) {
  const p = usePalette();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading} style={{ gap: space.md }}>
      {summary && (
        <View style={{ borderRadius: radius.lg + 4, padding: space.lg, gap: space.md, backgroundColor: p.line, opacity: 0.55 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Skeleton width={34} height={40} radius={8} />
            <View style={{ flex: 1, gap: 8 }}><Skeleton height={14} width="55%" /><Skeleton height={10} width="30%" /></View>
          </View>
          <View style={{ flexDirection: 'row', gap: 6 }}>{[70, 60, 90].map((w, i) => <Skeleton key={i} width={w} height={26} radius={13} />)}</View>
        </View>
      )}
      <Skeleton height={10} width={110} />
      <View>
        {Array.from({ length: rows }, (_, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: space.md, paddingBottom: i === rows - 1 ? 0 : space.md }}>
            <View style={{ width: 14 }}>
              <View style={{ position: 'absolute', left: 6, width: 2, backgroundColor: p.line, top: i === 0 ? 26 : 0, ...(i === rows - 1 ? { height: 26 } : { bottom: -space.md }) }} />
              <View style={{ position: 'absolute', left: 1, top: 20, width: 12, height: 12, borderRadius: 6, backgroundColor: p.line }} />
            </View>
            <SkelCard style={{ flex: 1, gap: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Skeleton width={78} height={24} radius={12} /><Skeleton width={40} height={10} /></View>
              <Skeleton height={14} width="92%" />
              <Skeleton height={14} width={i % 2 ? '58%' : '74%'} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Skeleton width={18} height={18} radius={9} /><Skeleton height={10} width={80} /></View>
            </SkelCard>
          </View>
        ))}
      </View>
    </View>
  );
}

/** A chat's Settings tab while it loads: the big avatar and name, the three quick actions, the switcher, rows. */
export function SettingsSkeleton() {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading} style={{ padding: space.lg, gap: space.lg }}>
      <View style={{ alignItems: 'center', gap: 10, paddingTop: space.sm }}>
        <Skeleton width={84} height={84} radius={26} />
        <Skeleton width={160} height={20} />
        <Skeleton width={120} height={12} />
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {[0, 1, 2].map(i => <SkelCard key={i} style={{ flex: 1, alignItems: 'center', gap: 8 }}><Skeleton width={38} height={38} radius={12} /><Skeleton width={50} height={10} /></SkelCard>)}
      </View>
      <View style={{ alignSelf: 'center' }}><Skeleton width={250} height={46} radius={radius.lg} /></View>
      <SkelCard style={{ gap: space.md }}>
        {[0, 1, 2].map(i => (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Skeleton width={40} height={40} radius={12} />
            <View style={{ flex: 1, gap: 7 }}><Skeleton height={13} width="50%" /><Skeleton height={10} width="75%" /></View>
          </View>
        ))}
      </SkelCard>
    </View>
  );
}

/** Sealed letters while they load: envelopes with the wax-seal circle and a few lines. */
export function EnvelopeSkeleton({ rows = 2 }: { rows?: number }) {
  const p = usePalette();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading} style={{ gap: space.sm }}>
      {Array.from({ length: rows }, (_, i) => (
        <SkelCard key={i} style={{ flexDirection: 'row', gap: space.md, borderStartWidth: 4, borderStartColor: p.line }}>
          <Skeleton width={40} height={40} radius={20} />
          <View style={{ flex: 1, gap: 8 }}><Skeleton height={10} width="60%" /><Skeleton height={14} width="45%" /><Skeleton height={12} width="85%" /></View>
        </SkelCard>
      ))}
    </View>
  );
}

/** Message bubbles while a chat opens, so it never claims "no messages" while loading. */
export function MessagesSkeleton() {
  const rows: Array<[boolean, number, number]> = [[false, 170, 40], [true, 140, 40], [false, 230, 64], [true, 200, 92], [false, 130, 40], [true, 160, 40]];
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t.loading} style={{ padding: space.md, gap: space.md }}>
      {rows.map(([mine, w, h], i) => (
        <View key={i} style={{ alignItems: mine ? 'flex-end' : 'flex-start' }}><Skeleton width={w} height={h} radius={18} /></View>
      ))}
    </View>
  );
}

/** The illustration the empty states share: two stacked tiles and two gold sparkles. */
export function HeroArt({ icon = 'group', size = 1 }: { icon?: IconName; size?: number }) {
  const p = usePalette();
  const pulse = useRef(new Animated.Value(0.5)).current;
  const moving = useMotion();
  useEffect(() => {
    if (!moving) { pulse.setValue(0.8); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),   // endless: kept off the JS thread
      Animated.timing(pulse, { toValue: 0.45, duration: 900, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, moving]);
  const k = size;
  return (
    // The welcome page's drawing, small: a pale green round with the thing itself, and two marks beside it.
    <View style={{ width: 168 * k, height: 132 * k, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 120 * k, height: 120 * k, borderRadius: 60 * k, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={52 * k} color={p.green} strokeWidth={1.4} />
      </View>
      <Animated.View style={{ position: 'absolute', left: 8 * k, top: 14 * k, opacity: pulse }}><Icon name="heart" size={22 * k} color={p.green} /></Animated.View>
      <Animated.View style={{ position: 'absolute', right: 6 * k, bottom: 14 * k, opacity: pulse }}><Icon name="sparkle" size={20 * k} color={p.gold} /></Animated.View>
    </View>
  );
}

export function EmptyState({ icon, title, body, action, art }: { icon: IconName; title: string; body?: string; action?: ReactNode; art?: boolean }) {
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: space.xl, paddingVertical: space.xxl, gap: space.md }}>
      {art ? <HeroArt icon={icon} /> : <IconTile name={icon} size={72} />}
      <FadeIn delay={80} style={{ alignItems: 'center', gap: space.sm }}>
        <Txt weight="heavy" style={{ textAlign: 'center', fontSize: 21, lineHeight: 28 }}>{title}</Txt>
        {!!body && <Txt color="muted" style={{ textAlign: 'center', lineHeight: 23 }}>{body}</Txt>}
      </FadeIn>
      {action}
    </View>
  );
}

// ---- a sheet from the bottom ----------------------------------------------------------

/**
 * Where a phone puts a choice: at the bottom, where the thumb already is. The backdrop
 * fades while the sheet slides up on a spring; it clears the home indicator, follows the
 * keyboard, and scrolls when its content is tall.
 */
// Drawn inside every open sheet's window (feedback.tsx sets it): iOS will not lay a window from the root over an open sheet, so a
// confirm or a toast asked for while a sheet is up must live in that sheet's window to be seen at all.
let sheetExtras: ((open: boolean) => ReactNode) | null = null;
export function setSheetExtras(f: ((open: boolean) => ReactNode) | null): void { sheetExtras = f; }

export function Sheet({ open, onClose, onClosed, title, children, bare }: { open: boolean; onClose: () => void; title?: string; children: ReactNode;
  /** The confirm sheet itself: no confirm or toast host inside it. */ bare?: boolean;
  /** Once it has fully left the screen: the moment iOS will let another screen (a picker, another sheet) appear. */
  onClosed?: () => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const y = useRef(new Animated.Value(600)).current;
  const fade = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(open);
  // Slid in once the system says the sheet is on screen (onShow). On Android its window appears a moment after it mounts,
  // and an animation started before that was lost: the sheet stayed below the screen, unseen, catching every tap.
  const slideIn = () => {
    Animated.parallel([
      move(y, 0, { damping: 22, stiffness: 220, mass: 0.9 }),
      Animated.timing(fade, { toValue: 1, duration: dur.quick, useNativeDriver: NATIVE_DRIVER }),
    ]).start();
  };
  // Opened again while it was still sliding away: the window is still up, so no onShow comes.
  const closing = useRef(false);
  useEffect(() => { if (open && shown && closing.current) { closing.current = false; slideIn(); } }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open) {
      setShown(true);
    } else if (shown) {
      closing.current = true;
      Animated.parallel([
        Animated.timing(y, { toValue: 600, duration: dur.quick, easing: Easing.in(Easing.quad), useNativeDriver: NATIVE_DRIVER }),
        Animated.timing(fade, { toValue: 0, duration: dur.quick, useNativeDriver: NATIVE_DRIVER }),
      ]).start(({ finished }) => {
        if (!finished) return;   // opened again before it had gone: stays
        closing.current = false;
        setShown(false);
        // iOS needs a beat after the Modal unmounts before it will present anything else.
        if (onClosed) setTimeout(onClosed, Platform.OS === 'ios' ? 350 : 0);
      });
    }
  }, [open]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Dragging the top of the sheet down closes it, as the phone's own sheets do; let go early and it springs back.
  const drag = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_e, g) => { y.setValue(Math.max(0, g.dy)); },
    onPanResponderRelease: (_e, g) => {
      if (g.dy > 110 || g.vy > 1.1) onCloseRef.current();
      else move(y, 0, { damping: 22, stiffness: 260 }).start();
    },
    onPanResponderTerminate: () => { move(y, 0, { damping: 22, stiffness: 260 }).start(); },
  }), [y]);
  const onCloseRef = useRef(onClose); onCloseRef.current = onClose;
  // The sheet sits exactly on what the keyboard really covers. A keyboard that is put away while its field stays active (a
  // Mac keyboard on the simulator, an external keyboard, iOS 26's floating "Done" bar alone) still reports a show event with
  // its full height; measured from where it actually begins on screen, the sheet came down to the bottom instead of floating.
  const kbLift = useRef(new Animated.Value(0)).current;
  // The keyboard's height as a number too: a tall sheet (a form) must also get shorter by it. Lifted whole, its top went off
  // the screen (the first field was cut off) and its last rows could not be reached; now it fits the room above the
  // keyboard and scrolls inside.
  const [kbH, setKbH] = useState(0);
  const screenH = Dimensions.get('screen').height;
  // Android: the sheet rises and shrinks for the keyboard, but its list never scrolled to the box being typed in, so a box
  // low in a tall sheet (a memory's place, a person's dates, a contact's phones) stayed hidden under the keys. Once the
  // sheet has settled, the box in focus is scrolled into the part still on screen. (iPhone: unchanged.)
  const body = useRef<ComponentRef<typeof ScrollView>>(null);
  const bodyAt = useRef(0);
  const reveal = () => setTimeout(() => {
    type Measured = { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void };
    const f = RNTextInput.State.currentlyFocusedInput?.() as unknown as Measured | null;
    const sv = body.current as unknown as Measured | null;
    if (!f || !sv) return;
    sv.measureInWindow((_x, sy, _w, sh) => f.measureInWindow((_a, fy, _b, fh) => {
      const below = fy + fh + space.md - (sy + sh);
      const above = sy - fy + space.sm;
      if (below > 0) body.current?.scrollTo({ y: bodyAt.current + below, animated: true });
      else if (above > 0) body.current?.scrollTo({ y: Math.max(0, bodyAt.current - above), animated: true });
    }));
  }, 280);
  useEffect(() => {
    // Closed: nothing is lifted any more. (A sheet saved with the keyboard up closes before the keyboard's own "hidden"
    // event is heard, and would open next time still raised to the keyboard's height, its last rows cut off.)
    if (!shown) { setKbH(0); kbLift.setValue(0); return; }
    const lift = (h: number, ms: number) => Animated.timing(kbLift, { toValue: Math.max(0, h), duration: ms, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
    const to = (h: number, ms: number) => { setKbH(Math.max(0, Math.round(h))); lift(h, ms); };
    const subs = Platform.OS === 'ios'
      ? [Keyboard.addListener('keyboardWillChangeFrame', e => to(screenH - e.endCoordinates.screenY, e.duration || 250)),
         Keyboard.addListener('keyboardWillHide', e => to(0, e.duration || 250))]
      // Android: React Native's own keyboard events never reach a sheet (it is a window of its own), so the sheet stayed
      // down and a PIN or a note typed in it was hidden behind the keyboard. The keyboard controller follows the sheet's window too.
      : [KeyboardEvents.addListener('keyboardWillShow', e => { to(e.height, e.duration || 200); reveal(); }), KeyboardEvents.addListener('keyboardWillHide', e => to(0, e.duration || 200)),
         FocusedInputEvents.addListener('focusDidSet', () => reveal())];
    return () => { subs.forEach(x => x.remove()); };
  }, [shown, kbLift]);
  if (!shown) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} onShow={slideIn} statusBarTranslucent navigationBarTranslucent>
      <Animated.View style={{ flex: 1, justifyContent: 'flex-end', paddingBottom: kbLift }}>
        {/* Behind the sheet: the screen softly blurred and dimmed (iPhone), or dimmed (Android, where blur is unreliable). */}
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade }]}>
          {Platform.OS === 'ios' && <BlurView intensity={18} tint="dark" style={StyleSheet.absoluteFill} />}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: Platform.OS === 'ios' ? 'rgba(10,16,13,0.32)' : 'rgba(10,16,13,0.5)' }]} />
          <Pressable accessibilityLabel={t.close} onPress={onClose} style={{ flex: 1 }} />
        </Animated.View>
        <Animated.View style={[{ backgroundColor: p.card, borderTopLeftRadius: 32, borderTopRightRadius: 32, maxHeight: kbH > 0 ? Math.max(220, screenH - kbH - inset.top - space.sm) : '90%',
          // Down to the home bar and no further: the full safe area under the last row read as an empty band.
          // Android: clear of the three-button bar. Opened over another full-screen window (the status editor) the inset can
          // come back 0 there, and the last row sat under the buttons; the app's own bar height is the floor.
          paddingBottom: Platform.OS === 'android' ? Math.max(inset.bottom, initialWindowMetrics?.insets.bottom ?? 0) + space.sm : Math.max(inset.bottom - space.md, space.lg),
          transform: [{ translateY: y }] }, elevation(p, 3)]}>
          {/* The grip and the header take the drag. */}
          <View {...drag.panHandlers}>
            <View style={{ alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: p.muted + '40', marginTop: 9 }} />
            {!!title ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingStart: space.lg + 2, paddingEnd: space.md, paddingTop: space.md, paddingBottom: space.md }}>
                <Txt weight="heavy" accessibilityRole="header" numberOfLines={2} style={{ flex: 1, fontSize: 21, lineHeight: 28, letterSpacing: -0.2 }}>{title}</Txt>
                <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={8}
                  style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.line : p.fill })}>
                  <Icon name="x" size={17} color={p.muted} />
                </Pressable>
              </View>
            ) : <View style={{ height: space.md }} />}
          </View>
          <ScrollView ref={body} contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 0 }} keyboardShouldPersistTaps="handled"
            {...(Platform.OS === 'android' ? { onScroll: (e: { nativeEvent: { contentOffset: { y: number } } }) => { bodyAt.current = e.nativeEvent.contentOffset.y; }, scrollEventThrottle: 32 } : {})}>{children}</ScrollView>
        </Animated.View>
      </Animated.View>
      {!bare && sheetExtras?.(open)}
    </Modal>
  );
}

/** One row in a sheet: a line icon and a label, the phone's menu item. */
/**
 * A menu in a sheet, as WhatsApp's iPhone menus are drawn: rows in rounded blocks, the words first and a plain icon at
 * the end. Android keeps its plain rows (WhatsApp for Android has no blocks).
 */
export function MenuGroup({ children }: { children: ReactNode }) {
  const p = usePalette();
  const rows = Children.toArray(children).filter(Boolean);
  if (Platform.OS === 'android') return <>{rows}</>;
  return (
    <View style={{ backgroundColor: p.fill, borderRadius: 14, overflow: 'hidden', marginBottom: space.md }}>
      {rows.map((r, i) => <View key={i}>{r}{i < rows.length - 1 && <View style={{ height: StyleSheet.hairlineWidth, marginStart: space.lg, backgroundColor: p.line }} />}</View>)}
    </View>
  );
}
export function MenuItem({ icon, label, onPress, danger, chevron }: { icon: IconName; label: string; onPress: () => void; danger?: boolean; chevron?: boolean }) {
  const p = usePalette();
  if (Platform.OS === 'android') return <SheetRow icon={icon} label={label} onPress={onPress} danger={danger} chevron={chevron} />;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [{ minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg }, pressed && { backgroundColor: p.pressed }]}>
      <Txt color={danger ? 'danger' : 'ink'} style={{ flex: 1, fontSize: 17 }}>{label}</Txt>
      {chevron && <Icon name="chevron" size={16} color={p.muted} rotate={FORWARD} />}
      <Icon name={icon} size={22} color={danger ? p.danger : p.ink} />
    </Pressable>
  );
}

export function SheetRow({ icon, label, onPress, danger, chevron, selected }: { icon?: IconName; label: string; onPress: () => void; danger?: boolean; chevron?: boolean; selected?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }}
      style={({ pressed }) => [{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.sm, borderRadius: 12 }, pressed && { backgroundColor: p.pressed }]}>
      {icon && <View style={{ width: 28, alignItems: 'center' }}><Icon name={icon} size={23} color={danger ? p.danger : p.muted} /></View>}
      <Txt color={danger ? 'danger' : 'ink'} style={{ flex: 1, fontSize: 17, ...(selected ? font.medium : font.regular) }}>{label}</Txt>
      {selected && <Icon name="check" size={21} color={p.green} />}
      {chevron && <Icon name="chevron" size={17} color={p.muted} rotate={FORWARD} />}
    </Pressable>
  );
}

/** One choice out of a few — the phone's dropdown, as a sheet. `columns` lays it out as a grid (years). */
export function Picker<T extends string | number>(
  { open, onClose, title, value, options, onPick, columns = 1 }:
  { open: boolean; onClose: () => void; title: string; value: T; options: Array<{ value: T; label: string }>; onPick: (v: T) => void; columns?: number },
) {
  const p = usePalette();
  if (columns > 1) {
    return (
      <Sheet open={open} onClose={onClose} title={title}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingBottom: space.sm }}>
          {options.map(o => {
            const on = o.value === value;
            return (
              <Pressable key={String(o.value)} onPress={() => { onPick(o.value); onClose(); }} accessibilityRole="button" accessibilityState={{ selected: on }}
                style={({ pressed }) => [{ width: `${100 / columns - 3}%`, height: 50, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
                  on ? { backgroundColor: p.brand } : pressed && { backgroundColor: p.pressed }]}>
                <Txt size="bodyLg" weight={on ? 'heavy' : 'regular'} color={on ? 'onBrand' : 'ink'}>{o.label}</Txt>
              </Pressable>
            );
          })}
        </View>
      </Sheet>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {options.map(o => <SheetRow key={String(o.value)} label={o.label} selected={o.value === value} onPress={() => { onPick(o.value); onClose(); }} />)}
    </Sheet>
  );
}

/**
 * Ask before something that cannot be undone. The phone shows its own alert; react-native-web's
 * Alert does nothing at all, so the web build uses the browser's confirm box instead.
 */
export function ask(title: string, body: string, ok: string, cancel: string, onOk: () => void) {
  if (Platform.OS === 'web') { if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${body}`)) onOk(); return; }
  Alert.alert(title, body, [{ text: cancel, style: 'cancel' }, { text: ok, style: 'destructive', onPress: onOk }]);
}

/** One choice in an Android drop-down menu. */
export interface DropItem { label: string; onPress?: () => void; danger?: boolean; /** WhatsApp's "More ▸": the menu shows these in its place. */ more?: DropItem[] }

/**
 * Android's overflow menu, as WhatsApp for Android opens its ⋮: a small card at the top corner, text-only rows, no dimming.
 * Android only; the iPhone keeps its own sheets. The chosen action runs once the menu has gone, so a screen it opens is not
 * hidden behind the menu's window.
 */
export function DropMenu({ open, onClose, items, top = 56 }: { open: boolean; onClose: () => void; items: DropItem[]; /** Distance from the top of the screen, under the status bar: by default just below the header, so the ⋮ that opened it stays in view. */ top?: number }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const v = useRef(new Animated.Value(0)).current;
  const [sub, setSub] = useState<DropItem[] | null>(null);
  useEffect(() => { if (open) { setSub(null); v.setValue(0); Animated.timing(v, { toValue: 1, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE_DRIVER }).start(); } }, [open, v]);
  if (!open) return null;
  const pick = (it: DropItem) => {
    if (it.more) { setSub(it.more); return; }
    onClose(); if (it.onPress) setTimeout(it.onPress, 30);
  };
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable accessibilityLabel={t.close} onPress={onClose} style={StyleSheet.absoluteFill} />
      <Animated.View style={[{ position: 'absolute', top: inset.top + top, end: 8, minWidth: 220, maxWidth: 300, paddingVertical: 8, borderRadius: 16,
        backgroundColor: p.menu, opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }] }, elevation(p, 3)]}>
        {(sub ?? items).map(it => (
          <Pressable key={it.label} onPress={() => pick(it)} accessibilityRole="menuitem" accessibilityLabel={it.label}
            style={({ pressed }) => [{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: 20 }, pressed && { backgroundColor: p.pressed }]}>
            <Txt numberOfLines={1} style={{ flex: 1, fontSize: 16, color: it.danger ? p.danger : p.ink }}>{it.label}</Txt>
            {!!it.more && <View style={{ transform: [{ rotate: isRtl ? '90deg' : '-90deg' }] }}><Icon name="chevron" size={16} color={p.muted} /></View>}
          </Pressable>
        ))}
      </Animated.View>
    </Modal>
  );
}

