// Chats made before encryption was switched on are still readable on the server. This moves them to end-to-end encryption, the way WhatsApp has none
// readable: one-to-one chats and ordinary groups switch in place (new messages encrypted on the devices, the older ones kept as they were, a notice
// in the chat). Family circles stay readable on purpose (the memory archive, agent and yearly book read them). See server/lib/encrypt-old.ts.
//
//   THIKRA_E2EE=1 THIKRA_DB=… tsx scripts/encrypt-old-chats.ts          list what would switch, change nothing
//   THIKRA_E2EE=1 THIKRA_DB=… tsx scripts/encrypt-old-chats.ts apply    switch them (take a backup first: there is no way back)
//   … apply --except=20,21,22    switch all but these chats (for example a demo's chats, until the demo is over)
import { oldChats, encryptOldChats } from '../server/lib/encrypt-old.ts';

if (process.env.THIKRA_E2EE !== '1') { console.error('THIKRA_E2EE=1 is needed: a chat must not switch to encryption on a server that cannot carry it.'); process.exit(1); }
const except = (process.argv.find(a => a.startsWith('--except=')) ?? '').slice(9).split(',').map(Number).filter(n => Number.isInteger(n) && n > 0);
const list = oldChats();
const why = { has_encrypted_pair: 'left: the two already have an encrypted chat', sealed_waiting: 'left: a sealed letter is still waiting to open here' };
for (const c of list) console.log(`chat ${c.id} (${c.kind}, ${c.members} people, ${c.messages} messages): ${c.skip ? why[c.skip] : except.includes(c.id) ? 'kept readable (--except)' : 'will switch'}`);
const ready = list.filter(c => !c.skip && !except.includes(c.id)).length;
if (process.argv[2] !== 'apply') { console.log(`${ready} of ${list.length} readable chats would switch. Run with "apply" to switch them.`); process.exit(0); }
const r = encryptOldChats(except);
console.log(`switched ${r.switched.length}: ${r.switched.join(', ') || 'none'}; left readable ${r.left.length}`);
