import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GOLD } from './review-gold.ts';
import { validateDecisions, type ReviewContext } from './review-model.ts';
import { problems } from '../scripts/review-gold.ts';

const CATS = new Set(['birth', 'graduation', 'passing', 'travel']);
const ctxOf = (c: (typeof GOLD)[number]): ReviewContext => ({ day: '2026-12-29', categories: CATS, messages: new Map(c.messages.map(m => [m.id, m])), members: new Set(c.messages.map(m => m.author)), entries: new Map() });

test('the gold set is well formed: ids are unique, there are events and non-events, and the cases are about different things', () => {
  const ids = GOLD.flatMap(c => c.messages.map(m => m.id));
  assert.equal(new Set(ids).size, ids.length, 'message ids are unique across cases');
  assert.ok(GOLD.length >= 9);
  assert.ok(GOLD.some(c => c.create.length === 0) && GOLD.some(c => c.create.length > 0));
  assert.equal(new Set(GOLD.map(c => c.name)).size, GOLD.length);
  for (const c of GOLD) for (const w of c.create) assert.ok(CATS.has(w.category) || w.category, c.name);
});

test('the checker passes a perfect answer and names the mistakes of a bad one', () => {
  for (const c of GOLD) {
    const perfect = { decisions: c.create.map(w => {
      const first = c.messages.find(m => m.flagged) ?? c.messages[0];
      const files = c.messages.filter(m => m.kinds.length).slice(0, w.media ?? 0).map(m => m.id);
      return { action: 'create', category: w.category, title: `${w.category} ${(w.mentions ?? []).join(' ')}`, eventDate: '2026-12-29', people: [], explanation: `${(w.mentions ?? []).join(' ')} ${w.category}`.trim(),
        firstMessageId: c.messages[0].id, lastMessageId: c.messages.at(-1)!.id, anchorMessageId: first.id, mediaMessageIds: files, confidence: 0.9, sensitivity: 'normal' };
    }) };
    assert.deepEqual(problems(c, validateDecisions(perfect, ctxOf(c))), [], c.name);
  }
  const quarrel = GOLD.find(c => c.name.startsWith('a quarrel'))!;
  const wrong = { decisions: [{ action: 'create', category: 'birth', title: 'x', eventDate: '2026-12-29', people: [], explanation: 'x', firstMessageId: quarrel.messages[0].id, lastMessageId: quarrel.messages[1].id, mediaMessageIds: [], confidence: 0.9, sensitivity: 'normal' }] };
  assert.match(problems(quarrel, validateDecisions(wrong, ctxOf(quarrel)))[0], /expected 0 event/);
});
