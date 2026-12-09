import { memo, useEffect, useRef, useState } from 'react';
import { textScale, usePrefs } from './prefs';
import { alignOwn } from './textDir';
import { ActivityIndicator, Alert, Animated, Easing, I18nManager, Image, PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { mediaSource, openFile, type Member, type Msg } from './api';
import { locale, t, cardWord, isRtl } from './i18n';
import { Formatted } from './Formatted';
import { VoiceNote } from './Voice';
import { PollBubble } from './Poll';
import { StickerView } from './Stickers';
import { ContactCard, LinkCard, LiveCard, LocationCard, previewsOn } from './Cards';
import { ViewOnceBubble } from './ViewOnce';
import { openEncryptedFile, useEncryptedImage } from './media';
import { Icon } from './icons';
import { colorOf, elevation, font, move, radius, space, usePalette, type Palette, NATIVE_DRIVER } from './theme';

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
  const pan = useRef(PanResponder.create({
    // Capture: the bubble's own Pressable holds the touch from the start, so a sideways drag is taken here, before it.
    onMoveShouldSetPanResponderCapture: (_e, g) => !!swipeRef.current && dir * g.dx > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { fired.current = false; },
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
      <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, start: 8, justifyContent: 'center',
        opacity: x.interpolate({ inputRange: dir > 0 ? [0, 60] : [-60, 0], outputRange: dir > 0 ? [0, 1] : [1, 0], extrapolate: 'clamp' }) }}>
        <Icon name="reply" size={20} color={color} />
      </Animated.View>
      <Animated.View {...pan.panHandlers} style={{ transform: [{ translateX: x }] }}>{children}</Animated.View>
    </View>
  );
}

export const toDate = (iso: string) => new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z');
const hhmm = (iso: string) => { const d = toDate(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }); };
const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Under a send on its way: "Sending 45% · Cancel", or after a failure "Not sent · Retry · Discard" (the photos stay until one is chosen). */
function UploadLine({ upload, p }: { upload: { progress: number; failed?: boolean; waiting?: boolean; cancel: () => void; retry: () => void }; p: Palette }) {
  const link = (label: string, onPress: () => void, color: string) => (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={10} style={({ pressed }) => [{ minHeight: 28, justifyContent: 'center' }, pressed && { opacity: 0.6 }]}>
      <Text style={{ fontSize: 13, fontFamily: font.bold, color }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: 6, flexWrap: 'wrap' }} accessibilityLiveRegion="polite">
      {upload.failed ? <>
        <Text style={{ fontSize: 13, fontFamily: font.medium, color: p.danger }}>{t.upl.failed}</Text>
        {link(t.upl.retry, upload.retry, p.green)}
        {link(t.upl.discard, upload.cancel, p.muted)}
      </> : <>
        <Text style={{ fontSize: 13, fontFamily: font.regular, color: p.muted, fontVariant: ['tabular-nums'] }}>{upload.waiting ? t.upl.waiting : t.upl.sending.replace('{n}', String(Math.round(upload.progress * 100)))}</Text>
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
  return <Icon name={delivered || read ? 'check-double' : 'check'} size={15} color={read ? '#0b7fb3' : p.muted} label={read ? t.tick.read : delivered ? t.tick.delivered : t.tick.sent} />;
}

/**
 * One message.
 *
 * Consecutive messages from the same person within five minutes are one block: only the
 * first carries the name and only the last carries a tail, which is what makes a chat read
 * as speech rather than as a list of rows.
 */
export const Bubble = memo(function Bubble(
  { msg, mine, showAuthor, lastOfBlock, members, meId, isGroup, dark, p, onLongPress, onOpenArchive, onRetry, onSwipeReply, onJump, selecting = false, selected = false, onToggle, onOpenPhoto, onOpenVideo, onChanged, circleId = 0, upload }:
  {
    /** Photos or files on their way from this phone: how far, and cancel / retry. */
    upload?: { progress: number; failed?: boolean; waiting?: boolean; cancel: () => void; retry: () => void };
    msg: Msg; mine: boolean; showAuthor: boolean; lastOfBlock: boolean; members: Member[]; meId: number;
    isGroup: boolean; dark: boolean; p: Palette; onLongPress: (m: Msg) => void; onOpenArchive?: () => void; onRetry?: (m: Msg) => void;
    /** Swiped to reply; tapped the quote (jump to what it answers). */
    onSwipeReply?: (m: Msg) => void; onJump?: (id: number) => void;
    /** Choosing messages: a tap ticks this one (and nothing else happens). */
    selecting?: boolean; selected?: boolean; onToggle?: (m: Msg) => void;
    /** A photo tapped: open the full-screen viewer at it. */
    onOpenPhoto?: (a: import('./api').Attachment) => void;
    onOpenVideo?: (a: import('./api').Attachment) => void;
    /** Something about this message changed here (a view-once was opened): reload. */
    onChanged?: () => void;
    circleId?: number;
  },
) {
  // The person's text size (Appearance) reaches the message text too: it was fixed at 16, so "Larger" grew everything but the messages (T33).
  const k = textScale(usePrefs().textSize);
  const { width } = useWindowDimensions();
  const maxW = Math.min(width * 0.8, 420);
  // Start/End, not Left/Right, so the tail follows the speaker's side in right-to-left languages too.
  const tail = lastOfBlock ? (mine ? { borderBottomEndRadius: 6 } : { borderBottomStartRadius: 6 }) : null;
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
  const meta = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      {msg.starred && <Icon name="star-fill" size={11} color={p.goldDark} />}
      {!!msg.editedAt && <Text style={{ fontSize: 11, fontFamily: font.regular, color: p.muted }}>{t.edited}</Text>}
      <Text style={{ fontSize: 11, fontFamily: font.regular, color: p.muted }}>{hhmm(msg.createdAt)}</Text>
      {mine && <Ticks msg={msg} members={members} meId={meId} p={p} />}
    </View>
  );
  const flush = images.length > 0 && !msg.replyTo && !(showAuthor && !mine && isGroup);
  // A sticker stands on its own (no bubble behind it), unless it answers something.
  const sticker = msg.card?.type === 'sticker' && !msg.deleted ? msg.card : null;
  const bare = !!sticker && !msg.replyTo;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
    {selecting && (
      <Pressable onPress={() => onToggle?.(msg)} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} hitSlop={10}
        style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: selected ? p.brand : p.muted, backgroundColor: selected ? p.brand : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {selected && <Icon name="check" size={14} color={p.onBrand} />}
      </Pressable>
    )}
    <View style={{ flex: 1 }}>
    <SwipeToReply color={p.green} onSwipe={!selecting && onSwipeReply && !msg.pending && !msg.undecryptable && !msg.waiting ? () => onSwipeReply(msg) : undefined}>
    <Pressable onPress={selecting ? () => onToggle?.(msg) : msg.failed && onRetry ? () => onRetry(msg) : undefined} onLongPress={() => { if (selecting) onToggle?.(msg); else if (!msg.pending) onLongPress(msg); }} delayLongPress={280} accessibilityRole="button" accessibilityHint={t.longPressHint}
      // A photo or video sent without a caption has no text to read: the screen reader said only the time ("6:06 pm").
      accessibilityLabel={images.length && !msg.body && !msg.deleted ? `${images.every(a => a.kind === 'video') ? t.attachVideo : t.photo}${images.length > 1 ? ` (${images.length})` : ''}, ${hhmm(msg.createdAt)}` : undefined}
      style={({ pressed }) => [{ maxWidth: maxW, alignSelf: mine ? 'flex-end' : 'flex-start', marginBottom: lastOfBlock ? space.sm + 2 : 3 }, pressed && { opacity: 0.88 }]}>
      <View style={[
        { borderRadius: 18, paddingHorizontal: 12, paddingTop: 7, paddingBottom: 6, borderWidth: StyleSheet.hairlineWidth,
          backgroundColor: mine ? p.mine : p.other, borderColor: mine ? p.mineEdge : p.otherEdge, overflow: 'hidden' },
        flush && { paddingHorizontal: 4, paddingTop: 4 },
        tail, !bare && elevation(p, 1),
        bare && { backgroundColor: 'transparent', borderWidth: 0, paddingHorizontal: 0, paddingTop: 0 },
      ]}>
        {showAuthor && !mine && isGroup && (
          <Text style={{ fontSize: 13, fontFamily: font.heavy, marginBottom: 2, color: colorOf(msg.userId, dark) }}>{msg.author}</Text>
        )}

        {/* What this answers: a coloured bar and a one-line quote. */}
        {!!msg.replyTo && (
          <Pressable onPress={onJump ? () => onJump(msg.replyTo!.id) : undefined} accessibilityRole="button" style={{ borderStartWidth: 3, borderStartColor: p.green, paddingHorizontal: space.sm, paddingVertical: 4, marginBottom: 6, backgroundColor: mine ? '#0000000d' : p.greenSoft, borderRadius: radius.sm }}>
            <Text numberOfLines={1} style={{ fontSize: Math.round(12 * k), fontFamily: font.heavy, color: p.green }}>{quotedAuthor(msg.replyTo.author, members, meId)}</Text>
            <Text numberOfLines={1} style={[{ fontSize: Math.round(13 * k), fontFamily: font.regular, color: p.muted }, alignOwn(msg.replyTo.text)]}>
              {msg.replyTo.kind === 'voice' ? t.voice : msg.replyTo.text || cardWord(msg.replyTo.card) || t.photo}
            </Text>
          </Pressable>
        )}

        {/* Photos at full size: the 320px thumbnail is visibly soft at bubble width on a phone screen. */}
        {images.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3, marginBottom: msg.body ? 6 : 2 }}>
            {images.map((a, i) => { const r = tileRatio(a, i, images), full = isFullTile(i, images), fit = tileFit(a, r); return (
              <Pressable key={a.id} disabled={selecting || !!a.localUri} onPress={() => (a.kind === 'video' ? onOpenVideo?.(a) : onOpenPhoto?.(a))} onLongPress={() => { if (!msg.pending) onLongPress(msg); }} delayLongPress={280}
                accessibilityRole="imagebutton" accessibilityLabel={`${a.kind === 'video' ? t.attachVideo : t.photo}${images.length > 1 ? ` ${i + 1}/${images.length}` : ''}`}
                style={{ width: full ? maxW - 10 : (maxW - 13) / 2, borderRadius: 14, overflow: 'hidden', backgroundColor: p.line }}>
                {a.localUri ? (
                  // On its way: the picture from this phone, dimmed, with a spinner until the server has it.
                  <View>
                    <Image source={{ uri: a.localUri }} style={{ width: '100%', aspectRatio: r, opacity: 0.6 }} resizeMode={fit} />
                    {!msg.failed ? (
                      <View style={{ position: 'absolute', alignSelf: 'center', top: '34%', alignItems: 'center', gap: 4 }}>
                        <ActivityIndicator color="#fff" size="large" accessibilityLabel={t.tick.sending} />
                        {!!upload && <Text style={{ color: '#fff', fontSize: 13, fontFamily: font.bold, fontVariant: ['tabular-nums'], textShadowColor: '#0008', textShadowRadius: 4 }}>{Math.round(upload.progress * 100)}%</Text>}
                      </View>
                    ) : (
                      <View style={{ position: 'absolute', alignSelf: 'center', top: '38%', width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name="refresh" size={20} color="#fff" />
                      </View>
                    )}
                  </View>
                ) : a.enc ? <EncImage att={a} ratio={r} fit={fit} /> : (
                <Image source={mediaSource(`/api/media/${a.kind === 'video' ? (a.thumb ?? a.id) : a.id}`)} accessibilityLabel={a.kind === 'video' ? t.attachVideo : t.photo}
                  style={{ width: '100%', aspectRatio: r }} resizeMode={fit} />)}
                {a.kind === 'video' && !a.localUri && (
                  <View style={{ position: 'absolute', alignSelf: 'center', top: '42%', width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="play" size={20} color="#fff" />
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
            style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: mine ? '#0000000d' : p.paper, marginBottom: 4, minWidth: 200 }, pressed && { opacity: 0.7 }]}>
            <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="file" size={20} color={p.green} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontSize: 14, fontFamily: font.medium, color: p.ink }}>{f.name ?? t.attachFile}</Text>
              <Text style={{ fontSize: 11, fontFamily: font.regular, color: p.muted }}>{(f.name?.split('.').pop() ?? '').toUpperCase() || t.attachFile}</Text>
            </View>
            <Icon name="down" size={18} color={p.muted} />
          </Pressable>
        ))}

        <View style={flush ? { paddingHorizontal: 8 } : undefined}>
          {msg.undecryptable || msg.waiting
            // Drawn the way message text is (Formatted, same size and line height): on its own Text with a different line height,
            // Android measured the line short and cut its last word ("… على هذا" without "الجهاز").
            ? <Formatted text={msg.waiting ? t.encWaiting : t.encCantRead} style={{ fontSize: Math.round(16 * k), fontFamily: font.regular, fontStyle: isRtl ? 'normal' : 'italic', color: p.muted, lineHeight: Math.round(23 * k), writingDirection: 'auto' }} />
            : msg.viewOnce
            ? <ViewOnceBubble msg={msg} mine={mine} meId={meId} p={p} onChanged={() => onChanged?.()} />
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
            : !!msg.body && <Formatted text={msg.body} mentions={msg.mentions} onLinkLongPress={() => { if (selecting) onToggle?.(msg); else if (!msg.pending) onLongPress(msg); }} style={{ fontSize: Math.round(16 * k), fontFamily: font.regular, color: p.ink, lineHeight: Math.round(23 * k), ...alignOwn(msg.body) }} />}

          {msg.card?.type === 'link' && !msg.deleted && previewsOn() && (
            <LinkCard url={msg.card.url} title={msg.card.title} description={msg.card.description} site={msg.card.site}
              image={msg.card.image && !msg.encrypted ? `/api/media/${msg.card.image}` : null} mine={mine} p={p}
              onLongPress={() => { if (selecting) onToggle?.(msg); else if (!msg.pending) onLongPress(msg); }} />
          )}
          {!!upload && <UploadLine upload={upload} p={p} />}
          {(!isVoice || msg.archiveStatus === 'archived') && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: msg.archiveStatus === 'archived' ? 'stretch' : 'flex-end', marginTop: 4 }}>
            {/* The agent kept this one: a small gold tag beside the time, the way to it in the archive. */}
            {msg.archiveStatus === 'archived' && (
              <>
                <Pressable onPress={onOpenArchive} accessibilityRole="button" accessibilityLabel={t.archivedBadge} hitSlop={8}
                  style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 22, paddingHorizontal: 8, borderRadius: 11,
                    backgroundColor: '#c79a3b26' }, pressed && { opacity: 0.7 }]}>
                  <Icon name="sparkle" size={11} color={p.goldDark} />
                  <Text style={{ fontSize: 11, fontFamily: font.bold, color: p.goldDark }}>{t.archivedBadge}</Text>
                </Pressable>
                <View style={{ flex: 1, minWidth: space.md }} />
              </>
            )}
            {!isVoice && meta}
          </View>}
        </View>

      </View>

      {/* Reactions hang under the bubble, the way WhatsApp places them. */}
      {grouped.length > 0 && (
        <View style={{ flexDirection: 'row', gap: 4, marginTop: -6, paddingHorizontal: 8, alignSelf: mine ? 'flex-end' : 'flex-start' }}>
          {grouped.map(r => (
            <View key={r.e} style={[{ flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill,
              backgroundColor: p.card, borderWidth: 1, borderColor: r.mine ? p.green : p.line }, elevation(p, 1)]}>
              <Text style={{ fontSize: 13 }}>{r.e}</Text>
              {r.n > 1 && <Text style={{ fontSize: 11, fontFamily: font.medium, color: p.muted }}>{r.n}</Text>}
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

/** The date a run of messages belongs to: Today, Yesterday, or the date itself. */
export function DayDivider({ iso, p }: { iso: string; p: Palette }) {
  const d = toDate(iso);
  const day = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const now = new Date();
  const yest = new Date(now.getTime() - 86400_000);
  const label = day(d) === day(now) ? t.today : day(d) === day(yest) ? t.yesterday
    : d.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  return (
    <View style={[{ alignSelf: 'center', paddingHorizontal: space.md, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: p.card,
      borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, marginVertical: space.md }, elevation(p, 1)]}>
      <Text style={{ fontSize: 11, fontFamily: font.medium, color: p.muted }}>{label}</Text>
    </View>
  );
}

/**
 * A system line (the agent was switched on, someone joined): a small, flat, centred notice the
 * way phone chats show them — a soft tint, the agent's spark inline before the words.
 */
export function SystemNote({ text, p }: { text: string; p: Palette }) {
  return (
    <View style={{ alignSelf: 'center', maxWidth: '82%', flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: 12, paddingVertical: 7,
      borderRadius: 12, backgroundColor: '#c79a3b1f', marginVertical: space.sm }}>
      <View style={{ paddingTop: 2 }}><Icon name="sparkle" size={13} color={p.goldDark} /></View>
      <Text style={{ flexShrink: 1, fontSize: 12.5, lineHeight: 18, fontFamily: font.medium, color: p.goldDark, textAlign: 'center' }}>{text}</Text>
    </View>
  );
}


/** A photo from an encrypted chat: its preview (made on the sender's phone, inside the message) at once, then the
 *  full picture once it is downloaded and decrypted here. A video shows its preview with the play mark over it. */
function EncImage({ att, ratio, fit = 'cover' }: { att: import('./api').Attachment; ratio: number; fit?: 'cover' | 'contain' }) {
  const p = usePalette();
  const { uri } = useEncryptedImage(att);
  return uri
    ? <Image source={{ uri }} accessibilityLabel={att.kind === 'video' ? t.attachVideo : t.photo} style={{ width: '100%', aspectRatio: ratio }} resizeMode={fit} />
    : <View accessibilityLabel={att.kind === 'video' ? t.attachVideo : t.photo} style={{ width: '100%', aspectRatio: ratio, backgroundColor: p.line, alignItems: 'center', justifyContent: 'center' }}>{att.kind !== 'video' && <Icon name="lock" size={18} color={p.muted} />}</View>;
}

/** Photos in one message, laid out as an album: one photo keeps its own shape; two sit side by side in a shape taken
 *  from them (or stacked, when both are wide); three or more are squares, two to a row, and an odd last one spans the
 *  row in its own shape. A photo whose shape is far from its tile is shown whole inside it rather than cut to fill it. */
type Dims = { w?: number | null; h?: number | null };
const shape = (a: Dims) => (a.w && a.h ? a.w / a.h : 1);
// Two wide photos are stacked, each across the whole bubble: side by side, a landscape picture lost most of itself.
const twoWide = (all: Dims[]) => all.length === 2 && all.every(a => shape(a) > 1.15);
function isFullTile(i: number, all: Dims[]) { const n = all.length; return n === 1 || twoWide(all) || (n > 2 && n % 2 === 1 && i === n - 1); }
function tileRatio(a: Dims, i: number, all: Dims[]) {
  const n = all.length;
  if (n === 1 || twoWide(all)) return a.w && a.h ? Math.max(0.6, Math.min(1.8, shape(a))) : 4 / 3;
  // Two side by side share one shape, taken from the photos themselves (two squares stay square; it was a fixed tall
  // 0.8, which cut the sides off square and wide pictures).
  if (n === 2) return Math.max(0.75, Math.min(1.25, (shape(all[0]) + shape(all[1])) / 2));
  return isFullTile(i, all) ? (a.w && a.h ? Math.max(0.75, Math.min(1.8, shape(a))) : 2) : 1;
}
// Within 15% of its tile's shape it fills the tile (a sliver trimmed); further off, it is shown whole: a tall photo in a
// square lost its top and bottom, a panorama its ends.
function tileFit(a: Dims, r: number): 'cover' | 'contain' {
  return a.w && a.h && Math.abs(shape(a) / r - 1) > 0.15 ? 'contain' : 'cover';
}
