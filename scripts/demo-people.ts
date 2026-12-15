// Eight invented people with profile photos, each in a one-to-one chat with the demo account, so a demo shows a full chat list.
//
//   THIKRA_DB=… THIKRA_BLOBS=… tsx scripts/demo-people.ts add      [owner phone, default +966500000003 = "Demo"]
//   THIKRA_DB=… THIKRA_BLOBS=… tsx scripts/demo-people.ts remove
//
// Their numbers are in Ofcom's range kept for films and TV (+44 7700 900xxx), so no real person can ever own one, sign in as one,
// or find a stranger's history waiting. Nobody can sign in to these accounts at all: they are not demo numbers, and no code is ever sent.
// The chats are plain (not end-to-end encrypted): a server cannot write a message the way a device encrypts it.
// "add" refuses to run twice; "remove" takes away exactly what "add" made (the people, their chats, messages and photos).
import { readFileSync } from 'node:fs';
import { all, one, run } from '../server/db.ts';
import { blobs } from '../server/storage.ts';
import { directChat } from '../server/lib/circles.ts';
import { insertMessage } from '../server/lib/helpers.ts';
import { dropBlobIfUnused } from '../server/lib/deletes.ts';

const PREFIX = '+447700900';
// [file, name, about, number suffix, the chat: [who, text, minutes ago] with 1 = them, 0 = the demo account, unread from them at the end]
type Line = [0 | 1, string, number];
const PEOPLE: Array<{ file: string; name: string; about: string; n: string; lines: Line[]; unread?: number; seenMinutes: number }> = [
  { file: 'mia', name: 'Mia Chen', about: 'Coffee first, then everything else', n: '101', seenMinutes: 2, unread: 2, lines: [
    [1, 'Are we still on for Saturday brunch?', 190], [0, 'Yes! 11 at the usual place?', 185], [1, 'Perfect', 184],
    [1, 'I found the photos from Mum\'s birthday, sending them tonight', 14], [1, 'You look so happy in all of them 😄', 13]] },
  { file: 'daniel', name: 'Daniel Brooks', about: 'Out on the bike most weekends', n: '102', seenMinutes: 45, lines: [
    [1, 'Did you get home okay last night?', 300], [0, 'Yes, thanks for the lift!', 290], [1, 'Anytime. Same time next week?', 288], [0, 'Count me in 👍', 60]] },
  { file: 'emily', name: 'Emily Carter', about: 'Busy, text me', n: '103', seenMinutes: 1, unread: 1, lines: [
    [0, 'Happy birthday Em! 🎉', 1500], [1, 'Thank you so much!! Miss you', 1440], [0, 'Let\'s celebrate properly when you\'re back', 1430],
    [1, 'Landing at 6, dinner on Friday?', 6]] },
  { file: 'ryan', name: 'Ryan Walsh', about: 'Available', n: '104', seenMinutes: 180, lines: [
    [1, 'Can you send me the recipe for that lentil soup?', 2900], [0, 'Of course, my grandmother\'s one. Writing it out for you now', 2890],
    [0, 'Red lentils, one onion, cumin, lemon at the end. That\'s the secret', 2880], [1, 'Made it tonight. The kids finished the pot!', 1700]] },
  { file: 'grace', name: 'Grace Lee', about: 'Family is everything', n: '105', seenMinutes: 30, lines: [
    [1, 'Grandpa asked about you today', 700], [1, 'He wants to see the new baby pictures', 699], [0, 'Sending them now, he\'ll love the one with the hat', 680],
    [1, 'He has been showing everyone 😂', 640]] },
  { file: 'lucas', name: 'Lucas Martin', about: 'At work', n: '106', seenMinutes: 600, lines: [
    [0, 'Thanks for helping with the move yesterday', 4300], [1, 'No problem, your new place looks great', 4290], [1, 'Housewarming soon?', 4289], [0, 'Next month, I\'ll send the date', 4200]] },
  { file: 'hannah', name: 'Hannah Kim', about: 'Learning to bake, slowly', n: '107', seenMinutes: 5, unread: 3, lines: [
    [0, 'How did the sourdough turn out?', 400], [1, 'Better than last time!', 380],
    [1, 'Bringing some to the family lunch on Sunday', 20], [1, 'Should I bring anything else?', 19], [1, 'Maybe a salad?', 18]] },
  { file: 'omar', name: 'Omar Haddad', about: 'In the end, only family remains', n: '108', seenMinutes: 90, lines: [
    [1, 'Ramadan plans this year? Mum is asking who is coming for iftar', 8600], [0, 'We\'ll be there the first Friday, all four of us', 8590],
    [1, 'She is already planning the menu 😄', 8580], [0, 'Tell her I\'m bringing the dates from Madinah', 8500]] },
];

const sqlTime = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString().slice(0, 19).replace('T', ' ');
const ours = () => all(`SELECT id, avatar_hash FROM users WHERE phone LIKE '${PREFIX}%'`);

const cmd = process.argv[2];
if (cmd === 'add') {
  const ownerPhone = process.argv[3] ?? '+966500000003';
  const owner = one('SELECT id, name FROM users WHERE phone = ?', ownerPhone);
  if (!owner) { console.error(`no account with ${ownerPhone}`); process.exit(1); }
  if (ours().length) { console.error(`the demo people are already here (${ours().length}); run "remove" first to make them again`); process.exit(1); }
  for (const p of PEOPLE) {
    const buf = readFileSync(new URL(`./demo-people/${p.file}.jpg`, import.meta.url));
    const { hash, size } = await blobs.put(buf);
    run('INSERT OR IGNORE INTO blobs (hash, size) VALUES (?, ?)', hash, size);
    const uid = Number(run(`INSERT INTO users (phone, name, lang, about, avatar_hash, avatar_at, last_seen_at, region, created_at)
      VALUES (?, ?, 'en', ?, ?, datetime('now'), ?, (SELECT region FROM users WHERE id = ?), ?)`,
      PREFIX + p.n, p.name, p.about, hash, sqlTime(p.seenMinutes), owner.id, sqlTime(p.lines[0][2] + 60)).lastInsertRowid);
    const { id: chat } = directChat(owner.id, uid);
    run('UPDATE circle_members SET request = 0 WHERE circle_id = ?', chat);   // they know each other: no "message request"
    run('UPDATE circles SET created_at = ? WHERE id = ?', sqlTime(p.lines[0][2] + 1), chat);
    let last = 0;
    for (const [who, body, ago] of p.lines) {
      const m = insertMessage({ circleId: chat, userId: who ? uid : owner.id, kind: 'text', body });
      run('UPDATE messages SET created_at = ? WHERE id = ?', sqlTime(ago), m.id);
      last = m.seq;
    }
    // They have read everything (the demo account's own messages show blue ticks); the demo account has the last few unread.
    run('UPDATE circle_members SET read_seq = ?, delivered_seq = ? WHERE circle_id = ? AND user_id = ?', last, last, chat, uid);
    run('UPDATE circle_members SET read_seq = ?, delivered_seq = ? WHERE circle_id = ? AND user_id = ?', last - (p.unread ?? 0), last, chat, owner.id);
    console.log(`added ${p.name} (${PREFIX}${p.n}) in chat ${chat}, ${p.lines.length} messages${p.unread ? `, ${p.unread} unread` : ''}`);
  }
} else if (cmd === 'remove') {
  const people = ours();
  for (const u of people) {
    for (const c of all("SELECT c.id FROM circles c JOIN circle_members m ON m.circle_id = c.id WHERE m.user_id = ? AND c.kind = 'direct'", u.id)) {
      run('DELETE FROM messages WHERE circle_id = ?', c.id);
      run('DELETE FROM circle_members WHERE circle_id = ?', c.id);
      run('DELETE FROM circles WHERE id = ?', c.id);
    }
    run('DELETE FROM circle_members WHERE user_id = ?', u.id);
    run('DELETE FROM users WHERE id = ?', u.id);
    if (u.avatar_hash) await dropBlobIfUnused(u.avatar_hash);
  }
  console.log(`removed ${people.length} demo people and their chats`);
} else {
  console.error('usage: tsx scripts/demo-people.ts add [owner phone] | remove');
  process.exit(2);
}
