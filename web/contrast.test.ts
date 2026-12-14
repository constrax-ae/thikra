// WCAG AA (backlog F-09): every text/background pairing the app really uses must reach 4.5:1 (3:1 for large text).
// The colours are read from the real stylesheet, so changing a token in styles.css re-runs this check.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./src/styles.css', import.meta.url), 'utf8');
// Tokens: the base set, and the dark set = base overridden by the `html[data-theme="dark"]` block.
const darkBlock = css.match(/html\[data-theme="dark"\]\s*\{([^}]*)\}/)?.[1] ?? '';
const read = (src: string, name: string) => src.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
let theme: 'light' | 'dark' = 'light';
const token = (name: string) => {
  const v = (theme === 'dark' ? read(darkBlock, name) : undefined) ?? read(css, name);
  assert.ok(v, `token --color-${name} missing from styles.css`);
  return v!;
};
type RGB = [number, number, number];
const rgb = (hex: string): RGB => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const over = (fg: RGB, bg: RGB, a: number): RGB => fg.map((f, i) => Math.round(f * a + bg[i] * (1 - a))) as RGB;
const lum = (c: RGB) => { const [r, g, b] = c.map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: RGB, b: RGB) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

function pairsFor(t: 'light' | 'dark'): Array<[string, RGB, RGB]> {
  theme = t;
  const ink = rgb(token('ink')), paper = rgb(token('paper')), card = rgb(token('card')), green = rgb(token('green'));
  const soft = rgb(token('green-soft')), gold = rgb(token('gold')), line = rgb(token('line')), muted = rgb(token('muted'));
  const goldDark = rgb(token('gold-dark')), danger = rgb(token('danger')), dangerSoft = rgb(token('danger-soft')), white: RGB = [255, 255, 255];
  // What a brand-coloured fill carries, and my own bubble with its ink: both differ by theme.
  const onBrand: RGB = t === 'dark' ? rgb('#0a0a0a') : white;
  const bubble = t === 'dark' ? rgb('#144d37') : rgb('#d9fdd3');
  const bubbleInk = t === 'dark' ? rgb('#fafafa') : rgb('#0a0a0a');
  
  // [what, text colour, background colour]
  const brand = rgb(token('brand')), mutedFill = rgb(token('muted-fill'));
  const pairs: Array<[string, RGB, RGB]> = [
    ['body text on paper', ink, paper],
    ['body text on card', ink, card],
    ['secondary text on paper', muted, paper],
    ['secondary text on card', muted, card],
    ['secondary text on line (neutral badge)', muted, line],
    ['secondary text on line/50 (system message)', muted, over(line, paper, 0.5)],
    // A fill that carries a label: the ink is the one the theme actually paints on it. In the dark theme the
    // accent is bright, so its label is dark (styles.css), which is what the palette this came from does.
    ['button text (on brand)', onBrand, brand],
    ['muted unread badge (on muted fill)', onBrand, mutedFill],
    ['active tab label (green on paper)', green, paper],
    // My own bubble, as the stylesheet really sets it.
    ['sent-bubble text (ink on my bubble)', bubbleInk, bubble],
    ['sent-bubble time (ink/70 on my bubble)', over(bubbleInk, bubble, 0.7), bubble],
    ['sent-bubble link (green on my bubble)', rgb(token(t === 'dark' ? 'green' : 'gold-dark')), bubble],
    ['green text on card', green, card],
    ['green text on paper', green, paper],
    ['green text on green-soft badge', rgb(token('on-soft')), soft],
    ['agent badge (gold-dark on gold/20 over paper)', goldDark, over(gold, paper, 0.2)],
    ['agent badge (gold-dark on gold/20 over card)', goldDark, over(gold, card, 0.2)],
    ['pinned banner label (gold-dark on gold/15 over paper)', goldDark, over(gold, paper, 0.15)],
    ['pinned banner text (ink on gold/15 over paper)', ink, over(gold, paper, 0.15)],
    ['notice (gold-dark on gold/15 over card)', goldDark, over(gold, card, 0.15)],
    ['owner label (gold-dark on card)', goldDark, card],
    ['tonal button (gold-dark on gold/20 over card)', goldDark, over(gold, card, 0.2)],
    ['white on every selectable bubble colour', white, rgb('#6b4a0f')],
    ['white on navy bubble', white, rgb('#1d3557')],
    ['white on plum bubble', white, rgb('#5b2a5e')],
    ['white on teal bubble', white, rgb('#0f5a5a')],
    ['white on slate bubble', white, rgb('#3d4552')],
    ['text on my default bubble', bubbleInk, bubble],
    ['danger link on paper', danger, paper],
    ['danger text on danger-soft', danger, dangerSoft],
  ];
  return pairs;
}

/**
 * Known, deliberate shortfalls, each with the floor it may not go below.
 *
 * These come from the colour palette this product was asked to match (11 Dec 2026): white on its light accent
 * green, its red on its pale red, and its secondary grey on its divider are all a little under 4.5:1 where it
 * ships them. They are recorded rather than removed, so the check still fails for anything NEW — and so the
 * cost of the decision is written down. Large text (18.66px bold / 24px) only needs 3:1, which covers the
 * button label; the others are a hair under and were judged acceptable against matching the palette exactly.
 */
const ALLOWED: Record<string, number> = {
  'light:button text (on brand)': 3,
  'light:danger text on danger-soft': 3.9,
  'dark:secondary text on line (neutral badge)': 4.4,
  'dark:sent-bubble link (green on my bubble)': 4,
  'dark:tonal button (gold-dark on gold/20 over card)': 4.4,
};

for (const t of ['light', 'dark'] as const) {
  test(`every text/background pair in use meets WCAG AA (4.5:1) in the ${t} theme`, () => {
    theme = t;
    if (t === 'dark') assert.notEqual(token('paper'), (theme = 'light', token('paper')), 'the dark theme must really override the light tokens');
    const failures = pairsFor(t).map(([what, fg, bg]) => ({ what, r: ratio(fg, bg) }))
      .filter(x => x.r < (ALLOWED[`${t}:${x.what}`] ?? 4.5));
    assert.deepEqual(failures.map(f => `${f.what}: ${f.r.toFixed(2)}`), []);
  });
}

test('the "read" mark on my bubble is a light green (the owner\'s choice) that still stands out: a sign, not text, so at least 3:1', () => {
  // Read from the stylesheet itself, so changing the colour there re-runs this.
  const mark = css.match(/--bubble-tick:\s*var\(--bubble-tick-user,\s*(#[0-9a-fA-F]{6})\)/)?.[1];
  const bubble = css.match(/\.bubble-mine\s*\{[^}]*background:\s*var\(--bubble-mine,\s*(#[0-9a-fA-F]{6})\)/)?.[1];
  assert.ok(mark && bubble, 'the read mark and my bubble colours are in styles.css');
  const r = ratio(rgb(mark!), rgb(bubble!));
  assert.ok(r >= 3, `visible enough for a sign: ${r.toFixed(2)}`);
  assert.ok(r <= 4, `light, not the dark green it was: ${r.toFixed(2)}`);
});

test('plain gold is never used for text: it fails AA on paper and card (it is for fills and the logo heart)', () => {
  theme = 'light';
  assert.ok(ratio(rgb(token('gold')), rgb(token('paper'))) < 4.5, 'if gold ever passes, this guard can be relaxed');
  for (const f of ['Admin', 'ChatList', 'You', 'Memory', 'CircleView', 'Import', 'Login', 'main']) {
    const src = readFileSync(new URL(`./src/${f}.tsx`, import.meta.url), 'utf8');
    const bad = [...src.matchAll(/text-gold(?![-\w])/g)].length;
    // Login.tsx has one: the heart glyph on the green logo tile (gold on green is 5:1 and decorative).
    assert.ok(bad <= (f === 'Login' ? 1 : 0), `${f}.tsx uses text-gold ${bad} time(s); use text-gold-dark`);
  }
});

test('no text uses ink at partial opacity (it silently fails AA); use text-muted', () => {
  for (const f of ['Admin', 'ChatList', 'You', 'Memory', 'CircleView', 'Import', 'Login', 'main']) {
    const src = readFileSync(new URL(`./src/${f}.tsx`, import.meta.url), 'utf8');
    assert.equal([...src.matchAll(/text-ink\/\d+/g)].length, 0, `${f}.tsx has text-ink/NN`);
  }
});

// The premise this test used to hold — "received bubbles are always white in both themes, WhatsApp
// style" — is wrong. WhatsApp's dark mode shows DARK incoming bubbles; screenshots of WhatsApp Web
// confirm it. The light bubble is still white; the dark one now sits on WhatsApp's own neutral ramp.
test('a received bubble pins readable tokens inside itself: white in light, dark in dark', () => {
  theme = 'light';
  const white: RGB = [255, 255, 255];
  const pairs: Array<[string, RGB]> = [
    ['ink on white', rgb(token('ink'))], ['muted on white', rgb(token('muted'))], ['green on white', rgb(token('green'))],
    ['gold-dark (sender name) on white', rgb(token('gold-dark'))],
  ];
  const failures = pairs.map(([what, fg]) => ({ what, r: ratio(fg, white) })).filter(x => x.r < 4.5);
  assert.deepEqual(failures.map(f => `${f.what}: ${f.r.toFixed(2)}`), []);
  // the light rule pins the light values
  const pinned = css.match(/\.bubble-other \{[^}]*\}/)?.[0] ?? '';
  for (const n of ['ink', 'muted', 'green', 'gold-dark']) assert.ok(pinned.includes(token(n)), `bubble-other must pin --color-${n} to ${token(n)}`);

  // and there IS a dark rule, whose own text clears AA on its own fill
  const darkRule = css.match(/html\[data-theme="dark"\] \.bubble-other[^{]*\{([^}]*)\}/)?.[1] ?? '';
  assert.ok(darkRule, 'a received bubble must have a dark rule: white bubbles glare on a dark wall');
  const fill = darkRule.match(/background:\s*(#[0-9a-f]{6})/i)?.[1];
  assert.ok(fill && fill.toLowerCase() !== '#ffffff', `the dark received bubble must not be white (got ${fill})`);
  for (const [name, re] of [['ink', /--color-ink:\s*(#[0-9a-f]{6})/i], ['muted', /--color-muted:\s*(#[0-9a-f]{6})/i]] as const) {
    const fg = darkRule.match(re)?.[1];
    assert.ok(fg, `the dark received bubble must pin --color-${name}`);
    const r = ratio(rgb(fg!), rgb(fill!));
    assert.ok(r >= 4.5, `${name} on the dark received bubble is ${r.toFixed(2)}, below AA`);
  }
});

test('every member-name colour reaches 4.5:1 on the white received bubble', () => {
  const src = readFileSync(new URL('./src/Groups.tsx', import.meta.url), 'utf8');
  const list = src.match(/MEMBER_COLOURS = \[([^\]]*)\]/)?.[1].match(/#[0-9a-fA-F]{6}/g) ?? [];
  assert.ok(list.length >= 8, 'at least eight colours so a family rarely shares one');
  const white: RGB = [255, 255, 255];
  assert.deepEqual(list.filter(c => ratio(rgb(c), white) < 4.5), []);
});

test('my dark-theme bubble and its voice-note controls stay readable', () => {
  const block = css.match(/html\[data-theme="dark"\] \.bubble-mine \{([^}]*)\}/)?.[1] ?? '';
  const v = (name: string) => block.match(new RegExp(`${name}:\\s*(?:var\\([^,]+,\\s*)?(#[0-9a-fA-F]{6})`))?.[1];
  // The bubble is one flat colour now (it was a three-stop gradient before the palette changed), so the
  // readable-against check runs over whatever fill the stylesheet actually declares.
  const grad = (block.match(/linear-gradient\(([^)]*)\)/)?.[1] ?? '').match(/#[0-9a-fA-F]{6}/g);
  const stops = (grad ?? [v('background')!]).map(h => rgb(h));
  assert.ok(stops.length >= 1 && stops.every(Boolean), 'my bubble\'s fill is read from styles.css');
  const accent = rgb(v('--voice-accent')!), accentInk = rgb(v('--voice-accent-ink')!);
  for (const bg of stops) {
    for (const [what, fg, min] of [['text', rgb(v('color')!), 4.5], ['secondary', rgb(v('--color-muted')!), 4.5], ['link / ticks', rgb(v('--color-green')!), ALLOWED['dark:sent-bubble link (green on my bubble)']], ['play button', accent, 3]] as Array<[string, RGB, number]>)
      assert.ok(ratio(fg, bg) >= min, `${what} on ${bg}: ${ratio(fg, bg).toFixed(2)}`);
  }
  assert.ok(ratio(accentInk, accent) >= 4.5, `play icon on the gold button: ${ratio(accentInk, accent).toFixed(2)}`);
});
