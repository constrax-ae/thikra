import { Storage } from 'expo-sqlite/kv-store';
import { api, type Chat, type Me } from '../src/api';
import type { Login as LoginType } from '../src/Login';
import { useSession } from '../src/session';

/**
 * Signed in: the chat list is fetched (with who this is) while the code step still shows its spinner, and saved where
 * the chat list reads it on opening, so the first screen after sign-in draws whole, header and chats together, instead
 * of the header first and the rows a moment later. A failure here only means the list loads as usual.
 */
async function warmUp() {
  const [me, rows] = await Promise.all([api<Me>('/me'), api<Chat[]>('/circles')]).catch(() => [null, null] as const);
  if (me && rows) { try { Storage.setItemSync('thekra.chats', JSON.stringify({ user: me.id, rows })); } catch { /* loads as usual */ } }
}

// The sign-in screen carries the phone-number library and its country data (about 150 KB), and a returning person never
// sees it: it is required only when this route draws (the web does the same). Metro caches the module after the first time.
export default function LoginRoute() {
  const { refresh } = useSession();
  const { Login } = require('../src/Login') as { Login: typeof LoginType };
  return <Login onDone={async () => { await warmUp(); await refresh(); }} />;
}
