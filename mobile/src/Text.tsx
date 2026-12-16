import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react';
import { Platform, StyleSheet, Text as RNText, TextInput as RNTextInput, type TextStyle } from 'react-native';
import { lang } from './i18n';

/**
 * Every Text and TextInput in the app comes from here, not from react-native, so all text is drawn the same way on
 * both phones and in every language, as WhatsApp's is:
 *
 * - The phone's own font (San Francisco / SF Arabic on the iPhone, Roboto / Noto on Android): no fontFamily is named.
 * - The phone's own text-size setting is followed, but only up to MAX_SCALE. The app has its own text size (prefs), and
 *   the two together used to push labels out of their rows and buttons at the largest settings.
 * - No letter spacing on joined or complex scripts. Tracking pulls Arabic, Persian and Urdu letters apart on the iPhone
 *   and breaks Devanagari, Bengali and Malayalam clusters, so it only applies to scripts it suits (Latin, Greek, Cyrillic).
 * - A line tall enough for the script. Arabic, the Indic scripts and Urdu's Nastaliq (the iPhone's Urdu face) reach
 *   higher and lower than Latin; a line height tuned for English cut their tops and dots off.
 */

/** The most the phone's own text-size setting may enlarge text, on top of the app's own size choice. */
export const MAX_SCALE = 1.4;

/** The monospaced face for codes and `code` spans. Menlo is the iPhone's; Android has no Menlo and fell back to Roboto. */
export const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

// Scripts that letter spacing breaks: Hebrew to N'Ko (Arabic, Syriac, Thaana), the Indic scripts to Sinhala, Thai to
// Tibetan, Myanmar, and Arabic's presentation forms.
const COMPLEX = /[֐-ࣿऀ-෿฀-࿿က-႟יִ-﷿ﹰ-﻿]/;
const ARABIC = /[؀-ࣿﭐ-﷿ﹰ-﻿]/;
const INDIC = /[ऀ-෿฀-࿿က-႟]/;
// Letters only Urdu uses (ٹ ڈ ڑ ں ھ ے ۓ), so a line in Urdu is known even in an English or Arabic app.
const URDU = /[ٹڈڑںھےۓ]/;
const LETTER = /\p{L}/u;
const COMPLEX_LANGS = new Set(['ar', 'fa', 'ur', 'hi', 'bn', 'ml']);

/** The words a Text will show, nested Texts included, to tell which script it is in. */
function words(node: ReactNode): string {
  let out = '';
  Children.forEach(node, c => {
    if (typeof c === 'string' || typeof c === 'number') out += c;
    else if (isValidElement(c)) out += words((c.props as { children?: ReactNode }).children);
  });
  return out;
}

/** The smallest line height, as a share of the font size, that this script's letters fit in; 0 when any will do. */
function lineFloor(sample: string, appLang: string): number {
  const urdu = URDU.test(sample) || (appLang === 'ur' && ARABIC.test(sample));
  // The iPhone draws Urdu in Nastaliq, which climbs and falls far more than Naskh; Android draws it in Naskh.
  if (urdu) return Platform.OS === 'ios' ? 1.75 : 1.45;
  if (INDIC.test(sample)) return 1.5;
  if (ARABIC.test(sample)) return 1.4;
  return 0;
}

/**
 * The style made safe for the script of `sample`: letter spacing off where it breaks the letters, the line raised to
 * where the letters fit. Exported for tests and for the few places that draw text another way.
 */
export function fitScript(style: TextStyle | undefined, sample: string, appLang: string = lang): TextStyle | undefined {
  if (!style || (style.letterSpacing == null && style.lineHeight == null)) return style;
  // With no letter to go by (only digits, emoji or nothing yet), the app's language says how tall the line must be.
  const probe = LETTER.test(sample) ? sample : COMPLEX_LANGS.has(appLang) ? sample + (appLang === 'ur' ? 'ے' : appLang === 'ar' || appLang === 'fa' ? 'ع' : 'क') : sample;
  let out = style;
  // Digits and Latin keep their spacing in any app language (a code, a phone number); only the letters it breaks lose it.
  if (out.letterSpacing && COMPLEX.test(sample)) out = { ...out, letterSpacing: 0 };
  if (out.lineHeight != null && out.fontSize != null) {
    const floor = lineFloor(probe, appLang);
    const min = Math.ceil(out.fontSize * floor);
    if (floor && out.lineHeight < min) out = { ...out, lineHeight: min };
  }
  return out;
}

type TextProps = ComponentProps<typeof RNText>;
type InputProps = ComponentProps<typeof RNTextInput>;

export function Text({ style, children, maxFontSizeMultiplier, ...rest }: TextProps) {
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;
  const fitted = flat && (flat.letterSpacing != null || flat.lineHeight != null) ? fitScript(flat, words(children)) : flat;
  return <RNText {...rest} maxFontSizeMultiplier={maxFontSizeMultiplier ?? MAX_SCALE} style={fitted}>{children}</RNText>;
}

export function TextInput({ style, maxFontSizeMultiplier, ...rest }: InputProps) {
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;
  const sample = rest.value || rest.defaultValue || rest.placeholder || '';
  const fitted = flat && (flat.letterSpacing != null || flat.lineHeight != null) ? fitScript(flat, sample) : flat;
  return <RNTextInput {...rest} maxFontSizeMultiplier={maxFontSizeMultiplier ?? MAX_SCALE} style={fitted} />;
}
