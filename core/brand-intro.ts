import { INTRO_PIECES, INTRO_VIEW, type IntroMask, type IntroPiece, type IntroShape } from './brand-intro-data.ts';

/**
 * The opening animation of the app: every piece of the logo (the bubble, the strokes of the Arabic name, its dots,
 * the face, each English letter) flies in from outside the screen and settles in its place, then the line under it
 * fades in. The web and the phone draw the same pieces (brand-intro-data.ts) with the same motion, so the two match.
 *
 * Only the numbers live here. The motion is the same on every start (a fixed seed), so it can be tested.
 */

export { INTRO_PIECES, INTRO_VIEW };
export type { IntroMask, IntroPiece, IntroShape };

export const INTRO_COLORS = {
  light: { g: '#1f4d3f', a: '#e8a33d', paper: '#f5f1e8', tag: '#6b756f' },
  dark: { g: '#f4f1e8', a: '#e8a33d', paper: '#0d1411', tag: '#a9b3ad' },
} as const;

/** The line under the name, in both languages. */
export const INTRO_TAGLINE = { ar: 'مراسلة عائلية بذاكرة لا تنسى', en: 'Family messaging with a memory that lasts' } as const;

/** One piece's flight: where it starts (in logo units, relative to its place), how it turns and grows, and when. */
export type IntroMotion = { dx: number; dy: number; rot: number; scale: number; delay: number; dur: number };

const STEP_MS = 80;          // gap between one piece starting and the next
const TAG_FADE_MS = 700;
const HOLD_MS = 700;         // how long the finished logo stays before the app appears

function seeded(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The motion of every piece, in the same order as INTRO_PIECES. */
export function introMotions(): IntroMotion[] {
  const r = seeded(7);
  return INTRO_PIECES.map((p, i) => {
    const ang = r() * Math.PI * 2;
    const dist = 1500 + r() * 1800;
    const rot = (r() - 0.5) * 420;
    const sc = p.face ? 0 : 0.25 + r() * 1.6;     // the face pops in from nothing
    return { dx: Math.cos(ang) * dist, dy: Math.sin(ang) * dist, rot, scale: sc, delay: Math.round(i * STEP_MS + r() * 120), dur: Math.round(1100 + r() * 400) };
  });
}

/** When the line under the name starts to fade in, and when the whole thing is over. */
export function introTiming(): { tagAt: number; tagMs: number; endAt: number } {
  const m = introMotions();
  const settled = Math.max(...m.map(x => x.delay + x.dur));
  const tagAt = Math.round(settled * 0.75);
  return { tagAt, tagMs: TAG_FADE_MS, endAt: Math.max(settled, tagAt + TAG_FADE_MS) + HOLD_MS };
}
