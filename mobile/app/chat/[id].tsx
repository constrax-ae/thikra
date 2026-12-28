import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Chat } from '../../src/api';
import { answerWhenRings, startVoiceCall } from '../../src/calls';
import { ChatScreen } from '../../src/ChatScreen';
import { ChatFace } from '../../src/Chats';
import { LockGate } from '../../src/ChatLockUi';
import { chatLock } from '../../src/chatLock';
import { cachedChat, consumeFlags, loadChat } from '../../src/chatCache';
import { t } from '../../src/i18n';
import { goBack, openChat, openSealed } from '../../src/nav';
import { useMe } from '../../src/session';
import { space, usePalette } from '../../src/theme';
import { Button, EmptyState, MessagesSkeleton, Txt } from '../../src/ui';
import { Icon } from '../../src/icons';

// The first chat opened after the app starts costs the Oppo about a second to draw (everything in it runs for the first
// time), and nothing moved in the meantime, so the tap looked missed (QA #8). That first time the screen comes up at once
// with the chat's header on its wall, and the chat itself is drawn in the next frame; later chats draw straight away.
let warmed = Platform.OS !== 'android';

/** One chat, by id. From the list it draws at once; from a notification or a link it shows the message skeleton while the row loads. */
export default function ChatRoute() {
  const me = useMe();
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { id: raw, m: focus, open } = useLocalSearchParams<{ id: string; m?: string; open?: string }>();
  const id = Number(raw);
  // Opened by Answer on a call's notification: the call is answered, not only shown.
  useEffect(() => { if (open === 'call' && Number.isInteger(id) && id > 0) answerWhenRings(id); }, [open, id]);
  const [chat, setChat] = useState<Chat | null | undefined>(() => cachedChat(id));
  useEffect(() => {
    if (!Number.isInteger(id) || id <= 0) { setChat(null); return; }
    let live = true;
    loadChat(id).then(c => { if (live) setChat(prev => prev ?? c); }).catch(() => { if (live) setChat(prev => prev ?? null); });
    return () => { live = false; };
  }, [id]);
  // A locked chat asks first, however it was reached (the list, Contacts, the family row, search, a notification, a link):
  // only the folder itself, once unlocked, lets its chats through without asking again (as WhatsApp does).
  const [passed, setPassed] = useState(() => chatLock.isUnlocked());
  // A chat that was open unlocked and is locked from inside it (Contact info › Lock chat, which just asked for Face ID or the
  // PIN) stays open, as in WhatsApp; the lock applies from the next time in.
  const shownOpen = !!chat && !chat.locked;
  useEffect(() => { if (shownOpen) setPassed(true); }, [shownOpen]);
  // Opened by Call back on a missed call's notification (WhatsApp): the chat opens and the call goes out at once, only once,
  // and only after a locked chat has been unlocked.
  const calledBack = useRef(false);
  useEffect(() => {
    if (open !== 'callback' || calledBack.current || !chat || chat.kind !== 'direct' || !chat.peerId || (chat.locked && !passed)) return;
    calledBack.current = true;
    void startVoiceCall(chat.id, { id: chat.peerId, name: chat.name, avatarAt: chat.peerAvatarAt ?? null });
  }, [open, chat, passed]);
  // Leaving a locked chat locks the folder again, as WhatsApp does: the next way in asks again.
  const lockedNow = !!chat?.locked;
  useEffect(() => () => { if (lockedNow) chatLock.lock(); }, [lockedNow]);
  // The invite / archive flag opens its sheet once; coming back later should not reopen it.
  useEffect(() => { if (chat) consumeFlags(chat.id); }, [chat]);

  const [shell, setShell] = useState(() => !warmed);
  useEffect(() => {
    if (!shell) return;
    const h = requestAnimationFrame(() => { warmed = true; setShell(false); });
    return () => cancelAnimationFrame(h);
  }, [shell]);

  if (chat === undefined) return <View style={{ flex: 1, backgroundColor: p.wall, paddingTop: inset.top + 64 }}><MessagesSkeleton /></View>;
  if (chat === null) {
    return (
      <View style={{ flex: 1, backgroundColor: p.paper, justifyContent: 'center', paddingTop: inset.top }}>
        <EmptyState icon="chats" title={t.chatGone} body={t.chatGoneBody} action={<Button label={t.back} onPress={goBack} />} />
      </View>
    );
  }
  if (chat.locked && !passed) {
    return (
      <View style={{ flex: 1, backgroundColor: p.wall }}>
        <LockGate open onClose={goBack} onDone={() => setPassed(true)} />
      </View>
    );
  }
  if (shell) {
    return (
      <View style={{ flex: 1, backgroundColor: p.wall }}>
        <View style={{ backgroundColor: p.card, paddingTop: inset.top }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.sm, minHeight: 56 }}>
            <View style={{ width: 34, height: 44, alignItems: 'center', justifyContent: 'center' }}><Icon name="arrow-back" size={24} color={p.ink} /></View>
            <ChatFace c={chat} size={40} />
            <Txt weight="bold" numberOfLines={1} style={{ flex: 1, fontSize: 17, lineHeight: 22, marginLeft: 4 }}>{chat.name}</Txt>
          </View>
        </View>
      </View>
    );
  }
  return <ChatScreen key={chat.id} chat={chat} me={me} onBack={goBack} onSealed={openSealed} onOpenChat={openChat} focusId={Number(focus) || undefined} />;
}
