/** "3 members", with Arabic's own number forms (2 is عضوان, 3–10 أعضاء, 11 and up عضواً), not "2 عضو". */
export function memberCount(n: number, lang: string, word: string, one = word): string {
  if (lang !== 'ar') return `${n} ${n === 1 ? one : word}`;
  if (n === 1) return 'عضو واحد';
  if (n === 2) return 'عضوان';
  const k = n % 100;
  return k >= 3 && k <= 10 ? `${n} أعضاء` : `${n} عضواً`;
}
