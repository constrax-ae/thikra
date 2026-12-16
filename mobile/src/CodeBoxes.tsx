import { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, Platform, Pressable, View } from 'react-native';
import { MAX_SCALE, TextInput } from './Text';
import type { ComponentRef } from 'react';
import { font, move, usePalette } from './theme';

/**
 * Six places for a six-digit code, in two threes over a line each, as WhatsApp draws it.
 *
 * One hidden field holds the value and the boxes are drawn from it: six real inputs mean
 * six places focus can be, and moving between them on a phone keyboard is miserable. The
 * places are a picture of what was typed; the line of the next one to fill is green.
 */
export function CodeBoxes(
  { value, onChange, disabled, invalid, label, autoFocus = true, secure, focusKey = 0 }:
  { value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean; label: string; autoFocus?: boolean; /** A PIN: dots instead of digits. */ secure?: boolean;
    /** Raised to bring the keyboard up later (after Face ID gives way to the PIN). */ focusKey?: number },
) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');
  // Focus that also brings the keyboard up. An already-focused field ignores focus(), and on Android a field focused
  // while its sheet (a modal window) is still opening keeps focus with no keyboard - so drop focus and take it again.
  const summon = () => {
    const el = input.current; if (!el) return;
    if (el.isFocused() && Keyboard.isVisible()) return;
    el.blur(); setTimeout(() => input.current?.focus(), 30);
  };
  useEffect(() => {
    if (!autoFocus || Platform.OS !== 'android') return;
    const id = setTimeout(summon, 450);
    return () => clearTimeout(id);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!focusKey) return;
    const id = setTimeout(summon, 350);   // once the system's Face ID window has gone
    return () => clearTimeout(id);
  }, [focusKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={summon}>
      <View style={{ flexDirection: 'row', direction: 'ltr', gap: 10, justifyContent: 'center' }}>
        {digits.map((d, i) => <Box key={i} gap={i === 3} digit={d} secure={secure} invalid={invalid} active={focused && i === Math.min(value.length, 5)} />)}
      </View>
      <TextInput
        ref={input} value={value} onChangeText={v => onChange(v.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad" maxLength={6} editable={!disabled} autoFocus={autoFocus}
        textContentType="oneTimeCode" autoComplete="sms-otp"
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        accessibilityLabel={label}
        // Off-screen rather than hidden: a display:none field cannot take focus.
        style={{ position: 'absolute', opacity: 0, height: 1, width: 1 }}
      />
    </Pressable>
  );
}

/** One place: a line, with the digit (or a dot, for a PIN) over it. */
function Box({ digit, active, invalid, secure, gap }: { digit: string; active: boolean; invalid?: boolean; secure?: boolean; /** The first of the second three: a little space before it. */ gap?: boolean }) {
  const p = usePalette();
  const pop = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!digit) return;
    pop.setValue(0.8);
    move(pop, 1, { speed: 26, bounciness: 8 }).start();
  }, [digit, pop]);
  return (
    <View style={{ width: 34, height: 52, marginStart: gap ? 18 : 0, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2,
      borderBottomColor: invalid ? p.danger : active ? p.focus : digit ? p.muted : p.line }}>
      <Animated.Text maxFontSizeMultiplier={MAX_SCALE} style={{ fontSize: 28, ...font.medium, color: invalid ? p.danger : p.ink, transform: [{ scale: pop }] }}>{digit && secure ? '•' : digit}</Animated.Text>
    </View>
  );
}
