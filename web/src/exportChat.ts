// "Export chat" (WhatsApp's): the whole conversation as a plain text file, one line per message, made in the browser.
// Files are named, not included: the text stays small and opens anywhere. (Settings › Export my data has everything, files too.)

import type { Message } from '../../core/chat-types.ts';
import { toDate } from './api';

export interface ExportWords {
  you: string; deleted: string; photo: string; video: string; voice: string; file: string;
  omitted: string; location: string; contact: string; poll: string;
}

const two = (n: number) => String(n).padStart(2, '0');
/** "21/12/2026, 14:05" in the reader's own time zone, the shape of WhatsApp's export. */
export const stamp = (d: Date) => `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;

/** What one message says, as text. Null when it has nothing to show (a notice, or one this device cannot read). */
export function messageText(m: Message, w: ExportWords): string | null {
  if (m.kind === 'system' || m.undecryptable || m.waiting) return null;
  // A disappeared message is gone, and a view-once photo or voice note is never written out (as WhatsApp's export).
  if (m.expired || (m.expiresAt && Date.parse(m.expiresAt.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(m.expiresAt) ? '' : 'Z')) <= Date.now()) || m.viewOnce) return null;
  if (m.deleted) return w.deleted;
  const parts: string[] = [];
  for (const a of m.attachments ?? []) {
    const word = a.kind === 'image' ? w.photo : a.kind === 'video' ? w.video : w.file;
    parts.push(`<${a.name ? `${word}: ${a.name}` : word}, ${w.omitted}>`);
  }
  if (m.kind === 'voice') parts.push(`<${w.voice}, ${w.omitted}>`);
  const c = m.card;
  if (c?.type === 'location' || c?.type === 'live') parts.push(`${w.location}: https://maps.google.com/?q=${c.lat},${c.lng}`);
  else if (c?.type === 'contact') parts.push(`${w.contact}: ${c.name}${c.phones.length ? ` (${c.phones.join(', ')})` : ''}`);
  if (m.poll) parts.push(`${w.poll}: ${m.body}${m.poll.options.map(o => `\n- ${o.text} (${o.voters.length})`).join('')}`);
  else if (m.body && c?.type !== 'location' && c?.type !== 'live' && c?.type !== 'contact') parts.push(m.body);
  if (m.kind === 'voice' && m.transcript) parts.push(`"${m.transcript}"`);
  return parts.length ? parts.join('\n') : null;
}

/** The file's text: oldest first, "date, time - name: words". */
export function chatText(messages: Message[], meId: number, w: ExportWords): string {
  const lines: string[] = [];
  for (const m of messages) {
    const text = messageText(m, w);
    if (text === null) continue;
    const who = m.userId === meId ? w.you : (m.author ?? '?');
    lines.push(`${stamp(toDate(m.createdAt))} - ${who}: ${text}`);
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

const PAGE = 200;            // the server's largest page
const MAX_PAGES = 250;       // 50,000 messages: enough for any family chat, and a stop if something loops

/** Every message the server will show this person in the chat, oldest first, fetched backwards a page at a time. */
export async function fetchAll(get: (path: string) => Promise<Message[]>, circleId: number): Promise<Message[]> {
  const pages: Message[][] = [];
  let before = 2 ** 31 - 1;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await get(`/circles/${circleId}/messages?before_seq=${before}&limit=${PAGE}`);
    if (!page.length) break;
    pages.unshift(page);
    const first = page[0].seq;
    if (page.length < PAGE || first === undefined || first >= before) break;
    before = first;
  }
  return pages.flat();
}

/** Hands the text to the browser as a .txt download. */
export function saveText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'chat'}.txt`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
