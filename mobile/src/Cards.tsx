// Contact, location and live-location cards, the phone's counterparts of web/src/Cards.tsx (ContactCard, ContactSheet,
// LocationCard, LiveCard, LocationSheet). A place is shown as a pin and its coordinates, with Google / Apple Maps to open
// it; no map picture is fetched from anyone. A contact opens a chat with that number if it is on Tamtim, or is saved
// to the phone's contacts through the share sheet (a .vcf file).
import { useEffect, useRef, useState } from 'react';
import { alignOwn } from './textDir';
import { ActivityIndicator, Image, Linking, Platform, Pressable, View } from 'react-native';
import { Text, TextInput } from './Text';
import { router } from 'expo-router';
import { Contact as PhoneContact } from 'expo-contacts';
import * as Location from 'expo-location';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { mapLinks, vcard } from '../../core/links';
import type { Card, LinkPreview } from '../../core/chat-types';
import { api, ApiError, mediaSource } from './api';
import { Storage } from 'expo-sqlite/kv-store';
import { toast } from './feedback';
import { openWeb } from './browser';
import { alignStart, ltr, t } from './i18n';
import { fmtDate } from './fmt';
import { Icon, type IconName } from './icons';
import { BACKGROUNDS } from './statusColors';
import { isSharing, onShareChange, stopSharing } from './livelocation';
import { Sheet } from './ui';
import { elevation, font, radius, space, usePalette, type Palette } from './theme';

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const hhmm = (iso: string) => { const d = new Date(iso); return isNaN(+d) ? '' : fmtDate(d, { hour: '2-digit', minute: '2-digit' }); };

function CardButton({ label, onPress, p, mine, danger }: { label: string; onPress: () => void; p: Palette; mine: boolean; danger?: boolean }) {
  return (
    // A long press must not end as a tap (it would open Maps or save a contact while the person meant the menu).
    <Pressable onPress={onPress} onLongPress={() => {}} accessibilityRole="button"
      style={({ pressed }) => ({ flex: 1, minHeight: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.sm,
        backgroundColor: pressed ? `${mine ? p.mineInk : p.ink}1f` : `${mine ? p.mineInk : p.ink}10` })}>
      <Text numberOfLines={1} style={{ ...font.heavy, fontSize: 13.5, color: danger ? p.danger : p.green }}>{label}</Text>
    </Pressable>
  );
}
function Head({ icon, title, lines, p, mine, dot }: { icon: IconName; title: string; lines: string[]; p: Palette; mine: boolean; dot?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: mine ? '#0000000d' : p.greenSoft }}>
      <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: mine ? '#00000012' : p.card, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={22} color={p.green} />
        {dot && <View style={{ position: 'absolute', top: -2, end: -2, width: 11, height: 11, borderRadius: 6, backgroundColor: p.danger, borderWidth: 2, borderColor: p.card }} />}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ ...font.heavy, fontSize: 15.5, color: mine ? p.mineInk : p.ink, ...alignOwn(title) }}>{title}</Text>
        {lines.filter(Boolean).map((l, i) => <Text key={i} numberOfLines={1} style={{ ...font.regular, fontSize: 12.5, color: mine ? p.mineMuted : p.muted, fontVariant: ['tabular-nums'] }}>{l}</Text>)}
      </View>
    </View>
  );
}
const coords = (lat: number, lng: number) => ltr(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);

/**
 * A map around a point, drawn from OpenStreetMap squares that come through our own server (GET /api/map/z/x/y), with
 * the pin in the middle. No map library: the squares are pictures laid side by side, so it works in every build.
 */
export function MapPicture({ lat, lng, width, height, zoom = 16, round = radius.md }: { lat: number; lng: number; width: number; height: number; zoom?: number; round?: number }) {
  const p = usePalette();
  if (!(width > 0)) return <View style={{ height }} />;
  const world = 256 * 2 ** zoom;
  const r = (lat * Math.PI) / 180;
  const cx = ((lng + 180) / 360) * world, cy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * world;
  const left = cx - width / 2, top = cy - height / 2;
  const n = 2 ** zoom, squares: Array<{ x: number; y: number; at: [number, number] }> = [];
  for (let ty = Math.floor(top / 256); ty <= Math.floor((top + height) / 256); ty++) {
    for (let tx = Math.floor(left / 256); tx <= Math.floor((left + width) / 256); tx++) {
      if (ty < 0 || ty >= n) continue;
      squares.push({ x: ((tx % n) + n) % n, y: ty, at: [tx * 256 - left, ty * 256 - top] });
    }
  }
  return (
    <View accessibilityRole="image" accessibilityLabel={t.locationWord} style={{ width, height, borderRadius: round, overflow: 'hidden', backgroundColor: p.fill }}>
      {squares.map(q => (
        <Image key={`${q.x}-${q.y}`} source={mediaSource(`/api/map/${zoom}/${q.x}/${q.y}.png`)} fadeDuration={0}
          style={{ position: 'absolute', left: q.at[0], top: q.at[1], width: 256, height: 256 }} />
      ))}
      {/* The pin stands on the point: its foot at the centre. */}
      <View pointerEvents="none" style={{ position: 'absolute', left: width / 2 - 18, top: height / 2 - 34 }}>
        <Icon name="location" size={36} color="#e5383b" strokeWidth={2.4} />
      </View>
      <Text style={{ position: 'absolute', right: 4, bottom: 2, fontSize: 9, ...font.regular, color: '#333', backgroundColor: '#ffffffb0', paddingHorizontal: 3, borderRadius: 3 }}>© OpenStreetMap</Text>
    </View>
  );
}
const openMap = (url: string) => { Linking.openURL(url).catch(() => toast(t.failed)); };

// Apple Maps exists only on iPhone, so Android gets the one Google Maps button.
function MapButtons({ links, p, mine }: { links: ReturnType<typeof mapLinks>; p: Palette; mine: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.sm }}>
      {Platform.OS === 'ios' && <CardButton label={t.openAppleMaps} onPress={() => openMap(links.apple)} p={p} mine={mine} />}
      <CardButton label={t.openGoogleMaps} onPress={() => openMap(links.google)} p={p} mine={mine} />
    </View>
  );
}

export function LocationCard({ card, mine, p }: { card: Extract<Card, { type: 'location' }>; mine: boolean; p: Palette }) {
  const links = mapLinks(card.lat, card.lng);
  return (
    <View style={{ minWidth: 240, gap: space.sm }}>
      {/* As in WhatsApp: the map first, the place's name under it. A tap on the map opens it in the maps app. */}
      <Pressable onPress={() => openMap(Platform.OS === 'ios' ? links.apple : links.google)} accessibilityRole="link" accessibilityLabel={card.label || t.locationWord}>
        <MapPicture lat={card.lat} lng={card.lng} width={240} height={130} />
      </Pressable>
      <Head icon="location" title={card.label || t.locationWord} p={p} mine={mine}
        lines={[coords(card.lat, card.lng), card.accuracy !== null ? fill(t.locationAccuracy, { m: card.accuracy }) : '']} />
      <MapButtons links={links} p={p} mine={mine} />
    </View>
  );
}

export function LiveCard({ card, mine, mid, p, onChanged }: { card: Extract<Card, { type: 'live' }>; mine: boolean; mid: number; p: Palette; onChanged?: () => void }) {
  const [, redraw] = useState(0);
  const [stopping, setStopping] = useState(false);
  // Stopped here: shown as ended at once, not when the chat next refreshes (about ten seconds later on Android).
  const [stopped, setStopped] = useState(false);
  useEffect(() => onShareChange(() => redraw(n => n + 1)), []);
  // Redraw when it runs out, so "Live until" turns into "Sharing ended" without a reload.
  useEffect(() => {
    const left = Date.parse(card.until) - Date.now();
    if (card.ended || !(left > 0)) return;
    const timer = setTimeout(() => redraw(n => n + 1), Math.min(left + 500, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [card.until, card.ended]);
  const links = mapLinks(card.lat, card.lng);
  const over = card.ended || stopped || !(Date.parse(card.until) > Date.now());
  return (
    <View style={{ minWidth: 240, gap: space.sm }}>
      <Head icon="location" title={t.liveWord} p={p} mine={mine} dot={!over}
        lines={[over ? t.liveEnded : fill(t.liveUntil, { time: hhmm(card.until) }), coords(card.lat, card.lng), card.at ? fill(t.liveUpdated, { time: hhmm(card.at) }) : '']} />
      <MapButtons links={links} p={p} mine={mine} />
      {mine && !over && isSharing(mid) && (
        <Pressable disabled={stopping} onPress={() => { setStopping(true); stopSharing(mid).then(() => { setStopped(true); onChanged?.(); }).finally(() => setStopping(false)); }} accessibilityRole="button"
          style={({ pressed }) => ({ minHeight: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: p.danger, opacity: pressed || stopping ? 0.7 : 1 })}>
          {stopping ? <ActivityIndicator color={p.danger} /> : <Text style={{ ...font.heavy, fontSize: 14, color: p.danger }}>{t.liveStop}</Text>}
        </Pressable>
      )}
    </View>
  );
}

export function ContactCard({ card, mine, p }: { card: Extract<Card, { type: 'contact' }>; mine: boolean; p: Palette }) {
  async function message() {
    try { const r = await api<{ id: number }>('/direct', { body: { phone: card.phones[0] } }); router.push({ pathname: '/chat/[id]', params: { id: String(r.id) } }); }
    catch (e) { toast(e instanceof ApiError && e.code === 'user_not_found' ? t.contactNotOnApp : (t.errors as Record<string, string>)[e instanceof ApiError ? e.code : 'generic'] ?? t.failed); }
  }
  async function save() {
    // As WhatsApp: the phone's own "New Contact" form, filled in. If this phone cannot show it, the contact file instead.
    try {
      const words = card.name.trim().split(/\s+/);
      await PhoneContact.presentCreateForm({ givenName: words[0] ?? card.name, familyName: words.slice(1).join(' ') || undefined, phones: card.phones.map(n => ({ number: n, label: 'mobile' })) });
      return;
    } catch (e) { console.warn('[contact] form', (e as Error)?.message); }
    try {
      const f = new File(Paths.cache, `${card.name.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'contact'}.vcf`);
      if (f.exists) f.delete();
      f.create(); f.write(vcard(card.name, card.phones));
      await Sharing.shareAsync(f.uri, { mimeType: 'text/vcard', UTI: 'public.vcard', dialogTitle: card.name });
    } catch (e) { console.warn('[contact] save', (e as Error)?.message); toast(t.failed); }
  }
  return (
    <View style={{ minWidth: 240, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: mine ? '#0000000d' : p.greenSoft }}>
        <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: '#027eb5', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...font.heavy, fontSize: 17, color: '#fff' }}>{(card.name.trim()[0] ?? '?').toUpperCase()}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ ...font.heavy, fontSize: 15.5, color: mine ? p.mineInk : p.ink, ...alignOwn(card.name) }}>{card.name}</Text>
          {card.phones.map(ph => (
            <Text key={ph} onPress={() => { Linking.openURL(`tel:${ph.replace(/[^\d+]/g, '')}`).catch(() => {}); }} accessibilityRole="link"
              style={{ ...font.regular, fontSize: 13.5, color: p.green, textDecorationLine: 'underline', writingDirection: 'ltr', textAlign: 'left' }}>{ltr(ph)}</Text>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {!mine && <CardButton label={t.messageContact} onPress={() => { void message(); }} p={p} mine={mine} />}
        <CardButton label={t.saveContact} onPress={() => { void save(); }} p={p} mine={mine} />
      </View>
    </View>
  );
}

// ---- the sheets for sending them --------------------------------------------------------------------------------
function SheetHead({ icon, tint, title, onClose }: { icon: IconName; tint: string; title: string; onClose: () => void }) {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.lg }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: tint, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={22} color="#fff" /></View>
      <Text accessibilityRole="header" style={{ flex: 1, ...font.heavy, fontSize: 24, color: p.ink }}>{title}</Text>
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t.cancel} hitSlop={6}
        style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: pressed ? p.line : p.fill, alignItems: 'center', justifyContent: 'center' })}>
        <Icon name="x" size={20} color={p.ink} />
      </Pressable>
    </View>
  );
}
function BigButton({ label, icon, onPress, disabled, ghost }: { label: string; icon?: IconName; onPress: () => void; disabled?: boolean; ghost?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }}
      style={({ pressed }) => [{ flex: 1, minHeight: 52, borderRadius: 26, flexDirection: 'row', gap: space.sm, alignItems: 'center', justifyContent: 'center',
        backgroundColor: ghost ? p.fill : p.brand, borderWidth: ghost ? 1 : 0, borderColor: p.line, opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] }, !ghost && elevation(p, 1)]}>
      {icon && <Icon name={icon} size={19} color={ghost ? p.green : '#fff'} />}
      <Text style={{ ...font.heavy, fontSize: 15.5, color: ghost ? p.green : '#fff' }}>{label}</Text>
    </Pressable>
  );
}

type Fix = { lat: number; lng: number; accuracy: number };
/** A row of the location sheet: a round icon, a name and a line under it (WhatsApp's list). */
function PlaceRow({ icon, tint, title, line, onPress }: { icon: IconName; tint: string; title: string; line: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56, paddingHorizontal: space.xs, borderRadius: radius.md, backgroundColor: pressed ? p.pressed : 'transparent' })}>
      <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: p.fill, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={20} color={tint} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ ...font.medium, fontSize: 16, color: p.ink }}>{title}</Text>
        {!!line && <Text numberOfLines={1} style={{ ...font.regular, fontSize: 13, color: p.muted }}>{line}</Text>}
      </View>
    </Pressable>
  );
}

/** Sending where I am now: asks for the best reading and keeps improving it while the sheet is open. */
export function LocationSheet({ open, onClose, onSend, onSendLive }: { open: boolean; onClose: () => void; onSend: (fix: { lat: number; lng: number; accuracy: number | null }, label: string) => void; onSendLive?: (fix: Fix, minutes: number) => void }) {
  const p = usePalette();
  const [fix, setFix] = useState<Fix | null>(null);
  const [problem, setProblem] = useState<'denied' | 'unavailable' | null>(null);
  const [label, setLabel] = useState('');
  const [round, setRound] = useState(0);
  const best = useRef<Fix | null>(null);
  const [wide, setWide] = useState(0);
  // The places around (WhatsApp lists them under the map): asked once the first reading is in, and again only after a move.
  const [places, setPlaces] = useState<Array<{ name: string; kind: string; address: string; lat: number; lng: number; distance: number }> | null>(null);
  const askedAt = useRef<Fix | null>(null);
  useEffect(() => { if (!open) { setPlaces(null); askedAt.current = null; } }, [open]);
  useEffect(() => {
    if (!fix) return;
    const a = askedAt.current;
    if (a && Math.abs(a.lat - fix.lat) < 0.001 && Math.abs(a.lng - fix.lng) < 0.001) return;
    askedAt.current = fix;
    api<{ places: NonNullable<typeof places> }>(`/places?lat=${fix.lat.toFixed(5)}&lng=${fix.lng.toFixed(5)}`)
      .then(r => setPlaces(r.places)).catch(() => setPlaces(cur => cur ?? []));
  }, [fix]);
  useEffect(() => {
    if (!open) return;
    let sub: Location.LocationSubscription | null = null, gone = false;
    setProblem(null); setFix(null); best.current = null;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (gone) return;
      if (!perm.granted) { setProblem('denied'); return; }
      const take = (pos: Location.LocationObject) => {
        const f = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy ?? 9999) };
        if (!best.current || f.accuracy <= best.current.accuracy) { best.current = f; setFix(f); }
      };
      // Something to show at once while a better reading comes (a recent one only: an old place would mislead).
      Location.getLastKnownPositionAsync({ maxAge: 2 * 60_000 }).then(pos => { if (pos && !gone) take(pos); }).catch(() => {});
      try {
        const opts = { accuracy: Location.Accuracy.Highest, timeInterval: 2000, distanceInterval: 0 };
        // Android first offers Google's "Location Accuracy"; turning that down fails the request although the GPS works,
        // so it is asked again without the offer.
        sub = await Location.watchPositionAsync(opts, take)
          .catch(() => Location.watchPositionAsync({ ...opts, mayShowUserSettingsDialog: false }, take));
        if (gone) sub.remove();
        setTimeout(() => { if (!gone && !best.current) setProblem('unavailable'); }, 20_000);
      } catch { if (!gone) setProblem('unavailable'); }
    })();
    return () => { gone = true; sub?.remove(); };
  }, [open, round]);
  useEffect(() => { if (!open) setLabel(''); }, [open]);

  return (
    <Sheet open={open} onClose={onClose}>
      <SheetHead icon="location" tint="#1b8755" title={t.shareLocation} onClose={onClose} />
      {problem ? (
        <View style={{ gap: space.lg, paddingBottom: space.sm }}>
          <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: p.dangerSoft }}>
            <Icon name="alert" size={20} color={p.danger} />
            <Text style={{ flex: 1, ...font.regular, fontSize: 14.5, lineHeight: 21, color: p.danger }}>{problem === 'denied' ? t.locationDeniedPhone : t.locationUnavailable}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            {problem === 'denied'
              ? <BigButton label={t.openSettings} onPress={() => { void Linking.openSettings(); }} />
              : <BigButton label={t.tryAgain} onPress={() => setRound(n => n + 1)} />}
            <BigButton label={t.cancel} ghost onPress={onClose} />
          </View>
        </View>
      ) : !fix ? (
        <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.xl }}>
          <ActivityIndicator color={p.green} size="large" />
          <Text style={{ ...font.medium, fontSize: 15, color: p.muted }}>{t.locating}</Text>
        </View>
      ) : (
        <View style={{ gap: space.md, paddingBottom: space.sm }} onLayout={e => setWide(e.nativeEvent.layout.width)}>
          {/* WhatsApp's screen: the map with you on it, then "Send your current location", then the places around. */}
          <MapPicture lat={fix.lat} lng={fix.lng} width={wide} height={190} round={radius.lg} />
          <PlaceRow icon="location" tint={p.green} title={t.sendCurrentLocation}
            line={`${fill(t.locationAccuracy, { m: fix.accuracy })}${fix.accuracy > 50 ? ` · ${t.improvingAccuracy}` : ''}`}
            onPress={() => onSend(fix, label.trim())} />
          {onSendLive && (
            <View style={{ marginTop: space.sm, paddingTop: space.md, borderTopWidth: 1, borderTopColor: p.line, gap: space.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: p.danger }} />
                <Text style={{ ...font.heavy, fontSize: 15, color: p.ink }}>{t.liveFor}</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                {[15, 60, 480].map((m, i) => <BigButton key={m} ghost label={t.liveMins[i]} onPress={() => onSendLive(fix, m)} />)}
              </View>
              <Text style={{ ...font.regular, fontSize: 12.5, lineHeight: 18, color: p.muted }}>{t.liveNotePhone}</Text>
            </View>
          )}
          <Text style={{ ...font.medium, fontSize: 13.5, color: p.muted, marginTop: space.sm }}>{t.nearbyPlaces}</Text>
          {places === null ? <ActivityIndicator color={p.green} style={{ marginVertical: space.md }} />
            : places.length === 0 ? <Text style={{ ...font.regular, fontSize: 14, color: p.muted }}>{t.noNearbyPlaces}</Text>
            : places.map(pl => (
              <PlaceRow key={`${pl.name}-${pl.lat}`} icon="location" tint={p.muted} title={pl.name}
                line={[pl.address || pl.kind, ltr(pl.distance < 1000 ? `${pl.distance} m` : `${(pl.distance / 1000).toFixed(1)} km`)].filter(Boolean).join(' · ')}
                onPress={() => onSend({ lat: pl.lat, lng: pl.lng, accuracy: null }, pl.name)} />
            ))}
          <Text style={{ ...font.regular, fontSize: 12, color: p.muted }}>{t.locationPrivacyNote}</Text>
        </View>
      )}
    </Sheet>
  );
}

/** Choosing a contact to send: from the phone's contacts (the system picker, no permission needed) or typed in. */
export function ContactSheet({ open, onClose, onSend }: { open: boolean; onClose: () => void; onSend: (name: string, phones: string[]) => void }) {
  const p = usePalette();
  const [name, setName] = useState('');
  const [phones, setPhones] = useState(['']);
  useEffect(() => { if (!open) { setName(''); setPhones(['']); } }, [open]);
  // The phone's own contact picker (no permission needed: only the one chosen is handed over). The old call this used was
  // retired by the contacts library and threw every time, which looked like a button that did nothing.
  async function pick() {
    try {
      const c = await PhoneContact.presentPicker();
      if (!c) return;   // closed without choosing
      const tel = (await c.getPhones()).map(x => String(x.number ?? '').trim()).filter(Boolean).slice(0, 5);
      if (!tel.length) { toast(t.noNumber); return; }
      setName((await c.getFullName()) || tel[0]); setPhones(tel);
    } catch (e) { console.warn('[contact] picker', (e as Error)?.message); toast(t.failed); }
  }
  const clean = phones.map(x => x.trim()).filter(Boolean);
  const ok = name.trim().length > 0 && clean.length > 0 && clean.every(x => /^\+?[\d\s().-]{3,30}$/.test(x) && x.replace(/\D/g, '').length >= 3);
  const field = { minHeight: 50, borderWidth: 1, borderColor: p.line, borderRadius: 25, paddingHorizontal: space.lg, fontSize: 16, ...font.regular, color: p.ink, backgroundColor: p.fill } as const;
  return (
    <Sheet open={open} onClose={onClose}>
      <SheetHead icon="you" tint="#027eb5" title={t.shareContact} onClose={onClose} />
      <View style={{ gap: space.sm, paddingBottom: space.sm }}>
        <BigButton ghost icon="phone" label={t.pickFromPhone} onPress={() => { void pick(); }} />
        <Text style={{ ...font.medium, fontSize: 13, color: p.muted, textAlign: 'center', marginVertical: 2 }}>{t.orTypeIt}</Text>
        <TextInput value={name} onChangeText={setName} maxLength={100} placeholder={t.contactName} placeholderTextColor={p.muted} accessibilityLabel={t.contactName} style={[field, alignStart()]} />
        {phones.map((ph, i) => (
          <TextInput key={i} value={ph} onChangeText={v => setPhones(l => l.map((x, j) => (j === i ? v : x)))} maxLength={30} keyboardType="phone-pad"
            placeholder={t.contactPhone} placeholderTextColor={p.muted} accessibilityLabel={t.contactPhone} style={[field, { writingDirection: 'ltr', textAlign: 'left' }]} />
        ))}
        {phones.length < 5 && (
          <Pressable onPress={() => setPhones(l => [...l, ''])} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingVertical: 6 }}>
            <Icon name="plus" size={18} color={p.green} /><Text style={{ ...font.heavy, fontSize: 14, color: p.green }}>{t.addAnotherPhone}</Text>
          </Pressable>
        )}
        <View style={{ flexDirection: 'row', marginTop: space.sm }}>
          <BigButton label={t.sendContact} icon="send" disabled={!ok} onPress={() => onSend(name.trim(), clean)} />
        </View>
      </View>
    </Sheet>
  );
}

// ---- link preview ---------------------------------------------------------------------------------------------
/** Link previews on or off (the web's "previews" setting), kept on this phone. On unless turned off. */
export const previewsOn = () => { try { return Storage.getItemSync('tamtim_previews') !== 'off'; } catch { return true; } };
/** Keep this phone's copy of the account's link-preview setting, so a card stops being asked for and shown at once. */
export const setPreviewsLocal = (on: boolean) => { try { Storage.setItemSync('tamtim_previews', on ? 'on' : 'off'); } catch { /* nothing to keep it in */ } };

/** The card of a link: in a bubble (`image` is a media path of the message) or above the message box (with ✕).
 *  The line under the title is the real address the link goes to, never the name the page gives itself. */
export function LinkCard({ url, title, description, site, image, mine, p, onRemove, onLongPress }:
  { url: string; title: string; description?: string; site: string; image: string | null; mine?: boolean; p: Palette; onRemove?: () => void;
    /** The message's menu. Without it a long press would end as a tap and open the page. */ onLongPress?: () => void }) {
  let host = site; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep the page's name */ }
  return (
    <View style={{ flexDirection: 'row', borderRadius: radius.md, overflow: 'hidden', borderStartWidth: 4, borderStartColor: mine ? `${p.mineInk}55` : p.green,
      backgroundColor: mine ? '#0000000d' : p.greenSoft, marginTop: onRemove ? 0 : 6, minWidth: 220 }}>
      <Pressable onPress={() => { openWeb(url, p.green).catch(() => toast(t.failed)); }} onLongPress={onLongPress ?? (() => {})} delayLongPress={280} accessibilityRole="link" accessibilityLabel={`${title}, ${host}`}
        style={({ pressed }) => ({ flex: 1, flexDirection: 'row', opacity: pressed ? 0.8 : 1 })}>
        {image && <Image source={mediaSource(image)} style={{ width: 76, height: 76 }} resizeMode="cover" />}
        <View style={{ flex: 1, minWidth: 0, paddingHorizontal: space.md, paddingVertical: space.sm, gap: 2 }}>
          <Text numberOfLines={2} style={{ ...font.heavy, fontSize: 14, color: mine ? p.mineInk : p.ink, ...alignOwn(title) }}>{title}</Text>
          {!!description && <Text numberOfLines={2} style={{ ...font.regular, fontSize: 12.5, lineHeight: 17, color: mine ? p.mineMuted : p.muted, ...alignOwn(description) }}>{description}</Text>}
          <Text numberOfLines={1} style={{ ...font.medium, fontSize: 11.5, color: mine ? p.mineMuted : p.muted, writingDirection: 'ltr', textAlign: 'left' }}>{ltr(host)}</Text>
        </View>
      </Pressable>
      {onRemove && (
        <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={t.removePreview} hitSlop={6} style={{ paddingHorizontal: space.md, paddingTop: space.sm }}>
          <Icon name="x" size={16} color={p.muted} />
        </Pressable>
      )}
    </View>
  );
}

/** While a link is being written: ask the server for its preview after a pause in typing. Nothing is asked when off. */
export function useLinkPreview(link: string | null, on: boolean, circleId: number) {
  const [found, setFound] = useState<(LinkPreview & { asked: string }) | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    setFound(null);
    if (!on || !link || link === dismissed) return;
    let gone = false;
    const timer = setTimeout(() => {
      api<{ preview: LinkPreview | null }>('/link-preview', { body: { url: link, circleId } }).then(r => { if (!gone && r.preview) setFound({ ...r.preview, asked: link }); }).catch(() => {});
    }, 600);
    return () => { gone = true; clearTimeout(timer); };
  }, [link, on, dismissed, circleId]);
  return { found: found && found.asked === link ? found : null, dismiss: () => setDismissed(link) };
}

/**
 * A reply to a status, as WhatsApp shows it: a quote above the words, with a coloured bar, "Name · Status", the caption
 * (a camera or video mark before it) and the picture, or for a text status its colour with its words, at the end.
 */
export function StatusQuote({ card, mine, meId, p, k = 1 }: { card: Extract<Card, { type: 'status' }>; mine: boolean; meId: number; p: Palette; k?: number }) {
  const who = card.owner === meId ? t.you : card.name;
  const words = card.text || (card.kind === 'video' ? t.attachVideo : card.kind === 'image' ? t.photo : card.kind === 'voice' ? t.stVoice : '');
  const side = 52;
  return (
    <View accessible accessibilityLabel={`${who} · ${t.stTitle}: ${words}`}
      // Wide enough for "Name · Status" and two lines of the caption: a short reply ("😍") must not squeeze it.
      style={{ flexDirection: 'row', minWidth: Math.round(236 * k), minHeight: side, marginBottom: 6, borderRadius: radius.sm, overflow: 'hidden', borderStartWidth: 4, borderStartColor: p.green,
        backgroundColor: mine ? '#0000000d' : p.greenSoft }}>
      <View style={{ flex: 1, paddingHorizontal: space.sm, paddingVertical: 5, justifyContent: 'center', gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: Math.round(13 * k), ...font.heavy, color: p.green }}>{who} · {t.stTitle}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {card.kind !== 'text' && <Icon name={card.kind === 'video' ? 'video' : card.kind === 'voice' ? 'mic' : 'camera'} size={Math.round(14 * k)} color={p.muted} />}
          <Text numberOfLines={2} style={[{ flexShrink: 1, fontSize: Math.round(13.5 * k), lineHeight: Math.round(18 * k), ...font.regular, color: p.muted }, alignOwn(words)]}>{words}</Text>
        </View>
      </View>
      {card.thumb ? (
        <Image source={{ uri: card.thumb }} style={{ width: side, alignSelf: 'stretch' }} resizeMode="cover" accessibilityIgnoresInvertColors />
      ) : card.kind === 'voice' ? (
        <View style={{ width: side, alignSelf: 'stretch', backgroundColor: BACKGROUNDS[card.bg ?? 'green'] ?? BACKGROUNDS.green, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="mic-fill" size={20} color="#fff" />
        </View>
      ) : card.kind === 'text' ? (
        <View style={{ width: side, alignSelf: 'stretch', backgroundColor: BACKGROUNDS[card.bg ?? 'green'] ?? BACKGROUNDS.green, alignItems: 'center', justifyContent: 'center', padding: 4 }}>
          <Text numberOfLines={3} style={{ color: '#fff', fontSize: 7.5, lineHeight: 9, textAlign: 'center', ...font.bold }}>{card.text}</Text>
        </View>
      ) : (
        <View style={{ width: side, alignSelf: 'stretch', backgroundColor: '#00000026', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={card.kind === 'video' ? 'video' : 'image'} size={20} color={p.muted} />
        </View>
      )}
    </View>
  );
}
