import { one } from '../db.ts';

// What a chat (or a person) may have behind the conversation, and what a client is allowed to ask for.
// Plan §22: a built-in pattern, a plain colour, or a photo of your own.

/** The built-in patterns, drawn by the clients themselves (web: styles.css .wall-*; app: Wallpaper.tsx). */
export const WALLPAPERS = ['none', 'dots', 'dusk', 'dunes', 'forest', 'rose'];

/** `photo:<id>` and the id in it, or null when this is not a photo wallpaper. */
export const photoWallpaperId = (v: unknown): number | null => {
  const m = /^photo:(\d+)$/.exec(typeof v === 'string' ? v : '');
  return m ? Number(m[1]) : null;
};

/**
 * A wallpaper this person may actually use: one of the built-ins, a plain #rrggbb colour, or a picture they
 * uploaded themselves. Someone else's picture is refused, so an id cannot be guessed into view.
 */
export function isWallpaper(v: unknown, userId: number): boolean {
  if (typeof v !== 'string') return false;
  if (WALLPAPERS.includes(v) || /^#[0-9a-f]{6}$/i.test(v)) return true;
  const id = photoWallpaperId(v);
  return id !== null && !!one('SELECT 1 FROM wallpapers WHERE id = ? AND user_id = ?', id, userId);
}
