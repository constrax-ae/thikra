import type { Login as LoginType } from '../src/Login';
import { useSession } from '../src/session';

// The sign-in screen carries the phone-number library and its country data (about 150 KB), and a returning person never
// sees it: it is required only when this route draws (the web does the same). Metro caches the module after the first time.
export default function LoginRoute() {
  const { refresh } = useSession();
  const { Login } = require('../src/Login') as { Login: typeof LoginType };
  return <Login onDone={refresh} />;
}
