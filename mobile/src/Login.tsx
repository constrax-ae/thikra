import { useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, BackHandler, Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import { StatusBar } from 'expo-status-bar';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { callingCode, flagEmoji, formatTyped, listCountries, type CountryCode } from '../../core/phone.ts';
import { deviceCountry } from './country';
import { api, apiForm, ApiError } from './api';
import { isRtl, lang, locale, t, ltr } from './i18n';
import { FORWARD, Icon } from './icons';
import { CodeBoxes } from './CodeBoxes';
import { LangButton, MachineNote } from './Language';
import { FadeIn, Field, Muted, Sheet, Txt } from './ui';
import { NATIVE_DRIVER, font, space, useIsDark, usePalette } from './theme';
import { WelcomeArt } from './WelcomeArt';
import { motionOn } from './prefs';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;
type Step = 'welcome' | 'phone' | 'code' | 'name' | 'pin';

/**
 * Sign-in, laid out as WhatsApp lays it out: a welcome page, then one plain white page per step with its title in the
 * middle and one button at the bottom. The steps are the web's (web/src/Login.tsx): the phone number with a country
 * picker and live formatting, "is this your number?", the six-digit code that submits itself, a name and a picture for
 * a new account, and the PIN when two-step verification is on.
 */
export function Login({ onDone }: { onDone: () => void | Promise<void> }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('welcome');
  // Android, a phone of ordinary height: with the keyboard up the picture, the title and the box left no room for the Next
  // button, which sat just under the keyboard. When the keyboard opens the page scrolls to its end, so the box and the
  // button are both in sight (WhatsApp's Next sits right above the keyboard).
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = Keyboard.addListener('keyboardDidShow', () => { setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 60); });
    return () => sub.remove();
  }, []);
  const [country, setCountry] = useState<CountryCode>(deviceCountry);
  const [text, setText] = useState('');
  const [picker, setPicker] = useState(false);
  // The country list is built the first time it is opened, not with the screen: naming every country (twice, in this
  // language and in English) through Android's Intl took long enough to keep the sign-in screen blank for seconds (T34).
  const [pickerUsed, setPickerUsed] = useState(false);
  useEffect(() => { if (picker) setPickerUsed(true); }, [picker]);
  const [photo, setPhoto] = useState<{ uri: string; type: string } | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [newUser, setNewUser] = useState(false);
  const [devCode, setDevCode] = useState<string>();
  const [ticket, setTicket] = useState('');
  const [pin, setPin] = useState('');
  const [resetAt, setResetAt] = useState<number | null>(null);
  const [left, setLeft] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // A number typed with a leading "+" is read as international and picks its own country, like WhatsApp.
  const international = text.trim().startsWith('+');
  const parsed = useMemo(() => parsePhoneNumberFromString(text, international ? undefined : country), [text, country, international]);
  const e164 = parsed?.isPossible() ? parsed.number : null;
  // Only complain once there are enough digits to judge.
  const invalid = text.replace(/\D/g, '').length >= 7 && !e164;

  // Once the country is known, it moves into the country box and the field keeps only the rest of the number, as WhatsApp
  // does; before, "+966" showed twice (as the prefix and again in the field).
  useEffect(() => {
    if (!international || !parsed?.country) return;
    const c = parsed.country;
    if (c !== country) setCountry(c);
    setText(formatTyped(String(parsed.nationalNumber), c));
  }, [international, parsed?.country, parsed?.nationalNumber, country]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (left <= 0) return;
    const h = setTimeout(() => setLeft(l => l - 1), 1000);
    return () => clearTimeout(h);
  }, [left]);

  // Where the code goes (TAM-01): WhatsApp once the server has a WhatsApp sender, otherwise a text message. The server says
  // which before the number is typed (/app-config codeChannel), and again with each code it sends.
  const [channel, setChannel] = useState<'whatsapp' | 'sms'>('sms');
  useEffect(() => {
    api<{ codeChannel?: string }>('/app-config').then(c => { if (c.codeChannel === 'whatsapp' || c.codeChannel === 'sms') setChannel(c.codeChannel); }).catch(() => {});
  }, []);
  const wa = channel === 'whatsapp';

  const fail = (e: unknown) => {
    const c = e instanceof ApiError ? e.code : 'generic';
    setError(c === 'offline' ? t.offline : c === 'sms_failed' && wa ? t.waFailed : t.errors[c] ?? t.errors.generic ?? t.failed);
  };

  async function requestCode() {
    if (!e164) return;
    setBusy(true); setError('');
    try {
      // The language goes with it: the WhatsApp message is sent in it.
      const r = await api<{ newUser: boolean; devCode?: string; channel?: 'whatsapp' | 'sms' }>('/auth/request', { body: { phone: e164, lang } });
      if (r.channel) setChannel(r.channel);
      setNewUser(r.newUser); setDevCode(r.devCode); setCode(''); setLeft(RESEND_SECONDS); setStep('code');
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function verify(withCode: string, withName = name) {
    setBusy(true); setError('');
    try {
      const r = await api<{ needPin?: boolean; ticket?: string }>('/auth/verify', { body: { phone: e164, code: withCode, name: withName.trim(), lang } });
      if (r.needPin && r.ticket) { setTicket(r.ticket); setPin(''); setStep('pin'); return; }   // two-step verification
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (photo) {
        // The picture chosen with the name. The account exists by now, so a picture that fails never blocks the way in.
        const form = new FormData();
        form.append('file', { uri: photo.uri, name: 'avatar.jpg', type: photo.type } as unknown as Blob);
        await apiForm('/me/avatar', form).catch(e => console.warn('[avatar]', (e as Error)?.message));
      }
      await onDone();   // the spinner stays while the first screen is made ready
    } catch (e) { fail(e); setCode(''); setStep('code'); } finally { setBusy(false); }
  }
  /** "Is this your number?", in the phone's own dialog: a wrong number costs an SMS and a wait, so it is checked first. */
  function confirmNumber() {
    if (!e164) return;
    Keyboard.dismiss();
    Alert.alert(t.confirmTitle, ltr(pretty), [{ text: t.edit, style: 'cancel' }, { text: t.ok, isPreferred: true, onPress: () => { void requestCode(); } }]);
  }
  async function pickPhoto() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible }).catch(() => null);
    const a = r && !r.canceled ? r.assets[0] : null;
    if (a) setPhoto({ uri: a.uri, type: a.mimeType ?? 'image/jpeg' });
  }
  async function submitPin(value: string) {
    setBusy(true); setError('');
    try { await api('/auth/pin', { body: { ticket, pin: value } }); await onDone(); }
    catch (e) { setPin(''); fail(e); } finally { setBusy(false); }
  }
  async function forgotPin() {
    setError('');
    try { const r = await api<{ resetAt: number }>('/auth/pin-forgot', { body: { ticket } }); setResetAt(r.resetAt); } catch (e) { fail(e); }
  }
  function onCode(v: string) {
    setCode(v); setError('');
    if (v.length === CODE_LENGTH) { if (newUser) setStep('name'); else void verify(v); }
  }

  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const pretty = parsed?.formatInternational() ?? text;
  const back = () => { setError(''); setStep(step === 'pin' || step === 'name' ? 'code' : step === 'code' ? 'phone' : 'welcome'); };
  // Android's back key walks the steps back, and leaves from the welcome page.
  useEffect(() => {
    if (step === 'welcome') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => sub.remove();
  }, [step]);   // eslint-disable-line react-hooks/exhaustive-deps
  const countryName = useMemo(() => {
    try { return new Intl.DisplayNames([locale()], { type: 'region' }).of(country) ?? country; } catch { return listCountries(locale()).find(c => c.code === country)?.name ?? country; }
  }, [country]);

  // A wrong code shakes the boxes (and the phone, a little).
  const shake = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!error) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    if (!motionOn()) return;
    Animated.sequence([8, -8, 5, -5, 2, 0].map(x => Animated.timing(shake, { toValue: x, duration: 60, useNativeDriver: NATIVE_DRIVER }))).start();
  }, [error, shake]);

  const errorLine = !!error && <Txt size="small" color="danger" accessibilityRole="alert" style={{ textAlign: 'center' }}>{error}</Txt>;
  // Each step opens with its own picture, as WhatsApp's do, so a step is never a bare line of text on an empty page.
  const art = (icon: 'phone' | 'chats' | 'lock') => (
    <View style={{ alignItems: 'center', paddingTop: space.md }}>
      <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: p.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={36} color={p.green} />
      </View>
    </View>
  );
  const heading = (title: string, body: ReactNode) => (
    <View style={{ gap: 10, paddingHorizontal: space.sm }}>
      <Txt weight="bold" style={{ fontSize: 24, lineHeight: 31, letterSpacing: -0.2, textAlign: 'center' }} accessibilityRole="header">{title}</Txt>
      <Txt style={{ fontSize: 15.5, lineHeight: 22, textAlign: 'center', color: p.muted }}>{body}</Txt>
    </View>
  );
  const link = (label: string, onPress: () => void) => (
    <Text onPress={onPress} accessibilityRole="button" style={{ ...font.medium, color: p.green }}>{label}</Text>
  );
  const dark = useIsDark();

  return (
    <View style={{ flex: 1, backgroundColor: p.paper }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={{ paddingTop: inset.top, height: inset.top + 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md }}>
          {step !== 'welcome' && (
            <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={10} style={{ width: 40, height: 44, justifyContent: 'center' }}>
              {Platform.OS === 'android' ? <Icon name="arrow-back" size={24} color={p.ink} />
                : <View style={{ transform: [{ rotate: isRtl ? '-90deg' : '90deg' }], width: 28 }}><Icon name="chevron" size={28} color={p.ink} strokeWidth={2} /></View>}
            </Pressable>
          )}
        </View>
        <ScrollView ref={scroller} keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.xl, paddingBottom: Math.max(inset.bottom, space.lg) }}>
          <FadeIn key={step} from={0} style={{ flex: 1, gap: space.xl, paddingTop: space.sm }}>
            {step === 'welcome' && (
              <>
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 240 }}><WelcomeArt /></View>
                {heading(t.hubWelcomeEyebrow, <>{t.tagline}{'\n'}{t.loginTrust}</>)}
                <View style={{ alignItems: 'center', gap: space.sm }}><LangButton /><MachineNote /></View>
                <Cta label={t.start} onPress={() => setStep('phone')} />
              </>
            )}

            {step === 'phone' && (
              <>
                {art('phone')}
                {heading(t.loginTitle, wa ? t.loginNumberNoteWa : t.loginSubtitle)}
                {/* The country, then the number, in one rounded box. */}
                <View style={{ borderRadius: 14, overflow: 'hidden', backgroundColor: p.fill, borderWidth: 1, borderColor: invalid ? p.danger : p.fill }}>
                  <Pressable onPress={() => setPicker(true)} accessibilityRole="button" accessibilityLabel={`${t.country}: ${countryName} +${callingCode(country)}`}
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, height: 54, paddingHorizontal: space.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: p.line, opacity: pressed ? 0.6 : 1 })}>
                    <Text style={{ fontSize: 20 }}>{flagEmoji(country)}</Text>
                    <Txt numberOfLines={1} color="green" style={{ flex: 1, fontSize: 18 }}>{countryName}</Txt>
                    <Icon name="chevron" size={18} color={p.muted} rotate={FORWARD} />
                  </Pressable>
                  <View style={{ direction: 'ltr', flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.lg }}>
                    <Text style={{ paddingRight: space.md, fontSize: 19, ...font.medium, color: p.ink, fontVariant: ['tabular-nums'] }}>+{callingCode(country)}</Text>
                    <View style={{ width: StyleSheet.hairlineWidth, height: 26, backgroundColor: p.muted + '80' }} />
                    <TextInput
                      value={text} onChangeText={v => { setError(''); setText(formatTyped(v, country)); }} autoFocus
                      keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel" selectionColor={p.brand}
                      accessibilityLabel={t.phone} placeholder={t.contactPhone} placeholderTextColor={p.muted + '90'}
                      style={{ flex: 1, height: 54, paddingLeft: space.md, fontSize: text ? 19 : 17, letterSpacing: text ? 0.6 : 0, ...font.regular, color: p.ink, writingDirection: 'ltr', textAlign: 'left' }}
                    />
                  </View>
                </View>
                {invalid ? <Txt size="small" color="danger" accessibilityRole="alert" style={{ textAlign: 'center' }}>{t.invalidNumber}</Txt> : errorLine}
                <View style={{ flex: 1, minHeight: space.sm }} />
                <Cta label={t.next} onPress={confirmNumber} busy={busy} disabled={!e164} />
              </>
            )}

            {step === 'code' && (
              <>
                {art('chats')}
                {heading(t.codeTitle, <>{wa ? t.codeBodyWa : t.codeBody} <Text style={{ ...font.bold, color: p.ink, writingDirection: 'ltr' }}>{ltr(pretty.replace(/ /g, '\u00a0'))}</Text>. {link(t.wrongNumber, back)}</>)}
                <Animated.View style={{ transform: [{ translateX: shake }] }}>
                  <CodeBoxes value={code} onChange={onCode} disabled={busy} invalid={!!error} label={t.code} />
                </Animated.View>
                {busy ? <ActivityIndicator color={p.brand} /> : errorLine}
                {/* WhatsApp's "Didn't receive the code?": the way to ask again, with the time left before it can. */}
                <View style={{ gap: space.xs }}>
                  <Muted style={{ fontSize: 14, lineHeight: 20, textAlign: 'center' }}>{wa ? t.noWhatsapp : t.didntGetCode}</Muted>
                  <Pressable onPress={requestCode} disabled={busy || left > 0} accessibilityRole="button" accessibilityState={{ disabled: busy || left > 0 }}
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.lg, borderRadius: 14,
                      backgroundColor: pressed ? p.pressed : p.fill, opacity: left > 0 ? 0.7 : 1 })}>
                    <Icon name="chats" size={20} color={left > 0 ? p.muted : p.green} />
                    <Txt weight="medium" color={left > 0 ? 'muted' : 'green'} style={{ flex: 1, fontSize: 16 }}>{t.resend}</Txt>
                    {left > 0 && <Muted style={{ fontSize: 15, fontVariant: ['tabular-nums'] }}>{mmss}</Muted>}
                  </Pressable>
                </View>
                {/* No SMS provider yet outside production: the server hands the code back. */}
                {!!devCode && (
                  <Pressable onPress={() => onCode(devCode)} accessibilityRole="button"
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, height: 46, borderRadius: 12, backgroundColor: pressed ? p.pressed : p.fill })}>
                    <Icon name="key" size={16} color={p.muted} />
                    <Txt size="small" style={{ flex: 1 }}>{t.devCode}: <Text style={{ ...font.heavy, letterSpacing: 1.5 }}>{devCode}</Text></Txt>
                    <Txt size="small" weight="heavy" color="green">{t.fillDev}</Txt>
                  </Pressable>
                )}
              </>
            )}

            {step === 'name' && (
              <>
                {heading(t.nameTitle, t.nameBody)}
                <View style={{ alignItems: 'center' }}>
                  <Pressable onPress={() => { void pickPhoto(); }} accessibilityRole="button" accessibilityLabel={t.photo}
                    style={({ pressed }) => ({ width: 112, height: 112, borderRadius: 56, overflow: 'hidden', backgroundColor: p.fill, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
                    {photo ? <Image source={{ uri: photo.uri }} style={{ width: 112, height: 112 }} /> : <Icon name="camera" size={38} color={p.muted} />}
                  </Pressable>
                </View>
                <View style={{ borderBottomWidth: 2, borderBottomColor: p.brand }}>
                  <TextInput value={name} onChangeText={setName} placeholder={t.name} placeholderTextColor={p.muted} autoFocus maxLength={60} accessibilityLabel={t.name} selectionColor={p.brand}
                    textContentType="name" autoComplete="name" returnKeyType="done" onSubmitEditing={() => { if (name.trim()) void verify(code); }}
                    style={{ height: 50, fontSize: 18, ...font.regular, color: p.ink, textAlign: isRtl ? 'right' : 'left' }} />
                </View>
                {errorLine}
                <View style={{ flex: 1, minHeight: space.sm }} />
                <Cta label={t.next} onPress={() => { void verify(code); }} busy={busy} disabled={!name.trim()} />
              </>
            )}

            {step === 'pin' && (
              <>
                {/* As WhatsApp's two-step verification: what this is and why, the PIN, and the way out if it is forgotten. */}
                {art('lock')}
                {heading(t.twoStepTitle, <>{t.twoStepBody} <Text style={{ ...font.bold, color: p.ink, writingDirection: 'ltr' }}>{ltr(pretty)}</Text>.</>)}
                <Animated.View style={{ transform: [{ translateX: shake }] }}>
                  <CodeBoxes secure value={pin} onChange={v => { setPin(v); setError(''); if (v.length === CODE_LENGTH) void submitPin(v); }} disabled={busy} invalid={!!error} label={t.twoStepTitle} />
                </Animated.View>
                {busy ? <ActivityIndicator color={p.brand} /> : error ? errorLine : <Muted style={{ textAlign: 'center', fontSize: 14, lineHeight: 20 }}>{t.twoStepHint}</Muted>}
                {!!resetAt && <Muted style={{ textAlign: 'center' }}>{t.pinResetScheduled} {new Date(resetAt).toLocaleDateString(locale(), { dateStyle: 'long' })}</Muted>}
                {!resetAt && (
                  <Pressable onPress={() => { void forgotPin(); }} disabled={busy} accessibilityRole="button"
                    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.lg, borderRadius: 14, backgroundColor: pressed ? p.pressed : p.fill })}>
                    <Icon name="key" size={20} color={p.green} />
                    <Txt weight="medium" color="green" style={{ flex: 1, fontSize: 16 }}>{t.pinForgot}</Txt>
                  </Pressable>
                )}
              </>
            )}
          </FadeIn>
        </ScrollView>
      </KeyboardAvoidingView>

      {pickerUsed && <CountrySheet open={picker} current={country} onClose={() => setPicker(false)}
        onPick={c => { setCountry(c); setPicker(false); setError(''); if (!international) setText(formatTyped(text, c)); }} />}
    </View>
  );
}

/** The one button of a step: a full-width green pill at the bottom. */
function Cta({ label, onPress, busy, disabled }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean }) {
  const p = usePalette();
  const off = disabled || busy;
  return (
    <Pressable onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); onPress(); }} disabled={off}
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={({ pressed }) => ({ height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center', backgroundColor: off && !busy ? p.fill : p.brand, opacity: pressed ? 0.85 : 1 })}>
      {busy ? <ActivityIndicator color={p.onBrand} /> : <Text style={{ color: off ? p.muted : p.onBrand, fontSize: 17, ...font.bold }}>{label}</Text>}
    </Pressable>
  );
}

/** Every country with its flag and code, searchable by name (in English too) or by the code. Nearby countries first. */
const NEARBY: CountryCode[] = ['SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'JO', 'EG', 'PK', 'IN'];
function CountrySheet({ open, current, onClose, onPick }: { open: boolean; current: CountryCode; onClose: () => void; onPick: (c: CountryCode) => void }) {
  const p = usePalette();
  const [q, setQ] = useState('');
  const all = useMemo(() => listCountries(locale()), []);
  const byCode = useMemo(() => new Map(all.map(c => [c.code, c])), [all]);
  const english = useMemo(() => new Map(listCountries('en').map(c => [c.code, c.name.toLowerCase()])), []);
  const needle = q.trim().toLowerCase().replace(/^\+/, '');
  const shown = useMemo(() => needle
    ? all.filter(c => c.name.toLowerCase().includes(needle) || english.get(c.code)!.includes(needle) || c.code.toLowerCase() === needle || c.dial.startsWith(needle))
    : all, [all, english, needle]);
  const suggested = useMemo(() => [...new Set([current, deviceCountry(), ...NEARBY])].map(c => byCode.get(c)).filter(Boolean) as typeof all, [byCode, current]);
  useEffect(() => { if (!open) setQ(''); }, [open]);

  const row = (c: (typeof all)[number]) => {
    const on = c.code === current;
    return (
      <Pressable key={c.code} onPress={() => { void Haptics.selectionAsync().catch(() => {}); onPick(c.code); }} accessibilityRole="button" accessibilityState={{ selected: on }}
        accessibilityLabel={`${c.name}, +${c.dial}`}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, paddingHorizontal: space.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line },
          pressed && { backgroundColor: p.pressed }]}>
        <Text style={{ fontSize: 24 }}>{c.flag}</Text>
        <Txt numberOfLines={1} weight={on ? 'medium' : 'regular'} style={{ flex: 1, fontSize: 17 }}>{c.name}</Txt>
        <Text style={{ ...font.regular, fontSize: 16, color: p.muted, writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{ltr(`+${c.dial}`)}</Text>
        <View style={{ width: 22 }}>{on && <Icon name="check" size={20} color={p.green} />}</View>
      </Pressable>
    );
  };
  const section = (label: string) => (
    <Txt size="caption" weight="medium" style={{ color: p.muted, letterSpacing: 0.6, textTransform: 'uppercase', paddingHorizontal: space.sm, paddingTop: space.lg, paddingBottom: space.xs }}>{label}</Txt>
  );
  return (
    <Sheet open={open} onClose={onClose} title={t.country}>
      <View style={{ paddingBottom: space.xs }}>
        <Field icon="search" value={q} onChange={setQ} placeholder={t.searchCountry} autoCorrect={false} clearable />
      </View>
      {shown.length === 0 && (
        <View style={{ alignItems: 'center', gap: space.sm, padding: space.xl }}>
          <Icon name="globe" size={28} color={p.muted} />
          <Muted style={{ textAlign: 'center' }}>{t.noResults}</Muted>
        </View>
      )}
      {!needle && <>{section(t.countrySuggested)}{suggested.map(row)}{section(t.countryAll)}</>}
      {shown.slice(0, needle ? 80 : 250).map(row)}
    </Sheet>
  );
}
