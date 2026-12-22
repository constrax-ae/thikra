// The call sounds, made with the browser's audio engine (no files to download, nothing copied from another app):
//   ringtone()  someone is calling me: a soft marimba phrase, repeated
//   ringback()  I am calling and their side rings: one long soft tone every few seconds (the usual phone "tuuu… tuuu…")
//   connected() they picked up: a short rising chime
//   ended()     the call is over (either side hung up, no answer, lost): a soft falling tone
//   busy()      they are in another call or declined: a short busy tone
//   joined() / left()  someone came into or went out of a group call: a short soft blip up / down
// Browsers keep a page silent until the person has clicked or typed in it once; the first such gesture anywhere in the page
// unlocks the shared audio engine, so a call that comes in later (even in a background tab) still rings.

type Ctx = AudioContext;
let ctx: Ctx | null = null;
function audio(): Ctx | null {
  try { ctx ??= new (window.AudioContext || (window as any).webkitAudioContext)(); } catch { return null; }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
if (typeof window !== 'undefined') {
  const unlock = () => {
    const c = audio();
    if (c?.state === 'running') ['pointerdown', 'keydown', 'touchstart'].forEach(e => window.removeEventListener(e, unlock, true));
  };
  ['pointerdown', 'keydown', 'touchstart'].forEach(e => window.addEventListener(e, unlock, true));
}

/** One note into `out`: a sine with a quiet overtone (`bell` adds a 4x partial, as a marimba bar has), quick attack, natural fall. */
function note(c: Ctx, out: AudioNode, freq: number, at: number, len: number, vol: number, bell = false) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  g.connect(out);
  const partials: Array<[number, number]> = bell ? [[1, 1], [4, 0.18], [10, 0.04]] : [[1, 1]];
  for (const [mult, amp] of partials) {
    const o = c.createOscillator(), pg = c.createGain();
    o.type = 'sine'; o.frequency.value = freq * mult; pg.gain.value = amp;
    o.connect(pg).connect(g); o.start(at); o.stop(at + len + 0.05);
  }
}
/** A held two-frequency tone (the telephone kind), with soft edges. */
function tone(c: Ctx, out: AudioNode, freqs: number[], at: number, len: number, vol: number) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.03);
  g.gain.setValueAtTime(vol, at + Math.max(0.03, len - 0.05));
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  g.connect(out);
  for (const f of freqs) { const o = c.createOscillator(); o.frequency.value = f; o.connect(g); o.start(at); o.stop(at + len + 0.05); }
}

/** Play `cycle` every `every` seconds until the returned function is called (which fades it out at once). */
function loop(cycle: (c: Ctx, out: AudioNode, at: number) => void, every: number): () => void {
  const c = audio();
  if (!c) return () => {};
  const out = c.createGain(); out.gain.value = 1; out.connect(c.destination);
  let next = c.currentTime + 0.05, stopped = false;
  const plan = () => { while (next < c.currentTime + 1.5) { cycle(c, out, next); next += every; } };   // a little ahead, so a busy page does not stutter
  plan();
  const iv = setInterval(plan, 500);
  return () => {
    if (stopped) return; stopped = true; clearInterval(iv);
    try { out.gain.cancelScheduledValues(c.currentTime); out.gain.setValueAtTime(out.gain.value, c.currentTime); out.gain.linearRampToValueAtTime(0, c.currentTime + 0.06); } catch { /* closed */ }
    setTimeout(() => out.disconnect(), 120);
  };
}
function once(play: (c: Ctx, out: AudioNode, at: number) => void) {
  const c = audio();
  if (!c) return;
  const out = c.createGain(); out.connect(c.destination);
  play(c, out, c.currentTime + 0.02);
  setTimeout(() => out.disconnect(), 3000);
}

const N = { E5: 659.25, Gs5: 830.61, B5: 987.77, Cs6: 1108.73, E6: 1318.51, G5: 783.99, C6: 1046.5, A5: 880, E4: 329.63, A4: 440 };

/** Someone is calling me. */
export const ringtone = () => loop((c, out, t) => {
  const phrase: Array<[number, number]> = [[N.E5, 0], [N.B5, 0.14], [N.Gs5, 0.28], [N.E6, 0.42], [N.Cs6, 0.7], [N.E6, 0.84], [N.B5, 1.12]];
  for (const [f, d] of phrase) note(c, out, f, t + d, 0.6, 0.16, true);
}, 3.2);

/** I am calling: their side rings. */
export const ringback = () => loop((c, out, t) => { tone(c, out, [425], t, 1.2, 0.07); }, 3.6);

/** They picked up. */
export const connected = () => once((c, out, t) => { note(c, out, N.G5, t, 0.22, 0.09, true); note(c, out, N.C6, t + 0.1, 0.35, 0.09, true); });

/** The call is over. */
export const ended = () => once((c, out, t) => { note(c, out, N.E5, t, 0.25, 0.1); note(c, out, N.C6 / 2, t + 0.17, 0.25, 0.1); note(c, out, N.A4, t + 0.34, 0.45, 0.1); });

/** They are in another call, or said no. */
export const busy = () => once((c, out, t) => { for (let i = 0; i < 4; i++) tone(c, out, [480, 620], t + i * 0.5, 0.25, 0.05); });

/** Someone joined my group call. */
export const joined = () => once((c, out, t) => { note(c, out, N.C6, t, 0.16, 0.07, true); note(c, out, N.E6, t + 0.09, 0.22, 0.07, true); });
/** Someone left my group call. */
export const left = () => once((c, out, t) => { note(c, out, N.E6 / 2, t, 0.16, 0.07, true); note(c, out, N.C6 / 2, t + 0.09, 0.24, 0.07, true); });
