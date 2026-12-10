import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Image, Keyboard, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions,
  type StyleProp, type ViewStyle } from 'react-native';
import * as Haptics from 'expo-haptics';
import { StatusBar } from 'expo-status-bar';
import { Aurora, BRAND_DEEP, Breathe } from './Aurora';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { callingCode, flagEmoji, formatTyped, listCountries, type CountryCode } from '../../core/phone.ts';
import { deviceCountry } from './country';
import { api, ApiError } from './api';
import { isRtl, lang, locale, t, ltr } from './i18n';
import { Icon } from './icons';
import { CodeBoxes } from './CodeBoxes';
import { LangButton, MachineNote } from './Language';
import { Button, FadeIn, Field, Muted, Sheet, Txt } from './ui';
import { NATIVE_DRIVER, dur, elevation, font, move, radius, space, usePalette } from './theme';
import { motionOn } from './prefs';

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;
type Step = 'phone' | 'code' | 'name' | 'pin';

/**
 * Sign-in, step for step the web's (web/src/Login.tsx): the phone number with a country
 * picker and live formatting, "is this your number?", the six-digit code that submits
 * itself, a name for a new account, and the PIN when two-step verification is on.
 */
export function Login({ onDone }: { onDone: () => void }) {
  const p = usePalette();
  const inset = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('phone');
  const [country, setCountry] = useState<CountryCode>(deviceCountry);
  const [text, setText] = useState('');
  const [picker, setPicker] = useState(false);
  // The country list is built the first time it is opened, not with the screen: naming every country (twice, in this
  // language and in English) through Android's Intl took long enough to keep the sign-in screen blank for seconds (T34).
  const [pickerUsed, setPickerUsed] = useState(false);
  useEffect(() => { if (picker) setPickerUsed(true); }, [picker]);
  const [confirming, setConfirming] = useState(false);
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
  const [focusPhone, setFocusPhone] = useState(false);

  // A number typed with a leading "+" is read as international and picks its own country, like WhatsApp.
  const international = text.trim().startsWith('+');
  const parsed = useMemo(() => parsePhoneNumberFromString(text, international ? undefined : country), [text, country, international]);
  const e164 = parsed?.isPossible() ? parsed.number : null;
  // Only complain once there are enough digits to judge.
  const invalid = text.replace(/\D/g, '').length >= 7 && !e164;

  useEffect(() => { if (international && parsed?.country && parsed.country !== country) setCountry(parsed.country); }, [international, parsed?.country, country]);
  useEffect(() => {
    if (left <= 0) return;
    const h = setTimeout(() => setLeft(l => l - 1), 1000);
    return () => clearTimeout(h);
  }, [left]);

  const fail = (e: unknown) => {
    const c = e instanceof ApiError ? e.code : 'generic';
    setError(c === 'offline' ? t.offline : t.errors[c] ?? t.errors.generic ?? t.failed);
  };

  async function requestCode() {
    if (!e164) return;
    setBusy(true); setError(''); setConfirming(false);
    try {
      const r = await api<{ newUser: boolean; devCode?: string }>('/auth/request', { body: { phone: e164 } });
      setNewUser(r.newUser); setDevCode(r.devCode); setCode(''); setLeft(RESEND_SECONDS); setStep('code');
    } catch (e) { fail(e); } finally { setBusy(false); }
  }
  async function verify(withCode: string, withName = name) {
    setBusy(true); setError('');
    try {
      const r = await api<{ needPin?: boolean; ticket?: string }>('/auth/verify', { body: { phone: e164, code: withCode, name: withName.trim(), lang } });
      if (r.needPin && r.ticket) { setTicket(r.ticket); setPin(''); setStep('pin'); return; }   // two-step verification
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onDone();
    } catch (e) { fail(e); setCode(''); setStep('code'); } finally { setBusy(false); }
  }
  async function submitPin(value: string) {
    setBusy(true); setError('');
    try { await api('/auth/pin', { body: { ticket, pin: value } }); onDone(); }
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
  const stepIndex = step === 'phone' ? 0 : step === 'code' ? 1 : 2;
  const back = () => { setError(''); setStep(step === 'pin' || step === 'name' ? 'code' : 'phone'); };

  // The hero gives way to the keyboard: it shrinks and drops the tagline, so the card and its button stay in view.
  const kb = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', e =>
      Animated.timing(kb, { toValue: 1, duration: Platform.OS === 'ios' ? e.duration || dur.normal : dur.quick, useNativeDriver: false }).start());
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', e =>
      Animated.timing(kb, { toValue: 0, duration: Platform.OS === 'ios' ? e.duration || dur.normal : dur.quick, useNativeDriver: false }).start());
    return () => { show.remove(); hide.remove(); };
  }, [kb]);
  const { height: screenH } = useWindowDimensions();
  const heroH = kb.interpolate({ inputRange: [0, 1], outputRange: [Math.max(270, screenH * 0.36), inset.top + 104] });
  const logoScale = kb.interpolate({ inputRange: [0, 1], outputRange: [1, 0.55] });
  const taglineOpacity = kb.interpolate({ inputRange: [0, 0.4], outputRange: [1, 0], extrapolate: 'clamp' });

  // A wrong code shakes the boxes (and the phone, a little).
  const shake = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!error) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    if (!motionOn()) return;
    Animated.sequence([8, -8, 5, -5, 2, 0].map(x => Animated.timing(shake, { toValue: x, duration: 60, useNativeDriver: NATIVE_DRIVER }))).start();
  }, [error, shake]);

  const errorLine = !!error && (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name="alert" size={15} color={p.danger} />
      <Txt size="small" color="danger" style={{ flex: 1 }}>{error}</Txt>
    </View>
  );
  const heading = (title: string, body: ReactNode) => (
    <View style={{ gap: space.sm }}>
      <Txt weight="heavy" style={{ fontSize: 24, lineHeight: 32, letterSpacing: -0.2 }} accessibilityRole="header">{title}</Txt>
      <Muted style={{ fontSize: 15, lineHeight: 23 }}>{body}</Muted>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: HERO_BASE }}>
      <StatusBar style="light" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ flexGrow: 1 }}>

          {/* The hero: the brand green with one soft gold light, the logo, and the language. */}
          <Animated.View style={{ height: heroH, overflow: 'hidden' }}>
            <Aurora />
            <View style={{ position: 'absolute', top: inset.top + space.sm, start: space.lg, end: space.lg, flexDirection: 'row', alignItems: 'center' }}>
              {step !== 'phone' && (
                <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={t.back} hitSlop={6}
                  style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: pressed ? '#ffffff30' : '#ffffff1a', borderWidth: StyleSheet.hairlineWidth, borderColor: '#ffffff40' })}>
                  <View style={{ transform: [{ rotate: isRtl ? '-90deg' : '90deg' }] }}><Icon name="chevron" size={20} color="#fdf8ec" /></View>
                </Pressable>
              )}
              <View style={{ flex: 1 }} />
              <LangButton glass />
            </View>
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: inset.top + space.xl, paddingBottom: 24 }}>
              <Animated.View style={{ transform: [{ scale: logoScale }] }}>
                <Breathe>
                  <Image source={require('../assets/lockup-dark.png')} style={{ width: 184, height: 184 * 655 / 900 }}
                    resizeMode="contain" accessibilityRole="image" accessibilityLabel={t.appName} />
                </Breathe>
              </Animated.View>
              <Animated.Text style={{ opacity: taglineOpacity, marginTop: space.sm, color: '#e9dfc6', ...font.regular, fontSize: 14.5, letterSpacing: 0.2, textAlign: 'center', paddingHorizontal: space.xl }}>
                {t.tagline}
              </Animated.Text>
            </View>
          </Animated.View>

          {/* The card rises over the hero's lower edge and holds one step at a time. */}
          <View style={[{ flex: 1, marginTop: -24, backgroundColor: p.paper, borderTopLeftRadius: 28, borderTopRightRadius: 28,
            paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: inset.bottom + space.md }, elevation(p, 3)]}>
            <Progress index={stepIndex} total={3} label={t.loginSteps[stepIndex] ?? ''} />

            <FadeIn key={step} from={12} style={{ flex: 1, gap: space.xl, paddingTop: space.xl }}>
              {step === 'phone' && (
                <>
                  {heading(t.loginTitle, t.loginSubtitle)}
                  {/* The country and the number are one control, with its label above it. */}
                  <View style={{ gap: space.sm }}>
                    <Txt size="small" weight="medium" style={{ color: p.muted }}>{t.phone.replace(/\s*\(.*\)$/, '')}</Txt>
                    <View style={{ direction: 'ltr', flexDirection: 'row', alignItems: 'center', height: 58, borderWidth: focusPhone || invalid ? 2 : 1, borderRadius: 16,
                      borderColor: invalid ? p.danger : focusPhone ? p.focus : p.line, backgroundColor: p.card, paddingHorizontal: focusPhone || invalid ? 5 : 6 }}>
                      <Pressable onPress={() => setPicker(true)} accessibilityRole="button" accessibilityLabel={`${t.country}: +${callingCode(country)}`}
                        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.sm + 2, height: 44,
                          borderRadius: 12, backgroundColor: pressed ? p.greenSoft : p.paper })}>
                        <Text style={{ fontSize: 20 }}>{flagEmoji(country)}</Text>
                        <Text style={{ fontSize: 16, ...font.medium, color: p.ink, fontVariant: ['tabular-nums'] }}>+{callingCode(country)}</Text>
                        <Icon name="chevron" size={14} color={p.muted} />
                      </Pressable>
                      <TextInput
                        value={text} onChangeText={v => { setError(''); setText(formatTyped(v, country)); }}
                        onFocus={() => setFocusPhone(true)} onBlur={() => setFocusPhone(false)}
                        keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel"
                        accessibilityLabel={t.phone} placeholderTextColor={p.muted + '80'}
                        style={{ flex: 1, height: 54, paddingHorizontal: space.md, fontSize: 19, letterSpacing: 0.6, ...font.medium, color: p.ink, writingDirection: 'ltr', textAlign: 'left' }}
                      />
                      {!!e164 && <View style={{ marginEnd: space.sm }} accessibilityElementsHidden importantForAccessibility="no"><Icon name="check" size={20} color={p.tick} /></View>}
                    </View>
                    {invalid && <Txt size="small" color="danger" accessibilityRole="alert">{t.invalidNumber}</Txt>}
                    {errorLine}
                  </View>
                  <View style={{ flex: 1, minHeight: space.lg }} />
                  <Cta label={t.next} onPress={() => e164 && setConfirming(true)} busy={busy} disabled={!e164} />
                </>
              )}

              {step === 'code' && (
                <>
                  {heading(t.codeTitle, <>{t.codeBody} <Text style={{ ...font.heavy, color: p.ink, writingDirection: 'ltr' }}>{ltr(pretty)}</Text></>)}
                  <View style={{ gap: space.md }}>
                    <Animated.View style={{ transform: [{ translateX: shake }] }}>
                      <CodeBoxes value={code} onChange={onCode} disabled={busy} invalid={!!error} label={t.code} />
                    </Animated.View>
                    {errorLine}
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Pressable onPress={back} accessibilityRole="button" hitSlop={8}>
                      <Txt size="small" weight="medium" color="green">{t.wrongNumber}</Txt>
                    </Pressable>
                    {left > 0
                      ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, height: 32, borderRadius: 16, backgroundColor: p.card, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line }}>
                          <Icon name="clock" size={14} color={p.muted} /><Muted style={{ fontSize: 13, fontVariant: ['tabular-nums'] }}>{t.resendIn} {mmss}</Muted>
                        </View>
                      : <Pressable onPress={requestCode} disabled={busy} accessibilityRole="button" hitSlop={8}
                          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, height: 32, borderRadius: 16, backgroundColor: pressed ? p.greenSoft : p.card, borderWidth: 1, borderColor: p.green + '55' })}>
                          <Icon name="refresh" size={14} color={p.green} /><Txt size="small" weight="medium" color="green">{t.resend}</Txt>
                        </Pressable>}
                  </View>
                  {/* No SMS provider yet outside production: the server hands the code back. */}
                  {!!devCode && (
                    <Pressable onPress={() => onCode(devCode)} accessibilityRole="button"
                      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, height: 44,
                        borderRadius: 12, backgroundColor: pressed ? p.gold + '30' : p.gold + '16' })}>
                      <Icon name="key" size={15} color={p.goldDark} />
                      <Txt size="small" color="goldDark" style={{ flex: 1 }}>{t.devCode}: <Text style={{ ...font.heavy, letterSpacing: 1.5 }}>{devCode}</Text></Txt>
                      <Txt size="small" weight="heavy" color="goldDark">{t.fillDev}</Txt>
                    </Pressable>
                  )}
                </>
              )}

              {step === 'name' && (
                <>
                  {heading(t.nameTitle, t.nameBody)}
                  <View style={{ gap: space.sm }}>
                    <Field icon="you" value={name} onChange={setName} placeholder={t.name} autoFocus maxLength={60}
                      textContentType="name" autoComplete="name" returnKeyType="done" onSubmitEditing={() => name.trim() && verify(code)} />
                    {errorLine}
                  </View>
                  <View style={{ flex: 1, minHeight: space.lg }} />
                  <Cta label={t.start} onPress={() => verify(code)} busy={busy} disabled={!name.trim()} />
                </>
              )}

              {step === 'pin' && (
                <>
                  {heading(t.loginPinTitle, t.loginPinBody)}
                  <View style={{ gap: space.md }}>
                    <Animated.View style={{ transform: [{ translateX: shake }] }}>
                      <CodeBoxes secure value={pin} onChange={v => { setPin(v); setError(''); if (v.length === CODE_LENGTH) void submitPin(v); }} disabled={busy} invalid={!!error} label={t.loginPinTitle} />
                    </Animated.View>
                    {errorLine}
                  </View>
                  {resetAt
                    ? <Muted>{t.pinResetScheduled} {new Date(resetAt).toLocaleDateString(locale(), { dateStyle: 'long' })}</Muted>
                    : <Pressable onPress={forgotPin} accessibilityRole="button" hitSlop={8} style={{ alignSelf: 'flex-start' }}><Txt size="small" weight="medium" color="green">{t.pinForgot}</Txt></Pressable>}
                </>
              )}
            </FadeIn>

            <View style={{ alignItems: 'center', gap: space.sm, paddingTop: space.lg }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="shield" size={13} color={p.muted} />
                <Muted style={{ fontSize: 12.5 }}>{t.loginTrust}</Muted>
              </View>
              <MachineNote />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* "Is this your number?" — a wrong number costs an SMS and a wait, so it is checked first. */}
      <Sheet open={confirming} onClose={() => setConfirming(false)} title={t.confirmTitle}>
        <View style={{ gap: space.lg, paddingBottom: space.sm }}>
          <Muted style={{ fontSize: 15, lineHeight: 22 }}>{t.confirmBody}</Muted>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.lg, borderRadius: 16, backgroundColor: p.greenSoft }}>
            <Text style={{ fontSize: 22 }}>{flagEmoji(country)}</Text>
            <Text style={{ fontSize: 24, ...font.heavy, color: p.green, writingDirection: 'ltr', letterSpacing: 0.4 }}>{ltr(pretty)}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button label={t.edit} kind="ghost" onPress={() => setConfirming(false)} style={{ flex: 1, minHeight: 54, borderRadius: 16 }} />
            <Cta label={t.ok} onPress={requestCode} busy={busy} style={{ flex: 1 }} />
          </View>
        </View>
      </Sheet>

      {pickerUsed && <CountrySheet open={picker} current={country} onClose={() => setPicker(false)}
        onPick={c => { setCountry(c); setPicker(false); setError(''); if (!international) setText(formatTyped(text, c)); }} />}
    </View>
  );
}

const HERO_BASE = BRAND_DEEP;

/** Where the person is: a thin bar in three parts, and the step's name. */
function Progress({ index, total, label }: { index: number; total: number; label: string }) {
  const p = usePalette();
  return (
    <View style={{ gap: space.sm }} accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: total, now: index + 1, text: label }}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= index ? p.gold : p.line }} />
        ))}
      </View>
      <Txt size="caption" weight="medium" style={{ color: p.muted, letterSpacing: 0.3 }}>{`${index + 1} / ${total} · ${label}`}</Txt>
    </View>
  );
}

/** The main button: the brand green, tall, a press that gives a little and a tap felt in the hand. */
function Cta({ label, onPress, busy, disabled, style }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const p = usePalette();
  const scale = useRef(new Animated.Value(1)).current;
  const off = disabled || busy;
  const to = (v: number) => move(scale, v, { speed: 40, bounciness: 4 }).start();
  return (
    <Animated.View style={[{ transform: [{ scale }] }, style]}>
      <Pressable onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); onPress(); }} disabled={off}
        onPressIn={() => to(0.98)} onPressOut={() => to(1)} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!off, busy: !!busy }}
        style={[{ height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: space.sm,
          backgroundColor: off && !busy ? p.line : p.brand }, !off && elevation(p, 2)]}>
        {busy ? <ActivityIndicator color={p.onBrand} /> : <>
          <Text style={{ color: off ? p.muted : p.onBrand, fontSize: 17, ...font.medium, letterSpacing: 0.2 }}>{label}</Text>
        </>}
      </Pressable>
    </Animated.View>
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
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingHorizontal: space.sm, borderRadius: 14 },
          pressed && { backgroundColor: p.greenSoft }]}>
        <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: p.paper,
          borderWidth: on ? 2 : StyleSheet.hairlineWidth, borderColor: on ? p.green : p.line }}>
          <Text style={{ fontSize: 22 }}>{c.flag}</Text>
        </View>
        <Txt numberOfLines={1} weight={on ? 'heavy' : 'medium'} style={{ flex: 1, fontSize: 16 }}>{c.name}</Txt>
        <View style={{ paddingHorizontal: 10, height: 28, borderRadius: 14, justifyContent: 'center', backgroundColor: on ? p.greenSoft : p.paper }}>
          <Text style={{ ...font.medium, fontSize: 14, color: on ? p.green : p.muted, writingDirection: 'ltr', fontVariant: ['tabular-nums'] }}>{ltr(`+${c.dial}`)}</Text>
        </View>
        {on && <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: p.brand }}>
          <Icon name="check" size={14} color={p.onBrand} />
        </View>}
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
