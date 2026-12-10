import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BlurView } from 'expo-blur';
import { ActivityIndicator, Alert, Animated, Dimensions, Easing, Image, Keyboard, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FORWARD, Icon, type IconName } from './icons';
import { isRtl, t } from './i18n';
import { useMotion } from './prefs';
import { dur, elevation, font, move, radius, space, useText, usePalette, type Palette, NATIVE_DRIVER } from './theme';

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
  const p = usePalette();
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
  const ink = kind === 'ghost' || kind === 'soft' ? p.green : p.onBrand;
  return (
    <Press onPress={onPress} disabled={off} label={label}
      style={[
        { minHeight: 54, borderRadius: 16, paddingHorizontal: space.lg, flexDirection: 'row',
          alignItems: 'center', justifyContent: 'center', gap: space.sm, backgroundColor: kind === 'ghost' ? p.paper : fill },
        kind === 'ghost' && { borderWidth: StyleSheet.hairlineWidth, borderColor: p.line },
        (kind === 'primary' || kind === 'danger') && elevation(p, 2),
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
  const fg = tone === 'brand' ? p.onBrand : active ? p.green : tone === 'soft' ? p.green : p.muted;
  return (
    <Press onPress={onPress} label={label} hitSlop={6} scaleTo={0.92}
      style={[{ width: size, height: size, borderRadius: size * 0.32, alignItems: 'center', justifyContent: 'center', backgroundColor: bg },
        tone === 'brand' && elevation(p, 2), style]}>
      <Icon name={name} size={Math.round(size * 0.48)} color={fg} />
    </Press>
  );
}

/** A coloured square holding an icon: the lead of a settings row, a card, a feature. */
export function IconTile({ name, size = 40, tone = 'soft' }: { name: IconName; size?: number; tone?: 'soft' | 'brand' | 'danger' | 'gold' }) {
  const p = usePalette();
  const bg = tone === 'brand' ? p.brand : tone === 'danger' ? p.dangerSoft : tone === 'gold' ? '#c79a3b22' : p.greenSoft;
  const fg = tone === 'brand' ? p.onBrand : tone === 'danger' ? p.danger : tone === 'gold' ? p.goldDark : p.green;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={Math.round(size * 0.5)} color={fg} />
    </View>
  );
}

// ---- input ---------------------------------------------------------------------------

export function Field(
  { value, onChange, placeholder, label, invalid, icon, clearable, ...rest }:
  { value: string; onChange: (v: string) => void; placeholder?: string; label?: string; invalid?: boolean; icon?: IconName; clearable?: boolean }
  & Omit<React.ComponentProps<typeof TextInput>, 'value' | 'onChangeText' | 'onChange' | 'style'>,
) {
  const p = usePalette();
  const type = useText();
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      {!!label && <Txt size="small" weight="medium" style={{ color: p.muted }}>{label}</Txt>}
      <View style={[
        { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderWidth: focus || invalid ? 2 : 1, borderRadius: 14,
          paddingHorizontal: focus || invalid ? space.md + 1 : space.md + 2, backgroundColor: p.card, borderColor: invalid ? p.danger : focus ? p.focus : p.line },
      ]}>
        {icon && <Icon name={icon} size={19} color={p.muted} />}
        <TextInput
          value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={p.muted}
          accessibilityLabel={label ?? placeholder} aria-invalid={invalid}
          onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
          style={{ flex: 1, minHeight: 48, fontSize: type.body, ...font.regular, color: p.ink, paddingVertical: 10, ...({ outlineStyle: 'none' } as object) }}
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
  const fg = tone === 'bad' ? p.danger : tone === 'warn' ? p.goldDark : tone === 'brand' ? p.onBrand : tone === 'neutral' ? p.muted : p.green;
  return (
    <View style={{ paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: bg }}>
      <Text style={{ fontSize: 11, ...font.heavy, color: fg }}>{children}</Text>
    </View>
  );
}

export function Toggle({ value, onChange, label, note }: { value: boolean; onChange: (v: boolean) => void; label: string; note?: string }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingVertical: space.xs }}>
      <View style={{ flex: 1 }}>
        <Txt weight="medium">{label}</Txt>
        {!!note && <Muted style={{ marginTop: 2 }}>{note}</Muted>}
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={label}
        trackColor={{ true: p.green, false: p.line }} thumbColor="#ffffff" ios_backgroundColor={p.line}
        {...({ activeThumbColor: '#ffffff' } as object)} />
    </View>
  );
}

/**
 * The avatar, with the web's meaning: a family circle is the brand fill with a gold ring
 * (it is the heart of the product), a group is a rounded square with the group glyph, a
 * person is a circle with their initial.
 */
export function Avatar({ name, size = 48, kind = 'direct', photo }: { name: string; size?: number; kind?: 'circle' | 'group' | 'direct';
  /** A person's picture (avatarSource): shown instead of the initial, with the initial behind it while it loads. */
  photo?: { uri: string; headers?: Record<string, string> } }) {
  const p = usePalette();
  const round = kind === 'direct' ? size / 2 : size * 0.3;
  // A picture (a person's, or a group's own photo): shown instead of the initial, with the initial behind it while it loads.
  const pic = photo && (
    <View style={{ width: size, height: size, borderRadius: round, overflow: 'hidden', backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ position: 'absolute', color: p.green, fontSize: size * 0.4, ...font.medium }}>{(name || '?').slice(0, 1).toUpperCase()}</Text>
      <Image source={photo} style={{ width: size, height: size }} resizeMode="cover" accessibilityIgnoresInvertColors />
    </View>
  );
  if (pic && kind !== 'circle') return pic;
  if (pic) return <View style={{ padding: 2, borderRadius: round + 4, borderWidth: 2, borderColor: '#c79a3b80' }}>{pic}</View>;
  const core = (
    <View style={{ width: size, height: size, borderRadius: round, alignItems: 'center', justifyContent: 'center',
      backgroundColor: kind === 'circle' ? p.brand : p.greenSoft }}>
      {kind === 'group'
        ? <Icon name="group" size={size * 0.5} color={p.green} />
        : <Text style={{ color: kind === 'circle' ? p.onBrand : p.green, fontSize: size * 0.4, ...font.medium }}>{(name || '?').slice(0, 1).toUpperCase()}</Text>}
    </View>
  );
  if (kind !== 'circle') return core;
  return (
    <View style={{ padding: 2, borderRadius: round + 4, borderWidth: 2, borderColor: '#c79a3b80' }}>{core}</View>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const p = usePalette();
  return <View style={[{ backgroundColor: p.card, borderRadius: 18 }, padded && { padding: space.lg }, elevation(p, 1), style]}>{children}</View>;
}

/** A small uppercase heading over a group of rows ("MY FAMILY"). */
export function SectionLabel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ paddingHorizontal: space.xs, marginBottom: space.sm }, style]}><Eyebrow>{children}</Eyebrow></View>;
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
      style={({ pressed }) => pressed && { backgroundColor: p.greenSoft }}>{inner}</Pressable>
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
  return (
    <Pressable onPress={onPress} onLayout={onLayout} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={({ pressed }) => [{ height: 34, paddingHorizontal: 14, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', gap: 6,
        backgroundColor: on ? p.brand : p.card, borderWidth: on ? 0 : StyleSheet.hairlineWidth, borderColor: p.line, opacity: pressed ? 0.8 : 1 }]}>
      <Txt size="small" weight={on ? 'heavy' : 'medium'} style={{ color: on ? p.onBrand : p.ink }}>{label}</Txt>
      {!!count && (
        <View style={{ minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? '#ffffff33' : p.paper }}>
          <Text style={{ fontSize: 11, ...font.heavy, color: on ? p.onBrand : p.muted }}>{count > 99 ? '99+' : count}</Text>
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
      Animated.timing(v, { toValue: 0.9, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE_DRIVER }),
      Animated.timing(v, { toValue: 0.45, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: NATIVE_DRIVER }),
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
      Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: NATIVE_DRIVER }),
      Animated.timing(pulse, { toValue: 0.45, duration: 900, useNativeDriver: NATIVE_DRIVER }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse, moving]);
  const k = size;
  return (
    <FadeIn from={12} style={{ width: 168 * k, height: 132 * k }}>
      <View style={{ position: 'absolute', right: 8 * k, top: 0, width: 104 * k, height: 104 * k, borderRadius: 30 * k, backgroundColor: p.line,
        borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, transform: [{ rotate: '6deg' }], alignItems: 'center', justifyContent: 'center', opacity: 0.85 }}>
        <View style={{ width: 44 * k, height: 44 * k, borderRadius: 22 * k, borderWidth: 5 * k, borderColor: p.green, opacity: 0.45 }} />
      </View>
      <View style={[{ position: 'absolute', left: 16 * k, bottom: 0, width: 82 * k, height: 82 * k, borderRadius: 24 * k, backgroundColor: p.brand,
        alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: p.paper }, elevation(p, 3)]}>
        <Icon name={icon} size={40 * k} color={p.onBrand} />
      </View>
      <Animated.View style={{ position: 'absolute', left: 0, top: 6 * k, opacity: pulse }}><Icon name="sparkle" size={20} color={p.goldDark} /></Animated.View>
      <Animated.View style={{ position: 'absolute', right: 0, bottom: 12 * k, opacity: pulse }}><Icon name="sparkle" size={16} color={p.goldDark} /></Animated.View>
    </FadeIn>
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
  useEffect(() => {
    if (!shown) return;
    const screenH = Dimensions.get('screen').height;
    const to = (h: number, ms: number) => Animated.timing(kbLift, { toValue: Math.max(0, h), duration: ms, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
    const subs = Platform.OS === 'ios'
      ? [Keyboard.addListener('keyboardWillChangeFrame', e => to(screenH - e.endCoordinates.screenY, e.duration || 250)),
         Keyboard.addListener('keyboardWillHide', e => to(0, e.duration || 250))]
      : [Keyboard.addListener('keyboardDidShow', e => to(e.endCoordinates.height, 120)), Keyboard.addListener('keyboardDidHide', () => to(0, 120))];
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
        <Animated.View style={[{ backgroundColor: p.card, borderTopLeftRadius: 32, borderTopRightRadius: 32, maxHeight: '90%',
          paddingBottom: Math.max(inset.bottom, space.lg), transform: [{ translateY: y }] }, elevation(p, 3)]}>
          {/* The grip and the header take the drag. */}
          <View {...drag.panHandlers}>
            <View style={{ alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: p.muted + '40', marginTop: 9 }} />
            {!!title ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingStart: space.lg + 2, paddingEnd: space.md, paddingTop: space.md, paddingBottom: space.md }}>
                <Txt weight="heavy" accessibilityRole="header" numberOfLines={2} style={{ flex: 1, fontSize: 21, lineHeight: 28, letterSpacing: -0.2 }}>{title}</Txt>
                <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.close} hitSlop={8}
                  style={({ pressed }) => ({ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? p.line : p.paper })}>
                  <Icon name="x" size={17} color={p.muted} />
                </Pressable>
              </View>
            ) : <View style={{ height: space.md }} />}
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 0 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
        </Animated.View>
      </Animated.View>
      {!bare && sheetExtras?.(open)}
    </Modal>
  );
}

/** One row in a sheet: an icon tile and a label, the phone's menu item. */
export function SheetRow({ icon, label, onPress, danger, chevron, selected }: { icon?: IconName; label: string; onPress: () => void; danger?: boolean; chevron?: boolean; selected?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }}
      style={({ pressed }) => [{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.sm, borderRadius: 16 },
        selected && { backgroundColor: p.greenSoft }, pressed && { backgroundColor: p.greenSoft, transform: [{ scale: 0.99 }] }]}>
      {icon && <IconTile name={icon} size={42} tone={danger ? 'danger' : 'soft'} />}
      <Txt color={danger ? 'danger' : 'ink'} style={{ flex: 1, fontSize: 16.5, ...(selected ? font.bold : font.medium) }}>{label}</Txt>
      {selected && <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand }}><Icon name="check" size={15} color={p.onBrand} /></View>}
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
                  on ? { backgroundColor: p.brand } : pressed && { backgroundColor: p.greenSoft }]}>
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
