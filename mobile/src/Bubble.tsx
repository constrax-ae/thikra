import { memo, useEffect, useRef, useState, type ComponentRef } from 'react';
import { textScale, usePrefs } from './prefs';
import { alignOwn, startsRtl } from './textDir';
import Svg, { Path } from 'react-native-svg';
import { ActivityIndicator, Alert, Animated, I18nManager, Image, PanResponder, Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from './Text';
import { NetImage } from './NetImage';
import * as Haptics from 'expo-haptics';
import { mediaSource, openFile, type Member, type Msg } from './api';
import { ltr, t, cardWord, isRtl } from './i18n';
import { fmtDate } from './fmt';
import { Formatted } from './Formatted';
import { VoiceNote } from './Voice';
import { PollBubble } from './Poll';
import { StickerView } from './Stickers';
import { ContactCard, LinkCard, LiveCard, LocationCard, StatusQuote, previewsOn } from './Cards';
import { ViewOnceBubble } from './ViewOnce';
import { openEncryptedFile, useEncryptedImage } from './media';
import { Icon } from './icons';
import { colorOf, elevation, font, move, radius, space, usePalette, type Palette } from './theme';

/**
 * Drag a message sideways (towards the reading direction) to reply to it, as in every messenger: the bubble follows the
 * finger, a reply arrow fades in behind it, and past the threshold a light tap of the phone confirms. Vertical drags are
 * left to the list, so scrolling is never taken over.
 */
function SwipeToReply({ children, onSwipe, color }: { children: React.ReactNode; onSwipe?: () => void; color: string }) {
  const x = useRef(new Animated.Value(0)).current;
  const dir = I18nManager.isRTL ? -1 : 1;
  const fired = useRef(false);
  // The latest handler (a memoised PanResponder would otherwise keep the first one it saw).
  const swipeRef = useRef(onSwipe);
  swipeRef.current = onSwipe;
  // The arrow behind the bubble is drawn only once a swipe has started: drawn for every bubble (an SVG each, never seen
  // until a swipe) it was part of what made a chat slow to open on Android.
  const [swiped, setSwiped] = useState(false);
  const pan = useRef(PanResponder.create({
    // Capture: the bubble's own Pressable holds the touch from the start, so a sideways drag is taken here, before it.
    onMoveShouldSetPanResponderCapture: (_e, g) => !!swipeRef.current && dir * g.dx > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { fired.current = false; setSwiped(true); },
    onPanResponderMove: (_e, g) => {
      const d = Math.max(0, Math.min(80, dir * g.dx));
      x.setValue(d * dir);
      if (d > 60 && !fired.current) { fired.current = true; Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); }
    },
    onPanResponderRelease: () => {
      if (fired.current) swipeRef.current?.();
      move(x, 0, { speed: 20, bounciness: 6 }).start();
    },
    onPanResponderTerminate: () => { move(x, 0).start(); },
  })).current;
  return (
    <View>
      {swiped && (
        <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, start: 8, justifyContent: 'center',
          opacity: x.interpolate({ inputRange: dir > 0 ? [0, 60] : [-60, 0], outputRange: dir > 0 ? [0, 1] : [1, 0], extrapolate: 'clamp' }) }}>
          <Icon name="reply" size={20} color={color} />
        </Animated.View>
      )}
      <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: x }] }}>{children}</Animated.View>
    </View>
  );
}

export const toDate = (iso: string) => new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z');
export const hhmm = (iso: string) => { const d = toDate(iso); return Number.isNaN(d.getTime()) ? '' : fmtDate(d, { hour: '2-digit', minute: '2-digit' }); };

/** Under a send on its way: "Sending 45% · Cancel", or after a failure "Not sent · Retry · Discard" (the photos stay until one is chosen). */
function UploadLine({ upload, p }: { upload: { progress: number; failed?: boolean; waiting?: boolean; cancel: () => void; retry: () => void }; p: Palette }) {
  const link = (label: string, onPress: () => void, color: string) => (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={10} style={({ pressed }) => [{ minHeight: 28, justifyContent: 'center' }, pressed && { opacity: 0.6 }]}>
      <Text style={{ fontSize: 13, ...font.bold, color }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: 6, flexWrap: 'wrap' }} accessibilityLiveRegion="polite">
      {upload.failed ? <>
        <Text style={{ fontSize: 13, ...font.medium, color: p.danger }}>{t.upl.failed}</Text>
        {link(t.upl.retry, upload.retry, p.green)}
        {link(t.upl.discard, upload.cancel, p.muted)}
      </> : <>
        <Text style={{ fontSize: 13, ...font.regular, color: p.muted, fontVariant: ['tabular-nums'] }}>{upload.waiting ? t.upl.waiting : t.upl.sending.replace('{n}', String(Math.round(upload.progress * 100)))}</Text>
        {link(t.upl.cancel, upload.cancel, p.danger)}
      </>}
    </View>
  );
}

/** A voice message: a round play button, a waveform that fills as it plays, and the length. */

/**
 * Ticks the way the web draws them: one tick sent, two delivered to every other member,
 * two in the brand colour once every other member has read it. Worked out from each
 * member's delivered/read position, the same numbers the web uses.
 */
/** The quote's name line: your own message is "You", as in the list (replyTo carries the name, not the id). */
function quotedAuthor(author: string | null | undefined, members: Member[], meId: number): string {
  const me = members.find(m => m.id === meId)?.name;
  return author && me && author === me ? t.you : author ?? '';
}

function Ticks({ msg, members, meId, p }: { msg: Msg; members: Member[]; meId: number; p: Palette }) {
  // Not on the server yet: a clock while it waits in the outbox, a red mark if the server refused it.
  if (msg.failed) return <Icon name="alert" size={15} color={p.danger} label={t.tick.failed} />;
  if (msg.pending) return <Icon name="clock" size={14} color={p.muted} label={t.tick.sending} />;
  const others = members.filter(m => m.id !== meId);
  const seq = msg.seq ?? Infinity;
  const read = others.length > 0 && others.every(m => (m.readSeq ?? 0) >= seq);
  const delivered = others.length > 0 && others.every(m => m.deliveredSeq >= seq);
  return <Icon name={delivered || read ? 'check-double' : 'check'} size={15} color={read ? p.read : p.muted} label={read ? t.tick.read : delivered ? t.tick.delivered : t.tick.sent} />;
}

/**
 * One message.
 *
 * Consecutive messages from the same person within five minutes are one block: only the
 * first carries the name and only the last carries a tail, which is what makes a chat read
 * as speech rather than as a list of rows.
 */
export const Bubble = memo(function Bubble(
  { msg, mine, showAuthor, lastOfBlock, members, meId, isGroup, dark, p, onLongPress, onOpenArchive, onRetry, onSwipeReply, onJump, selecting = false, selected = false, onToggle, onOpenPhoto, onOpenVideo, onChanged, onMention, circleId = 0, upload, glow = false, mark }:
  {
    /** Just jumped to (a star, a reply, a pin): the bubble lights up for a moment, as in WhatsApp. Only the bubble. */
    glow?: boolean;
    /** Words searched for in this chat: marked in the text (WhatsApp's yellow). */ mark?: string;
    /** Photos or files on their way from this phone: how far, and cancel / retry. */
    upload?: { progress: number; failed?: boolean; waiting?: boolean; cancel: () => void; retry: () => void };
    msg: Msg; mine: boolean; showAuthor: boolean; lastOfBlock: boolean; members: Member[]; meId: number;
    isGroup: boolean; dark: boolean; p: Palette; onLongPress: (m: Msg, at?: { y: number; h: number }) => void; onOpenArchive?: () => void; onRetry?: (m: Msg) => void;
    /** Swiped to reply; tapped the quote (jump to what it answers). */
    onSwipeReply?: (m: Msg) => void; onJump?: (id: number) => void;
    /** Choosing messages: a tap ticks this one (and nothing else happens). */
    selecting?: boolean; selected?: boolean; onToggle?: (m: Msg) => void;
    /** A photo tapped: open the full-screen viewer at it. */
    onOpenPhoto?: (a: import('./api').Attachment) => void;
    onOpenVideo?: (a: import('./api').Attachment) => void;
    /** Something about this message changed here (a view-once was opened): reload. */
    onChanged?: () => void;
    /** Someone's name tapped inside the words: open the chat with them (plan §11). */
    onMention?: (userId: number) => void;
    circleId?: number;
  },
) {
  // The person's text size (Appearance) reaches the message text too: it was fixed at 16, so "Larger" grew everything but the messages (T33).
  const k = textScale(usePrefs().textSize);
  const { width } = useWindowDimensions();
  const maxW = Math.min(width * 0.8, 420);
  const ios = Platform.OS !== 'android';
  // The little tail: at the foot of the last bubble of a run on the iPhone, at the head of the first one on Android.
  const tailed = ios ? lastOfBlock : !!showAuthor;
  // One to three emoji and nothing else: drawn large with no bubble behind them, as WhatsApp does (QA #18).
  const bigEmoji = !msg.deleted && !msg.replyTo && !msg.card && !msg.poll && !(msg.attachments?.length) && msg.kind !== 'voice' && emojiCount(msg.body) > 0;
  const corner = !tailed ? null : ios ? (mine ? { borderBottomEndRadius: 3 } : { borderBottomStartRadius: 3 }) : (mine ? { borderTopEndRadius: 0 } : { borderTopStartRadius: 0 });
  // A voice note's audio travels as its attachment (in an encrypted chat): the player is all it shows, never a file box too.
  // View once: the dashed box is all it shows (no picture, no player) until it is opened.
  const media = msg.kind === 'voice' || msg.viewOnce ? [] : msg.attachments ?? [];
  const images = media.filter(a => a.kind !== 'file');
  const files = media.filter(a => a.kind === 'file');
  // Reactions arrive one per person; shown grouped, with mine outlined.
  const grouped = Object.values((msg.reactions ?? []).reduce<Record<string, { e: string; n: number; mine: boolean }>>((acc, r) => {
    (acc[r.e] ??= { e: r.e, n: 0, mine: false }).n++;
    if (r.u === meId) acc[r.e].mine = true;
    return acc;
  }, {}));
  // The time, ticks, star and "edited": under a message, or on a voice note's second row (as on the web).
  const isVoice = msg.kind === 'voice' && !msg.viewOnce && !msg.undecryptable && !msg.waiting;
  const time = hhmm(msg.createdAt);
  const metaRow = (ink: string, over = false) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      {/* The agent kept this one: a small gold spark beside the time, the way to it in the archive. */}
      {msg.archiveStatus === 'archived' && (
        <Pressable onPress={onOpenArchive} accessibilityRole="button" accessibilityLabel={t.archivedBadge} hitSlop={12}><Icon name="sparkle" size={13} color={p.gold} /></Pressable>
      )}
      {msg.starred && <Icon name="star-fill" size={10} color={ink} />}
      {!!msg.editedAt && <Text style={{ fontSize: 11, ...font.regular, color: ink }}>{t.edited}</Text>}
      <Text style={{ fontSize: 11, ...font.regular, color: ink }}>{time}</Text>
      {mine && <Ticks msg={msg} members={members} meId={meId} p={over ? { ...p, muted: '#ffffff', read: '#53bdeb' } : p} />}
    </View>
  );
  const quiet = mine ? p.mineMuted : p.muted;
  const meta = metaRow(quiet);
  // Short words share their line with the time, as in WhatsApp: the text ends in an unseen copy of the time, which keeps
  // just the room it needs, and the real one is drawn over it. Only where the words end on the time's own side: Arabic in
  // an English layout (or the other way round) ends under it, so there the time takes a line of its own.
  const plainText = !!msg.body && !isVoice && !msg.viewOnce && !msg.undecryptable && !msg.waiting && !msg.poll && (!msg.card || msg.card.type === 'link' || msg.card.type === 'status');
  const side = (x: string | undefined) => startsRtl(x) ?? I18nManager.isRTL;
  const inline = !bigEmoji && plainText && !upload && !(msg.card?.type === 'link' && previewsOn()) && side(msg.body) === I18nManager.isRTL && side(msg.body.split('\n').filter(x => x.trim()).pop()) === I18nManager.isRTL;
  const gap = '\u00a0';
  const room = ` ${gap.repeat(2 + (msg.archiveStatus === 'archived' ? 6 : 0) + (msg.starred ? 5 : 0))}${msg.editedAt ? `${t.edited}${gap}` : ''}${time}${mine ? gap.repeat(7) : ''}`.replace(/[\u202f ](?=\S)/g, (c, i) => (i === 0 ? ' ' : gap));
  const tiles = images.length > 4 ? images.slice(0, 4) : images;
  // A GIF (WhatsApp's way): held still with a round "GIF" button; a tap plays it in place, a second tap or ten seconds stop it.
  const isGif = (a: { mime?: string }) => msg.card?.type === 'gif' || a.mime === 'image/gif';
  const [gifPlaying, setGifPlaying] = useState<number | null>(null);
  useEffect(() => {
    if (gifPlaying === null) return;
    const id = setTimeout(() => setGifPlaying(null), 10_000);
    return () => clearTimeout(id);
  }, [gifPlaying]);
  const flush = images.length > 0 && !msg.replyTo && !msg.forwardCount && !(showAuthor && !mine && isGroup);
  // A sticker stands on its own (no bubble behind it), unless it answers something.
  const sticker = msg.card?.type === 'sticker' && !msg.deleted ? msg.card : null;
  const bare = (!!sticker && !msg.replyTo) || bigEmoji;
  // A picture with no words carries its time on itself.
  const onPicture = images.length > 0 && !msg.body && !files.length && !msg.card && !msg.poll && !upload?.failed;
  // Held down: the menu. On Android it is told where the message is on screen, to mark it there as WhatsApp does
  // (a green band across the row, the reactions just above it) instead of drawing a copy in the middle.
  const rowRef = useRef<ComponentRef<typeof View>>(null);
  const hold = () => {
    if (selecting) { onToggle?.(msg); return; }
    if (msg.pending) return;
    const row = rowRef.current;
    if (Platform.OS === 'android' && row) row.measureInWindow((_x: number, y: number, _w: number, h: number) => onLongPress(msg, h > 0 ? { y, h } : undefined));
    else onLongPress(msg);
  };

  return (
    <View ref={rowRef} collapsable={false} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
    {selecting && (
      <Pressable onPress={() => onToggle?.(msg)} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} hitSlop={10}
        style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: selected ? p.brand : p.muted, backgroundColor: selected ? p.brand : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {selected && <Icon name="check" size={14} color={p.onBrand} />}
      </Pressable>
    )}
    <View style={{ flex: 1 }}>
    <SwipeToReply color={p.green} onSwipe={!selecting && onSwipeReply && !msg.pending && !msg.undecryptable && !msg.waiting ? () => onSwipeReply(msg) : undefined}>
    <Pressable onPress={selecting ? () => onToggle?.(msg) : msg.failed && onRetry ? () => onRetry(msg) : undefined} onLongPress={hold} delayLongPress={280} accessibilityRole="button" accessibilityHint={t.longPressHint}
      // A photo or video sent without a caption has no text to read: the screen reader said only the time ("6:06 pm").
      accessibilityLabel={images.length && !msg.body && !msg.deleted ? `${images.every(a => a.kind === 'video') ? t.attachVideo : t.photo}${images.length > 1 ? ` (${images.length})` : ''}, ${hhmm(msg.createdAt)}` : undefined}
      style={({ pressed }) => [{ maxWidth: maxW, alignSelf: mine ? 'flex-end' : 'flex-start', marginBottom: lastOfBlock ? space.sm : 2 }, pressed && { opacity: 0.88 }]}>
      <View>
      {tailed && !bare && <Tail colour={mine ? p.mine : p.other} mine={mine} top={!ios} />}
      <View style={[
        { borderRadius: ios ? 16 : 12, paddingHorizontal: 10, paddingTop: 7, paddingBottom: 7,
          backgroundColor: mine ? p.mine : p.other, overflow: 'hidden' },
        flush && { paddingHorizontal: 3, paddingTop: 3, paddingBottom: onPicture ? 3 : 6 },
        corner, !bare && elevation(p, 1),
        bare && { backgroundColor: 'transparent', borderWidth: 0, paddingHorizontal: 0, paddingTop: 0 },
      ]}>
        {glow && <Glow dark={dark} />}
        {showAuthor && !mine && isGroup && (
          <Text style={{ fontSize: 13, ...font.heavy, marginBottom: 2, color: colorOf(msg.userId, dark) }}>{msg.author}</Text>
        )}

        {/* Passed on from another chat, as WhatsApp marks it: "Forwarded", and past five hops "Forwarded many times". */}
        {!!msg.forwardCount && !msg.deleted && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 3 }} accessibilityLabel={msg.forwardCount >= 5 ? t.forwardedMany : t.forwarded}>
            <Icon name="forward" size={12} color={p.muted} />
            <Text style={{ fontSize: Math.round(12 * k), ...font.regular, fontStyle: 'italic', color: p.muted }}>{msg.forwardCount >= 5 ? t.forwardedMany : t.forwarded}</Text>
          </View>
        )}

        {/* What this answers: a coloured bar and a one-line quote. */}
        {!!msg.replyTo && (
          <Pressable onPress={onJump ? () => onJump(msg.replyTo!.id) : undefined} accessibilityRole="button" style={{ borderStartWidth: 3, borderStartColor: p.green, paddingHorizontal: space.sm, paddingVertical: 4, marginBottom: 6, backgroundColor: mine ? '#0000000d' : p.greenSoft, borderRadius: radius.sm }}>
            <Text numberOfLines={1} style={{ fontSize: Math.round(12 * k), ...font.heavy, color: p.green }}>{quotedAuthor(msg.replyTo.author, members, meId)}</Text>
            <Text numberOfLines={1} style={[{ fontSize: Math.round(13 * k), ...font.regular, color: p.muted }, alignOwn(msg.replyTo.text)]}>
              {msg.replyTo.kind === 'voice' ? t.voice : msg.replyTo.text || cardWord(msg.replyTo.card) || t.photo}
            </Text>
          </Pressable>
        )}

        {/* A reply to a status: the status quoted above the words. */}
        {msg.card?.type === 'status' && !msg.deleted && <StatusQuote card={msg.card} mine={mine} meId={meId} p={p} k={k} />}

        {/* Photos at full size: the 320px thumbnail is visibly soft at bubble width on a phone screen. */}
        {images.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3, marginBottom: msg.body ? 5 : 0 }}>
            {/* Every picture fills its tile, its edges trimmed if need be; past four, the fourth says how many more there are. The
                viewer shows each one whole. */}
            {tiles.map((a, i) => { const r = tileRatio(a, i, tiles), full = isFullTile(i, tiles), more = i === 3 ? images.length - 4 : 0; return (
              // Keyed by place, not id: when a photo being sent becomes the real message its id changes, and a new tile
              // would be drawn from nothing (a grey frame).
              <Pressable key={i} disabled={selecting || !!a.localUri} onPress={() => (isGif(a) ? setGifPlaying(v => (v === a.id ? null : a.id)) : a.kind === 'video' ? onOpenVideo?.(a) : onOpenPhoto?.(a))} onLongPress={hold} delayLongPress={280}
                accessibilityRole="imagebutton" accessibilityLabel={`${a.kind === 'video' ? t.attachVideo : t.photo}${images.length > 1 ? ` ${i + 1}/${images.length}` : ''}`}
                style={{ width: full ? maxW - 6 : (maxW - 9) / 2, borderRadius: ios ? 13 : 10, overflow: 'hidden', backgroundColor: p.line }}>
                {a.localUri || a.localPreview ? (
                  // On its way: the picture from this phone, dimmed, with a spinner until the server has it. Just sent: the same
                  // picture, drawn the same way, so nothing is redrawn when it becomes the real message.
                  <View>
                    <Image source={{ uri: (a.localUri ?? a.localPreview)! }} style={{ width: '100%', aspectRatio: r, opacity: msg.pending || msg.failed ? 0.6 : 1 }} resizeMode="cover" />
                    {!msg.pending && !msg.failed ? null : !msg.failed ? (
                      // WhatsApp's look: a dark round button with the spinner around a ✕ that cancels; no words in the bubble (QA #36).
                      <Pressable onPress={upload?.cancel} disabled={!upload} accessibilityRole="button" accessibilityLabel={`${t.tick.sending}${upload && !upload.waiting ? ` ${Math.round(upload.progress * 100)}%` : ''}, ${t.upl.cancel}`} hitSlop={8}
                        style={{ position: 'absolute', alignSelf: 'center', top: '50%', marginTop: -26, width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' }}>
                        <ActivityIndicator color="#fff" size="large" style={{ position: 'absolute' }} />
                        {!!upload && <Icon name="x" size={18} color="#fff" />}
                      </Pressable>
                    ) : (
                      <View style={{ position: 'absolute', alignSelf: 'center', top: '38%', width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="refresh" size={20} color="#fff" />
                      </View>
                    )}
                  </View>
                ) : a.enc ? <EncImage att={a} ratio={r} /> : (
                <NetImage source={mediaSource(`/api/media/${a.kind === 'video' ? (a.thumb ?? a.id) : a.id}`)} label={a.kind === 'video' ? t.attachVideo : isGif(a) ? 'GIF' : t.photo}
                  style={{ width: '100%', aspectRatio: r }} autoplay={isGif(a) ? gifPlaying === a.id : undefined} />)}
                {isGif(a) && !a.localUri && gifPlaying !== a.id && (
                  <View pointerEvents="none" style={{ position: 'absolute', alignSelf: 'center', top: '50%', marginTop: -26, width: 52, height: 52, borderRadius: 26,
                    backgroundColor: 'rgba(0,0,0,0.5)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' }}>
                    <Text style={{ ...font.bold, fontSize: 14, color: '#fff', letterSpacing: 0.3 }}>GIF</Text>
                  </View>
                )}
                {a.kind === 'video' && !a.localUri && (
                  <View style={{ position: 'absolute', alignSelf: 'center', top: '42%', width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="play" size={20} color="#fff" />
                  </View>
                )}
                {/* A video's length in its bottom corner, under a camera mark, as WhatsApp shows it. */}
                {a.kind === 'video' && !!a.ms && more === 0 && (
                  <View pointerEvents="none" style={{ position: 'absolute', start: 8, bottom: 6, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Icon name="video" size={15} color="#fff" />
                    <Text style={{ color: '#fff', fontSize: 12, ...font.medium, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 3 }}>{ltr(clock(a.ms))}</Text>
                  </View>
                )}
                {more > 0 && (
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' }]}>
                    <Text style={{ color: '#fff', fontSize: 28, ...font.medium }}>{ltr(`+${more}`)}</Text>
                  </View>
                )}
              </Pressable>
            ); })}
          </View>
        )}
        {files.map(f => (
          // A document: tap to open it (downloaded once, then iOS's share sheet: Quick Look, Files…).
          <Pressable key={f.id} accessibilityRole="button" accessibilityLabel={f.name ?? t.attachFile}
            onPress={() => { (f.enc ? openEncryptedFile(f, f.name ?? t.attachFile) : openFile(f.id, f.name ?? t.attachFile)).catch(e => { console.warn('[file]', (e as Error)?.message); Alert.alert(t.failed); }); }}
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: mine ? '#0000000d' : p.fill, marginBottom: 4, minWidth: 200 }, pressed && { opacity: 0.7 }]}>
            <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="file" size={20} color={p.green} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontSize: 14, ...font.medium, color: p.ink }}>{f.name ?? t.attachFile}</Text>
              <Text style={{ fontSize: 11, ...font.regular, color: p.muted }}>{(f.name?.split('.').pop() ?? '').toUpperCase() || t.attachFile}</Text>
            </View>
            <Icon name="down" size={18} color={p.muted} />
          </Pressable>
        ))}

        <View style={flush ? { paddingHorizontal: 8 } : undefined}>
          {msg.undecryptable || msg.waiting
            // Drawn the way message text is (Formatted, same size and line height): on its own Text with a different line height,
            // Android measured the line short and cut its last word ("… على هذا" without "الجهاز").
            ? <Formatted text={msg.waiting ? t.encWaiting : t.encCantRead} style={{ fontSize: Math.round(16 * k), ...font.regular, fontStyle: isRtl ? 'normal' : 'italic', color: p.muted, lineHeight: Math.round(23 * k), writingDirection: 'auto' }} />
            : msg.viewOnce
            ? <ViewOnceBubble msg={msg} mine={mine} meId={meId} p={p} onChanged={() => onChanged?.()} photoAt={members.find(m => m.id === msg.userId)?.avatarAt} />
            : msg.card?.type === 'location' && !msg.deleted
            ? <LocationCard card={msg.card} mine={mine} p={p} />
            : msg.card?.type === 'live' && !msg.deleted
            ? <LiveCard card={msg.card} mine={mine} mid={msg.id} p={p} onChanged={() => onChanged?.()} />
            : msg.card?.type === 'contact' && !msg.deleted
            ? <ContactCard card={msg.card} mine={mine} p={p} />
            : sticker
            ? <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start' }}><StickerView pack={sticker.pack} id={sticker.id} /></View>
            : msg.poll && !msg.deleted
            ? <PollBubble msg={msg} mine={mine} meId={meId} circleId={circleId} p={p} onChanged={() => onChanged?.()} />
            : msg.kind === 'voice'
            ? <VoiceNote msg={msg} mine={mine} p={p} meId={meId} others={Math.max(0, members.length - 1)} meta={meta} />
            : bigEmoji
            ? <Text style={{ fontSize: Math.round((emojiCount(msg.body) === 1 ? 52 : 40) * k), lineHeight: Math.round((emojiCount(msg.body) === 1 ? 62 : 50) * k), alignSelf: mine ? 'flex-end' : 'flex-start' }}>{msg.body!.trim()}</Text>
            : !!msg.body && <Formatted text={msg.body} mark={mark} mentions={msg.mentions} onMention={selecting ? undefined : onMention} onLinkLongPress={hold} tail={inline ? <Text style={{ fontSize: 11, color: Platform.OS === 'android' ? (mine ? p.mine : p.other) : 'transparent' }}>{room}</Text> : undefined}
                style={{ fontSize: Math.round(16 * k), ...font.regular, color: mine ? p.mineInk : p.ink, lineHeight: Math.round((startsRtl(msg.body) ? 24 : 21) * k), ...alignOwn(msg.body) }} />}

          {msg.card?.type === 'link' && !msg.deleted && previewsOn() && (
            <LinkCard url={msg.card.url} title={msg.card.title} description={msg.card.description} site={msg.card.site}
              image={msg.card.image && !msg.encrypted ? `/api/media/${msg.card.image}` : null} mine={mine} p={p}
              onLongPress={hold} />
          )}
          {/* Photos and videos on their way say it on the picture; the line stays for files, and for Retry / Discard after a failure. */}
          {!!upload && (upload.failed || !images.length) && <UploadLine upload={upload} p={p} />}
          {isVoice ? (msg.archiveStatus === 'archived' && (
            <Pressable onPress={onOpenArchive} accessibilityRole="button" accessibilityLabel={t.archivedBadge} hitSlop={10} style={{ alignSelf: 'flex-end' }}><Icon name="sparkle" size={13} color={p.gold} /></Pressable>
          )) : bare ? (
            <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', marginTop: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: mine ? p.mine : p.other }}>{meta}</View>
          ) : !inline && !onPicture && <View style={{ alignSelf: 'flex-end', marginTop: 2 }}>{meta}</View>}
        </View>
        {inline && <View style={{ position: "absolute", end: 10, bottom: 6 }}>{meta}</View>}
        {onPicture && <View style={{ position: 'absolute', end: 9, bottom: 9, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 9, backgroundColor: 'rgba(0,0,0,0.42)' }}>{metaRow('#ffffff', true)}</View>}
      </View>
      </View>

      {/* Reactions hang under the bubble, the way WhatsApp places them. */}
      {grouped.length > 0 && (
        <View style={{ flexDirection: 'row', gap: 4, marginTop: -5, paddingHorizontal: 8, alignSelf: mine ? 'flex-end' : 'flex-start' }}>
          {grouped.map(r => (
            <View key={r.e} style={[{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill,
              backgroundColor: p.card, borderWidth: 1, borderColor: r.mine ? p.green : p.line }, elevation(p, 1)]}>
              <Text style={{ fontSize: 13 }}>{r.e}</Text>
              {r.n > 1 && <Text style={{ fontSize: 11, ...font.medium, color: p.muted }}>{r.n}</Text>}
            </View>
          ))}
        </View>
      )}
      {/* While choosing messages a tap anywhere on one chooses it: this layer sits over links, players, cards and
          photos so none of them acts, and the touch goes to the bubble's own press (toggle). */}
      {/* collapsable={false}: an empty view is otherwise flattened away on Android and would not be there to touch. */}
      {/* zIndex / elevation: the bubble itself has an elevation (its shadow), which on Android would lift it above this. */}
      {selecting && <View collapsable={false} style={[StyleSheet.absoluteFill, { zIndex: 10, elevation: 10 }]} />}
    </Pressable>
    </SwipeToReply>
    </View>
    </View>
  );
});

/** The bubble's tail, drawn beside its corner. Mirrored for the other side, and again in a right-to-left layout. */
function Tail({ colour, mine, top }: { colour: string; mine: boolean; top: boolean }) {
  const flip = mine === I18nManager.isRTL;
  return (
    <View pointerEvents="none" style={[{ position: 'absolute', width: 12, height: 14, transform: [{ scaleX: flip ? -1 : 1 }] }, top ? { top: 0 } : { bottom: 0 }, mine ? { end: top ? -8 : -5 } : { start: top ? -8 : -5 }]}>
      <Svg width={12} height={14} viewBox="0 0 12 14"><Path fill={colour} d={top ? 'M0 0h10.5c1.300 0 1.900 1.300 1.100 2.300L4 12V14H0z' : 'M0 0h6.500c.2 6 1.700 10.200 5.200 13.200-4.200 1.200-8.200.5-11.700-2.200z'} /></Svg>
    </View>
  );
}

/** The date a run of messages belongs to: Today, Yesterday, or the date itself. */
export function DayDivider({ iso, p }: { iso: string; p: Palette }) {
  const d = toDate(iso);
  const day = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const now = new Date();
  const yest = new Date(now.getTime() - 86400_000);
  const label = day(d) === day(now) ? t.today : day(d) === day(yest) ? t.yesterday
    : fmtDate(d, d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <View style={[{ alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 9, backgroundColor: p.composer + 'f2',
      marginVertical: space.md }, elevation(p, 1)]}>
      <Text style={{ fontSize: 12.5, ...font.medium, color: p.muted }}>{label}</Text>
    </View>
  );
}

/**
 * A system line (the agent was switched on, someone joined): a small, flat, centred notice the
 * way phone chats show them, in the same quiet pill as the date.
 */
export function SystemNote({ text, p }: { text: string; p: Palette }) {
  return (
    <View style={[{ alignSelf: 'center', maxWidth: '86%', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 9, backgroundColor: p.composer + 'f2', marginVertical: space.sm }, elevation(p, 1)]}>
      <Text style={{ fontSize: 12.5, lineHeight: 17, ...font.regular, color: p.muted, textAlign: 'center' }}>{text}</Text>
    </View>
  );
}


/** A photo from an encrypted chat: its preview (made on the sender's phone, inside the message) at once, then the
 *  full picture once it is downloaded and decrypted here. A video shows its preview with the play mark over it. */
function EncImage({ att, ratio }: { att: import('./api').Attachment; ratio: number }) {
  const p = usePalette();
  const { uri } = useEncryptedImage(att);
  return uri
    ? <Image source={{ uri }} accessibilityLabel={att.kind === 'video' ? t.attachVideo : t.photo} style={{ width: '100%', aspectRatio: ratio }} resizeMode="cover" />
    : <View accessibilityLabel={att.kind === 'video' ? t.attachVideo : t.photo} style={{ width: '100%', aspectRatio: ratio, backgroundColor: p.line, alignItems: 'center', justifyContent: 'center' }}>{att.kind !== 'video' && <Icon name="lock" size={18} color={p.muted} />}</View>;
}

/** Photos in one message, laid out as an album: one photo keeps its own shape; two sit side by side in a shape taken
 *  from them (or stacked, when both are wide); three or more are squares, two to a row, and an odd last one spans the
 *  row in its own shape. */
type Dims = { w?: number | null; h?: number | null };
const shape = (a: Dims) => (a.w && a.h ? a.w / a.h : 1);
// Two wide photos are stacked, each across the whole bubble: side by side, a landscape picture lost most of itself.
const twoWide = (all: Dims[]) => all.length === 2 && all.every(a => shape(a) > 1.15);
function isFullTile(i: number, all: Dims[]) { const n = all.length; return n === 1 || twoWide(all) || (n > 2 && n % 2 === 1 && i === n - 1); }
function tileRatio(a: Dims, i: number, all: Dims[]) {
  const n = all.length;
  // A tall picture is cropped to 3:4, as WhatsApp does: it showed at up to 5:3 tall and filled the screen.
  if (n === 1 || twoWide(all)) return a.w && a.h ? Math.max(0.75, Math.min(1.8, shape(a))) : 4 / 3;
  // Two side by side share one shape, taken from the photos themselves (two squares stay square; it was a fixed tall
  // 0.8, which cut the sides off square and wide pictures).
  if (n === 2) return Math.max(0.75, Math.min(1.25, (shape(all[0]) + shape(all[1])) / 2));
  return isFullTile(i, all) ? (a.w && a.h ? Math.max(0.75, Math.min(1.8, shape(a))) : 2) : 1;
}

/** The light that passes over a bubble jumped to: on at once, gone in a second. */
function Glow({ dark }: { dark: boolean }) {
  const o = useRef(new Animated.Value(1)).current;
  useEffect(() => { Animated.timing(o, { toValue: 0, duration: 1100, delay: 450, useNativeDriver: true }).start(); }, [o]);
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 5, opacity: o, backgroundColor: dark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.09)' }]} />;
}

// One emoji: a pictograph with what may follow it (skin tone, variation, keycap, joined parts), or a flag.
const EMOJI = /^(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*)/u;
/** How many emoji the text is made of, if it is only 1 to 3 emoji (spaces allowed between); otherwise 0. */
export function emojiCount(body?: string | null): number {
  let rest = (body ?? '').replace(/\s+/g, '');
  let n = 0;
  while (rest) { const m = EMOJI.exec(rest); if (!m) return 0; rest = rest.slice(m[0].length); if (++n > 3) return 0; }
  return n;
}

/** 4000 → "0:04", 754000 → "12:34", 3723000 → "1:02:03". */
function clock(ms: number): string {
  const t = Math.round(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
