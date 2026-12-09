import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMOJI_GROUPS, TONES, withTone, applyTone, readTone, addRecent } from './emoji.ts';
import { STICKER_PACKS, findSticker } from './stickers.ts';

const cps = (s: string) => [...s].filter(c => c !== '️');

test('emoji groups: the five groups in order, no empty group, no repeated emoji', () => {
  assert.deepEqual(EMOJI_GROUPS.map(g => g.id), ['smileys', 'hands', 'hearts', 'nature', 'objects']);
  const all = EMOJI_GROUPS.flatMap(g => g.items.map(i => i.e));
  for (const g of EMOJI_GROUPS) assert.ok(g.items.length >= 12, `${g.id} is too small`);
  assert.equal(new Set(all).size, all.length, 'an emoji appears twice');
});

test('emoji data: base emoji carry no tone modifier; a toned emoji is exactly one base character', () => {
  for (const g of EMOJI_GROUPS) for (const i of g.items) {
    assert.ok(i.e.length > 0 && cps(i.e).length <= 8, `${i.e} looks wrong`);
    assert.ok(!cps(i.e).some(c => /[\u{1F3FB}-\u{1F3FF}]/u.test(c)), `${i.e} already has a tone`);
    if (i.tone) assert.equal(cps(i.e).length, 1, `${i.e} is marked as having tones but is not one character`);
  }
  assert.ok(EMOJI_GROUPS.find(g => g.id === 'hands')!.items.filter(i => i.tone).length >= 8, 'hands must offer tones');
  assert.ok(!EMOJI_GROUPS.find(g => g.id === 'hearts')!.items.some(i => i.tone), 'hearts have no tones');
});

test('withTone: 0 is the emoji as it is; 1 to 5 add the Unicode modifier; a bad key changes nothing', () => {
  assert.equal(TONES.length, 6);
  assert.equal(withTone('👍', 0), '👍');
  assert.equal(withTone('👍', 3), '👍\u{1F3FD}');
  assert.equal(withTone('👍', 5), '👍\u{1F3FF}');
  assert.equal(withTone('✌️', 2), '✌\u{1F3FC}', 'a trailing variation selector is dropped before the modifier');
  for (const bad of [-1, 6, 1.5, NaN, Infinity] as number[]) assert.equal(withTone('👍', bad), '👍');
  assert.equal(withTone('👍', '3' as any), '👍');
});

test('applyTone: only an emoji that has tones gets one', () => {
  assert.equal(applyTone({ e: '👍', tone: true }, 4), '👍\u{1F3FE}');
  assert.equal(applyTone({ e: '❤️' }, 4), '❤️');
  assert.equal(applyTone({ e: '😂' }, 2), '😂');
});

test('readTone: the saved value is a digit 0..5, anything else is the default', () => {
  assert.equal(readTone('3'), 3); assert.equal(readTone('0'), 0); assert.equal(readTone('5'), 5);
  for (const bad of [null, undefined, '', '6', '-1', '2.5', 'x', '03', 3 as any]) assert.equal(readTone(bad as any), 0);
});

test('addRecent: newest first, no repeats, at most 24, junk ignored', () => {
  assert.deepEqual(addRecent(['a', 'b'], 'c'), ['c', 'a', 'b']);
  assert.deepEqual(addRecent(['a', 'b'], 'b'), ['b', 'a']);
  const many = Array.from({ length: 30 }, (_, i) => `e${i}`);
  assert.equal(addRecent(many, 'new').length, 24);
  assert.deepEqual(addRecent(['a', 5 as any, '', 'b'], 'c'), ['c', 'a', 'b']);
  assert.deepEqual(addRecent('not a list' as any, 'c'), ['c']);
  assert.deepEqual(addRecent(['a'], '' ), ['a']);
});

test('stickers: the Tamtim pack has the nine drawn stickers; the older packs are untouched; each sticker is found by pack and id', () => {
  const tamtim = STICKER_PACKS.find(p => p.id === 'tamtim');
  assert.ok(tamtim, 'no tamtim pack');
  assert.deepEqual(tamtim!.items.map(s => s.id).sort(), ['eid', 'hamdulillah', 'jumaa', 'mabrook', 'sabah', 'shukran', 'tosbah', 'wahashtoni', 'yalla']);
  for (const s of tamtim!.items) { assert.ok(s.text, `${s.id} has no text`); assert.ok(s.emoji, `${s.id} has no fallback emoji`); assert.equal(findSticker('tamtim', s.id)?.id, s.id); }
  assert.equal(STICKER_PACKS.find(p => p.id === 'greetings')!.items.length, 12);
  assert.equal(STICKER_PACKS.find(p => p.id === 'faces')!.items.length, 16);
  assert.equal(findSticker('tamtim', 'nope'), null);
  assert.equal(findSticker('nope', 'sabah'), null);
});
