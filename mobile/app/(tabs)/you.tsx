import { Account } from '../../src/Account';
import { TabPage } from '../../src/TabPage';
import { openSealed } from '../../src/nav';
import { useMe, useSession } from '../../src/session';

// Signing out flips the router's guard, which takes the phone to the sign-in screen by itself.
export default function YouTab() {
  const me = useMe();
  const { refresh, signedOut } = useSession();
  return <TabPage><Account me={me} onChanged={refresh} onSealed={() => openSealed()} onSignedOut={signedOut} /></TabPage>;
}
