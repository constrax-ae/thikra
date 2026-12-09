import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Chat } from '../../src/api';
import { ChatScreen } from '../../src/ChatScreen';
import { cachedChat, consumeFlags, loadChat } from '../../src/chatCache';
import { t } from '../../src/i18n';
import { goBack, openChat, openSealed } from '../../src/nav';
import { useMe } from '../../src/session';
import { usePalette } from '../../src/theme';
import { Button, EmptyState, MessagesSkeleton } from '../../src/ui';

/** One chat, by id. From the list it draws at once; from a notification or a link it shows the message skeleton while the row loads. */
export default function ChatRoute() {
  const me = useMe();
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { id: raw, m: focus } = useLocalSearchParams<{ id: string; m?: string }>();
  const id = Number(raw);
  const [chat, setChat] = useState<Chat | null | undefined>(() => cachedChat(id));
  useEffect(() => {
    if (!Number.isInteger(id) || id <= 0) { setChat(null); return; }
    let live = true;
    loadChat(id).then(c => { if (live) setChat(prev => prev ?? c); }).catch(() => { if (live) setChat(prev => prev ?? null); });
    return () => { live = false; };
  }, [id]);
  // The invite / archive flag opens its sheet once; coming back later should not reopen it.
  useEffect(() => { if (chat) consumeFlags(chat.id); }, [chat]);

  if (chat === undefined) return <View style={{ flex: 1, backgroundColor: p.wall, paddingTop: inset.top + 64 }}><MessagesSkeleton /></View>;
  if (chat === null) {
    return (
      <View style={{ flex: 1, backgroundColor: p.paper, justifyContent: 'center', paddingTop: inset.top }}>
        <EmptyState icon="chats" title={t.chatGone} body={t.chatGoneBody} action={<Button label={t.back} onPress={goBack} />} />
      </View>
    );
  }
  return <ChatScreen key={chat.id} chat={chat} me={me} onBack={goBack} onSealed={openSealed} onOpenChat={openChat} focusId={Number(focus) || undefined} />;
}
