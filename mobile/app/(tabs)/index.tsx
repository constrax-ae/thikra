import { Chats } from '../../src/Chats';
import { TabPage } from '../../src/TabPage';
import { openChat } from '../../src/nav';
import { useSession } from '../../src/session';

export default function ChatsTab() {
  const { setUnread } = useSession();
  return <TabPage><Chats onOpen={openChat} onUnread={setUnread} /></TabPage>;
}
