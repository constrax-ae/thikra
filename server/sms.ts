// Sending verification codes by SMS. The provider is chosen by configuration, so going live means setting environment
// variables, not changing code. NOT YET TRIED AGAINST A REAL PROVIDER: every adapter here is tested against a fake endpoint only.
//
//   THIKRA_SMS_PROVIDER=console      (default) prints the code to the server log. Development only.
//   THIKRA_SMS_PROVIDER=twilio       TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM (a number) or TWILIO_MESSAGING_SERVICE_SID
//   THIKRA_SMS_PROVIDER=http         any provider with an HTTP API, described by configuration alone (see httpProvider below).
//                                    Regional providers each have their own shape and no shared standard; this exists so a new
//                                    one is a secret to set rather than a release to wait for.
//
// Cost and fraud protection (SMS pumping is the classic way an app gets a huge bill):
//   THIKRA_SMS_ALLOWED_CODES="966,971,962"   only these country calling codes may receive codes (default: all)
//   THIKRA_SMS_DAILY_CAP=2000                the most messages this server will send per day (default 2000), whatever happens

/** `otp` is the bare code and the person's language, for a channel that fills an approved template rather than sending free text (WhatsApp). */
export interface SmsProvider { name: string; send(to: string, text: string, otp?: { code: string; lang: string }): Promise<void> }

export class SmsError extends Error { constructor(public code: 'sms_unavailable' | 'sms_failed' | 'sms_blocked', msg: string) { super(msg); } }

/** The phone number with all but its first 4 and last 2 digits hidden, for a log line. */
export const maskPhone = (to: string) => to.length <= 6 ? '•'.repeat(to.length) : to.slice(0, 4) + '•'.repeat(to.length - 6) + to.slice(-2);
// In production the console provider never prints the number or the code: anyone who can read the log could otherwise sign in as anyone.
// (Live runs without an SMS provider for now; people sign in there with the demo numbers or the owner's code, never from the log.)
const inProduction = () => process.env.NODE_ENV === 'production' || !!process.env.REPLIT_DEPLOYMENT;
export const consoleProvider: SmsProvider = {
  name: 'console',
  async send(to, text) {
    if (inProduction()) console.log(`[sms:console] a code for ${maskPhone(to)} was not sent: no SMS provider is set (THIKRA_SMS_PROVIDER)`);
    else console.log(`[sms:console] ${to} -> ${text}`);
  },
};

export function twilioProvider(env: NodeJS.ProcessEnv = process.env, fetchFn: typeof fetch = fetch): SmsProvider {
  const sid = env.TWILIO_ACCOUNT_SID, token = env.TWILIO_AUTH_TOKEN, from = env.TWILIO_FROM, service = env.TWILIO_MESSAGING_SERVICE_SID;
  if (!sid || !token || (!from && !service)) throw new Error('TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM (or TWILIO_MESSAGING_SERVICE_SID) are required');
  return {
    name: 'twilio',
    async send(to, text) {
      const body = new URLSearchParams({ To: to, Body: text });
      if (service) body.set('MessagingServiceSid', service); else body.set('From', from!);
      let res: Response;
      try {
        res = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
          method: 'POST',
          headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
          body,
          signal: AbortSignal.timeout(10_000),
        });
      } catch { throw new SmsError('sms_failed', 'the SMS provider could not be reached'); }
      if (!res.ok) throw new SmsError('sms_failed', `the SMS provider answered ${res.status}`);
    },
  };
}

/**
 * Any SMS provider with an HTTP API, described entirely by configuration:
 *
 *   THIKRA_SMS_URL      https://api.example.com/send           required. May itself contain placeholders (for GET-style APIs).
 *   THIKRA_SMS_METHOD   POST (default) or GET
 *   THIKRA_SMS_HEADERS  {"Authorization":"Bearer xyz"}          a JSON object. content-type defaults to application/json.
 *   THIKRA_SMS_BODY     {"to":"{to}","message":"{text}"}        required for POST. Sent as written, with the placeholders filled.
 *   THIKRA_SMS_OK       "status":"queued"                       optional. Text that must appear in the answer for it to count as sent.
 *
 * Placeholders: {to} the number in E.164 (+9715…), {to_digits} the same without the plus (many regional APIs want that),
 * {text} the message. Each is escaped for where it lands: JSON-escaped in a JSON body, percent-encoded in a URL or a form body,
 * so an Arabic message or an unexpected character cannot break the request or smuggle fields into it.
 */
export function httpProvider(env: NodeJS.ProcessEnv = process.env, fetchFn: typeof fetch = fetch, prefix = 'THIKRA_SMS_', name = 'http', key = ''): SmsProvider {
  const url = (env[prefix + 'URL'] ?? '').trim();
  if (!url) throw new Error(`${prefix}URL is required`);
  const method = (env[prefix + 'METHOD'] || 'POST').trim().toUpperCase();
  if (method !== 'POST' && method !== 'GET') throw new Error(`${prefix}METHOD must be POST or GET`);
  let headers: Record<string, string> = {};
  const rawHeaders = (env[prefix + 'HEADERS'] ?? '').trim() || (key ? '{"Authorization":"Bearer {key}"}' : '');
  if (rawHeaders) {
    let parsed: unknown;
    try { parsed = JSON.parse(rawHeaders); } catch { throw new Error(`${prefix}HEADERS must be a JSON object`); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${prefix}HEADERS must be a JSON object`);
    // {key} in a header is the API key from its own secret, so the key never has to be pasted into a header setting.
    headers = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [k.toLowerCase(), String(v).replace(/\{key\}/g, key)]));
  }
  const bodyTemplate = env[prefix + 'BODY'] ?? '';
  if (method === 'POST' && !bodyTemplate.trim()) throw new Error(`${prefix}BODY is required when the method is POST`);
  if (method === 'POST' && !headers['content-type']) headers['content-type'] = 'application/json';
  const expect = (env[prefix + 'OK'] ?? '').trim();

  // How a value must be escaped depends on where it is being put, not on what it is.
  const fill = (template: string, v: Record<string, string>, how: 'json' | 'url') => {
    const esc = how === 'json' ? (x: string) => JSON.stringify(x).slice(1, -1) : encodeURIComponent;
    return template.replace(/\{(to|to_digits|text|code|lang|key)\}/g, (_m, k) => esc(v[k] ?? ''));
  };

  return {
    name,
    async send(to, text, otp) {
      const bodyIsJson = (headers['content-type'] ?? '').includes('json');
      const v = { to, to_digits: to.replace(/^\+/, ''), text, code: otp?.code ?? '', lang: otp?.lang ?? 'ar', key };
      const target = fill(url, v, 'url');                                   // a URL is always percent-encoded
      const body = method === 'POST' ? fill(bodyTemplate, v, bodyIsJson ? 'json' : 'url') : undefined;
      let res: Response;
      try {
        res = await fetchFn(target, { method, headers, body, signal: AbortSignal.timeout(10_000) });
      } catch { throw new SmsError('sms_failed', 'the SMS provider could not be reached'); }
      if (!res.ok) throw new SmsError('sms_failed', `the SMS provider answered ${res.status}`);
      if (expect) {
        // Some providers answer 200 with a failure in the body, which would silently swallow every code.
        const answer = await res.text().catch(() => '');
        if (!answer.includes(expect)) throw new SmsError('sms_failed', 'the SMS provider did not confirm the message');
      }
    },
  };
}

export function providerFromEnv(env: NodeJS.ProcessEnv = process.env): SmsProvider {
  const name = (env.THIKRA_SMS_PROVIDER ?? 'console').trim().toLowerCase();
  if (name === 'console' || name === '') return consoleProvider;
  if (name === 'twilio') return twilioProvider(env);
  if (name === 'http') return httpProvider(env);
  if (name === 'whatsapp') return whatsappProvider(env);
  throw new Error(`unknown THIKRA_SMS_PROVIDER "${name}"`);
}

/**
 * Sign-in codes on WhatsApp (TAM-01), through the WhatsApp Business provider the owner registered the number with.
 * WhatsApp only lets a business start a conversation with an APPROVED authentication template, so the body fills the
 * template with {code}; free text ({text}) would be refused. Configured like the http provider, under its own names:
 *
 *   THIKRA_SMS_PROVIDER=whatsapp
 *   WHATSAPP_OTP_API_KEY   the provider's API key (a secret)                    required
 *   WHATSAPP_OTP_URL       the provider's send endpoint                         required
 *   WHATSAPP_OTP_BODY      e.g. {"phone":"{to_digits}","template":"tamtim_otp","language":"{lang}","code":"{code}"}
 *   WHATSAPP_OTP_HEADERS   default {"Authorization":"Bearer {key}"}
 *   WHATSAPP_OTP_METHOD    POST (default) or GET;  WHATSAPP_OTP_OK  text the answer must contain to count as sent
 *
 * Placeholders: {to} {to_digits} {code} {lang} (ar or en: the template languages) {key} {text}.
 */
export function whatsappProvider(env: NodeJS.ProcessEnv = process.env, fetchFn: typeof fetch = fetch): SmsProvider {
  const key = (env.WHATSAPP_OTP_API_KEY ?? '').trim();
  if (!key) throw new Error('WHATSAPP_OTP_API_KEY is required when THIKRA_SMS_PROVIDER=whatsapp');
  const p = httpProvider(env, fetchFn, 'WHATSAPP_OTP_', 'whatsapp', key);
  // The approved templates are Arabic and English; anyone else gets English (as the SMS text does).
  return { name: 'whatsapp', send: (to, text, otp) => p.send(to, text, otp && { code: otp.code, lang: otp.lang === 'ar' ? 'ar' : 'en' }) };
}

/** The calling code of an E.164 number among the allowed list, or null if it is not allowed. An empty list allows everyone. */
export function allowedCountry(phone: string, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  const digits = phone.replace(/^\+/, '');
  return allowed.some(code => digits.startsWith(code));
}

let day = '', sentToday = 0;
/** Counts a message against today's cap. Returns false (and sends nothing) once the cap is reached. */
export function takeDailyBudget(cap: number, now = new Date()): boolean {
  const d = now.toISOString().slice(0, 10);
  if (d !== day) { day = d; sentToday = 0; }
  if (sentToday >= cap) return false;
  sentToday++;
  return true;
}
export const resetDailyBudget = () => { day = ''; sentToday = 0; };
export const sentTodayCount = () => (day === new Date().toISOString().slice(0, 10) ? sentToday : 0);

const OTP: Record<string, (code: string) => string> = {
  ar: c => `رمز تمتم: ${c}. لا تشاركه مع أحد.`,
  en: c => `Tamtim code: ${c}. Do not share it with anyone.`,
  ur: c => `Tamtim کوڈ: ${c}۔ اسے کسی کے ساتھ شیئر نہ کریں۔`,
  hi: c => `Tamtim कोड: ${c}। इसे किसी के साथ साझा न करें।`,
  tl: c => `Tamtim code: ${c}. Huwag itong ibahagi kaninuman.`,
  fr: c => `Code Tamtim : ${c}. Ne le partagez avec personne.`,
  ml: c => `Tamtim കോഡ്: ${c}. ഇത് ആരുമായും പങ്കിടരുത്.`,
  bn: c => `Tamtim কোড: ${c}। এটি কারো সঙ্গে শেয়ার করবেন না।`,
  fa: c => `کد Tamtim: ${c}. آن را با کسی در میان نگذارید.`,
  tr: c => `Tamtim kodu: ${c}. Kimseyle paylaşmayın.`,
  es: c => `Código de Tamtim: ${c}. No lo compartas con nadie.`,
  ru: c => `Код Tamtim: ${c}. Никому его не сообщайте.`,
  zh: c => `Tamtim 验证码：${c}。请勿告诉任何人。`,
  de: c => `Tamtim-Code: ${c}. Gib ihn an niemanden weiter.`,
  it: c => `Codice Tamtim: ${c}. Non condividerlo con nessuno.`,
  pt: c => `Código Tamtim: ${c}. Não o compartilhe com ninguém.`,
  nl: c => `Tamtim-code: ${c}. Deel hem met niemand.`,
  pl: c => `Kod Tamtim: ${c}. Nie udostępniaj go nikomu.`,
  uk: c => `Код Tamtim: ${c}. Нікому його не повідомляйте.`,
  el: c => `Κωδικός Tamtim: ${c}. Μην τον μοιραστείτε με κανέναν.`,
  sv: c => `Tamtim-kod: ${c}. Dela den inte med någon.`,
};
/** The sign-in code message, in the person's language (Arabic by default when none is known; English for a language we have no template for). */
export const otpText = (code: string, lang: string = 'ar') => (OTP[lang] ?? OTP.en)(code);
