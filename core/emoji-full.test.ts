import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMOJI_ALL } from './emoji-full.ts';
import { withTone } from './emoji.ts';

test('the full emoji set: WhatsApp\'s nine categories, every emoji once, named, and no skin-tone variant listed on its own', () => {
  assert.deepEqual(EMOJI_ALL.map(g => g.id), ['smileys', 'people', 'nature', 'food', 'travel', 'activities', 'objects', 'symbols', 'flags']);
  const all = EMOJI_ALL.flatMap(g => g.items);
  assert.ok(all.length > 1800, `${all.length} emoji`);
  assert.equal(new Set(all.map(i => i.e)).size, all.length, 'no emoji twice');
  for (const i of all) {
    assert.ok(i.e && i.n && i.n === i.n.toLowerCase(), i.e);
    assert.ok(![...i.e].some(c => c >= '\u{1F3FB}' && c <= '\u{1F3FF}'), `a tone variant on its own: ${i.n}`);
  }
  // the ones that take a tone get one from the long press, and the old hand-picked favourites are all still there
  const thumbs = all.find(i => i.e === '👍')!;
  assert.equal(thumbs.tone, true); assert.equal(withTone(thumbs.e, 3), '👍🏽');
  for (const e of ['😂', '❤️', '🙏', '🕌', '📿', '🐪', '🥙', '🇸🇦', '🇵🇰']) assert.ok(all.some(i => i.e === e), e);
  assert.ok(all.find(i => i.e === '😂')!.n.includes('tears of joy'), 'searchable by its Unicode name');
});
