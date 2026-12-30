// Runs the night review's gold set against the language model this server is configured with, and says what it got right and wrong.
//   THIKRA_AI_PROVIDER=anthropic ANTHROPIC_API_KEY=… THIKRA_AI_MODEL=… pnpm tsx scripts/review-gold.ts
// It calls the model once per case (nine calls), with the same instructions and checks as the real night review. Nothing is written anywhere.
import { callModel, configured, jsonFromText, model } from '../server/lib/ai.ts';
import { GOLD, type GoldCase } from '../core/review-gold.ts';
import { REVIEW_SYSTEM, fitMessages, validateDecisions, type Validated } from '../core/review-model.ts';
import { CATEGORIES } from '../server/lib/archive.ts';

/** What a case's answer got wrong, in words; empty when it is right. */
export function problems(c: GoldCase, v: Validated): string[] {
  const out: string[] = [];
  const created = v.accepted.filter(d => d.action === 'create');
  if (created.length !== c.create.length) out.push(`expected ${c.create.length} event(s), the reviewer wrote ${created.length}${v.held ? ` (+${v.held} held)` : ''}${v.rejected ? ` (${v.rejected} refused by the checks)` : ''}`);
  for (const want of c.create) {
    const got = created.find(d => d.category === want.category);
    if (!got) { out.push(`no ${want.category} event`); continue; }
    for (const w of want.mentions ?? []) if (!`${got.title} ${got.explanation}`.includes(w)) out.push(`the ${want.category} text does not mention "${w}"`);
    if (want.media !== undefined && got.mediaMessageIds.length !== want.media) out.push(`the ${want.category} event links ${got.mediaMessageIds.length} files, expected ${want.media}`);
  }
  return out;
}

if (process.argv[1]?.endsWith('review-gold.ts')) {
  if (!configured()) { console.error('No model is configured (THIKRA_AI_PROVIDER and its key). Nothing to run.'); process.exit(2); }
  console.log(`model: ${model()}\n`);
  let bad = 0;
  for (const c of GOLD) {
    const fit = fitMessages(c.messages, 60_000);
    let issues: string[];
    try {
      const turn = await callModel({ system: REVIEW_SYSTEM, maxTokens: 2000, json: true, messages: [{ role: 'user', text: JSON.stringify({ day: '2026-12-29', entries: [], messages: fit.messages }) }] });
      const ctx = { day: '2026-12-29', categories: CATEGORIES, messages: new Map(fit.messages.map(m => [m.id, m])), members: new Set(fit.messages.map(m => m.author)), entries: new Map() };
      issues = problems(c, validateDecisions(jsonFromText(turn.text), ctx));
    } catch (e) { issues = [`the call failed: ${e instanceof Error ? e.message : e}`]; }
    if (issues.length) bad++;
    console.log(`${issues.length ? 'FAIL' : 'ok  '}  ${c.name}${issues.map(i => `\n        - ${i}`).join('')}`);
  }
  console.log(`\n${GOLD.length - bad} of ${GOLD.length} right.`);
  process.exit(bad ? 1 : 0);
}
