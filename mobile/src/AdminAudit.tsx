// The admin audit log (You → Admin → Audit), as the web's admin "Audit" tab: every staff action, newest first, fifty at a
// time. Super admin and admin only (the server refuses others). Arabic and English only, as the web's admin screens.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { api } from './api';
import { codeOf, Gate, SkLine, useAdmin, words } from './AdminKit';
import { toast } from './feedback';
import { Icon } from './icons';
import { iso, locale, ltr, t } from './i18n';
import { radius, space, usePalette } from './theme';
import { Badge, Button, Card, FadeIn, Group, Muted, Skeleton, Txt } from './ui';

interface AuditRow { id: number; actor: string | null; actorRole: string | null; action: string; targetType: string | null; targetId: string | null; detail: Record<string, unknown> | null; createdAt: string }
const PAGE = 50;
/** The server's times are UTC ("YYYY-MM-DD HH:MM:SS"); shown in this phone's own time. */
const when = (at: string) => {
  const d = new Date(`${at.replace(' ', 'T').replace(/Z$/, '')}Z`);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
};

/** An entry's details in plain words ("from: Admin · to: none"), not the stored JSON. */
function said(detail: Record<string, unknown>): string {
  const one = (v: unknown): string => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? '✓' : '✕';
    if (typeof v === 'string') return (t.admRoles as Record<string, string>)[v] ?? v;
    if (typeof v === 'number') return String(v);
    if (Array.isArray(v)) return v.map(one).join(', ');
    return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${one(x)}`).join(', ');
  };
  return Object.entries(detail).map(([k, v]) => `${k}: ${one(v)}`).join(' · ');
}

/** The note over the list: the same words while it loads and after. */
function Note() {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', gap: space.sm, paddingHorizontal: space.xs }}>
      <Icon name="info" size={16} color={p.muted} />
      <Muted style={{ flex: 1, fontSize: 13, lineHeight: 19 }}>{t.admAuditNote}</Muted>
    </View>
  );
}

/** The log while it loads: the real entry's shape (what was done, who, their role; on what; the details; when). */
const ACTION_W = [96, 124, 82, 110, 138, 90] as const;
function LogSkeleton() {
  return (
    <View style={{ gap: space.lg }}>
      <Note />
      <View accessibilityRole="progressbar" accessibilityLabel={t.loading}>
        <Group>
          {ACTION_W.map((w, i) => (
            <View key={i} style={{ gap: 5, paddingHorizontal: space.lg, paddingVertical: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Skeleton height={21} width={w} radius={radius.sm} /><Skeleton height={11} width={62} radius={5} /><Skeleton height={20} width={78} radius={10} />
              </View>
              <SkLine w="26%" h={10} box={17} />
              <SkLine w={i % 2 ? '68%' : '84%'} h={10} box={16} />
              <SkLine w="38%" h={9} box={15} />
            </View>
          ))}
        </Group>
      </View>
    </View>
  );
}

export function AdminAudit() {
  const p = usePalette();
  const { refused } = useAdmin();
  const refusedRef = useRef(refused); refusedRef.current = refused;
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Why the server refused the first page ('' when it did not). */
  const [failed, setFailed] = useState('');
  /** The one entry whose details are shown in full (the web shows them on hover). */
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(async (before?: number) => {
    setBusy(true); setFailed('');
    try {
      const r = await api<AuditRow[]>(`/admin/audit?limit=${PAGE}${before ? `&before=${before}` : ''}`);
      setRows(x => (before && x ? [...x, ...r] : r)); setMore(r.length === PAGE);
    }
    catch (e) {
      const c = codeOf(e);
      if (!refusedRef.current(c)) { if (before) toast(words(c)); else setFailed(c); }
    }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!rows) return failed ? (
    <Gate icon="shield" title={words(failed)} body={t.admLoadFailed}>
      <Button label={t.tryAgain} kind="soft" onPress={() => { void load(); }} />
    </Gate>
  ) : <LogSkeleton />;

  return (
    <FadeIn style={{ gap: space.lg }}>
      <Note />
      {rows.length === 0 ? (
        <Card style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl }}>
          <Icon name="book" size={24} color={p.muted} />
          <Muted style={{ textAlign: 'center' }}>{t.admNoAudit}</Muted>
        </Card>
      ) : (
        <Group>
          {rows.map(r => {
            const role = r.actorRole ? t.admRoles[r.actorRole] ?? r.actorRole : '';
            const target = r.targetType ? `${r.targetType} #${r.targetId}` : '';
            const detail = r.detail ? said(r.detail) : '';
            const full = open === r.id;
            const body = (
              <View style={{ gap: 5, paddingHorizontal: space.lg, paddingVertical: 12 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.sm, backgroundColor: p.fill, flexShrink: 1 }}>
                    <Txt weight="bold" style={{ fontSize: 13 }}>{ltr(r.action)}</Txt>
                  </View>
                  <Txt size="small">{r.actor ? iso(r.actor) : '—'}</Txt>
                  {!!role && <Badge>{role}</Badge>}
                </View>
                {!!target && <Muted style={{ fontSize: 13 }}>{ltr(target)}</Muted>}
                {!!detail && <Muted numberOfLines={full ? undefined : 1} style={{ fontSize: 12.5 }}>{ltr(detail)}</Muted>}
                <Muted style={{ fontSize: 12 }}>{when(r.createdAt)}</Muted>
              </View>
            );
            const spoken = [r.action, r.actor ?? '', role, target, full ? detail : '', when(r.createdAt)].filter(Boolean).join(', ');
            return (
              <View key={r.id}>
                {detail ? (
                  <Pressable onPress={() => setOpen(full ? null : r.id)} accessibilityRole="button" accessibilityLabel={spoken} accessibilityState={{ expanded: full }}
                    style={({ pressed }) => pressed && { backgroundColor: p.pressed }}>{body}</Pressable>
                ) : <View accessible accessibilityLabel={spoken}>{body}</View>}
              </View>
            );
          })}
        </Group>
      )}
      {more && rows.length > 0 && <Button label={t.admMore} kind="soft" busy={busy} onPress={() => { void load(rows[rows.length - 1].id); }} />}
    </FadeIn>
  );
}
