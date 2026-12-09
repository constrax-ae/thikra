// Message requests, the phone's counterparts of the web's RequestBar (CircleView.tsx) and requests list (ChatList.tsx):
// someone you share no circle or group with wrote first. Until you answer, the box is replaced by the four answers;
// they do not see that you read their messages. Accepting turns it into an ordinary chat; declining, blocking and
// reporting take it out of your list.
import { useState } from 'react';
import { View } from 'react-native';
import { api, ApiError, type Chat } from './api';
import { askConfirm, toast } from './feedback';
import { iso, t } from './i18n';
import { Icon } from './icons';
import { Button, Muted, Sheet, SheetRow, Txt } from './ui';
import { radius, space, usePalette, elevation } from './theme';

export function RequestBar({ circleId, name, chatName, encrypted, lastText, onAccepted, onGone }:
  { circleId: number; name: string;
    /** The group's name, when this is an invitation into a group rather than a one-to-one message request. */
    chatName?: string;
    encrypted: boolean; lastText: string; onAccepted: () => void; onGone: () => void }) {
  const p = usePalette();
  const [busy, setBusy] = useState<'' | 'accept' | 'decline' | 'block' | 'report'>('');
  const [reporting, setReporting] = useState(false);
  const group = !!chatName;
  const fill = (s: string) => s.replace('{name}', iso(name)).replace('{chat}', iso(chatName ?? ''));
  async function answer(kind: 'accept' | 'decline' | 'block' | 'report', reason?: string) {
    setBusy(kind);
    try {
      if (kind === 'accept') { await api(`/requests/${circleId}/accept`, { body: {} }); toast(t.req.accepted); onAccepted(); }
      else if (kind === 'report') {
        // An encrypted chat's words are not on the server: the reporter's phone sends what it shows (the web's rule).
        await api(`/requests/${circleId}/report`, { body: { reason, ...(encrypted ? { snapshot: lastText.slice(0, 1000) } : {}) } });
        toast(t.req.reported); onGone();
      } else { await api(`/requests/${circleId}/decline`, { body: { block: kind === 'block' } }); toast(kind === 'block' ? t.req.blocked : t.req.declined); onGone(); }
    } catch (e) { toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed); setBusy(''); }
  }
  return (
    <View accessibilityLabel={group ? t.req.groupTitle : t.req.title} style={[{ margin: space.md, padding: space.lg, borderRadius: radius.lg, backgroundColor: p.card, borderWidth: 1, borderColor: p.line, gap: space.md }, elevation(p, 1)]}>
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <View style={{ width: 40, height: 40, borderRadius: radius.md, backgroundColor: `${p.gold}26`, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={group ? 'group' : 'envelope'} size={20} color={p.goldDark} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt weight="medium">{fill(group ? t.req.groupBanner : t.req.banner)}</Txt>
          <Muted>{group ? t.req.groupBannerHelp : t.req.bannerHelp}</Muted>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        <Button label={t.req.accept} icon="check" busy={busy === 'accept'} disabled={!!busy} onPress={() => answer('accept')} style={{ flexGrow: 1, flexBasis: '45%' }} />
        <Button label={t.req.decline} kind="ghost" icon="x" busy={busy === 'decline'} disabled={!!busy} onPress={() => answer('decline')} style={{ flexGrow: 1, flexBasis: '45%' }} />
        <Button label={t.req.block} kind="ghost" icon="ban" busy={busy === 'block'} disabled={!!busy} style={{ flexGrow: 1, flexBasis: '45%' }}
          onPress={async () => { if (await askConfirm({ title: t.req.block, body: fill(t.req.blockConfirm), ok: t.req.block, danger: true })) void answer('block'); }} />
        <Button label={t.req.report} kind="ghost" icon="alert" disabled={!!busy} onPress={() => setReporting(true)} style={{ flexGrow: 1, flexBasis: '45%' }} />
      </View>
      <Sheet open={reporting} onClose={() => setReporting(false)} title={fill(t.req.reportTitle)}>
        <Muted style={{ marginBottom: space.sm }}>{t.req.reportHelp}</Muted>
        {Object.entries(t.reportReasons).map(([k, label]) => (
          <SheetRow key={k} icon="alert" label={label} onPress={() => { setReporting(false); void answer('report', k); }} />
        ))}
      </Sheet>
    </View>
  );
}

/** The requests waiting, opened from the row above the chat list. */
export function RequestsSheet({ open, onClose, requests, onOpen }: { open: boolean; onClose: () => void; requests: Chat[]; onOpen: (c: Chat) => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={t.req.title}>
      <Muted style={{ marginBottom: space.sm }}>{t.req.help}</Muted>
      {requests.length === 0 ? <Muted style={{ textAlign: 'center', padding: space.lg }}>{t.req.none}</Muted> : requests.map(c => (
        <SheetRow key={c.id} label={c.name} chevron onPress={() => { onClose(); onOpen(c); }} />
      ))}
      <Button label={t.close} kind="ghost" onPress={onClose} style={{ marginVertical: space.sm }} />
    </Sheet>
  );
}

