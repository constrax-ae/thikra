// "Export chat" (WhatsApp's, TAM-11), the phone's copy of web/src/exportChat.ts: the whole conversation as a plain text
// file, one line per message, made on the phone and handed to the share sheet (Files, Mail, WhatsApp…).
// Files are named, not included, so the text stays small and opens anywhere.
import { api, type Msg } from './api';
import { keptReader } from './e2ee';

export interface ExportWords {
  you: string; deleted: string; photo: string; video: string; voice: string; file: string;
  omitted: string; location: string; contact: string; poll: string;
}

const two = (n: number) => String(n).padStart(2, '0');
/** "21/12/2026, 14:05" in the phone's own time zone, the shape of WhatsApp's export. */
export const stamp = (d: Date) => `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
// The server's times are UTC without a zone ("2026-12-22 14:05:00").
const toDate = (s: string) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);

/** What one message says, as text. Null when it has nothing to show (a notice, one that expired or was view once, or one this phone cannot read). */
export function messageText(m: Msg, w: ExportWords): string | null {
  if (m.kind === 'system' || m.undecryptable || m.waiting) return null;
  // A disappearing message whose time came is gone, not "deleted"; a view-once photo or voice note is never kept anywhere.
  if (m.expired || m.viewOnce) return null;
  if (m.deleted) return w.deleted;
  const parts: string[] = [];
  for (const a of m.attachments ?? []) {
    const word = a.kind === 'image' ? w.photo : a.kind === 'video' ? w.video : w.file;
    parts.push(`<${a.name ? `${word}: ${a.name}` : word}, ${w.omitted}>`);
  }
  if (m.kind === 'voice') parts.push(`<${w.voice}, ${w.omitted}>`);
  const c = m.card as { type?: string; lat?: number; lng?: number; name?: string; phones?: string[] } | null | undefined;
  const place = c?.type === 'location' || c?.type === 'live', person = c?.type === 'contact';
  if (place) parts.push(`${w.location}: https://maps.google.com/?q=${c!.lat},${c!.lng}`);
  else if (person) parts.push(`${w.contact}: ${c!.name ?? ''}${c!.phones?.length ? ` (${c!.phones.join(', ')})` : ''}`);
  if (m.poll) parts.push(`${w.poll}: ${m.body}${m.poll.options.map(o => `\n- ${o.text} (${o.voters.length})`).join('')}`);
  else if (m.body && !place && !person) parts.push(m.body);
  if (m.kind === 'voice' && m.transcript) parts.push(`"${m.transcript}"`);
  return parts.length ? parts.join('\n') : null;
}

/** The file's text: oldest first, "date, time - name: words". */
export function chatText(messages: Msg[], meId: number, w: ExportWords): string {
  const lines: string[] = [];
  for (const m of messages) {
    const text = messageText(m, w);
    if (text === null) continue;
    lines.push(`${stamp(toDate(m.createdAt))} - ${m.userId === meId ? w.you : (m.author ?? '?')}: ${text}`);
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

const PAGE = 200;            // the server's largest page
const MAX_PAGES = 250;       // 50,000 messages: enough for any family chat, and a stop if something loops

/** Every message the server will show this person in the chat, oldest first, fetched backwards a page at a time. */
export async function fetchAll(get: (path: string) => Promise<Msg[]>, circleId: number): Promise<Msg[]> {
  const pages: Msg[][] = [];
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

/**
 * Export one chat: fetch it all, read old encrypted messages from what this phone kept (the ones it cannot read are
 * left out), write the .txt into the cache and open the share sheet. False when there was nothing to export.
 */
export async function exportChat(circleId: number, name: string, meId: number, w: ExportWords): Promise<boolean> {
  const rows = await fetchAll(p => api<Msg[]>(p), circleId);
  type Row = Msg & { encKind?: string };
  let read: Msg[] = rows;
  if ((rows as Row[]).some(r => r.encKind)) {
    const kept = keptReader();
    read = kept ? (await kept.decryptRows(circleId, rows as never, { offline: true })) as unknown as Msg[]
      : (rows as Row[]).filter(r => !r.encKind);
  }
  const text = chatText(read, meId, w);
  if (!text) return false;
  const { File, Directory, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const dir = new Directory(Paths.cache, 'export');
  if (!dir.exists) dir.create({ intermediates: true });
  const file = new File(dir, `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'chat'}.txt`);
  if (file.exists) file.delete();
  file.create();
  file.write('\uFEFF' + text);   // the mark tells Notepad and Excel it is UTF-8 (Arabic reads right)
  await Sharing.shareAsync(file.uri, { mimeType: 'text/plain', UTI: 'public.plain-text', dialogTitle: name });
  return true;
}
