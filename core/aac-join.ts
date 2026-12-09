/**
 * Joining voice recordings into one, on the phone. A recording paused and listened to has to be finished first (the
 * file is complete only once stopped), so carrying on after listening starts a second file; at the end the pieces
 * become one voice note. Both phones record AAC inside an MP4 (.m4a). Each piece's AAC frames are taken out of its MP4
 * (sizes from stsz, places from stco/co64 and stsc) and written one after another as ADTS: plain AAC, each frame with a
 * seven-byte header, which browsers and both phones play (audio/aac). Done here, not on the server, because in an
 * encrypted chat the server never sees the audio. No re-encoding: the sound is exactly what was recorded.
 */

export class AacJoinError extends Error {}

interface Box { type: string; start: number; end: number; body: number }

function boxes(b: Uint8Array, from: number, to: number): Box[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = v.getUint32(at);
    const type = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]);
    let body = at + 8;
    if (size === 1) { size = Number(v.getBigUint64(at + 8)); body = at + 16; }
    else if (size === 0) size = to - at;
    if (size < 8 || at + size > to) throw new AacJoinError(`bad box ${type}`);
    out.push({ type, start: at, end: at + size, body });
    at += size;
  }
  return out;
}

const child = (b: Uint8Array, parent: Box, type: string, skip = 0) => boxes(b, parent.body + skip, parent.end).find(x => x.type === type);
function path(b: Uint8Array, parent: Box, ...types: string[]): Box | undefined {
  let cur: Box | undefined = parent;
  for (const t of types) { if (!cur) return undefined; cur = child(b, cur, t); }
  return cur;
}

/** The AAC config of a track: object type, sample-rate index, channels (from the esds AudioSpecificConfig). */
interface Config { objectType: number; rateIndex: number; channels: number }

function readEsds(b: Uint8Array, esds: Box): Config {
  // esds: version/flags, then descriptors (tag, variable-length size, body). 0x03 ES, 0x04 DecoderConfig, 0x05 the config.
  let at = esds.body + 4;
  const len = () => { let n = 0; for (let i = 0; i < 4; i++) { const c = b[at++]; n = (n << 7) | (c & 0x7f); if (!(c & 0x80)) break; } return n; };
  while (at < esds.end) {
    const tag = b[at++]; const size = len();
    if (tag === 0x03) { at += 3; continue; }                 // ES_ID (2) + flags (1); assumes no optional fields
    if (tag === 0x04) { at += 13; continue; }                // objectTypeIndication, stream type, buffer size, bitrates
    if (tag === 0x05) {
      const x = (b[at] << 8) | b[at + 1];
      const cfg = { objectType: x >> 11, rateIndex: (x >> 7) & 0x0f, channels: (x >> 3) & 0x0f };
      if (cfg.objectType < 1 || cfg.objectType > 4 || cfg.rateIndex > 12 || cfg.channels < 1 || cfg.channels > 7) throw new AacJoinError('unsupported AAC config');
      return cfg;
    }
    at += size;
  }
  throw new AacJoinError('no AAC config');
}

/** The AAC frames of the first audio track of an MP4, in order, and its config. */
export function aacFrames(file: Uint8Array): { config: Config; frames: Uint8Array[] } {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const moov = boxes(file, 0, file.length).find(x => x.type === 'moov');
  if (!moov) throw new AacJoinError('not an MP4 (no moov)');
  for (const trak of boxes(file, moov.body, moov.end).filter(x => x.type === 'trak')) {
    const stbl = path(file, trak, 'mdia', 'minf', 'stbl');
    if (!stbl) continue;
    const stsd = child(file, stbl, 'stsd');
    const mp4a = stsd && boxes(file, stsd.body + 8, stsd.end).find(x => x.type === 'mp4a');
    if (!mp4a) continue;
    // Usually the box right after the 28-byte sample entry; version 1/2 entries are longer and QuickTime nests it in a
    // "wave" box, so otherwise found by its name.
    let esds: Box | undefined;
    try { esds = boxes(file, mp4a.body + 28, mp4a.end).find(x => x.type === 'esds'); } catch { /* not at the usual place */ }
    if (!esds) {
      for (let i = mp4a.body; i + 8 <= mp4a.end; i++) {
        if (file[i + 4] === 0x65 && file[i + 5] === 0x73 && file[i + 6] === 0x64 && file[i + 7] === 0x73) {   // "esds"
          const size = v.getUint32(i);
          if (size >= 12 && i + size <= mp4a.end) { esds = { type: 'esds', start: i, end: i + size, body: i + 8 }; break; }
        }
      }
    }
    if (!esds) throw new AacJoinError('no esds');
    const config = readEsds(file, esds);

    const stsz = child(file, stbl, 'stsz'), stsc = child(file, stbl, 'stsc');
    const stco = child(file, stbl, 'stco'), co64 = child(file, stbl, 'co64');
    if (!stsz || !stsc || (!stco && !co64)) throw new AacJoinError('incomplete sample table');
    const fixed = v.getUint32(stsz.body + 4), count = v.getUint32(stsz.body + 8);
    const sizes = Array.from({ length: count }, (_, i) => fixed || v.getUint32(stsz.body + 12 + i * 4));
    const chunks = stco
      ? Array.from({ length: v.getUint32(stco.body + 4) }, (_, i) => v.getUint32(stco.body + 8 + i * 4))
      : Array.from({ length: v.getUint32(co64!.body + 4) }, (_, i) => Number(v.getBigUint64(co64!.body + 8 + i * 8)));
    const runs = Array.from({ length: v.getUint32(stsc.body + 4) }, (_, i) => ({ first: v.getUint32(stsc.body + 8 + i * 12) - 1, per: v.getUint32(stsc.body + 12 + i * 12) }));

    const frames: Uint8Array[] = [];
    let s = 0;
    for (let c = 0; c < chunks.length && s < count; c++) {
      const run = runs.filter(r => r.first <= c).pop();
      if (!run) throw new AacJoinError('bad stsc');
      let at = chunks[c];
      for (let k = 0; k < run.per && s < count; k++, s++) {
        const size = sizes[s];
        if (at + size > file.length) throw new AacJoinError('sample outside the file');
        frames.push(file.subarray(at, at + size));
        at += size;
      }
    }
    if (frames.length !== count) throw new AacJoinError('sample count mismatch');
    return { config, frames };
  }
  throw new AacJoinError('no AAC track');
}

function adtsHeader(c: Config, payload: number): Uint8Array {
  const len = payload + 7;
  return Uint8Array.of(
    0xff, 0xf1,                                                          // sync, MPEG-4, layer 0, no CRC
    ((c.objectType - 1) << 6) | (c.rateIndex << 2) | (c.channels >> 2),
    ((c.channels & 3) << 6) | (len >> 11),
    (len >> 3) & 0xff,
    ((len & 7) << 5) | 0x1f,
    0xfc,                                                                // buffer fullness 0x7FF (VBR), one raw block
  );
}

/** The frames of an ADTS stream (a note joined earlier, kept as a draft and then carried on). */
function adtsFrames(b: Uint8Array): { config: Config; frames: Uint8Array[] } {
  const config = { objectType: (b[2] >> 6) + 1, rateIndex: (b[2] >> 2) & 0x0f, channels: ((b[2] & 1) << 2) | (b[3] >> 6) };
  const frames: Uint8Array[] = [];
  let at = 0;
  while (at < b.length) {
    if (b[at] !== 0xff || (b[at + 1] & 0xf6) !== 0xf0) throw new AacJoinError('broken ADTS stream');
    const head = b[at + 1] & 1 ? 7 : 9;   // 9 with a CRC
    const len = ((b[at + 3] & 3) << 11) | (b[at + 4] << 3) | (b[at + 5] >> 5);
    if (len <= head || at + len > b.length) throw new AacJoinError('broken ADTS frame');
    frames.push(b.subarray(at + head, at + len));
    at += len;
  }
  return { config, frames };
}

/** One ADTS stream from several recordings (MP4 as the phones record them, or ADTS joined before), in order. They must share one AAC config (the same recording preset). */
export function joinAacMp4(files: Uint8Array[]): Uint8Array {
  if (!files.length) throw new AacJoinError('nothing to join');
  const parts = files.map(f => (isAdts(f) ? adtsFrames(f) : aacFrames(f)));
  const c = parts[0].config;
  if (parts.some(p => p.config.objectType !== c.objectType || p.config.rateIndex !== c.rateIndex || p.config.channels !== c.channels)) {
    throw new AacJoinError('recordings differ in format');
  }
  const total = parts.reduce((n, p) => n + p.frames.reduce((m, f) => m + f.length + 7, 0), 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) for (const f of p.frames) { out.set(adtsHeader(c, f.length), at); out.set(f, at + 7); at += f.length + 7; }
  return out;
}

/** True when the bytes start like an ADTS stream (how the server tells a joined voice note from an MP4 one). */
export function isAdts(b: Uint8Array) { return b.length > 7 && b[0] === 0xff && (b[1] & 0xf6) === 0xf0; }
