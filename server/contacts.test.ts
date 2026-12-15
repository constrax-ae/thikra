process.env.THIKRA_DEV = '1';   // these tests sign in with the on-screen code, which only exists in explicit development mode
// The contact list and WhatsApp's "Add members": which of my numbers are here, and what happens to each person I pick.

process.env.THIKRA_DB = ':memory:';
process.env.THIKRA_NO_LISTEN = '1';
process.env.THIKRA_BACKUP = '0';
process.env.THIKRA_E2EE = '1';   // one test adds someone to an encrypted group

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.THIKRA_BLOBS = mkdtempSync(join(tmpdir(), 'thikra-blobs-'));

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

const { app, startServer } = await import('./index.ts');
const { run } = await import('./db.ts');
const server = startServer(0);
await new Promise(r => server.once('listening', r));
const port = (server.address() as { port: number }).port;
const opened: WebSocket[] = [];
after(() => { for (const w of opened) w.terminate(); server.close(); server.closeAllConnections?.(); });

const call = async (cookie: string, path: string, method = 'GET', body?: unknown) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) as any };
};
let n = 0;
async function person(name: string) {
  const phone = `+96658${String(Date.now() % 100000).padStart(5, '0')}${String(n++).padStart(2, '0')}`;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { devCode } = await (await post('/api/auth/request', { phone })).json() as any;
  const res = await post('/api/auth/verify', { phone, code: devCode, name });
  const cookie = res.headers.get('set-cookie')!.split(';')[0];
  return { cookie, name, phone, id: (await call(cookie, '/api/me')).json.id as number };
}
type P = Awaited<ReturnType<typeof person>>;
/** A group with an owner, and the people named after them put in by the invite link (so they all know each other). */
async function group(kind: 'group' | 'circle' = 'group', encrypted = false) {
  const owner = await person('ناصر');
  const id = (await call(owner.cookie, '/api/circles', 'POST', { name: 'الشلة', kind, encrypted })).json.id as number;
  const code = (await call(owner.cookie, `/api/circles/${id}`)).json.inviteCode as string;
  return { owner, id, code };
}
const names = (c: string, id: number) => call(c, `/api/circles/${id}`).then(r => (r.json.members as any[]).map(m => m.name).sort());
const notices = async (c: string, id: number) => {
  const { json } = await call(c, `/api/circles/${id}/messages?after_seq=0`);
  return ((json.messages ?? json) as any[]).filter(m => m.kind === 'system').map(m => String(m.body));
};
async function socket(p: P) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: p.cookie } });
  opened.push(ws);
  const frames: any[] = [];
  ws.on('message', d => frames.push(JSON.parse(String(d))));
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  return { frames, wait: async (ms = 400) => { await new Promise(r => setTimeout(r, ms)); return frames; } };
}

// ---- the lookup ---------------------------------------------------------------------------------

test('a lookup says which of my numbers are here, and names them', async () => {
  const me = await person('عمر'), friend = await person('عائشة');
  const { status, json } = await call(me.cookie, '/api/contacts/lookup', 'POST', { phones: [friend.phone, '+966500000000', 'not a number'] });
  assert.equal(status, 200);
  // The unparseable entry is dropped; the other two come back in the order asked, with the spelling the client sent.
  assert.equal(json.contacts.length, 2);
  assert.deepEqual(json.contacts[0], { phone: friend.phone, e164: friend.phone, onTamtim: true, id: friend.id, name: 'عائشة', avatarAt: null });
  assert.deepEqual(json.contacts[1], { phone: '+966500000000', e164: '+966500000000', onTamtim: false });
});

test('a lookup accepts the local spelling of a number and answers in it', async () => {
  const me = await person('عمر'), friend = await person('عائشة');
  const local = friend.phone.replace('+966', '00966');
  const { json } = await call(me.cookie, '/api/contacts/lookup', 'POST', { phones: [` ${local} `] });
  assert.equal(json.contacts[0].onTamtim, true);
  assert.equal(json.contacts[0].phone, ` ${local} `, 'the answer carries the row the client asked about');
  assert.equal(json.contacts[0].e164, friend.phone);
});

test('a lookup never confirms the number of someone who blocked me, and leaves my own out', async () => {
  const me = await person('عمر'), hostile = await person('سعيد');
  // They have to share something before either can block the other, so: a message request, refused with a block.
  const chat = (await call(me.cookie, '/api/direct', 'POST', { phone: hostile.phone })).json.id as number;
  await call(hostile.cookie, `/api/requests/${chat}/decline`, 'POST', { block: true });
  const { json } = await call(me.cookie, '/api/contacts/lookup', 'POST', { phones: [hostile.phone, me.phone] });
  assert.equal(json.contacts.length, 1, 'my own number is not one of my contacts');
  assert.equal(json.contacts[0].onTamtim, false, 'a block does not become a way of confirming a number');
});

test('a lookup refuses a body that is not a list of numbers, and too long a list', async () => {
  const me = await person('عمر');
  assert.equal((await call(me.cookie, '/api/contacts/lookup', 'POST', {})).status, 400);
  assert.equal((await call(me.cookie, '/api/contacts/lookup', 'POST', { phones: Array(501).fill('+966500000000') })).status, 413);
});

// ---- adding members -----------------------------------------------------------------------------

test('someone I already share a group with is added straight away, and the chat says who added them', async () => {
  const { owner, id, code } = await group();
  const friend = await person('عائشة');
  await call(friend.cookie, '/api/circles/join', 'POST', { code });   // now they share this group
  const other = (await group()).owner;                               // a second group, to add the friend into
  const second = (await call(other.cookie, '/api/circles', 'POST', { name: 'العمل', kind: 'group' })).json.id as number;
  await call(other.cookie, '/api/circles/join', 'POST', { code });    // other and friend now share the first group too

  const { status, json } = await call(other.cookie, `/api/circles/${second}/members`, 'POST', { phones: [friend.phone] });
  assert.equal(status, 200);
  assert.deepEqual(json.added, [{ id: friend.id, name: 'عائشة' }]);
  assert.deepEqual([json.invited, json.notOnTamtim, json.already], [[], [], []]);
  assert.deepEqual(await names(other.cookie, second), ['عائشة', 'ناصر'].sort());
  assert.match((await notices(other.cookie, second)).join(' '), /"k":"added".*"name":"ناصر".*"who":"عائشة"/);
  // The person themselves sees an ordinary chat, not a request.
  const mine = (await call(friend.cookie, '/api/circles')).json.find((c: any) => c.id === second);
  assert.equal(mine.request, false);
  assert.equal(id > 0, true);
  assert.equal(owner.id > 0, true);
});

test('a stranger is invited, not pulled in: they answer first, and only then join', async () => {
  const { owner, id } = await group();
  const stranger = await person('خالد');
  const { json } = await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] });
  assert.deepEqual(json.invited, [{ id: stranger.id, name: 'خالد' }]);
  assert.deepEqual(json.added, []);
  // Nobody in the group sees them yet, and the chat says nothing.
  assert.deepEqual(await names(owner.cookie, id), ['ناصر']);
  assert.equal((await notices(owner.cookie, id)).some(b => b.includes('"k":"added"')), false);
  // They see it waiting, with the name of whoever invited them.
  const mine = (await call(stranger.cookie, '/api/circles')).json.find((c: any) => c.id === id);
  assert.equal(mine.request, true);
  const detail = (await call(stranger.cookie, `/api/circles/${id}`)).json;
  assert.deepEqual([detail.request, detail.requestFrom], [true, 'ناصر']);
  // Accepting is the moment they join, and an owner with the chat open hears it then (its header and member list follow).
  const ownerLive = await socket(owner);
  await ownerLive.wait(200); ownerLive.frames.length = 0;
  assert.equal((await call(stranger.cookie, `/api/requests/${id}/accept`, 'POST', {})).status, 200);
  assert.deepEqual(await names(owner.cookie, id), ['خالد', 'ناصر'].sort());
  const heard = await ownerLive.wait();
  assert.ok(heard.some(f => f.t === 'circle' && f.circle === id), `the owner is told the group changed; heard ${JSON.stringify(heard.map(f => f.t))}`);
  assert.match((await notices(owner.cookie, id)).join(' '), /"k":"joined".*"name":"خالد"/);
});

test('an invitation refused leaves the group altogether, and the link still works afterwards', async () => {
  const { owner, id, code } = await group();
  const stranger = await person('خالد');
  await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] });
  assert.equal((await call(stranger.cookie, `/api/requests/${id}/decline`, 'POST', {})).status, 200);
  assert.equal((await call(stranger.cookie, '/api/circles')).json.some((c: any) => c.id === id), false);
  assert.equal((await call(stranger.cookie, `/api/circles/${id}`)).status, 404, 'no row is left behind');
  assert.deepEqual(await names(owner.cookie, id), ['ناصر']);
  // They can still walk in by the link later, and the inviter may ask once more.
  assert.equal((await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] })).json.invited.length, 1);
  await call(stranger.cookie, `/api/requests/${id}/decline`, 'POST', {});
  assert.equal((await call(stranger.cookie, '/api/circles/join', 'POST', { code })).json.id, id);
});

test('blocking the inviter stops the invitations', async () => {
  const { owner, id } = await group();
  const stranger = await person('خالد');
  const chat = (await call(owner.cookie, '/api/direct', 'POST', { phone: stranger.phone })).json.id as number;
  await call(stranger.cookie, `/api/requests/${chat}/decline`, 'POST', { block: true });
  const { json } = await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] });
  // Indistinguishable from a number with no account: a block tells the blocked person nothing.
  assert.deepEqual([json.invited, json.added, json.notOnTamtim], [[], [], [stranger.phone]]);
  assert.deepEqual(await names(owner.cookie, id), ['ناصر']);
});

test('a number with no account comes back for an invite link, and a member twice over is left alone', async () => {
  const { owner, id } = await group();
  const first = await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: ['+966500000001', owner.phone] });
  assert.deepEqual(first.json.notOnTamtim, ['+966500000001'], 'my own number is left out, not offered an invite');
  assert.deepEqual([first.json.added, first.json.invited], [[], []]);
  const stranger = await person('خالد');
  await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] });
  const again = await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] });
  assert.deepEqual(again.json.already, [{ id: stranger.id, name: 'خالد' }], 'asking twice does not ask them twice');
  assert.deepEqual(again.json.invited, []);
});

test('who may add: the group\'s own invite policy, nobody else', async () => {
  const { owner, id, code } = await group();
  const member = await person('خالد'), stranger = await person('ليلى'), outsider = await person('فهد');
  await call(member.cookie, '/api/circles/join', 'POST', { code });
  // Admins only (the default).
  assert.equal((await call(member.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] })).status, 403);
  assert.equal((await call(outsider.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] })).status, 404);
  // Opened to every member.
  await call(owner.cookie, `/api/circles/${id}`, 'PATCH', { invitePolicy: 'members' });
  assert.equal((await call(member.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] })).json.invited.length, 1);
  // A one-to-one chat has no members to add.
  const direct = (await call(owner.cookie, '/api/direct', 'POST', { phone: member.phone })).json.id as number;
  assert.equal((await call(owner.cookie, `/api/circles/${direct}/members`, 'POST', { phones: [stranger.phone] })).status, 403);
  assert.equal((await call(owner.cookie, `/api/circles/${id}/members`, 'POST', {})).status, 400);
});

test('an id is only good for someone I already know', async () => {
  const { owner, id, code } = await group();
  const known = await person('خالد'), unknown = await person('ليلى');
  await call(known.cookie, '/api/circles/join', 'POST', { code });
  const second = (await call(owner.cookie, '/api/circles', 'POST', { name: 'العمل', kind: 'group' })).json.id as number;
  const { json } = await call(owner.cookie, `/api/circles/${second}/members`, 'POST', { userIds: [known.id, unknown.id] });
  assert.deepEqual(json.added, [{ id: known.id, name: 'خالد' }]);
  assert.deepEqual(json.refused, [String(unknown.id)], 'an id alone cannot be walked through to reach strangers');
  assert.equal(id > 0, true);
});

test('an encrypted group adds the new member to its encryption by itself', async () => {
  const { owner, id, code } = await group('group', true);
  assert.equal((await call(owner.cookie, `/api/circles/${id}`)).json.encrypted, true);
  const friend = await person('عائشة');
  await call(friend.cookie, '/api/circles/join', 'POST', { code });
  const second = (await call(owner.cookie, '/api/circles', 'POST', { name: 'سرّي', kind: 'group', encrypted: true })).json.id as number;
  const ear = await socket(owner);
  await call(owner.cookie, `/api/circles/${second}/members`, 'POST', { phones: [friend.phone] });
  const frames = await ear.wait();
  // The engine's own signal: a device of the group must commit an add, which is what reconcile() reacts to.
  assert.ok(frames.some(f => f.t === 'e2ee' && f.circle === second && f.kind === 'add' && f.user === friend.id), JSON.stringify(frames));
});

test('an invitation nobody has answered is not a shared chat, so it buys no second invitation', async () => {
  const { owner, id } = await group();
  const second = (await call(owner.cookie, '/api/circles', 'POST', { name: 'العمل', kind: 'group' })).json.id as number;
  const stranger = await person('خالد');
  assert.equal((await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] })).json.invited.length, 1);
  // Still waiting in the first group, so the second group has to ask as well — it may not simply take them in.
  const next = await call(owner.cookie, `/api/circles/${second}/members`, 'POST', { phones: [stranger.phone] });
  assert.deepEqual([next.json.added, next.json.invited.length], [[], 1]);
  // Nor does a waiting invitation put either of them in the other's list of people to message,
  assert.equal((await call(owner.cookie, '/api/people')).json.some((x: any) => x.id === stranger.id), false);
  assert.equal((await call(stranger.cookie, '/api/people')).json.some((x: any) => x.id === owner.id), false);
  // nor does it make a one-to-one chat from them an ordinary chat rather than a message request.
  const direct = (await call(stranger.cookie, '/api/direct', 'POST', { phone: owner.phone })).json.id as number;
  assert.equal((await call(owner.cookie, `/api/circles/${direct}`)).json.request, true);
  // Once they accept, they are in and known: the next group takes them straight away.
  await call(stranger.cookie, `/api/requests/${id}/accept`, 'POST', {});
  const third = (await call(owner.cookie, '/api/circles', 'POST', { name: 'الرحلة', kind: 'group' })).json.id as number;
  assert.deepEqual((await call(owner.cookie, `/api/circles/${third}/members`, 'POST', { phones: [stranger.phone] })).json.added, [{ id: stranger.id, name: 'خالد' }]);
});

/**
 * A device with an identity key, written straight into the table. Publishing one through the API needs a real signed
 * MLS key package (server/e2ee.test.ts does that with the engine); these two tests are about which rows the chat's
 * encryption directory lists, so a plain row is exactly the fixture they need.
 */
const fakeDevice = (p: P) =>
  run("INSERT INTO e2ee_devices (user_id, label, identity_key) VALUES (?, 'phone', ?)", p.id, Buffer.from(`k${p.id}`.padEnd(32, '.')));

test('an encrypted group hands out no keys to an invitation nobody has answered', async () => {
  const { owner, id } = await group('group', true);
  const stranger = await person('خالد');
  fakeDevice(owner); fakeDevice(stranger);
  await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] });
  const whose = async () => ((await call(owner.cookie, `/api/circles/${id}/e2ee`)).json.devices as any[]).map(d => d.userId).sort();
  assert.deepEqual(await whose(), [owner.id], 'the invited person is not in the encryption while they are still deciding');
  await call(stranger.cookie, `/api/requests/${id}/accept`, 'POST', {});
  assert.deepEqual(await whose(), [owner.id, stranger.id].sort(), 'accepting puts them in, so a member\'s device can add them');
});

test('a one-to-one message request is still encrypted to the person it is for', async () => {
  const a = await person('عمر'), b = await person('عائشة');
  fakeDevice(a); fakeDevice(b);
  const chat = (await call(a.cookie, '/api/direct', 'POST', { phone: b.phone, encrypted: true })).json.id as number;
  assert.equal((await call(b.cookie, `/api/circles/${chat}`)).json.request, true);
  const devices = ((await call(a.cookie, `/api/circles/${chat}/e2ee`)).json.devices as any[]).map(d => d.userId).sort();
  assert.deepEqual(devices, [a.id, b.id].sort(), 'they can read it and then decide: that is what a message request is');
});

test('the lookup is capped per sitting, so it cannot be hammered to map numbers', async () => {
  const me = await person('عمر');
  const once = () => call(me.cookie, '/api/contacts/lookup', 'POST', { phones: ['+966500000002'] });
  for (let i = 0; i < 12; i++) assert.equal((await once()).status, 200, `call ${i + 1} of the twelve allowed`);
  assert.equal((await once()).status, 429, 'the thirteenth in ten minutes is refused');
});

// ---- requirement 1: starting a chat by number shows who it is, and keeps them findable -----------

test('starting a chat by number answers with the person behind it', async () => {
  const me = await person('عمر'), friend = await person('عائشة');
  await call(friend.cookie, '/api/me', 'PATCH', { about: 'أحب القهوة' });
  const { status, json } = await call(me.cookie, '/api/direct', 'POST', { phone: friend.phone });
  assert.equal(status, 201);
  assert.ok(json.id > 0);
  assert.deepEqual(json.user, { id: friend.id, name: 'عائشة', avatarAt: null, about: 'أحب القهوة' });
  // Asking again returns the same chat and the same person.
  const again = await call(me.cookie, '/api/direct', 'POST', { phone: friend.phone });
  assert.deepEqual([again.status, again.json.id, again.json.user.name], [200, json.id, 'عائشة']);
});

test('someone you only have a private chat with is in your contact list, with that chat', async () => {
  const me = await person('عمر'), friend = await person('عائشة');
  assert.deepEqual((await call(me.cookie, '/api/people')).json, [], 'nobody yet');
  const chat = (await call(me.cookie, '/api/direct', 'POST', { phone: friend.phone })).json.id as number;
  const mine = (await call(me.cookie, '/api/people')).json as any[];
  assert.deepEqual(mine.map(x => [x.id, x.name, x.via, x.chatId]), [[friend.id, 'عائشة', '', chat]],
    'they are in the list, with no shared group to name and with the chat we have');
  // The other side does not get me in their contact list for writing to them: an unanswered message request
  // leaves a stranger out of it, and accepting is what puts them in.
  assert.deepEqual((await call(friend.cookie, '/api/people')).json, [], 'a request nobody answered adds nobody');
  await call(friend.cookie, `/api/requests/${chat}/accept`, 'POST', {});
  assert.deepEqual(((await call(friend.cookie, '/api/people')).json as any[]).map(x => [x.name, x.chatId]), [['عمر', chat]]);
});

test('a private chat that was refused leaves the contact list on both sides', async () => {
  const me = await person('عمر'), friend = await person('عائشة');
  const chat = (await call(me.cookie, '/api/direct', 'POST', { phone: friend.phone })).json.id as number;
  assert.equal(((await call(me.cookie, '/api/people')).json as any[]).length, 1);
  await call(friend.cookie, `/api/requests/${chat}/decline`, 'POST', {});
  assert.deepEqual((await call(me.cookie, '/api/people')).json, [], 'someone who said no is not a contact');
  assert.deepEqual((await call(friend.cookie, '/api/people')).json, []);
});

test('a locked private chat keeps its person out of the contact list too', async () => {
  const me = await person('عمر'), friend = await person('عائشة');
  const chat = (await call(me.cookie, '/api/direct', 'POST', { phone: friend.phone })).json.id as number;
  assert.equal(((await call(me.cookie, '/api/people')).json as any[]).length, 1);
  await call(me.cookie, `/api/circles/${chat}/prefs`, 'PATCH', { locked: true });
  assert.deepEqual((await call(me.cookie, '/api/people')).json, [], 'a chat the person hid shows nothing of itself here');
});

test('a group made while my app is open is heard live from the start: someone accepting my invitation shows at once', async () => {
  const owner = await person('سلمى');
  const live = await socket(owner);                     // the app is already open...
  const id = (await call(owner.cookie, '/api/circles', 'POST', { name: 'جديدة', kind: 'group' })).json.id as number;   // ...when the group is made
  const stranger = await person('رامي');
  await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [stranger.phone] });
  await live.wait(200); live.frames.length = 0;
  assert.equal((await call(stranger.cookie, `/api/requests/${id}/accept`, 'POST', {})).status, 200);
  const heard = await live.wait();
  assert.ok(heard.some(f => f.t === 'circle' && f.circle === id), `heard ${JSON.stringify(heard.map(f => [f.t, f.circle]))}`);
});

test('a group says who removed whom and who left, naming them by id; an invitation taken back goes quietly; a private chat says nothing', async () => {
  const { owner, id } = await group();
  const a = await person('هالة'), b = await person('مازن'), c = await person('نور');
  for (const p of [a, b, c]) await call(owner.cookie, `/api/circles/${id}/members`, 'POST', { phones: [p.phone] });
  for (const p of [a, b]) await call(p.cookie, `/api/requests/${id}/accept`, 'POST', {});
  assert.equal((await call(owner.cookie, `/api/circles/${id}/members/${a.id}`, 'DELETE')).status, 200);
  assert.equal((await call(b.cookie, `/api/circles/${id}/members/${b.id}`, 'DELETE')).status, 200);
  assert.equal((await call(owner.cookie, `/api/circles/${id}/members/${c.id}`, 'DELETE')).status, 200);   // c never accepted
  const said = (await notices(owner.cookie, id)).filter(x => /"k":"(removed|left)"/.test(x)).map(x => JSON.parse(x.slice(4)));
  assert.deepEqual(said, [{ k: 'removed', a: { name: 'ناصر', who: 'هالة', uid: a.id } }, { k: 'left', a: { name: 'مازن', uid: b.id } }]);
});
