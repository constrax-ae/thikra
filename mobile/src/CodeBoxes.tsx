import { useEffect, useRef, useState } from 'react';
import { Animated, Keyboard, Platform, Pressable, Text, TextInput, View } from 'react-native';
import type { ComponentRef } from 'react';
import { elevation, font, move, space, usePalette } from './theme';

/**
 * Six boxes for a six-digit code, as the web shows it.
 *
 * One hidden field holds the value and the boxes are drawn from it: six real inputs mean
 * six places focus can be, and moving between them on a phone keyboard is miserable. The
 * boxes are a picture of what was typed; the next one to fill is outlined in green.
 */
export function CodeBoxes(
  { value, onChange, disabled, invalid, label, autoFocus = true, secure }:
  { value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean; label: string; autoFocus?: boolean; /** A PIN: dots instead of digits. */ secure?: boolean },
) {
  const p = usePalette();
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

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={summon}>
      <View style={{ flexDirection: 'row', gap: space.sm, justifyContent: 'center' }}>
        {digits.map((d, i) => <Box key={i} digit={d} secure={secure} invalid={invalid} active={focused && i === Math.min(value.length, 5)} />)}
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

/** One box: empty, the next to fill (outlined), or filled (soft green, with a small pop as the digit lands). */
function Box({ digit, active, invalid, secure }: { digit: string; active: boolean; invalid?: boolean; secure?: boolean }) {
  const p = usePalette();
  const pop = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!digit) return;
    pop.setValue(0.86);
    move(pop, 1, { speed: 26, bounciness: 12 }).start();
  }, [digit, pop]);
  return (
    <Animated.View style={[{
      flex: 1, maxWidth: 54, height: 62, borderRadius: 16, borderWidth: active ? 2 : 1.5,
      borderColor: invalid ? p.danger + 'aa' : active ? p.focus : digit ? p.green + '55' : p.line,
      backgroundColor: digit ? (invalid ? p.card : p.greenSoft) : p.card, alignItems: 'center', justifyContent: 'center',
      transform: [{ scale: pop }],
    }, elevation(p, 1)]}>
      <Text style={{ fontSize: 26, ...font.heavy, color: invalid ? p.danger : p.ink }}>{digit && secure ? '•' : digit}</Text>
      {active && !digit && <View style={{ position: 'absolute', bottom: 14, width: 14, height: 2.5, borderRadius: 2, backgroundColor: p.focus }} />}
    </Animated.View>
  );
}
