// Emoji for the picker: a small curated table (no dependency, shared by the web app and the future mobile app), the skin-tone rule,
// and the "recently used" list. To use a full emoji dataset later, keep this shape: groups of { e, tone? }.
// `tone: true` means the emoji is ONE base character that Unicode lets you follow with a skin-tone modifier (👍 + 🏽).

export interface EmojiItem { e: string; tone?: boolean }
export interface EmojiGroup { id: string; icon: string; items: EmojiItem[] }

/** Index 0 is the emoji as it is; 1 to 5 are the five Unicode modifiers (light to dark). */
export const TONES = ['', '\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}'] as const;

export const EMOJI_GROUPS: EmojiGroup[] = [
  { id: 'smileys', icon: '😀', items: [
    { e: '😀' }, { e: '😃' }, { e: '😄' }, { e: '😁' }, { e: '😆' }, { e: '😅' },
    { e: '😂' }, { e: '🤣' }, { e: '😊' }, { e: '🙂' }, { e: '😉' }, { e: '😍' },
    { e: '🥰' }, { e: '😘' }, { e: '😋' }, { e: '😎' }, { e: '🤩' }, { e: '🥳' },
    { e: '🤔' }, { e: '😐' }, { e: '😴' }, { e: '😢' }, { e: '😭' }, { e: '😮' },
    { e: '😱' }, { e: '😡' }, { e: '🤗' }, { e: '🙄' }, { e: '😇' }, { e: '🥺' },
  ] },
  { id: 'hands', icon: '👍', items: [
    { e: '👍', tone: true }, { e: '👎', tone: true }, { e: '👏', tone: true }, { e: '🙌', tone: true }, { e: '🙏', tone: true }, { e: '🤲', tone: true },
    { e: '🤝', tone: true }, { e: '👋', tone: true }, { e: '🤚', tone: true }, { e: '✋', tone: true }, { e: '👌', tone: true }, { e: '✌️', tone: true },
    { e: '🤞', tone: true }, { e: '🤟', tone: true }, { e: '🤙', tone: true }, { e: '💪', tone: true }, { e: '☝️', tone: true }, { e: '👆', tone: true },
    { e: '👇', tone: true }, { e: '👉', tone: true }, { e: '👈', tone: true }, { e: '✍️', tone: true },
  ] },
  { id: 'hearts', icon: '❤️', items: [
    { e: '❤️' }, { e: '🧡' }, { e: '💛' }, { e: '💚' }, { e: '💙' }, { e: '💜' },
    { e: '🖤' }, { e: '🤍' }, { e: '💔' }, { e: '❣️' }, { e: '💕' }, { e: '💞' },
    { e: '💓' }, { e: '💗' }, { e: '💖' }, { e: '💘' }, { e: '💝' }, { e: '💯' },
    { e: '🔥' }, { e: '✨' },
  ] },
  { id: 'nature', icon: '🌿', items: [
    { e: '🌹' }, { e: '🌸' }, { e: '🌼' }, { e: '🌻' }, { e: '🌷' }, { e: '💐' },
    { e: '🌿' }, { e: '🌴' }, { e: '🌙' }, { e: '☀️' }, { e: '⭐' }, { e: '🌟' },
    { e: '🌈' }, { e: '☁️' }, { e: '🌧️' }, { e: '🐪' }, { e: '🐎' }, { e: '🐑' },
    { e: '🐦' }, { e: '🦋' }, { e: '🐱' }, { e: '🐶' },
  ] },
  { id: 'objects', icon: '🎁', items: [
    { e: '🎉' }, { e: '🎊' }, { e: '🎁' }, { e: '🎂' }, { e: '🕌' }, { e: '📿' },
    { e: '📖' }, { e: '🕋' }, { e: '☕' }, { e: '🍽️' }, { e: '🍉' }, { e: '🍎' },
    { e: '🥙' }, { e: '🍯' }, { e: '🎵' }, { e: '📷' }, { e: '📱' }, { e: '💼' },
    { e: '🏠' }, { e: '🚗' }, { e: '✈️' }, { e: '⏰' },
  ] },
];

/** The emoji followed by tone number `k` (0 to 5). Anything else leaves it as it is. A trailing variation selector is dropped first (✌️ + tone is ✌🏽). */
export function withTone(e: string, k: number): string {
  if (!Number.isInteger(k) || k < 1 || k > 5) return e;
  const chars = [...e].filter(c => c !== '\uFE0F');
  return chars[0] + TONES[k] + chars.slice(1).join('');
}
/** Only an emoji that has tones gets one. */
export const applyTone = (item: EmojiItem, k: number): string => (item.tone ? withTone(item.e, k) : item.e);
/** The saved choice: a single digit 0 to 5, anything else is the default. */
export const readTone = (raw: string | null | undefined): number => (typeof raw === 'string' && /^[0-5]$/.test(raw) ? Number(raw) : 0);
/** The "recently used" list after using `e`: newest first, no repeats, at most 24, anything that is not a non-empty string dropped. */
export function addRecent(list: unknown, e: string): string[] {
  const old = Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  return (e ? [e, ...old.filter(x => x !== e)] : old).slice(0, 24);
}
