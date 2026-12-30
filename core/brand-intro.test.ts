import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INTRO_COLORS, INTRO_PIECES, INTRO_VIEW, introMotions, introTiming } from './brand-intro.ts';

test('the logo is cut into pieces, each with something to draw', () => {
  assert.ok(INTRO_PIECES.length >= 12);
  for (const p of INTRO_PIECES) {
    assert.ok(p.shapes.length > 0);
    assert.ok(p.c[0] >= INTRO_VIEW.x && p.c[0] <= INTRO_VIEW.x + INTRO_VIEW.w, 'piece centre inside the logo box');
    assert.ok(p.c[1] >= INTRO_VIEW.y && p.c[1] <= INTRO_VIEW.y + INTRO_VIEW.h);
  }
});

test('every counter mask has its own id, so two pieces never share a hole', () => {
  const ids = INTRO_PIECES.flatMap(p => p.shapes.flatMap(s => (s.t === 'path' && s.mask ? [s.mask.id] : [])));
  assert.ok(ids.length >= 3, 'the a, and the two loops of the Arabic mim, keep their holes');
  assert.equal(new Set(ids).size, ids.length);
});

test('the motion is the same on every start, one per piece, and the pieces arrive one after another', () => {
  const a = introMotions(), b = introMotions();
  assert.deepEqual(a, b);
  assert.equal(a.length, INTRO_PIECES.length);
  assert.ok(a[a.length - 1].delay > a[0].delay);
  for (const m of a) assert.ok(m.dur >= 1000 && m.dur <= 1600);
});

test('the whole opening is short enough not to get in the way, and the line appears before it ends', () => {
  const t = introTiming();
  assert.ok(t.endAt >= 2500 && t.endAt <= 5500, `ends at ${t.endAt} ms`);
  assert.ok(t.tagAt < t.endAt - t.tagMs);
});

test('both themes have all four colours', () => {
  for (const k of ['light', 'dark'] as const) for (const c of ['g', 'a', 'paper', 'tag'] as const) assert.match(INTRO_COLORS[k][c], /^#[0-9a-f]{6}$/);
});
