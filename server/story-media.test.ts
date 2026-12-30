// A memory documented from a photo with no words has a marker title ("media:image"); the family book says it in words.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(tmpdir(), 'thikra-story-media-'));
process.env.THIKRA_DB = join(dir, 't.db'); process.env.THIKRA_BLOBS = join(dir, 'blobs');
const { narrateByRules } = await import('./lib/story.ts');

test('the book never prints a media: marker', () => {
  const f = { idx: 1, from: '2026-05-01', to: '2026-05-01', events: [{ id: 1, title: 'media:image', summary: 'media:image', category: null, kind: 'event', date: '2026-05-01', tone: 'plain', photos: [] }] } as any;
  for (const lang of ['en', 'ar'] as const) {
    const text = narrateByRules(f, lang).paragraphs.join(' ');
    assert.ok(!text.includes('media:'), text);
    assert.ok(text.includes(lang === 'ar' ? 'صورة' : 'a photo'), text);
  }
});
