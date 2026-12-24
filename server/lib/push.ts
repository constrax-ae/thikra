import { all, one, type Row } from '../db.ts';
import { isVisible } from '../live.ts';
import { pushToUser } from '../push.ts';
import { cardWord, clock, moreWords, words as wordsFor, type CardWord } from './texts.ts';
import { actToken, avatarPath } from './pushActions.ts';
import { cardTypeOf } from './cards.ts';
import { plainText } from '../../core/format.ts';
/**
 * Tell the circle's other members about a new message on their other devices. Skipped for: the sender, a muted chat,
 * a chat they set to stay quiet (chat_prefs.notify: 'mentions' or 'none'), and anyone who has the app on screen right
 * now. With "show previews" off the notification says only that something arrived.
 */
/**
 * Everything this person has not read, across every chat they are really in: the number for the app icon
 * (plan §24). Counted the same way the chat list counts it, so the icon and the list never disagree — a message
 * request, a group invitation nobody answered, a cleared history and a chat they left behind all stay out.
 */
export function unreadTotal(userId: number): number {
  return Number(one(
    `SELECT COALESCE(SUM(n), 0) AS total FROM (
       SELECT (SELECT COUNT(*) FROM messages m
                WHERE m.circle_id = c.id AND m.seq > cm.read_seq AND m.kind != 'system' AND m.deleted_at IS NULL
                  AND COALESCE(m.enc_kind, '') NOT IN ('edit', 'ctl')
                  AND m.seq > MAX(COALESCE(p.clear_through, 0), CASE WHEN c.history_policy = 'since_join' THEN COALESCE(cm.joined_seq, 0) ELSE 0 END)
                  AND (m.user_id IS NULL OR m.user_id != cm.user_id)) AS n
         FROM circles c
         JOIN circle_members cm ON cm.circle_id = c.id AND cm.user_id = ? AND cm.request = 0
         LEFT JOIN chat_prefs p ON p.circle_id = c.id AND p.user_id = cm.user_id
        WHERE c.deleted_at IS NULL)`, userId)!.total);
}

export function notifyMembers(circleId: number, row: Row) {
  if (row.kind === 'system' || row.encKind === 'edit' || row.encKind === 'ctl') return;   // a control message wakes nobody
  const circle = one('SELECT name, kind, encrypted FROM circles WHERE id = ?', circleId);
  if (!circle) return;
  const att = one("SELECT kind FROM media WHERE message_id = ? AND kind IN ('image','video','file') ORDER BY id LIMIT 1", row.id)?.kind as string | undefined;
  const cardType = cardTypeOf(row.id);
  const card = cardType && cardType !== 'link' ? cardType as CardWord : null;
  const recipients = all(
    `SELECT DISTINCT cm.user_id AS id, u.lang, (u.push_preview = 1 AND COALESCE(p.locked, 0) = 0) AS preview
       FROM circle_members cm JOIN users u ON u.id = cm.user_id JOIN push_subscriptions ps ON ps.user_id = cm.user_id
       LEFT JOIN chat_prefs p ON p.user_id = cm.user_id AND p.circle_id = cm.circle_id
      WHERE cm.circle_id = ? AND cm.user_id != ? AND cm.request = 0   -- a message request waits quietly until it is accepted
        AND COALESCE(p.notify, 'all') != 'none'                        -- this chat never interrupts this person, not even for a mention
        AND (COALESCE(p.notify, 'all') = 'all'
             OR EXISTS (SELECT 1 FROM message_mentions mm WHERE mm.message_id = ? AND mm.user_id = cm.user_id))   -- 'mentions': only when their name is written
        AND (NOT (COALESCE(p.muted, 0) = 1 AND (p.muted_until IS NULL OR p.muted_until > datetime('now')))
             OR EXISTS (SELECT 1 FROM message_mentions mm WHERE mm.message_id = ? AND mm.user_id = cm.user_id))   -- a mention is heard even in a muted chat
        -- someone you blocked never wakes your phone, not even from a group you share
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = cm.user_id AND b.blocked_id = ?)`,
    circleId, row.userId ?? 0, row.id, row.id, row.userId ?? 0);
  const kind: MsgKind = row.kind === 'voice' ? 'voice' : card === 'gif' || card === 'sticker' || card === 'contact' || card === 'location' ? card
    : one('SELECT 1 FROM polls WHERE message_id = ?', row.id) ? 'poll' : att === 'image' ? 'photo' : att === 'video' ? 'video' : att ? 'document' : 'text';
  for (const r of recipients) {
    if (isVisible(r.id)) continue;
    const words = wordsFor(r.lang);
    if (circle.encrypted) {
      // The server cannot read it: no text, no sender, no kind of file. An open page of the app decrypts the message with this `seq` and writes who sent it and what,
      // as WhatsApp Web does. Not when this person turned previews off or locked the chat, nor for a view-once or disappearing message: then `enc` is left out and the line stays generic.
      const quiet = !r.preview || row.viewOnce || row.expiresAt;
      pushToUser(r.id, { title: 'Tamtim', body: words.msg, circle: circleId, tag: `circle-${circleId}`, ...(quiet ? {} : { enc: 1, seq: row.seq }), badge: unreadTotal(r.id as number) }).catch(e => console.error('[push]', e));
      continue;
    }
    // A view-once or disappearing message never puts its content in a notification: the text would outlive the message on the device.
    // Nor does a locked chat or "show previews" off: then only "New message", with no name and no photo (WhatsApp's rule).
    const hidden = !r.preview || row.viewOnce || row.expiresAt;
    const what = preview(r.lang, row, kind);
    const group = circle.kind !== 'direct';
    const body = hidden ? words.msg : group ? `${row.author ?? ''}: ${what}` : what;
    const title = hidden ? 'Tamtim' : group ? circle.name : (row.author ?? 'Tamtim');
    const badge = unreadTotal(r.id as number);
    pushToUser(r.id, {
      title, body, circle: circleId, tag: `circle-${circleId}`, badge,
      // For the phone to draw it as WhatsApp does (sender photo, grouped by chat, Reply / Mark as read). Old builds read only the fields above.
      category: 'message', messageId: row.id, unread: badge, act: actToken(r.id as number, circleId, Number(row.seq)),
      ...(hidden ? { kind: 'hidden' } : {
        chatName: circle.name, isGroup: group, senderId: row.userId ?? 0, senderName: row.author ?? '', kind, preview: what,
        ...(row.userId && hasPhoto(row.userId) ? { avatar: avatarPath(r.id as number, row.userId) } : {}),
      }),
    }).catch(e => console.error('[push]', e));
  }
}

export type MsgKind = 'text' | 'photo' | 'video' | 'voice' | 'document' | 'gif' | 'sticker' | 'contact' | 'location' | 'poll';
const hasPhoto = (userId: number) => !!one('SELECT 1 FROM users WHERE id = ? AND avatar_hash IS NOT NULL', userId);
/**
 * The line WhatsApp shows for a message, in the reader's language: the words for text, "📷 Photo" (or "📷 caption"),
 * "🎤 Voice message (0:12)", "📄 name.pdf", "📊 POLL: question", "📍 Location", "👤 Contact", "GIF", "💟 Sticker".
 */
export function preview(lang: unknown, row: Row, kind: MsgKind): string {
  const w = wordsFor(lang), more = moreWords(lang);
  const text = plainText(String(row.body || '')).replace(/\s+/g, ' ').trim().slice(0, 140);   // *bold* reads as bold's words, without the stars
  switch (kind) {
    case 'text': return text;
    case 'photo': return text ? `📷 ${text}` : w.photo;
    case 'video': return text ? `🎥 ${text}` : w.video;
    case 'voice': {
      const ms = one("SELECT duration_ms FROM media WHERE message_id = ? AND kind = 'audio' ORDER BY id LIMIT 1", row.id)?.duration_ms as number | null | undefined;
      return ms ? `${w.voice} (${clock(ms)})` : w.voice;
    }
    case 'document': {
      const name = one("SELECT name FROM media WHERE message_id = ? AND kind = 'file' ORDER BY id LIMIT 1", row.id)?.name as string | null | undefined;
      return name ? `📄 ${name}` : w.file;
    }
    case 'poll': return `${more.poll} ${text}`.trim();
    case 'sticker': return more.sticker;
    default: return cardWord(lang, kind);
  }
}
