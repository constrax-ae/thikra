// A group's face and rules, the phone's counterparts of web/src/Groups.tsx (GroupFace, GroupRules).
//  - Face: the photo with a camera badge (managers, or everyone when "Edit group info" is all members), Remove photo,
//    and the description (add / edit).
//  - Rules (managers): who sends messages, who edits the group info, approval for new members with the people waiting.
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, View } from 'react-native';
// The keyboard controller's: React Native's own does nothing on Android here (the app's KeyboardProvider stops the window
// shrinking), so a long description ran on behind the keyboard.
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Text, TextInput } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { api, ApiError, mediaSource, setGroupPhoto, type CircleDetail } from './api';
import { askConfirm, toast } from './feedback';
import { preparePhoto } from './media';
import { t } from './i18n';
import { Icon } from './icons';
import { Avatar, Card, Group, Picker, Row, ToggleRow, Txt } from './ui';
import { cardEdge, elevation, font, radius, space, usePalette } from './theme';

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
    if (busy) return;
    setBusy(true);
    try { await api(`/circles/${circle.id}`, { method: 'PATCH', body: { description: text.trim() } }); setEditing(false); reload(); } catch (e) { fail(e); }
    finally { setBusy(false); }
  }

  return (
    <View style={{ alignItems: 'center', gap: space.sm, width: '100%' }}>
      <View>
        <Avatar name={circle.name} kind={circle.kind} round size={118} photo={circle.photo ? mediaSource(`/api/media/${circle.photo}`) : undefined} />
        {canEdit && (
          <Pressable onPress={() => { void pickPhoto(); }} disabled={busy} accessibilityRole="button" accessibilityLabel={t.changePhoto} hitSlop={6}
            style={[{ position: 'absolute', bottom: 0, end: 0, width: 34, height: 34, borderRadius: 17, backgroundColor: p.brand, borderWidth: 2.5, borderColor: p.inset,
              alignItems: 'center', justifyContent: 'center' }, elevation(p, 2)]}>
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <Icon name="camera" size={16} color="#fff" />}
          </Pressable>
        )}
      </View>
      {canEdit && !!circle.photo && (
        <Pressable onPress={() => { void removePhoto(); }} accessibilityRole="button" hitSlop={6} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="trash" size={13} color={p.danger} /><Text style={{ ...font.medium, fontSize: 12.5, color: p.danger }}>{t.removePhoto}</Text>
        </Pressable>
      )}
      {title}
      {/* The description is written on a page of its own that slides up, as WhatsApp's "Group description". */}
      <DescriptionPage open={editing} value={text} onChange={setText} busy={busy} placeholder={circle.kind === 'circle' ? t.addCircleDescription : t.addDescription}
        onCancel={() => { setEditing(false); setText(circle.description ?? ''); }} onSave={() => { void saveDescription(); }} />
      {circle.description ? (
        <Pressable onPress={canEdit ? () => setEditing(true) : undefined} accessibilityRole={canEdit ? 'button' : 'text'} style={{ maxWidth: '92%', marginTop: 2 }}>
          <Text style={{ ...font.regular, fontSize: 14.5, lineHeight: 21, color: p.ink, textAlign: 'center', writingDirection: 'auto' }}>
            {circle.description}{canEdit ? '  ' : ''}{canEdit && <Text style={{ ...font.heavy, fontSize: 12.5, color: p.green }}>{t.editWord}</Text>}
          </Text>
        </Pressable>
      ) : canEdit && (
        <Pressable onPress={() => setEditing(true)} accessibilityRole="button" style={{ minHeight: 34, justifyContent: 'center' }}>
          <Text style={{ ...font.regular, fontSize: 16, color: p.green }}>{circle.kind === 'circle' ? t.addCircleDescription : t.addDescription}</Text>
        </Pressable>
      )}
    </View>
  );
}

const DESC_MAX = 500;
/** "Group description": Cancel and Save in the bar, the text in a white block, how many characters are left. */
function DescriptionPage({ open, value, onChange, onCancel, onSave, busy, placeholder }: { open: boolean; value: string; onChange: (v: string) => void;
  onCancel: () => void; onSave: () => void; busy: boolean; placeholder: string }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const ios = Platform.OS === 'ios';
  return (
    <Modal visible={open} animationType="slide" presentationStyle={ios ? 'pageSheet' : 'fullScreen'} onRequestClose={onCancel}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: p.inset, paddingTop: ios ? 0 : inset.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: space.lg }}>
          <View style={{ flex: 1, alignItems: 'flex-start' }}>
            <Pressable onPress={onCancel} accessibilityRole="button" hitSlop={8} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
              <Text style={{ ...font.regular, fontSize: 17, color: p.ink }}>{t.cancel}</Text>
            </Pressable>
          </View>
          <Text accessibilityRole="header" numberOfLines={1} style={{ ...font.bold, fontSize: 17, color: p.ink }}>{t.groupDescription}</Text>
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            {busy ? <ActivityIndicator color={p.green} /> : (
              <Pressable onPress={onSave} accessibilityRole="button" hitSlop={8} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}>
                <Text style={{ ...font.bold, fontSize: 17, color: p.green }}>{t.save}</Text>
              </Pressable>
            )}
          </View>
        </View>
        <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm, gap: 7 }}>
          <View style={{ backgroundColor: p.card, borderRadius: 14, paddingHorizontal: space.lg, paddingVertical: space.md, ...cardEdge(p) }}>
            <TextInput value={value} onChangeText={onChange} multiline maxLength={DESC_MAX} autoFocus placeholder={placeholder} placeholderTextColor={p.muted}
              accessibilityLabel={t.groupDescription} selectionColor={p.brand}
              style={{ minHeight: 120, maxHeight: 260, fontSize: 17, lineHeight: 23, ...font.regular, color: p.ink, textAlignVertical: 'top', padding: 0 }} />
          </View>
          <Text style={{ ...font.regular, fontSize: 13, color: p.muted, textAlign: 'right', paddingHorizontal: space.sm, fontVariant: ['tabular-nums'] }}>{DESC_MAX - value.length}</Text>
        </View>
      </KeyboardAvoidingView>
    </Modal>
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
  return (
    <>
      {waiting.length > 0 && (
        <Card style={{ gap: space.sm, borderColor: p.brand, borderWidth: 1.5 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name="group" size={18} color={p.green} /></View>
            <Txt weight="heavy" style={{ flex: 1 }}>{t.pendingRequests}</Txt>
            <View style={{ minWidth: 26, height: 22, paddingHorizontal: 8, borderRadius: 11, backgroundColor: p.brand, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ ...font.heavy, fontSize: 12, color: p.onBrand }}>{waiting.length}</Text>
            </View>
          </View>
          {waiting.map(w => (
            <View key={w.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6, borderTopWidth: 1, borderTopColor: p.line }}>
              <Avatar name={w.name} size={36} />
              <Txt weight="medium" numberOfLines={1} style={{ flex: 1 }}>{w.name}</Txt>
              <Pressable onPress={() => { void decide(w.id, true); }} accessibilityRole="button" style={{ minHeight: 36, paddingHorizontal: space.md, borderRadius: 18, backgroundColor: p.brand, justifyContent: 'center' }}>
                <Text style={{ ...font.heavy, fontSize: 13.5, color: '#fff' }}>{t.approveJoin}</Text>
              </Pressable>
              <Pressable onPress={() => { void decide(w.id, false); }} accessibilityRole="button" style={{ minHeight: 36, paddingHorizontal: space.md, borderRadius: 18, borderWidth: 1, borderColor: p.line, justifyContent: 'center' }}>
                <Text style={{ ...font.heavy, fontSize: 13.5, color: p.danger }}>{t.rejectJoin}</Text>
              </Pressable>
            </View>
          ))}
        </Card>
      )}
      <Group>
        <Row icon="chats" label={t.setSendWho} value={word(circle.sendPolicy)} onPress={() => setPick('sendPolicy')} />
        <Row icon="pen" label={t.setEditWho} value={word(circle.editPolicy)} onPress={() => setPick('editPolicy')} />
        <ToggleRow value={!!circle.joinApproval} onChange={v => { void patch({ joinApproval: v }); }} label={t.joinApproval} note={t.joinApprovalNote} />
      </Group>
      <Picker open={pick !== null} onClose={() => setPick(null)} title={pick === 'editPolicy' ? t.setEditWho : t.setSendWho}
        value={(pick ? circle[pick] : 'all') ?? 'all'} options={(['all', 'admins'] as const).map(v => ({ value: v, label: word(v) }))}
        onPick={v => { if (pick) void patch({ [pick]: v }); }} />
    </>
  );
}
