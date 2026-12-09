// A group's face and rules, the phone's counterparts of web/src/Groups.tsx (GroupFace, GroupRules).
//  - Face: the photo with a camera badge (managers, or everyone when "Edit group info" is all members), Remove photo,
//    and the description (add / edit).
//  - Rules (managers): who sends messages, who edits the group info, approval for new members with the people waiting.
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { api, ApiError, mediaSource, setGroupPhoto, type CircleDetail } from './api';
import { askConfirm, toast } from './feedback';
import { preparePhoto } from './media';
import { isRtl, t } from './i18n';
import { FORWARD, Icon } from './icons';
import { Avatar, Card, Picker, Toggle, Txt } from './ui';
import { elevation, font, radius, space, usePalette } from './theme';

const fail = (e: unknown) => toast((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed);

export function GroupFace({ circle, canEdit, reload, title }: { circle: CircleDetail; canEdit: boolean; reload: () => void; /** The name line, between the photo and the description. */ title?: ReactNode }) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(circle.description ?? '');
  useEffect(() => { if (!editing) setText(circle.description ?? ''); }, [circle.description, editing]);

  async function pickPhoto() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9, allowsEditing: true, aspect: [1, 1],
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    setBusy(true);
    try {
      // Shrunk and re-drawn on the phone like any photo sent (no location inside).
      const ready = await preparePhoto({ uri: a.uri, name: 'group.jpg', type: a.mimeType ?? 'image/jpeg', isVideo: false, w: a.width, h: a.height }, 'standard');
      await setGroupPhoto(circle.id, ready);
      reload();
    } catch (e) { fail(e); }
    finally { setBusy(false); }
  }
  async function removePhoto() {
    if (!(await askConfirm({ title: t.removePhoto, ok: t.removePhoto, danger: true }))) return;
    try { await api(`/circles/${circle.id}/photo`, { method: 'DELETE' }); reload(); } catch (e) { fail(e); }
  }
  async function saveDescription() {
    try { await api(`/circles/${circle.id}`, { method: 'PATCH', body: { description: text.trim() } }); setEditing(false); reload(); } catch (e) { fail(e); }
  }

  return (
    <View style={{ alignItems: 'center', gap: space.sm, width: '100%' }}>
      <View>
        <Avatar name={circle.name} kind={circle.kind} size={88} photo={circle.photo ? mediaSource(`/api/media/${circle.photo}`) : undefined} />
        {canEdit && (
          <Pressable onPress={() => { void pickPhoto(); }} disabled={busy} accessibilityRole="button" accessibilityLabel={t.changePhoto} hitSlop={6}
            style={[{ position: 'absolute', bottom: -4, end: -4, width: 34, height: 34, borderRadius: 17, backgroundColor: p.brand, borderWidth: 2.5, borderColor: p.paper,
              alignItems: 'center', justifyContent: 'center' }, elevation(p, 2)]}>
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <Icon name="camera" size={16} color="#fff" />}
          </Pressable>
        )}
      </View>
      {canEdit && !!circle.photo && (
        <Pressable onPress={() => { void removePhoto(); }} accessibilityRole="button" hitSlop={6} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="trash" size={13} color={p.danger} /><Text style={{ fontFamily: font.medium, fontSize: 12.5, color: p.danger }}>{t.removePhoto}</Text>
        </Pressable>
      )}
      {title}
      {editing ? (
        <View style={{ width: '100%', gap: space.sm, marginTop: space.xs }}>
          <TextInput value={text} onChangeText={setText} multiline maxLength={500} autoFocus placeholder={circle.kind === 'circle' ? t.addCircleDescription : t.addDescription} placeholderTextColor={p.muted} accessibilityLabel={t.groupDescription}
            style={{ minHeight: 84, maxHeight: 160, borderWidth: 1, borderColor: p.line, borderRadius: radius.lg, padding: space.md, paddingTop: space.md, fontSize: 15.5, fontFamily: font.regular, color: p.ink, backgroundColor: p.card, textAlignVertical: 'top' }} />
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Pressable onPress={() => { void saveDescription(); }} accessibilityRole="button" style={{ flex: 1, minHeight: 44, borderRadius: 22, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontFamily: font.heavy, fontSize: 15, color: '#fff' }}>{t.save}</Text>
            </Pressable>
            <Pressable onPress={() => { setEditing(false); setText(circle.description ?? ''); }} accessibilityRole="button" style={{ flex: 1, minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: p.line, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontFamily: font.heavy, fontSize: 15, color: p.green }}>{t.cancel}</Text>
            </Pressable>
          </View>
        </View>
      ) : circle.description ? (
        <Pressable onPress={canEdit ? () => setEditing(true) : undefined} accessibilityRole={canEdit ? 'button' : 'text'} style={{ maxWidth: '92%', marginTop: 2 }}>
          <Text style={{ fontFamily: font.regular, fontSize: 14.5, lineHeight: 21, color: p.ink, textAlign: 'center', writingDirection: 'auto' }}>
            {circle.description}{canEdit ? '  ' : ''}{canEdit && <Text style={{ fontFamily: font.heavy, fontSize: 12.5, color: p.green }}>{t.editWord}</Text>}
          </Text>
        </Pressable>
      ) : canEdit && (
        <Pressable onPress={() => setEditing(true)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: space.md, borderRadius: 18, borderWidth: 1, borderStyle: 'dashed', borderColor: p.gold, marginTop: 2 }}>
          <Icon name="plus" size={15} color={p.green} /><Text style={{ fontFamily: font.medium, fontSize: 13.5, color: p.green }}>{circle.kind === 'circle' ? t.addCircleDescription : t.addDescription}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** The managers' rules: who sends, who edits the face, approval for newcomers, and the people waiting. */
export function GroupRules({ circle, patch, reload }: { circle: CircleDetail; patch: (body: Record<string, unknown>) => Promise<void>; reload: () => void }) {
  const p = usePalette();
  const [waiting, setWaiting] = useState<Array<{ id: number; name: string }>>([]);
  const [pick, setPick] = useState<null | 'sendPolicy' | 'editPolicy'>(null);
  useEffect(() => {
    if (!circle.joinRequests) { setWaiting([]); return; }
    api<Array<{ id: number; name: string }>>(`/circles/${circle.id}/join-requests`).then(setWaiting).catch(() => {});
  }, [circle]);
  const decide = (uid: number, approve: boolean) => api(`/circles/${circle.id}/join-requests/${uid}`, { body: { approve } }).then(reload).catch(e => { fail(e); reload(); });
  const word = (v?: string) => (v === 'admins' ? t.optOnlyAdmins : t.optAllMembers);
  const row = (key: 'sendPolicy' | 'editPolicy', label: string, icon: 'chats' | 'pen') => (
    <Pressable onPress={() => setPick(key)} accessibilityRole="button" accessibilityLabel={`${label}: ${word(circle[key])}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={18} color={p.green} /></View>
      <Txt weight="medium" style={{ flex: 1 }}>{label}</Txt>
      <Text style={{ fontFamily: font.heavy, fontSize: 14, color: p.green }}>{word(circle[key])}</Text>
      <Icon name="chevron" size={16} color={p.muted} rotate={FORWARD} />
    </Pressable>
  );
  return (
    <>
      {waiting.length > 0 && (
        <Card style={{ gap: space.sm, borderColor: p.gold, borderWidth: 1.5 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name="group" size={18} color={p.green} /></View>
            <Txt weight="heavy" style={{ flex: 1 }}>{t.pendingRequests}</Txt>
            <View style={{ minWidth: 26, height: 22, paddingHorizontal: 8, borderRadius: 11, backgroundColor: p.gold, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontFamily: font.heavy, fontSize: 12, color: '#2a1d05' }}>{waiting.length}</Text>
            </View>
          </View>
          {waiting.map(w => (
            <View key={w.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6, borderTopWidth: 1, borderTopColor: p.line }}>
              <Avatar name={w.name} size={36} />
              <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{w.name}</Txt>
              <Pressable onPress={() => { void decide(w.id, true); }} accessibilityRole="button" style={{ minHeight: 36, paddingHorizontal: space.md, borderRadius: 18, backgroundColor: p.brand, justifyContent: 'center' }}>
                <Text style={{ fontFamily: font.heavy, fontSize: 13.5, color: '#fff' }}>{t.approveJoin}</Text>
              </Pressable>
              <Pressable onPress={() => { void decide(w.id, false); }} accessibilityRole="button" style={{ minHeight: 36, paddingHorizontal: space.md, borderRadius: 18, borderWidth: 1, borderColor: p.line, justifyContent: 'center' }}>
                <Text style={{ fontFamily: font.heavy, fontSize: 13.5, color: p.danger }}>{t.rejectJoin}</Text>
              </Pressable>
            </View>
          ))}
        </Card>
      )}
      <Card style={{ gap: space.xs }}>
        <Txt size="small" weight="heavy" color="muted" style={{ textTransform: 'uppercase', letterSpacing: isRtl ? 0 : 0.8, marginBottom: 2 }}>{t.groupRules}</Txt>
        {row('sendPolicy', t.setSendWho, 'chats')}
        {row('editPolicy', t.setEditWho, 'pen')}
        <View style={{ marginTop: space.xs }}><Toggle value={!!circle.joinApproval} onChange={v => { void patch({ joinApproval: v }); }} label={t.joinApproval} note={t.joinApprovalNote} /></View>
      </Card>
      <Picker open={pick !== null} onClose={() => setPick(null)} title={pick === 'editPolicy' ? t.setEditWho : t.setSendWho}
        value={(pick ? circle[pick] : 'all') ?? 'all'} options={(['all', 'admins'] as const).map(v => ({ value: v, label: word(v) }))}
        onPick={v => { if (pick) void patch({ [pick]: v }); }} />
    </>
  );
}
