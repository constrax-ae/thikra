// The parts of a chat's info page (ChatInfo.tsx) that stand on their own: the invite card and how long its link lives, a
// member's menu, deleting a group, and one photo full screen.
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, Modal, Platform, Pressable, Share, View, useWindowDimensions } from 'react-native';
import { TextInput } from './Text';
import * as Clipboard from 'expo-clipboard';
import { Contact } from 'expo-contacts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ViewerItem } from './Viewer';
import { useEncryptedImage } from './media';
import { api, type Chat, type CircleDetail } from './api';
import { API_URL } from './config';
import { askConfirm } from './feedback';
import { alignStart, iso, locale, ltr, t } from './i18n';
import { Icon } from './icons';
import { Avatar, Button, IconButton, Muted, Sheet, SheetRow, Txt } from './ui';
import { elevation, radius, space, usePalette } from './theme';

const digits = (n: string) => n.replace(/[^\d+]/g, '');
const international = (n: string) => { const d = digits(n); return d.startsWith('+') ? d.slice(1) : d.startsWith('00') ? d.slice(2) : null; };   // wa.me needs the country code

/**
 * Invite people. The code and the link, copy and share, and the phone's own contact picker
 * (the app never reads the address book: what you pick only opens an SMS or WhatsApp with
 * the link in it). A manager can replace the code, which cancels the old one.
 */
export function InviteCard({ chat, detail, manager, reload }: { chat: Chat; detail: CircleDetail; manager: boolean; reload: () => void }) {
  const p = usePalette();
  const [picked, setPicked] = useState<Array<{ name: string; number: string }>>([]);
  const [note, setNote] = useState('');
  const link = `${API_URL}/#/join/${detail.inviteCode}`;
  const text = t.inviteText.replace('{name}', detail.name).replace('{link}', link);
  const flash = (s: string) => { setNote(s); setTimeout(() => setNote(''), 1600); };

  async function pick() {
    try {
      const c = await Contact.presentPicker();
      if (!c) return;
      const phones = (await c.getPhones()).filter(x => x.number);
      if (!phones.length) { flash(t.noNumber); return; }
      const name = await c.getFullName();
      const number = phones[0].number!;
      // The same person picked again: already in the list, not a second row.
      setPicked(prev => (prev.some(x => digits(x.number) === digits(number)) ? prev : [...prev, { name: name || number, number }]));
    } catch { flash(t.failed); }
  }
  const sms = (x: { number: string }) => Linking.openURL(`sms:${digits(x.number)}${Platform.OS === 'ios' ? '&' : '?'}body=${encodeURIComponent(text)}`);
  const whatsapp = (x: { number: string }) => { const w = international(x.number); if (w) Linking.openURL(`https://wa.me/${w}?text=${encodeURIComponent(text)}`); };
  async function regenerate() {
    try { await api(`/circles/${chat.id}/invite/regenerate`, { method: 'POST', body: {} }); reload(); flash(t.saved); } catch { flash(t.failed); }
  }

  const W = '#ffffff';
  return (
    <View style={{ gap: space.sm }}>
      <View style={[{ borderRadius: radius.lg + 4, backgroundColor: p.deep, padding: space.lg, gap: space.md, overflow: 'hidden' }, elevation(p, 2)]}>
        <View pointerEvents="none" style={{ position: 'absolute', right: -60, top: -70, width: 200, height: 200, borderRadius: 100, backgroundColor: '#c79a3b', opacity: 0.1 }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="group" size={22} color="#d9fdd3" />
          </View>
          <View style={{ flex: 1 }}>
            <Txt weight="medium" style={{ color: W }}>{t.inviteTitle}</Txt>
            <Txt size="small" style={{ color: '#ffffffb3' }}>{t.shareCode}</Txt>
          </View>
          {manager && (
            <Pressable onPress={regenerate} hitSlop={8} accessibilityRole="button" accessibilityLabel={t.regenerate}
              style={({ pressed }) => [{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff1f' }, pressed && { opacity: 0.7 }]}>
              <Icon name="refresh" size={17} color={W} />
            </Pressable>
          )}
        </View>

        {/* The code, with copy built in. */}
        <Pressable onPress={() => { void Clipboard.setStringAsync(detail.inviteCode ?? ''); flash(t.copied); }} accessibilityRole="button" accessibilityLabel={t.copy}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.md, borderRadius: radius.md + 2,
            backgroundColor: '#00000033' }, pressed && { opacity: 0.8 }]}>
          <Txt selectable weight="heavy" style={{ flex: 1, color: W, fontSize: 22, letterSpacing: 5, textAlign: 'center' }}>{detail.inviteCode}</Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Icon name={note === t.copied ? 'check' : 'copy'} size={16} color="#d9fdd3" />
            <Txt size="caption" weight="heavy" style={{ color: '#d9fdd3' }}>{note === t.copied ? t.copied : t.copy}</Txt>
          </View>
        </Pressable>

        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Pressable onPress={pick} accessibilityRole="button" accessibilityLabel={t.inviteFromContacts}
            style={({ pressed }) => [{ flex: 1, height: 46, borderRadius: radius.md + 2, backgroundColor: W, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }, pressed && { opacity: 0.85 }]}>
            <Icon name="group" size={17} color="#15603e" />
            <Txt size="small" weight="heavy" numberOfLines={1} style={{ color: '#15603e' }}>{t.inviteContactsShort}</Txt>
          </Pressable>
          <Pressable onPress={() => { void Share.share({ message: text }); }} accessibilityRole="button" accessibilityLabel={t.inviteShare}
            style={({ pressed }) => [{ flex: 1, height: 46, borderRadius: radius.md + 2, backgroundColor: '#ffffff1f', borderWidth: 1, borderColor: '#ffffff33', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }, pressed && { opacity: 0.8 }]}>
            <Icon name="link" size={17} color={W} />
            <Txt size="small" weight="heavy" numberOfLines={1} style={{ color: W }}>{t.inviteShareShort}</Txt>
          </Pressable>
        </View>

        {picked.map((x, i) => (
          <View key={`${x.number}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md, backgroundColor: '#ffffff14' }}>
            <Avatar name={x.name} size={34} />
            <View style={{ flex: 1 }}><Txt size="small" weight="medium" numberOfLines={1} style={{ color: W }}>{iso(x.name)}</Txt><Txt size="caption" style={{ color: '#ffffffa0' }}>{ltr(x.number)}</Txt></View>
            <Pressable onPress={() => sms(x)} style={s.pill(p)}><Txt size="small" weight="medium" color="green">SMS</Txt></Pressable>
            {!!international(x.number) && <Pressable onPress={() => whatsapp(x)} style={s.pill(p)}><Txt size="small" weight="medium" color="green">WhatsApp</Txt></Pressable>}
          </View>
        ))}
        {!!note && note !== t.copied && <Txt size="small" style={{ color: '#d9fdd3' }}>{note}</Txt>}
      </View>
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: space.xs }}>
        <Icon name="lock" size={13} color={p.muted} />
        <Muted style={{ flex: 1, fontSize: 12, lineHeight: 17 }}>{t.invitePrivacy}</Muted>
      </View>
    </View>
  );
}

/** A photo full screen on black, tap anywhere or the close button to go back. */
export function PhotoViewer({ item, onClose }: { item: { uri: string; headers?: Record<string, string> } | null; onClose: () => void }) {
  const inset = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  return (
    <Modal visible={!!item} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
        {item && <Image source={item} style={{ width, height: height * 0.8 }} resizeMode="contain" />}
        <View style={{ position: 'absolute', top: inset.top + 8, right: 12 }}>
          <IconButton name="x" label={t.close} onPress={onClose} style={{ backgroundColor: 'rgba(255,255,255,0.15)' }} />
        </View>
      </Pressable>
    </Modal>
  );
}

const s = { pill: (p: ReturnType<typeof usePalette>) => ({ paddingHorizontal: 12, height: 34, borderRadius: 10, backgroundColor: p.greenSoft, justifyContent: 'center' as const }) };


/**
 * What a tap on a member offers. Only what the server allows is shown: anyone may message a
 * member privately; the owner promotes, demotes and hands the circle over; managers remove
 * members (only the owner removes an admin); the owner can never be removed.
 */
export function MemberSheet({ member, detail, meId, onClose, onMessage, onRole, onTransfer, onRemove }: {
  member: CircleDetail['members'][number] | null; detail: CircleDetail; meId: number; onClose: () => void;
  onMessage: (uid: number) => void; onRole: (uid: number, role: 'admin' | 'member') => void; onTransfer: (uid: number) => void; onRemove: (uid: number) => void;
}) {
  const m = member;
  const self = !!m && m.id === meId;
  const owner = detail.role === 'owner';
  const manager = owner || detail.role === 'admin';
  const canRemove = !!m && !self && m.role !== 'owner' && (owner || (manager && m.role === 'member'));
  // The sheet closes first and the in-app confirmation opens once it is gone (iOS shows one sheet at a time).
  const pending = useRef<{ title: string; body: string; ok: string; fn: () => void } | null>(null);
  const confirm = (title: string, body: string, ok: string, fn: () => void) => { pending.current = { title, body, ok, fn }; onClose(); };
  const closed = () => {
    const c = pending.current; pending.current = null;
    if (c) void askConfirm({ title: c.title, body: c.body, ok: c.ok, danger: true }).then(yes => { if (yes) c.fn(); });
  };
  const isGroup = detail.kind === 'group';
  return (
    <Sheet open={!!m} onClose={onClose} onClosed={closed} title={m?.name}>
      {m && (
        <>
          {!self && detail.kind !== 'direct' && <SheetRow icon="chats" label={t.messagePrivately} onPress={() => { onClose(); onMessage(m.id); }} />}
          {owner && !self && m.role !== 'owner' && (
            <SheetRow icon="shield" label={m.role === 'admin' ? t.demote : t.promote} onPress={() => { onClose(); onRole(m.id, m.role === 'admin' ? 'member' : 'admin'); }} />
          )}
          {owner && !self && m.role !== 'owner' && (
            <SheetRow icon="key" label={t.transferOwner} onPress={() => confirm(t.transferOwner, isGroup ? t.confirmTransferGroup : t.confirmTransfer, t.transferOwner, () => onTransfer(m.id))} />
          )}
          {canRemove && (
            <SheetRow icon="trash" danger label={t.removeMember} onPress={() => confirm(t.removeMember, (isGroup ? t.removeConfirmGroup : t.removeConfirm).replace('{name}', iso(m.name)), t.removeMember, () => onRemove(m.id))} />
          )}
          {self && <Muted style={{ textAlign: 'center', paddingVertical: space.md }}>{t.youInCircle}</Muted>}
        </>
      )}
    </Sheet>
  );
}

/** Deleting a circle: typed name to confirm, as on the web; it can be restored for 90 days. */
export function DeleteCircleSheet({ open, name, group, onClose, onDelete }: { open: boolean; name: string; group?: boolean; onClose: () => void; onDelete: (typed: string) => Promise<void> }) {
  const p = usePalette();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!open) { setTyped(''); setError(''); } }, [open]);
  const ok = typed.trim() === name.trim();
  return (
    <Sheet open={open} onClose={busy ? () => {} : onClose} title={group ? t.deleteGroup : t.deleteCircle}>
      <Muted style={{ lineHeight: 20 }}>{group ? t.deleteGroupWarn : t.deleteCircleWarn}</Muted>
      <Txt weight="heavy" style={{ marginTop: space.sm }}>{name}</Txt>
      <TextInput value={typed} onChangeText={setTyped} autoCapitalize="none" autoCorrect={false} accessibilityLabel={name} placeholder={name} placeholderTextColor={p.muted}
        style={[{ height: 50, borderWidth: 1, borderColor: ok ? p.danger : p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, fontSize: 16, color: p.ink, backgroundColor: p.fill, marginTop: space.sm }, alignStart()]} />
      {!!error && <Txt size="small" color="danger" style={{ marginTop: space.xs }}>{error}</Txt>}
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.md }}>
        <Button label={t.cancel} kind="ghost" onPress={onClose} disabled={busy} style={{ flex: 1 }} />
        <Button label={t.deleteForever} kind="danger" busy={busy} disabled={!ok} style={{ flex: 1 }}
          onPress={async () => { setBusy(true); setError(''); try { await onDelete(typed.trim()); } catch { setError(t.failed); } finally { setBusy(false); } }} />
      </View>
    </Sheet>
  );
}

/** How long the invite link lives: four equal choices across the card; the current one is marked from the time left. */
export function InviteLife({ expiresAt, onPick }: { expiresAt: string | null; onPick: (days: number | null) => void }) {
  const p = usePalette();
  const end = expiresAt ? new Date(expiresAt.replace(' ', 'T') + 'Z') : null;
  const left = end ? (end.getTime() - Date.now()) / 86_400_000 : null;
  // The server sets the end from its own clock; allow a few minutes so a phone clock running behind still lights the chip just picked.
  const current = left === null ? 'none' : left <= 1.01 ? '1' : left <= 7.01 ? '7' : '30';
  const options = [
    { value: 'none', label: t.priv.inviteForever }, { value: '1', label: t.priv.inviteDay1 },
    { value: '7', label: t.priv.inviteDays.replace('{n}', '7') }, { value: '30', label: t.priv.inviteDays.replace('{n}', '30') },
  ];
  return (
    <View style={{ gap: space.sm }}>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: space.sm }}>
        {options.map(o => {
          const on = o.value === current;
          return (
            <Pressable key={o.value} onPress={() => onPick(o.value === 'none' ? null : Number(o.value))} accessibilityRole="radio" accessibilityState={{ checked: on }}
              style={({ pressed }) => ({ flex: 1, minHeight: 44, borderRadius: radius.md + 2, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
                borderWidth: on ? 1.5 : 1, borderColor: on ? p.green : p.line, backgroundColor: on ? p.greenSoft : pressed ? p.fill : p.card })}>
              <Txt size="small" weight={on ? 'heavy' : 'medium'} numberOfLines={1} style={{ color: on ? p.green : p.ink }}>{o.label}</Txt>
            </Pressable>
          );
        })}
      </View>
      {end && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon name="clock" size={14} color={p.muted} />
          <Muted style={{ fontSize: 12.5 }}>{t.priv.inviteEndsOn.replace('{date}', end.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }))}</Muted>
        </View>
      )}
    </View>
  );
}

/** One tile of an encrypted chat's media: the preview decrypted on this phone (a video shows its sender-made preview). */
export function EncTile({ item, onPress }: { item: ViewerItem; onPress: () => void }) {
  const p = usePalette();
  const img = useEncryptedImage(item.att);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={item.att.kind === 'video' ? t.attachVideo : t.photo}
      style={{ flex: 1, overflow: 'hidden', backgroundColor: p.line }}>
      {!!img.uri && <Image source={{ uri: img.uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />}
      {item.att.kind === 'video' && <View style={{ position: 'absolute', left: 6, bottom: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={11} color="#fff" /></View>}
    </Pressable>
  );
}
