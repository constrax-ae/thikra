import { Chats } from '../../src/Chats';
import { openChat } from '../../src/nav';
import { useSession } from '../../src/session';

export default function ChatsTab() {
  const { setUnread } = useSession();
  return <Chats onOpen={openChat} onUnread={setUnread} />;
}
