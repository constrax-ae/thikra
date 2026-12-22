import { BOOK_TEXT, esc } from '../lib/book.ts';
import { textLang } from '../lib/lang.ts';
import { all, one, type Row } from '../db.ts';
import { app } from '../app.ts';
import { circleAccess, isManager, limited } from '../lib/helpers.ts';
import { editChapter, modelConfigured, readStory, writeStory, type Lang } from '../lib/story.ts';

// The circle's year as a STORY (a normal web page styled for A4: use the browser's Print > Save as PDF).
// It shows only what EVERY member may see: conflicts are never put in it, and declined or hidden entries stay out.
// Chapters are narrated by the built-in rules, or by a language model when the owner has configured one (see lib/story.ts); a person's edit always wins.
const langOf = (c: { req: { query(k: string): string | undefined } }, userLang: string): Lang => { const q = c.req.query('lang'); return q ? textLang(q) : textLang(userLang); };
const yearOf = (v: unknown) => { const y = Number(v ?? new Date().getFullYear()); return Number.isInteger(y) && y >= 1900 && y <= 2200 ? y : null; };

app.get('/api/circles/:id/book', c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  const year = yearOf(c.req.query('year'));
  if (!year) return c.json({ error: 'invalid_year' }, 400);
  const L = langOf(c, a.user.lang);
  const T = BOOK_TEXT[L];
  const circle = one('SELECT name, story_title FROM circles WHERE id = ?', a.circleId)!;
  const title = String(circle.story_title || `${T.title} · ${circle.name}`);
  const chapters = readStory(a.circleId, year, L);
  const people = all('SELECT name, relation, birth_date AS birth, death_date AS death FROM persons WHERE circle_id = ? ORDER BY id', a.circleId);
  const born = people.filter(p => String(p.birth ?? '').startsWith(String(year)));
  const lost = people.filter(p => String(p.death ?? '').startsWith(String(year)));
  const personLine = (p: Row) => `${esc(p.name)}${p.relation ? ` <span class="rel">· ${esc(p.relation)}</span>` : ''} <span class="yrs">${esc([String(p.birth ?? '').slice(0, 4), String(p.death ?? '').slice(0, 4)].filter(Boolean).join(' – '))}</span>`;
  const anyDraft = chapters.some(ch => ch.source === 'rules');
  const strip = (ch: (typeof chapters)[number]) => [...ch.albumStrip.map(id => `/api/album-items/${id}/file?thumb=1`), ...ch.photoStrip.map(id => `/api/media/${id}`)];

  const moments = chapters.reduce((n, ch) => n + ch.moments, 0);
  const photos = chapters.reduce((n, ch) => n + strip(ch).length, 0);
  const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);
  const stats = chapters.length ? [count(moments, T.moment1, T.moments), count(chapters.length, T.chapter1, T.chapters), photos ? count(photos, T.photo1, T.photos) : '']
    .filter(Boolean).map(x => `<span class="chip">${esc(x)}</span>`).join('') : '';
  const named = !!circle.story_title;
  const chip = (p: Row) => `<li>${personLine(p)}</li>`;

  // Phone-first: the cover is a card, and the whole year then flows as one page of paper (chapters follow each other
  // with an ornament between them, instead of one tall A4 sheet each). When printed, only the cover has a page of its own.
  const html = `<!doctype html>
<html lang="${L}" dir="${L === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} ${year}</title>
<link href="https://fonts.googleapis.com/css2?family=Amiri:wght@400;700&family=Tajawal:wght@400;500;700&display=swap" rel="stylesheet">
<style>
  :root { --green:#1f4d3f; --gold:#b98a2f; --ink:#25302b; --paper:#fbf8f1; --muted:#6a746e; --line:#e4dccb; }
  * { box-sizing:border-box; }
  body { margin:0; background:#ece7da; color:var(--ink); font-family:"Amiri","Tajawal",Georgia,serif; font-size:18px; line-height:1.85; -webkit-text-size-adjust:100%; }
  .ui { font-family:"Tajawal",system-ui,sans-serif; }
  .wrap { max-width:720px; margin:0 auto; padding:12px 14px 32px; }
  .bar { position:sticky; top:0; z-index:2; display:flex; align-items:center; gap:10px; padding:10px 14px; background:rgba(236,231,218,.92); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); border-bottom:1px solid var(--line); }
  .bar .t { flex:1; min-width:0; font-size:15px; font-weight:700; color:var(--green); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .bar button { flex:none; background:var(--green); color:#fff; border:0; border-radius:999px; padding:8px 16px; font:500 14px/1.2 "Tajawal",system-ui,sans-serif; cursor:pointer; }
  .card { background:var(--paper); border-radius:18px; box-shadow:0 1px 3px rgba(0,0,0,.06),0 6px 20px rgba(60,45,10,.08); }
  .cover { position:relative; margin-top:6px; padding:34px 22px 28px; text-align:center; overflow:hidden; }
  .cover:before { content:""; position:absolute; inset:10px; border:1px solid var(--gold); border-radius:12px; outline:3px double var(--gold); outline-offset:-7px; pointer-events:none; opacity:.8; }
  .orn { color:var(--gold); font-size:15px; letter-spacing:10px; }
  .eyebrow { color:var(--gold); font-size:13px; letter-spacing:.12em; text-transform:uppercase; margin-top:10px; }
  .cover h1 { font-size:32px; line-height:1.3; margin:.25em 0 .1em; color:var(--green); font-weight:700; }
  .cover .y { font-size:44px; line-height:1.1; color:var(--gold); font-weight:700; margin:.1em 0 .35em; }
  .chips { display:flex; flex-wrap:wrap; justify-content:center; gap:6px; margin-top:8px; }
  .chip { display:inline-block; padding:4px 12px; border-radius:999px; background:#f1e7d0; color:#7a5a1c; font:500 13px/1.5 "Tajawal",system-ui,sans-serif; }
  .paper { margin-top:14px; padding:26px 22px 22px; }
  .intro { color:var(--muted); font-style:italic; text-align:center; font-size:16.5px; line-height:1.8; margin:0 0 .4em; }
  h2 { color:var(--green); font-size:23px; line-height:1.45; margin:0 0 .35em; text-align:center; }
  h3 { color:var(--gold); text-align:center; font:700 13px/1.4 "Tajawal",system-ui,sans-serif; letter-spacing:.1em; text-transform:uppercase; margin:1.4em 0 .6em; }
  p { margin:.55em 0; text-align:start; }
  .chapter p:first-of-type:first-letter { font-size:2.3em; color:var(--gold); float:inline-start; line-height:1; padding-inline-end:6px; }
  .cast { list-style:none; padding:0; margin:0; display:flex; flex-wrap:wrap; justify-content:center; gap:6px; }
  .cast li { padding:3px 12px; border-radius:999px; background:#fff; border:1px solid var(--line); font-size:15.5px; line-height:1.7; }
  .rel,.yrs { color:var(--muted); font-size:.85em; } .mercy { color:var(--muted); font-style:italic; text-align:center; font-size:15px; }
  .sep { text-align:center; color:var(--gold); letter-spacing:10px; font-size:14px; margin:1.3em 0 1.1em; }
  .scenes { display:grid; grid-template-columns:repeat(3,1fr); gap:6px; margin:.9em 0 .2em; }
  .scenes img { width:100%; aspect-ratio:1/1; object-fit:cover; border-radius:8px; background:var(--line); }
  .draft { color:var(--muted); font:13px/1.6 "Tajawal",system-ui,sans-serif; text-align:center; background:#f3eee2; border-radius:10px; padding:8px 12px; margin-top:1em; }
  .empty { text-align:center; color:var(--muted); font-size:16.5px; margin:.4em 0; }
  .end { text-align:center; margin-top:.4em; } .end p { text-align:center; color:var(--muted); font-style:italic; font-size:16.5px; }
  .foot { margin-top:.8em; color:var(--muted); font:12px/1.6 "Tajawal",system-ui,sans-serif; text-align:center; }
  @media (min-width:640px) { body { font-size:19px; } p { text-align:justify; } .paper { padding:44px 56px 36px; } .cover { padding:64px 40px 52px; } .cover h1 { font-size:42px; } .cover .y { font-size:58px; } h2 { font-size:27px; } }
  @page { size:A4; margin:16mm; }
  @media print { body { background:#fff; } .bar { display:none; } .wrap { max-width:none; padding:0; } .card { box-shadow:none; border-radius:0; }
    .cover { min-height:245mm; display:flex; flex-direction:column; justify-content:center; page-break-after:always; }
    .paper { margin:0; padding:0; } .chapter { break-inside:auto; } h2 { break-after:avoid; } .scenes img { break-inside:avoid; } }
</style></head><body>
<div class="bar ui"><div class="t">${esc(title)} · ${year}</div><button id="print-book">${esc(T.print)}</button></div>
<div class="wrap">
<section class="card cover"><div class="orn">✦ ✦ ✦</div>
  ${named ? '' : `<div class="eyebrow ui">${esc(T.title)}</div>`}<h1>${esc(named ? title : circle.name)}</h1><div class="y">${year}</div>
  ${stats ? `<div class="chips">${stats}</div>` : ''}
</section>
<section class="card paper">
  ${chapters.length === 0 ? `<p class="empty">${esc(T.empty)}</p>` : `<h2>${esc(T.foreword)}</h2><p class="intro">${esc(L === 'ar' ? `هذه حكاية عامٍ مضى من عمر العائلة، جمعناها من لحظاتها كما دوّنتها بأيديها. اقرؤوها على مهل، فكل سطرٍ فيها كان يوماً حقيقياً.` : `This is the story of a year in the life of the family, gathered from its moments as it recorded them itself. Read it slowly: every line was a real day.`)}</p>`}
  ${people.some(p => !p.death) ? `<h3>${esc(T.cast)}</h3><ul class="cast">${people.filter(p => !p.death).map(chip).join('')}</ul>` : ''}
  ${born.length ? `<h3>${esc(T.born)}</h3><ul class="cast">${born.map(chip).join('')}</ul>` : ''}
  ${lost.length ? `<h3>${esc(T.lost)}</h3><ul class="cast">${lost.map(chip).join('')}</ul><p class="mercy">${esc(T.mercy)}</p>` : ''}
  ${chapters.map(ch => `<div class="sep">✦ ✦ ✦</div><article class="chapter"><h2>${esc(ch.title)}</h2>${ch.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}
    ${strip(ch).length ? `<div class="scenes" aria-label="${esc(T.scenes)}">${strip(ch).map(src => `<img alt="" loading="lazy" src="${esc(src)}">`).join('')}</div>` : ''}
    ${ch.source === 'rules' ? `<p class="draft">${esc(T.draft)}</p>` : ''}</article>`).join('')}
  ${chapters.length ? `<div class="sep">✦</div><div class="end"><h2>${esc(T.epilogue)}</h2><p>${esc(L === 'ar' ? 'وتمضي الأيام، وتبقى الحكاية. وما لم يُكتب بعد ننتظره بقلوبٍ مفتوحة.' : 'The days go on, and the story stays. What is not yet written we await with open hearts.')}</p></div>` : ''}
  <div class="foot">${esc(T.made)} · ${esc(title)} · ${year}${anyDraft ? '' : ''}</div>
</section>
</div>
<script src="/book.js"></script>
</body></html>`;
  return c.html(html);
});

/** The chapters as the editor needs them: text, and who wrote it (rules, the model, or a person). Any member may read; only managers edit. */
app.get('/api/circles/:id/story', c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  const year = yearOf(c.req.query('year'));
  if (!year) return c.json({ error: 'invalid_year' }, 400);
  const lang: Lang = textLang(c.req.query('lang'));
  return c.json({ year, lang, model: modelConfigured(), chapters: readStory(a.circleId, year, lang).map(ch => ({ idx: ch.idx, title: ch.title, text: ch.paragraphs.join('\n\n'), source: ch.source })) });
});

/** Ask the literary writer (a language model, if the owner configured one and the family allowed the agent) to write this year's chapters. */
app.post('/api/circles/:id/story', async c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  if (!isManager(a.role)) return c.json({ error: 'forbidden' }, 403);
  if (await limited(`story:${a.circleId}`, 6, 86_400_000)) return c.json({ error: 'too_many_requests' }, 429);
  const b = await c.req.json().catch(() => ({}));
  const year = yearOf(b.year);
  if (!year) return c.json({ error: 'invalid_year' }, 400);
  const lang: Lang = textLang(b.lang);
  if (!modelConfigured()) return c.json({ written: 0, model: false });
  return c.json(await writeStory(a.circleId, year, lang, a.user.id, b.force === true));
});

/** A person rewrites a chapter by hand; from then on it is theirs and no model overwrites it. */
app.put('/api/circles/:id/story/:year/:idx', async c => {
  const a = circleAccess(c);
  if (!a) return c.json({ error: 'not_found' }, 404);
  if (!isManager(a.role)) return c.json({ error: 'forbidden' }, 403);
  const year = yearOf(c.req.param('year')), idx = Number(c.req.param('idx'));
  const b = await c.req.json().catch(() => ({}));
  const title = typeof b.title === 'string' ? b.title.trim() : '', text = typeof b.text === 'string' ? b.text.trim() : '';
  if (!year || !Number.isInteger(idx) || !title || !text) return c.json({ error: 'invalid_value' }, 400);
  if (!editChapter(a.circleId, year, textLang(b.lang), idx, title, text, a.user.id)) return c.json({ error: 'not_found' }, 404);
  return c.json({ ok: true });
});
