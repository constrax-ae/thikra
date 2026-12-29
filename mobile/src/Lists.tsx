// Chat lists: the filters a person makes for themselves ("Siblings", "School run"), the web's Lists.tsx. They are private:
// the server keeps them per person, nobody is told a list exists, and taking a chat out of a list does nothing to the chat.
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { TextInput } from './Text';
import { api, ApiError, type Chat } from './api';
import { askConfirm } from './feedback';
import { Icon } from './icons';
import { alignStart, iso, t } from './i18n';
import { font, radius, space, usePalette } from './theme';
import { Button, Muted, Sheet, Txt } from './ui';

export interface ChatListRow { id: number; name: string; circleIds: number[] }

export const loadLists = () => api<ChatListRow[]>('/lists');

export function ListsSheet({ open, lists, chats, onChange, onClose }: {
  open: boolean; lists: ChatListRow[]; chats: Chat[]; onChange: (lists: ChatListRow[]) => void; onClose: () => void;
}) {
  const p = usePalette();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<{ id: number; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); onChange(await loadLists()); }
    catch (e) { setError((t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed); }
    finally { setBusy(false); }
  };
  const toggle = (list: ChatListRow, circleId: number) => {
    const ids = list.circleIds.includes(circleId) ? list.circleIds.filter(i => i !== circleId) : [...list.circleIds, circleId];
    return run(() => api(`/lists/${list.id}`, { method: 'PATCH', body: { circleIds: ids } }));
  };
  const input = { flex: 1, minHeight: 46, borderWidth: 1, borderColor: p.line, borderRadius: radius.md + 2, paddingHorizontal: space.md, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill } as const;
  const create = () => { const n = name.trim(); if (n) void run(async () => { await api('/lists', { body: { name: n } }); setName(''); }); };

  return (
    <Sheet open={open} onClose={onClose} title={t.lists.title}>
      <View style={{ gap: space.md, paddingBottom: space.sm }}>
        <Muted>{t.lists.note}</Muted>
        <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }}>
          <TextInput style={[input, alignStart()]} value={name} onChangeText={setName} maxLength={40} placeholder={t.lists.newName} placeholderTextColor={p.muted}
            accessibilityLabel={t.lists.newName} returnKeyType="done" onSubmitEditing={create} />
          <Button label={t.lists.create} onPress={create} disabled={busy || !name.trim()} style={{ minWidth: 96 }} />
        </View>
        {!lists.length && <Muted>{t.lists.none}</Muted>}
        {lists.map(list => {
          const shown = editing === list.id;
          return (
            <View key={list.id} style={{ borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, backgroundColor: p.card }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.xs }}>
                {renaming?.id === list.id ? (
                  <View style={{ flex: 1, flexDirection: 'row', gap: space.sm, alignItems: 'center', paddingVertical: space.xs }}>
                    <TextInput style={[input, alignStart()]} autoFocus value={renaming.value} maxLength={40} accessibilityLabel={t.lists.rename}
                      onChangeText={v => setRenaming({ id: list.id, value: v })} />
                    <Button label={t.priv.done} disabled={busy || !renaming.value.trim()} style={{ minWidth: 72 }}
                      onPress={() => { const next = renaming.value.trim(); if (next) void run(async () => { await api(`/lists/${list.id}`, { method: 'PATCH', body: { name: next } }); setRenaming(null); }); }} />
                  </View>
                ) : (
                  <Pressable onPress={() => setEditing(shown ? null : list.id)} accessibilityRole="button" accessibilityState={{ expanded: shown }}
                    style={{ flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                    <Txt weight="medium" numberOfLines={1} style={{ flexShrink: 1 }}>{list.name}</Txt>
                    <Muted style={{ fontSize: 13 }}>{list.circleIds.length}</Muted>
                  </Pressable>
                )}
                {renaming?.id !== list.id && <>
                  <Pressable onPress={() => setRenaming({ id: list.id, value: list.name })} disabled={busy} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${t.lists.rename} ${list.name}`}
                    style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="pen" size={18} color={p.muted} />
                  </Pressable>
                  <Pressable disabled={busy} hitSlop={6} accessibilityRole="button" accessibilityLabel={`${t.lists.remove} ${list.name}`}
                    onPress={async () => { if (await askConfirm({ title: t.lists.remove, body: t.lists.removeConfirm.replace('{name}', iso(list.name)), ok: t.lists.remove, danger: true })) void run(() => api(`/lists/${list.id}`, { method: 'DELETE' })); }}
                    style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="trash" size={18} color={p.danger} />
                  </Pressable>
                </>}
              </View>
              {shown && (
                <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
                  {!chats.length && <Muted>{t.lists.noChats}</Muted>}
                  {chats.map(c => {
                    const on = list.circleIds.includes(c.id);
                    return (
                      <Pressable key={c.id} onPress={() => { void toggle(list, c.id); }} disabled={busy} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                        <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: on ? p.brand : p.line, backgroundColor: on ? p.brand : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                          {on && <Icon name="check" size={14} color={p.onBrand} />}
                        </View>
                        <Txt numberOfLines={1} style={{ flex: 1 }}>{c.name}</Txt>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          );
        })}
        {!!error && <Txt size="small" color="danger">{error}</Txt>}
        <Button label={t.priv.done} kind="ghost" onPress={onClose} />
      </View>
    </Sheet>
  );
}
