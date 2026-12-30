import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Text } from './Text';
import { api, ApiError } from './api';
import { t, ltr } from './i18n';
import { Icon } from './icons';
import { Button, IconButton, Muted, Sheet, SheetRow, Txt } from './ui';
import { font, radius, space, useIsDark, usePalette } from './theme';
import { askConfirm, toast } from './feedback';

// Saved cards for a family's plan: the list ("Payment methods"), adding a card, choosing the default, removing one, and
// paying a plan with a saved card. Server: server/routes/payCards.ts. The card is typed into Stripe's own form (CardForm) and
// goes straight to Stripe; this app and our server only ever hold the brand, the last four digits and the expiry.
// Android only. The storage plans are digital goods, and App Store Review Guideline 3.1.1 has the iPhone app sell those only
// through Apple's in-app purchase: on iOS Stripe's library is neither loaded here nor linked into the build
// (react-native.config.js), and the Plans screen keeps the StoreKit flow whatever the server's Stripe keys say.
// Android builds without Stripe's native module (older dev builds): `cardsAvailable()` is false and nothing here is shown.

type Lib = typeof import('@stripe/stripe-react-native');
let lib: Lib | null = null;
if (Platform.OS === 'android') { try { lib = require('@stripe/stripe-react-native') as Lib; } catch { lib = null; } }
export const cardsAvailable = () => !!lib;

export interface SavedCard { id: string; brand: string; last4: string; expMonth: number; expYear: number; isDefault: boolean }
interface CardsReply { on: boolean; mode?: 'test' | 'live'; publishableKey?: string; /** Our Stripe account's country. */ country?: string; cards: SavedCard[] }

// Live Google Pay needs Google's approval of the app; the build says so (app.config.js, TAMTIM_GOOGLE_PAY=1).
const extra = (Constants.expoConfig?.extra ?? {}) as { googlePayLive?: boolean };

let readyKey = '';
/** Stripe's form needs the publishable key once (again only if the server's key changed). */
async function ready(key: string | undefined): Promise<boolean> {
  if (!lib || !key) return false;
  if (readyKey === key) return true;
  try { await lib.initStripe({ publishableKey: key }); readyKey = key; return true; } catch { return false; }
}

/** Whether Google Pay can pay here: the phone must support it, and outside test mode Google must have approved the app. */
async function walletReady(test: boolean): Promise<boolean> {
  if (!lib) return false;
  if (!test && !extra.googlePayLive) return false;
  try { return await lib.isPlatformPaySupported({ googlePay: { testEnv: test } }); } catch { return false; }
}

/** The family's saved cards, and whether cards are offered at all (server keys set, this build has Stripe). */
export function useCards(circleId: number, active: boolean) {
  const [on, setOn] = useState(false);
  // Google Pay: offered only when this phone can pay with it right now.
  const [wallet, setWallet] = useState(false);
  const [test, setTest] = useState(false);
  const [country, setCountry] = useState('US');
  const [cards, setCards] = useState<SavedCard[]>([]);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    if (!lib) { setLoaded(true); return [] as SavedCard[]; }
    try {
      const r = await api<CardsReply>(`/circles/${circleId}/pay-cards`);
      const ok = r.on && await ready(r.publishableKey);
      setOn(ok); setCards(ok ? r.cards : []); setLoaded(true);
      setTest(r.mode === 'test'); if (r.country) setCountry(r.country);
      setWallet(ok ? await walletReady(r.mode === 'test') : false);
      return ok ? r.cards : [];
    } catch { setLoaded(true); return [] as SavedCard[]; }
  }, [circleId]);
  useEffect(() => { if (active) void load(); }, [active, load]);
  /** After a card was saved: Stripe can take a moment to list it, so it is looked for again, twice, before giving up. */
  const reloadUntil = useCallback(async (id: string) => {
    let list: SavedCard[] = [];
    for (const wait of [0, 1200, 2500]) { if (wait) await new Promise(r => setTimeout(r, wait)); list = await load(); if (list.some(c => c.id === id)) break; }
    return list;
  }, [load]);
  return { on, cards, loaded, reload: load, reloadUntil, setCards, wallet, test, country };
}

const BRANDS: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', diners: 'Diners Club', jcb: 'JCB', unionpay: 'UnionPay' };
export const brandName = (b: string) => BRANDS[b] ?? (b ? b[0].toUpperCase() + b.slice(1) : 'Card');
const expiry = (c: SavedCard) => `${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}`;
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? t.errors[e.code] : undefined) ?? fallback;

/** One saved card as a row: brand and last four, expiry, and the Default badge. */
export function CardRow({ card, onPress, selected, trailing }: { card: SavedCard; onPress?: () => void; selected?: boolean; trailing?: 'more' | 'radio' }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="button" accessibilityState={{ selected }}
      accessibilityLabel={`${brandName(card.brand)} ${card.last4}${card.isDefault ? `, ${t.payDefault}` : ''}`}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, minHeight: 72, borderRadius: 18,
        borderWidth: selected ? 2 : StyleSheet.hairlineWidth, borderColor: selected ? p.green : p.line, backgroundColor: selected ? p.greenSoft : p.card }, pressed && { opacity: 0.85 }]}>
      <View style={{ width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: p.greenSoft }}>
        <Icon name="card" size={22} color={p.green} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ fontSize: 16, ...font.bold, color: p.ink, writingDirection: 'ltr' }}>{ltr(`${brandName(card.brand)} •••• ${card.last4}`)}</Text>
          {card.isDefault && (
            <View style={{ paddingHorizontal: 8, height: 20, borderRadius: 10, justifyContent: 'center', backgroundColor: p.brand }}>
              <Text style={{ fontSize: 10, ...font.bold, color: p.onBrand }}>{t.payDefault}</Text>
            </View>
          )}
        </View>
        <Muted style={{ fontSize: 12 }}>{t.payExpires.replace('{date}', ltr(expiry(card)))}</Muted>
      </View>
      {trailing === 'radio' ? (
        <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: selected ? p.green : p.line, alignItems: 'center', justifyContent: 'center' }}>
          {selected && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.green }} />}
        </View>
      ) : trailing === 'more' ? <Icon name="more-v" size={20} color={p.muted} /> : null}
    </Pressable>
  );
}

/** Add a card: Stripe's own card form in a sheet, and Save Card. Resolves with the new card's id through `onAdded`. */
/** The card being typed, drawn as a card in the app's green: brand, last four digits and expiry fill in as Stripe reads them. */
function CardPreview({ brand, last4, month, year }: { brand: string; last4: string; month: number; year: number }) {
  const exp = month && year ? `${String(month).padStart(2, '0')}/${String(year).slice(-2)}` : 'MM/YY';
  const known = !!brand && brand !== 'Unknown';
  const dim = '#ffffff99';
  return (
    <View style={{ height: 176, borderRadius: 20, overflow: 'hidden', shadowColor: '#0b3d29', shadowOpacity: 0.28, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 6 }} accessible accessibilityLabel={known ? `${brandName(brand)} ${last4}` : t.payAddCard}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="payCard" x1="0" y1="0" x2="1" y2="1"><Stop offset="0" stopColor="#1f9d5c" /><Stop offset="1" stopColor="#0e4a31" /></LinearGradient>
          <RadialGradient id="payGlow" cx="85%" cy="0%" r="70%"><Stop offset="0" stopColor="#ffffff" stopOpacity="0.22" /><Stop offset="1" stopColor="#ffffff" stopOpacity="0" /></RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#payCard)" />
        <Rect width="100%" height="100%" fill="url(#payGlow)" />
      </Svg>
      <View style={{ flex: 1, padding: 20, justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {/* The chip, in the archive's gold. */}
          <View style={{ width: 42, height: 30, borderRadius: 7, backgroundColor: '#e0b85c', borderWidth: 1, borderColor: '#ffffff55' }} />
          <Text style={{ ...font.bold, fontSize: 17, color: known ? '#fff' : dim }}>{known ? brandName(brand) : 'Tamtim'}</Text>
        </View>
        <Text style={{ ...font.medium, fontSize: 21, letterSpacing: 2, color: last4 ? '#fff' : dim, writingDirection: 'ltr', textAlign: 'left' }}>{`••••  ••••  ••••  ${last4 || '••••'}`}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <View>
            <Text style={{ ...font.regular, fontSize: 10, letterSpacing: 1, color: dim }}>{t.payExpires.replace(/[:：{].*$/, '').trim().toUpperCase()}</Text>
            <Text style={{ ...font.medium, fontSize: 15, color: month ? '#fff' : dim }}>{exp}</Text>
          </View>
          <Icon name="card" size={22} color={dim} />
        </View>
      </View>
    </View>
  );
}

export function AddCardSheet({ circleId, open, onClose, onAdded }: { circleId: number; open: boolean; onClose: () => void; onAdded: (id: string) => void }) {
  const p = usePalette();
  const [complete, setComplete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { if (open) { setComplete(false); setErr(''); setSaving(false); setSeen({ brand: '', last4: '', month: 0, year: 0 }); } }, [open]);
  const CardField = lib?.CardField;
  const [focused, setFocused] = useState(false);
  // What Stripe's field tells us as the card is typed: only the brand, the last four digits and the expiry.
  const [seen, setSeen] = useState({ brand: '', last4: '', month: 0, year: 0 });

  async function save() {
    if (!lib || saving) return;
    setErr(''); setSaving(true);
    try {
      const { clientSecret } = await api<{ clientSecret: string }>(`/circles/${circleId}/pay-cards/setup`, { body: {} });
      const r = await lib.confirmSetupIntent(clientSecret, { paymentMethodType: 'Card' });
      if (r.error || !r.setupIntent) { setErr(r.error?.code === 'Canceled' ? '' : r.error?.localizedMessage || t.payCardFailed); return; }
      const pm = r.setupIntent.paymentMethod?.id ?? (r.setupIntent as { paymentMethodId?: string }).paymentMethodId ?? '';
      toast(t.payCardAdded);
      onAdded(pm);
    } catch (e) { setErr(errText(e, t.payCardFailed)); }
    finally { setSaving(false); }
  }

  return (
    <Sheet open={open} onClose={() => { if (!saving) onClose(); }} title={t.payAddCard}>
      <View style={{ gap: space.lg, paddingBottom: space.sm }}>
        <CardPreview brand={seen.brand} last4={seen.last4} month={seen.month} year={seen.year} />
        {CardField && open && (
          // One line (number, expiry, CVC), typed straight into Stripe's own field.
          <View style={{ borderRadius: 16, borderWidth: focused ? 2 : 1, borderColor: focused ? p.green : p.line, backgroundColor: p.inset, paddingHorizontal: focused ? 5 : 6, height: 58, justifyContent: 'center' }}>
            <CardField
              autofocus
              disabled={saving}
              postalCodeEnabled={false}
              onFocus={f => setFocused(!!f)}
              onCardChange={d => { setComplete(!!d.complete); setSeen({ brand: d.brand ?? '', last4: d.last4 ?? '', month: d.expiryMonth ?? 0, year: d.expiryYear ?? 0 }); }}
              cardStyle={{ backgroundColor: p.inset, textColor: p.ink, placeholderColor: p.muted, borderWidth: 0, borderRadius: 14, cursorColor: p.green, textErrorColor: p.danger, fontSize: 17 }}
              style={{ width: '100%', height: 50 }}
            />
          </View>
        )}
        {!!err && <Txt size="small" color="danger">{err}</Txt>}
        <Button label={t.paySaveCard} icon="lock" busy={saving} disabled={!complete || saving} onPress={() => { void save(); }} style={{ height: 54 }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <Icon name="shield" size={14} color={p.green} />
          <Muted style={{ flexShrink: 1, fontSize: 12, lineHeight: 17, textAlign: 'center' }}>{t.paySecure}</Muted>
        </View>
      </View>
    </Sheet>
  );
}

/** Choose which saved card pays, or add another. */
export function CardPickerSheet({ open, cards, busy, payLabel, onClose, onPay, onAdd }: { open: boolean; cards: SavedCard[]; busy?: boolean; payLabel: string; onClose: () => void; onPay: (id: string) => void; onAdd: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { if (open) setPicked((cards.find(c => c.isDefault) ?? cards[0])?.id ?? null); }, [open, cards]);
  return (
    <Sheet open={open} onClose={() => { if (!busy) onClose(); }} title={t.payChooseCard}>
      <View style={{ gap: 10, paddingBottom: space.sm }}>
        {cards.map(c => <CardRow key={c.id} card={c} selected={picked === c.id} trailing="radio" onPress={() => setPicked(c.id)} />)}
        <SheetRow icon="plus" label={t.payAddCard} onPress={() => { if (!busy) onAdd(); }} />
        <Button label={payLabel} icon="lock" busy={busy} disabled={!picked || busy} onPress={() => { if (picked) onPay(picked); }} style={{ height: 52 }} />
        <Muted style={{ fontSize: 11, lineHeight: 16, textAlign: 'center' }}>{t.payTerms}</Muted>
      </View>
    </Sheet>
  );
}

/**
 * Pay a plan with a saved card. The server starts the subscription; when the bank wants a step (3-D Secure) Stripe shows it
 * here; then the server asks Stripe whether it was paid. 'paid' only when our server says the plan changed.
 */
export async function payWithCard(circleId: number, plan: string, interval: 'month' | 'year', card: string): Promise<'paid' | 'pending' | 'cancelled'> {
  if (!lib) throw new Error('no_stripe');
  const r = await api<{ changed?: boolean; subscription?: string; clientSecret?: string }>(`/circles/${circleId}/pay-cards/subscribe`, { body: { plan, interval, card } });
  if (r.changed) return 'paid';
  if (!r.clientSecret || !r.subscription) throw new Error('no_secret');
  const c = await lib.confirmPayment(r.clientSecret, { paymentMethodType: 'Card', paymentMethodData: { paymentMethodId: card } });
  return settle(circleId, r.subscription, c.error);
}

type PayError = { code?: string; declineCode?: string | null; type?: string | null } | undefined;
/** After Stripe's answer on the phone: a cancel, a decline, or our server's word on whether the plan is paid. */
async function settle(circleId: number, subscription: string, error: PayError): Promise<'paid' | 'pending' | 'cancelled'> {
  if (error) {
    if (error.code === 'Canceled') return 'cancelled';
    // "The bank declined" only when the bank did; any other failure (no connection, a set-up fault) says the payment did not go through.
    if (error.declineCode || error.type === 'card_error') throw new ApiError('card_declined', 402);
    throw new Error('pay_failed');
  }
  // Stripe marks the subscription active a moment after the payment succeeds.
  for (let i = 0; i < 5; i++) {
    const s = await api<{ plan?: string; pending?: boolean }>(`/circles/${circleId}/pay-cards/confirm`, { body: { subscription } });
    if (s.plan) return 'paid';
    await new Promise(res => setTimeout(res, 1200));
  }
  return 'pending';
}

/**
 * Pay a plan with Google Pay. The server starts the same subscription as for a card, with no card named; Google's sheet
 * confirms its first payment, and Stripe keeps that card for the renewals.
 */
export async function payWithWallet(circleId: number, plan: string, interval: 'month' | 'year', o: { currency: string; country: string; test: boolean }): Promise<'paid' | 'pending' | 'cancelled'> {
  if (!lib) throw new Error('no_stripe');
  const r = await api<{ changed?: boolean; subscription?: string; clientSecret?: string }>(`/circles/${circleId}/pay-cards/subscribe`, { body: { plan, interval, wallet: true } });
  if (r.changed) return 'paid';
  if (!r.clientSecret || !r.subscription) throw new Error('no_secret');
  const c = await lib.confirmPlatformPayPayment(r.clientSecret, { googlePay: { testEnv: o.test, merchantCountryCode: o.country, currencyCode: o.currency.toUpperCase(), merchantName: 'Tamtim' } });
  return settle(circleId, r.subscription, c.error);
}

/** Google's own pay button, drawn by Stripe to Google's rules. */
export function WalletButton({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  const dark = useIsDark();
  const Btn = lib?.PlatformPayButton;
  if (!Btn || !lib) return null;
  // Google's rule: the white button on a dark screen, the black one on a light screen.
  return <Btn type={lib.PlatformPay.ButtonType.Subscribe} appearance={dark ? lib.PlatformPay.ButtonStyle.White : lib.PlatformPay.ButtonStyle.Black} borderRadius={26} disabled={disabled} onPress={onPress} style={{ width: '100%', height: 52 }} />;
}

/** The Payment methods page: saved cards, Add Card, and per card Set as Default / Remove Card. */
export function PaymentMethodsScreen({ circleId, open, onClose }: { circleId: number; open: boolean; onClose: () => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const { cards, loaded, reloadUntil, setCards } = useCards(circleId, open);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState<SavedCard | null>(null);
  const [busy, setBusy] = useState(false);

  async function makeDefault(c: SavedCard) {
    setMenu(null); setBusy(true);
    try { setCards((await api<{ cards: SavedCard[] }>(`/circles/${circleId}/pay-cards/${c.id}/default`, { body: {} })).cards); }
    catch (e) { toast(errText(e, t.failed)); }
    finally { setBusy(false); }
  }
  // Asked while the menu sheet is still open, by that sheet's own confirm host: asked as it closed, the question never showed.
  async function remove(c: SavedCard) {
    if (!(await askConfirm({ title: t.payRemoveAsk, body: `${brandName(c.brand)} •••• ${c.last4}. ${t.payRemoveBody}`, ok: t.payRemoveCard, cancel: t.cancel, danger: true }))) return;
    setMenu(null); setBusy(true);
    try { setCards((await api<{ cards: SavedCard[] }>(`/circles/${circleId}/pay-cards/${c.id}`, { method: 'DELETE' })).cards); toast(t.payCardRemoved); }
    catch (e) { toast(errText(e, t.failed)); }
    finally { setBusy(false); }
  }

  return (
    <Modal visible={open} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: p.inset, paddingTop: inset.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, minHeight: 52, gap: space.sm }}>
          <IconButton name="arrow-back" label={t.back} onPress={onClose} />
          <Text style={{ flex: 1, fontSize: 20, ...font.bold, color: p.ink }}>{t.payMethods}</Text>
          {busy && <ActivityIndicator color={p.green} style={{ marginEnd: space.md }} />}
        </View>
        {!loaded ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={p.green} /></View>
        ) : (
          <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.lg, paddingVertical: space.md, gap: 10 }}>
            {cards.length === 0 ? (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, paddingHorizontal: space.lg }}>
                <View style={{ width: 72, height: 72, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: p.greenSoft }}>
                  <Icon name="card" size={32} color={p.green} />
                </View>
                <Text style={{ fontSize: 18, ...font.bold, color: p.ink, textAlign: 'center' }}>{t.payNoCards}</Text>
                <Muted style={{ textAlign: 'center', lineHeight: 21 }}>{t.payNoCardsBody}</Muted>
              </View>
            ) : cards.map(c => <CardRow key={c.id} card={c} trailing="more" onPress={() => setMenu(c)} />)}
          </ScrollView>
        )}
        <View style={{ paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: Math.max(inset.bottom, space.md), gap: 8, backgroundColor: p.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.line, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg }}>
          <Button label={t.payAddCard} icon="plus" disabled={busy} onPress={() => setAdding(true)} style={{ height: 52 }} />
        </View>
        <AddCardSheet circleId={circleId} open={adding} onClose={() => setAdding(false)} onAdded={id => { setAdding(false); void reloadUntil(id); }} />
        <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu ? ltr(`${brandName(menu.brand)} •••• ${menu.last4}`) : undefined}>
          {menu && !menu.isDefault && <SheetRow icon="check" label={t.paySetDefault} onPress={() => { void makeDefault(menu); }} />}
          {menu && <SheetRow icon="trash" label={t.payRemoveCard} danger onPress={() => { void remove(menu); }} />}
        </Sheet>
      </View>
    </Modal>
  );
}
