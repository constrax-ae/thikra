// Dates and times in the reader's language, with the formatter kept. On Android's JavaScript engine `toLocaleTimeString`
// and its kin build a new formatter on every call: 8 ms each on the Oppo, against 0.1 ms for a kept one. A chat formats a
// time for every bubble and every day label, and the chat list one for every row, on every redraw, so that alone held a
// chat up for a good part of a second.
import { locale } from './i18n';

const kept = new Map<string, Intl.DateTimeFormat>();

/** `date.toLocale…String(locale(), options)`, from a formatter made once per language and options. */
export function fmtDate(d: Date, options: Intl.DateTimeFormatOptions): string {
  const lang = locale();
  const key = `${String(lang)}|${JSON.stringify(options)}`;
  let f = kept.get(key);
  if (!f) { f = new Intl.DateTimeFormat(lang, options); kept.set(key, f); }
  return f.format(d);
}
