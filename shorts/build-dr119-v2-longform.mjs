import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { launchBrowser, sleep } from 'file:///c:/work/dr119-org/tests/cdp.mjs';

const ROOT = 'c:/work/dr119-org';
const SHORTS = path.join(ROOT, 'shorts');
const AUDIO = path.join(SHORTS, 'longform-v2-audio');
const PHOTOS = path.join(SHORTS, 'longform-v2-photos');
const OUT_MP4 = path.join(SHORTS, 'dr119-longform-guide.mp4');
const W = 1280, H = 720, FPS = 24, OUT_SR = 48000, OUT_CH = 2;

function u32(n) { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0, 0); return b; }
function u16(n) { const b = Buffer.alloc(2); b.writeUInt16BE(n & 0xffff, 0); return b; }
function box(type, ...parts) { const body = Buffer.concat(parts); return Buffer.concat([u32(8 + body.length), Buffer.from(type, 'ascii'), body]); }
function fullBox(type, v, f, ...parts) { return box(type, Buffer.from([v & 0xff, (f >> 16) & 0xff, (f >> 8) & 0xff, f & 0xff]), ...parts); }
function makeEsds(asc) {
  const ds = Buffer.concat([Buffer.from([0x05, asc.length]), asc]);
  const dc = Buffer.concat([Buffer.from([0x04, 13 + ds.length, 0x40, 0x15, 0, 0, 0, 0, 0x01, 0xf4, 0, 0, 0x01, 0xf4, 0]), ds]);
  const es = Buffer.concat([Buffer.from([0x03, 3 + dc.length + 3, 0, 2, 0]), dc, Buffer.from([0x06, 1, 2])]);
  return fullBox('esds', 0, 0, es);
}
function buildTrack({ id, handlerType, timescale, duration, width, height, stsdEntry, sampleCount, sampleDelta, sampleSizes, keyIndices, chunkOffsets }) {
  const tkhd = fullBox('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(duration), Buffer.alloc(8), u16(0), u16(0), u16(handlerType === 'soun' ? 0x0100 : 0), u16(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000), u32((width || 0) << 16), u32((height || 0) << 16));
  const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0));
  const hdlr = fullBox('hdlr', 0, 0, u32(0), Buffer.from(handlerType, 'ascii'), Buffer.alloc(12), Buffer.from((handlerType === 'vide' ? 'VideoHandler' : 'SoundHandler') + '\0', 'ascii'));
  const minfHead = handlerType === 'vide' ? fullBox('vmhd', 0, 1, Buffer.alloc(8)) : fullBox('smhd', 0, 0, Buffer.alloc(4));
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1)));
  const stszParts = [u32(0), u32(sampleCount)]; for (const sz of sampleSizes) stszParts.push(u32(sz));
  const ch = [fullBox('stsd', 0, 0, u32(1), stsdEntry), fullBox('stts', 0, 0, u32(1), u32(sampleCount), u32(sampleDelta)), fullBox('stsc', 0, 0, u32(1), u32(1), u32(sampleCount), u32(1)), fullBox('stsz', 0, 0, ...stszParts), fullBox('stco', 0, 0, u32(chunkOffsets.length), ...chunkOffsets.map(u32))];
  if (keyIndices?.length) ch.push(fullBox('stss', 0, 0, u32(keyIndices.length), ...keyIndices.map((k) => u32(k + 1))));
  return box('trak', tkhd, box('mdia', mdhd, hdlr, box('minf', minfHead, dinf, box('stbl', ...ch))));
}
function muxMp4({ width, height, fps, vSamples, vKeyIndices, avcC, aSamples, aSpecificConfig }) {
  const ftyp = box('ftyp', Buffer.from('isom', 'ascii'), u32(0x200), Buffer.from('isomiso2avc1mp41', 'ascii'));
  const vTs = fps * 1000, vDur = vSamples.length * 1000, aTs = 48000, aDur = aSamples.length * 1024;
  const totalMs = Math.max(Math.round((vDur / vTs) * 1000), Math.round((aDur / aTs) * 1000));
  const vData = Buffer.concat(vSamples), aData = Buffer.concat(aSamples);
  const avc1 = box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(width), u16(height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), Buffer.alloc(32), u16(0x0018), u16(0xffff), box('avcC', avcC));
  const mp4a = box('mp4a', Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(2), u16(16), u32(0), u32(aTs << 16), makeEsds(aSpecificConfig));
  const buildMoov = (vOff, aOff) => box('moov',
    fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(totalMs), u32(0x00010000), u16(0x0100), Buffer.alloc(10), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000), Buffer.alloc(24), u32(3)),
    buildTrack({ id: 1, handlerType: 'vide', timescale: vTs, duration: vDur, width, height, stsdEntry: avc1, sampleCount: vSamples.length, sampleDelta: 1000, sampleSizes: vSamples.map((b) => b.length), keyIndices: vKeyIndices, chunkOffsets: [vOff] }),
    buildTrack({ id: 2, handlerType: 'soun', timescale: aTs, duration: aDur, stsdEntry: mp4a, sampleCount: aSamples.length, sampleDelta: 1024, sampleSizes: aSamples.map((b) => b.length), chunkOffsets: [aOff] })
  );
  const vOff = ftyp.length + buildMoov(0, 0).length + 8;
  return Buffer.concat([ftyp, buildMoov(vOff, vOff + vData.length), box('mdat', vData, aData)]);
}
function loadWav24kResample48k(wavPath) {
  const buf = fs.readFileSync(wavPath);
  const sr = buf.readUInt32LE(24);
  const pcm = buf.subarray(44);
  const n = pcm.length / 2, raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = pcm.readInt16LE(i * 2) / 32768;
  let s = 0, e = n - 1;
  while (s < n && Math.abs(raw[s]) < 0.005) s++;
  while (e > s && Math.abs(raw[e]) < 0.005) e--;
  const tr = raw.slice(Math.max(0, s - 600), Math.min(n, e + 600));
  const out = new Float32Array(Math.floor(tr.length * (OUT_SR / sr)));
  for (let i = 0; i < out.length; i++) { const p = i / (OUT_SR / sr), i0 = Math.floor(p), i1 = Math.min(tr.length - 1, i0 + 1); out[i] = tr[i0] * (1 - (p - i0)) + tr[i1] * (p - i0); }
  return out;
}
function addPop(L, R, sec, f0, f1, g = 0.14) {
  const st = Math.floor(sec * OUT_SR), len = Math.floor(0.14 * OUT_SR);
  for (let i = 0; i < len && st + i < L.length; i++) {
    const p = i / len, s = Math.sin(2 * Math.PI * (f0 + (f1 - f0) * p) * (i / OUT_SR)) * Math.sin(Math.PI * p) * Math.exp(-p * 4.5) * g;
    L[st + i] += s; R[st + i] += s;
  }
}

// Mix all 6 Gemini 3.8 TTS WAVs + energetic groove BGM + SFX
const voices = [1, 2, 3, 4, 5, 6].map((n) => {
  const pcm = loadWav24kResample48k(path.join(AUDIO, `ch${n}.wav`));
  return { pcm, dur: pcm.length / OUT_SR };
});
const scenes = []; let cur = 0;
voices.forEach((v, i) => { const st = cur, vs = st + 0.3, en = vs + v.dur + (i === 5 ? 1.0 : 0.45); scenes.push({ start: st, voiceStart: vs, end: en }); cur = en; });
const totalSec = Math.ceil(cur * FPS) / FPS, totalFrames = Math.round(totalSec * FPS), totalSamples = Math.floor(totalSec * OUT_SR);
const L = new Float32Array(totalSamples), R = new Float32Array(totalSamples);
const beatSec = 60 / 110, bassNotes = [130.81, 110.0, 87.31, 98.0], pluckNotes = [523.25, 659.25, 783.99, 659.25, 440.0, 523.25, 659.25, 523.25];
for (let i = 0; i < totalSamples; i++) {
  const t = i / OUT_SR, bar = Math.floor(t / (beatSec * 4)) % 4, bib = (t % beatSec) / beatSec, ei = Math.floor(t / (beatSec / 2)) % pluckNotes.length, ep = (t % (beatSec / 2)) / (beatSec / 2);
  const ke = Math.exp(-bib * 18), kick = Math.sin(2 * Math.PI * (55 + 60 * ke) * (bib * beatSec)) * ke * 0.032;
  const pluck = Math.sin(2 * Math.PI * pluckNotes[ei] * t) * Math.exp(-ep * 8) * 0.017;
  const bass = Math.sin(2 * Math.PI * bassNotes[bar] * t) * 0.018;
  const fade = Math.min(1, t / 1.0, Math.max(0, (totalSec - t) / 1.5));
  L[i] = (kick + pluck + bass) * fade; R[i] = L[i];
}
scenes.forEach((sc) => addPop(L, R, sc.start + 0.05, 440, 880, 0.14));
voices.forEach((v, idx) => { const off = Math.floor(scenes[idx].voiceStart * OUT_SR); for (let i = 0; i < v.pcm.length && off + i < totalSamples; i++) { L[off + i] += v.pcm[i] * 0.94; R[off + i] += v.pcm[i] * 0.94; } });
const db = totalSamples * OUT_CH * 2, wav = Buffer.alloc(44 + db);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + db, 4); wav.write('WAVE', 8); wav.write('fmt ', 12); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(OUT_CH, 22); wav.writeUInt32LE(OUT_SR, 24); wav.writeUInt32LE(OUT_SR * OUT_CH * 2, 28); wav.writeUInt16LE(OUT_CH * 2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(db, 40);
for (let i = 0; i < totalSamples; i++) { wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4); wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 44 + i * 4 + 2); }
fs.writeFileSync(path.join(AUDIO, 'master.wav'), wav);

const srv = http.createServer((req, res) => {
  const u = (req.url || '/').split('?')[0];
  let fp = null, ct = 'application/octet-stream';
  if (u === '/renderer.html') { fp = path.join(SHORTS, 'dr119-v2-renderer.html'); ct = 'text/html; charset=utf-8'; }
  else if (u === '/master.wav') { fp = path.join(AUDIO, 'master.wav'); ct = 'audio/wav'; }
  else if (u.startsWith('/photo/')) { fp = path.join(PHOTOS, path.basename(u)); ct = 'image/jpeg'; }
  else if (u.startsWith('/img/')) { fp = path.join(ROOT, 'images', path.basename(u)); ct = 'image/jpeg'; }
  else if (u.startsWith('/icon/')) { fp = path.join(ROOT, 'icons', path.basename(u)); ct = 'image/png'; }
  if (fp && fs.existsSync(fp)) { res.writeHead(200, { 'Content-Type': ct }); return fs.createReadStream(fp).pipe(res); }
  res.writeHead(404); res.end();
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + srv.address().port;

const b = await launchBrowser();
try {
  const cdp = b.cdp;
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await cdp.goto(base + '/renderer.html'); await sleep(250);
  const resAudio = await cdp.eval(`window.__encodeAudio('/master.wav')`);
  const st = await cdp.eval(`window.__initRenderer(${JSON.stringify({ fps: FPS, totalSec, totalFrames, scenes })})`);
  console.log('IMGS:', JSON.stringify(st));
  if (Object.values(st).includes('FAIL')) throw new Error('IMG_FAIL: ' + JSON.stringify(st));
  const p1 = await cdp.eval(`window.__previewAt(${scenes[0].start + 3})`);
  fs.writeFileSync(path.join(AUDIO, 'preview_ch1.png'), Buffer.from(p1.split(',')[1], 'base64'));
  const t0 = Date.now();
  for (let s = 0; s < totalFrames; s += 60) await cdp.eval(`window.__renderBatch(${s}, ${Math.min(totalFrames, s + 60)})`);
  const vMeta = await cdp.eval(`window.__flushVideo()`);
  const vSamples = [];
  for (let i = 0; i < vMeta.count; i += 60) for (const b64 of await cdp.eval(`window.__getVideoSlice(${i}, ${Math.min(vMeta.count, i + 60)})`)) vSamples.push(Buffer.from(b64, 'base64'));
  const mp4 = muxMp4({ width: W, height: H, fps: FPS, vSamples, vKeyIndices: vMeta.keyIndices, avcC: Buffer.from(vMeta.avcC, 'base64'), aSamples: resAudio.samples.map((b64) => Buffer.from(b64, 'base64')), aSpecificConfig: Buffer.from(resAudio.ascBase64, 'base64') });
  fs.writeFileSync(OUT_MP4, mp4);
  try { fs.unlinkSync(path.join(AUDIO, 'master.wav')); } catch {}
  console.log(`DR119_V2_LONGFORM_OK|${OUT_MP4}|${(mp4.length / 1048576).toFixed(2)} MB|${totalSec.toFixed(1)}s|24fps|elapsed ${((Date.now() - t0) / 1000).toFixed(1)}s`);
} finally {
  await b.close(); srv.close();
}
