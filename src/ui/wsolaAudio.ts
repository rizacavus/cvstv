interface RawAudioSegment {
  key: string;
  sn: string;
  start: number;
  end: number;
  audioOffset: number;
  init: Uint8Array | null;
  data: Uint8Array;
  isAdts: boolean;
  aacRate: number;
  failed?: boolean;
}

interface DecodedAudioSegment {
  key: string;
  sn: string;
  start: number;
  end: number;
  sampleRate: number;
  left: Float32Array;
  right: Float32Array;
}

interface ScheduledChunk {
  node: AudioBufferSourceNode;
  ctxStart: number;
  ctxEnd: number;
  mediaStart: number;
  rate: number;
}

interface TsAudioResult {
  audio: Uint8Array;
  audioPts: number | null;
  videoPts: number | null;
}

const GRAIN_SIZE = 2048;
const HOP_SYN = 1024;
const SEARCH_RADIUS = 480;
const SEARCH_STEP = 3;
const TEMPLATE_LEN = 384;
const TEMPLATE_STEP = 3;
const CHUNK_FRAMES = 8192;
const LOOKAHEAD_SEC = 1.2;
const PUMP_INTERVAL_MS = 80;
const MAX_DECODED = 10;
const MAX_RAW = 28;
const ADTS_PREPEND_FRAMES = 2;
const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

const HANN_WINDOW = (() => {
  const w = new Float32Array(GRAIN_SIZE);
  for (let i = 0; i < GRAIN_SIZE; i++) {
    w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / GRAIN_SIZE));
  }
  return w;
})();

function startsWithBox(buf: Uint8Array, a: number, b: number, c: number, d: number): boolean {
  return buf.byteLength >= 8 && buf[4] === a && buf[5] === b && buf[6] === c && buf[7] === d;
}

function containsBox(buf: Uint8Array, a: number, b: number, c: number, d: number): boolean {
  const limit = Math.min(buf.byteLength - 4, 8192);
  for (let i = 4; i <= limit; i++) {
    if (buf[i] === a && buf[i + 1] === b && buf[i + 2] === c && buf[i + 3] === d) {
      return true;
    }
  }
  return false;
}

function isInitOnlySegment(buf: Uint8Array): boolean {
  if (!startsWithBox(buf, 0x66, 0x74, 0x79, 0x70)) return false;
  return !containsBox(buf, 0x6d, 0x64, 0x61, 0x74);
}

function concatBytes(a: Uint8Array | null, b: Uint8Array): ArrayBuffer {
  const aLen = a ? a.byteLength : 0;
  const out = new Uint8Array(aLen + b.byteLength);
  if (a && aLen > 0) out.set(a, 0);
  out.set(b, aLen);
  return out.buffer;
}

function isAdtsHeader(raw: Uint8Array, o: number): boolean {
  return o + 7 <= raw.byteLength && raw[o] === 0xff && (raw[o + 1] & 0xf6) === 0xf0;
}

function adtsFrameLen(raw: Uint8Array, o: number): number {
  return ((raw[o + 3] & 0x03) << 11) | (raw[o + 4] << 3) | ((raw[o + 5] & 0xe0) >> 5);
}

function adtsSampleRate(raw: Uint8Array, o: number): number {
  const idx = (raw[o + 2] >> 2) & 0x0f;
  return ADTS_RATES[idx] || 48000;
}

function scanAdtsFrameOffsets(raw: Uint8Array): number[] {
  const offs: number[] = [];
  let cur = 0;
  while (isAdtsHeader(raw, cur)) {
    const len = adtsFrameLen(raw, cur);
    if (len < 7 || cur + len > raw.byteLength) break;
    offs.push(cur);
    cur += len;
  }
  return offs;
}

/**
 * Keep only complete ADTS frames (drops leading garbage and trailing truncated frame).
 */
function sanitizeAdtsFrames(raw: Uint8Array): Uint8Array {
  if (raw.byteLength < 14) return raw;
  let firstOffset = -1;
  const searchEnd = Math.min(raw.byteLength - 9, 4096);
  for (let i = 0; i < searchEnd; i++) {
    if (isAdtsHeader(raw, i)) {
      const len = adtsFrameLen(raw, i);
      if (len >= 7 && isAdtsHeader(raw, i + len)) {
        firstOffset = i;
        break;
      }
    }
  }
  if (firstOffset < 0) return raw;

  let cur = firstOffset;
  let lastGoodEnd = firstOffset;
  while (isAdtsHeader(raw, cur)) {
    const len = adtsFrameLen(raw, cur);
    if (len < 7 || cur + len > raw.byteLength) break;
    cur += len;
    lastGoodEnd = cur;
  }
  if (lastGoodEnd - firstOffset < 256) return raw;
  return raw.slice(firstOffset, lastGoodEnd);
}

function readPesPts(buf: Uint8Array, p: number, limit: number): number | null {
  if (p + 14 > limit) return null;
  if (buf[p] !== 0 || buf[p + 1] !== 0 || buf[p + 2] !== 1) return null;
  if ((buf[p + 7] & 0x80) === 0) return null;
  const b9 = buf[p + 9];
  const b10 = buf[p + 10];
  const b11 = buf[p + 11];
  const b12 = buf[p + 12];
  const b13 = buf[p + 13];
  return (
    ((b9 >> 1) & 0x07) * 1073741824 +
    b10 * 4194304 +
    ((b11 >> 1) & 0x7f) * 32768 +
    b12 * 128 +
    ((b13 >> 1) & 0x7f)
  );
}

function readU32Be(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function findMp4Box(b: Uint8Array, start: number, end: number, path: string[]): Uint8Array | null {
  if (path.length === 0) return null;
  const target = path[0];
  let o = start;
  while (o + 8 <= end) {
    const sz = readU32Be(b, o);
    if (sz < 8 || o + sz > end) break;
    const type = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
    if (type === target) {
      if (path.length === 1) return b.subarray(o, o + sz);
      const hdr = type === 'stsd' ? 16 : type === 'mp4a' ? 36 : 8;
      return findMp4Box(b, o + hdr, o + sz, path.slice(1));
    }
    o += sz;
  }
  return null;
}

function parseMp4AudioSpecificConfig(
  initBuf: Uint8Array
): { profile: number; freqIdx: number; chanCfg: number; sampleRate: number } | null {
  const esds = findMp4Box(initBuf, 0, initBuf.byteLength, [
    'moov',
    'trak',
    'mdia',
    'minf',
    'stbl',
    'stsd',
    'mp4a',
    'esds',
  ]);
  if (!esds) return null;
  for (let i = 12; i + 4 < esds.byteLength; i++) {
    if (esds[i] !== 0x05) continue;
    let p = i + 1;
    let len = 0;
    for (let k = 0; k < 4 && p < esds.byteLength; k++) {
      const c = esds[p++];
      len = (len << 7) | (c & 0x7f);
      if ((c & 0x80) === 0) break;
    }
    if (len < 2 || p + 2 > esds.byteLength) continue;
    const b0 = esds[p];
    const b1 = esds[p + 1];
    let obj = (b0 >> 3) & 0x1f;
    if (obj < 1 || obj > 4) obj = 2;
    const freqIdx = ((b0 & 0x07) << 1) | ((b1 >> 7) & 0x01);
    const chanCfg = (b1 >> 3) & 0x0f;
    if (freqIdx >= ADTS_RATES.length || chanCfg === 0 || chanCfg > 7) return null;
    return {
      profile: obj - 1,
      freqIdx,
      chanCfg,
      sampleRate: ADTS_RATES[freqIdx] || 48000,
    };
  }
  return null;
}

function extractFmp4AdtsAudio(
  initBuf: Uint8Array | null,
  segBuf: Uint8Array
): { adts: Uint8Array; sampleRate: number } | null {
  const asc = initBuf ? parseMp4AudioSpecificConfig(initBuf) : null;
  if (!asc) return null;
  const tfhd = findMp4Box(segBuf, 0, segBuf.byteLength, ['moof', 'traf', 'tfhd']);
  const trun = findMp4Box(segBuf, 0, segBuf.byteLength, ['moof', 'traf', 'trun']);
  const mdat = findMp4Box(segBuf, 0, segBuf.byteLength, ['mdat']);
  if (!trun || !mdat || trun.byteLength < 16 || mdat.byteLength <= 8) return null;

  let defaultSampleSize = 0;
  if (tfhd && tfhd.byteLength >= 16) {
    const tfFlags = ((tfhd[9] << 16) | (tfhd[10] << 8) | tfhd[11]) >>> 0;
    let p = 16;
    if (tfFlags & 0x01) p += 8;
    if (tfFlags & 0x02) p += 4;
    if (tfFlags & 0x08) p += 4;
    if ((tfFlags & 0x10) !== 0 && p + 4 <= tfhd.byteLength) {
      defaultSampleSize = readU32Be(tfhd, p);
    }
  }

  const trFlags = ((trun[9] << 16) | (trun[10] << 8) | trun[11]) >>> 0;
  const sampleCount = readU32Be(trun, 12);
  let p = 16;
  if (trFlags & 0x01) p += 4;
  if (trFlags & 0x04) p += 4;

  const sizes: number[] = [];
  let totalSampleBytes = 0;
  for (let i = 0; i < sampleCount; i++) {
    if (trFlags & 0x100) p += 4;
    let sz = defaultSampleSize;
    if (trFlags & 0x200) {
      if (p + 4 > trun.byteLength) return null;
      sz = readU32Be(trun, p);
      p += 4;
    }
    if (trFlags & 0x400) p += 4;
    if (trFlags & 0x800) p += 4;
    if (sz <= 0) return null;
    sizes.push(sz);
    totalSampleBytes += sz;
  }

  const payload = mdat.subarray(8);
  if (totalSampleBytes <= 0 || totalSampleBytes > payload.byteLength) return null;

  const out = new Uint8Array(totalSampleBytes + sizes.length * 7);
  let srcPos = 0;
  let dstPos = 0;
  for (let i = 0; i < sizes.length; i++) {
    const sz = sizes[i];
    const frameLen = sz + 7;
    out[dstPos] = 0xff;
    out[dstPos + 1] = 0xf1;
    out[dstPos + 2] = ((asc.profile & 0x03) << 6) | ((asc.freqIdx & 0x0f) << 2) | ((asc.chanCfg >> 2) & 0x01);
    out[dstPos + 3] = ((asc.chanCfg & 0x03) << 6) | ((frameLen >> 11) & 0x03);
    out[dstPos + 4] = (frameLen >> 3) & 0xff;
    out[dstPos + 5] = ((frameLen & 0x07) << 5) | 0x1f;
    out[dstPos + 6] = 0xfc;
    out.set(payload.subarray(srcPos, srcPos + sz), dstPos + 7);
    srcPos += sz;
    dstPos += frameLen;
  }
  return { adts: out, sampleRate: asc.sampleRate };
}

/**
 * Extracts raw ADTS AAC / MP3 bytes plus first audio & video PES PTS from an MPEG-TS segment.
 */
function extractTsAudio(buf: Uint8Array): TsAudioResult | null {
  if (buf.byteLength < 376) return null;
  let start = -1;
  const searchLimit = Math.min(buf.byteLength - 188, 1024);
  for (let i = 0; i < searchLimit; i++) {
    if (buf[i] === 0x47 && buf[i + 188] === 0x47) {
      start = i;
      break;
    }
  }
  if (start < 0) return null;

  let pmtPid = -1;
  let pmtParsed = false;
  let audioPid = -1;
  let videoPid = -1;
  let audioPts: number | null = null;
  let videoPts: number | null = null;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  for (let off = start; off + 188 <= buf.byteLength; off += 188) {
    if (buf[off] !== 0x47) continue;
    const pktEnd = off + 188;
    const pid = ((buf[off + 1] & 0x1f) << 8) | buf[off + 2];
    const pusi = (buf[off + 1] & 0x40) !== 0;
    const afc = (buf[off + 3] >> 4) & 0x03;
    if ((afc & 0x01) === 0) continue;

    let p = off + 4;
    if ((afc & 0x02) !== 0) {
      p += 1 + buf[p];
    }
    if (p >= pktEnd) continue;

    if (pid === 0x0000 && pmtPid < 0) {
      if (pusi) p += 1 + buf[p];
      if (p + 12 <= pktEnd) {
        const secLen = ((buf[p + 1] & 0x0f) << 8) | buf[p + 2];
        const end = Math.min(pktEnd, p + 3 + secLen - 4);
        for (let k = p + 8; k + 4 <= end; k += 4) {
          const progNum = (buf[k] << 8) | buf[k + 1];
          if (progNum !== 0) {
            pmtPid = ((buf[k + 2] & 0x1f) << 8) | buf[k + 3];
            break;
          }
        }
      }
      continue;
    }

    if (pid === pmtPid && !pmtParsed) {
      if (pusi) p += 1 + buf[p];
      if (p + 12 <= pktEnd) {
        pmtParsed = true;
        const secLen = ((buf[p + 1] & 0x0f) << 8) | buf[p + 2];
        const progInfoLen = ((buf[p + 10] & 0x0f) << 8) | buf[p + 11];
        const end = Math.min(pktEnd, p + 3 + secLen - 4);
        let k = p + 12 + progInfoLen;
        while (k + 5 <= end) {
          const streamType = buf[k];
          const elemPid = ((buf[k + 1] & 0x1f) << 8) | buf[k + 2];
          const esInfoLen = ((buf[k + 3] & 0x0f) << 8) | buf[k + 4];
          if (audioPid < 0 && (streamType === 0x0f || streamType === 0x03 || streamType === 0x04)) {
            audioPid = elemPid;
          } else if (
            videoPid < 0 &&
            (streamType === 0x1b || streamType === 0x24 || streamType === 0x02 || streamType === 0x10 || streamType === 0x01)
          ) {
            videoPid = elemPid;
          }
          k += 5 + esInfoLen;
        }
      }
      continue;
    }

    const isPesStart = pusi && p + 9 <= pktEnd && buf[p] === 0x00 && buf[p + 1] === 0x00 && buf[p + 2] === 0x01;

    if (audioPid < 0 && isPesStart && buf[p + 3] >= 0xc0 && buf[p + 3] <= 0xdf) {
      audioPid = pid;
    }
    if (videoPid < 0 && isPesStart && buf[p + 3] >= 0xe0 && buf[p + 3] <= 0xef) {
      videoPid = pid;
    }

    if (pid === videoPid) {
      if (isPesStart && videoPts === null) {
        videoPts = readPesPts(buf, p, pktEnd);
      }
      continue;
    }

    if (pid === audioPid) {
      if (isPesStart) {
        if (audioPts === null) {
          audioPts = readPesPts(buf, p, pktEnd);
        }
        p += 9 + buf[p + 8];
      }
      if (p < pktEnd) {
        const slice = buf.subarray(p, pktEnd);
        chunks.push(slice);
        totalBytes += slice.byteLength;
      }
    }
  }

  if (totalBytes < 256) return null;
  const out = new Uint8Array(totalBytes);
  let pos = 0;
  for (let i = 0; i < chunks.length; i++) {
    out.set(chunks[i], pos);
    pos += chunks[i].byteLength;
  }
  return { audio: sanitizeAdtsFrames(out), audioPts, videoPts };
}

/**
 * Pitch-preserving (WSOLA) fast-audio engine for Samsung Tizen TV.
 *
 * Samsung's hardware media pipeline ignores video.preservesPitch, so sped-up audio sounds
 * chipmunk-like. This engine pulls the raw audio out of the HLS segments, decodes it with
 * Web Audio, time-stretches it with WSOLA (keeping the original voice pitch) and plays it
 * through pre-scheduled AudioBufferSourceNodes with ~1.2s lookahead, so main-thread jank
 * (HLS transmuxing, UI) on the slow TV CPU never causes stutter.
 */
export class TizenWsolaAudioEngine {
  private videoEl: HTMLVideoElement;
  private audioCtx: AudioContext | null = null;
  private outGain: GainNode | null = null;
  private audioInitSegment: Uint8Array | null = null;
  private rawSegments: RawAudioSegment[] = [];
  private decodedSegments: DecodedAudioSegment[] = [];
  private tsSnSet = new Set<string>();
  private decodingInFlight = false;
  private decodeGen = 0;
  private decodeErrors = 0;
  private active = false;
  private destroyed = false;
  private rate = 1;
  private mutedVideoByEngine = false;
  private prevVideoMuted = false;

  // Scheduling
  private pumpTimer: number | null = null;
  private chunks: ScheduledChunk[] = [];
  private nextCtxTime = 0;
  private nextMediaTime = 0;
  private needsResync = true;
  private driftEma = 0;
  private activatedAtMs = 0;
  private lastGoodMs = 0;
  private everProduced = false;
  private resyncCount = 0;
  private underrunCount = 0;

  // Smoothed video clock
  private lastRawVideoTime = -1;
  private lastRawVideoMs = 0;

  // WSOLA synthesis state
  private playheadSec = 0;
  private overlapL = new Float32Array(HOP_SYN);
  private overlapR = new Float32Array(HOP_SYN);
  private prevTail = new Float32Array(TEMPLATE_LEN);
  private hasPrevTail = false;
  private outQL = new Float32Array(HOP_SYN);
  private outQR = new Float32Array(HOP_SYN);
  private outQPos = 0;
  private outQLen = 0;
  private grainL = new Float32Array(GRAIN_SIZE);
  private grainR = new Float32Array(GRAIN_SIZE);

  constructor(videoEl: HTMLVideoElement) {
    this.videoEl = videoEl;
  }

  // ---------------------------------------------------------------------------
  // HLS.js hooks
  // ---------------------------------------------------------------------------

  public onBufferCodecs(data: {
    audio?: { initSegment?: Uint8Array };
    audiovideo?: { initSegment?: Uint8Array };
  }): void {
    const audioInit = data.audio?.initSegment;
    if (audioInit && audioInit.byteLength > 0) {
      this.audioInitSegment = new Uint8Array(audioInit);
      return;
    }
    const avInit = data.audiovideo?.initSegment;
    if (avInit && avInit.byteLength > 0 && parseMp4AudioSpecificConfig(avInit)) {
      this.audioInitSegment = new Uint8Array(avInit);
    }
  }

  public onFragLoaded(data: {
    frag?: {
      start?: number;
      startPTS?: number;
      duration?: number;
      sn?: number | string;
      type?: string;
    };
    payload?: ArrayBuffer;
  }): void {
    if (this.destroyed || !data.payload || !data.frag) return;
    if (data.payload.byteLength === 0) return;
    const fragStart =
      typeof data.frag.startPTS === 'number' && isFinite(data.frag.startPTS)
        ? data.frag.startPTS
        : typeof data.frag.start === 'number' && isFinite(data.frag.start)
          ? data.frag.start
          : -1;
    if (fragStart < 0) return;
    const duration =
      typeof data.frag.duration === 'number' && isFinite(data.frag.duration) && data.frag.duration > 0
        ? data.frag.duration
        : 6;

    const bytes = new Uint8Array(data.payload);
    if (isInitOnlySegment(bytes) && parseMp4AudioSpecificConfig(bytes)) {
      this.audioInitSegment = new Uint8Array(bytes);
      return;
    }
    let audio: Uint8Array | null = null;
    let audioOffset = 0;

    const ts = extractTsAudio(bytes);
    if (ts) {
      audio = ts.audio;
      if (ts.audioPts !== null && ts.videoPts !== null) {
        const diff = ts.audioPts - ts.videoPts;
        if (Math.abs(diff) < 2147483648) {
          audioOffset = Math.max(0, Math.min(2, diff / 90000));
        }
      }
    } else if (isAdtsHeader(bytes, 0)) {
      audio = sanitizeAdtsFrames(new Uint8Array(bytes));
    }
    if (!audio || audio.byteLength < 256) return;

    const sn = String(data.frag.sn ?? '');
    const key = `ts_${String(data.frag.type ?? 'main')}_${sn}`;
    if (this.rawSegments.some((s) => s.key === key)) return;

    const isAdts = isAdtsHeader(audio, 0);
    this.tsSnSet.add(sn);
    this.rawSegments.push({
      key,
      sn,
      start: fragStart + audioOffset,
      end: fragStart + audioOffset + duration,
      audioOffset,
      init: null,
      data: audio,
      isAdts,
      aacRate: isAdts ? adtsSampleRate(audio, 0) : 48000,
    });
    this.rawSegments.sort((a, b) => a.start - b.start);
    this.pruneCaches();
    if (this.active) {
      this.pumpDecodeQueue(this.getSmoothedVideoTime(performance.now()));
    }
  }

  public onBufferAppending(data: {
    type: string;
    frag?: { start?: number; startPTS?: number; duration?: number; sn?: number | string };
    data?: Uint8Array;
  }): void {
    if (this.destroyed) return;
    if (data.type !== 'audio' && data.type !== 'audiovideo') return;
    if (!data.data || data.data.byteLength === 0) return;

    if (isInitOnlySegment(data.data)) {
      this.audioInitSegment = new Uint8Array(data.data);
      return;
    }
    if (!data.frag) return;

    const sn = String(data.frag.sn ?? '');
    const exactStart =
      typeof data.frag.startPTS === 'number' && isFinite(data.frag.startPTS)
        ? data.frag.startPTS
        : typeof data.frag.start === 'number' && isFinite(data.frag.start)
          ? data.frag.start
          : -1;

    // TS path active: only refine timestamps with the exact PTS hls.js computed.
    if (this.tsSnSet.size > 0) {
      if (sn && this.tsSnSet.has(sn) && exactStart >= 0) {
        for (const r of this.rawSegments) {
          if (r.sn === sn) {
            const dur = r.end - r.start;
            r.start = exactStart + r.audioOffset;
            r.end = r.start + dur;
          }
        }
        for (const d of this.decodedSegments) {
          if (d.sn === sn) {
            const raw = this.rawSegments.find((r) => r.sn === sn);
            const offset = raw ? raw.audioOffset : 0;
            const dur = d.end - d.start;
            d.start = exactStart + offset;
            d.end = d.start + dur;
          }
        }
        this.rawSegments.sort((a, b) => a.start - b.start);
        this.decodedSegments.sort((a, b) => a.start - b.start);
      }
      return;
    }

    // fMP4 fallback path
    if (exactStart < 0) return;
    const duration =
      typeof data.frag.duration === 'number' && isFinite(data.frag.duration) && data.frag.duration > 0
        ? data.frag.duration
        : 6;
    const key = `mp4_${sn}_${Math.round(exactStart * 10)}`;
    if (this.rawSegments.some((s) => s.key === key)) return;

    const converted = extractFmp4AdtsAudio(this.audioInitSegment, data.data);
    this.rawSegments.push({
      key,
      sn,
      start: exactStart,
      end: exactStart + duration,
      audioOffset: 0,
      init: converted ? null : this.audioInitSegment ? new Uint8Array(this.audioInitSegment) : null,
      data: converted ? converted.adts : new Uint8Array(data.data),
      isAdts: Boolean(converted),
      aacRate: converted ? converted.sampleRate : 48000,
    });
    this.rawSegments.sort((a, b) => a.start - b.start);
    this.pruneCaches();
    if (this.active) {
      this.pumpDecodeQueue(this.getSmoothedVideoTime(performance.now()));
    }
  }

  // ---------------------------------------------------------------------------
  // Public control
  // ---------------------------------------------------------------------------

  public flush(): void {
    this.decodeGen += 1;
    this.audioInitSegment = null;
    this.rawSegments = [];
    this.decodedSegments = [];
    this.tsSnSet.clear();
    this.decodingInFlight = false;
    this.decodeErrors = 0;
    this.stopChunks();
    this.needsResync = true;
    this.everProduced = false;
    this.activatedAtMs = performance.now();
  }

  public resumeContext(): void {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  public setRate(effectiveRate: number): void {
    if (this.destroyed) return;
    const prevRate = this.rate;
    this.rate = effectiveRate;

    if (effectiveRate <= 1.02) {
      this.deactivate();
      return;
    }

    if (!this.ensureAudioGraph()) {
      this.deactivate();
      return;
    }

    if (!this.active) {
      this.activatedAtMs = performance.now();
      this.everProduced = false;
      this.lastGoodMs = 0;
      this.needsResync = true;
      // Silence the chipmunk hardware audio immediately; WSOLA audio takes over once decoded.
      this.muteVideoForEngine();
    } else if (Math.abs(prevRate - effectiveRate) > 0.01) {
      this.needsResync = true;
    }

    this.active = true;
    this.resumeContext();
    if (this.pumpTimer === null) {
      this.pumpTimer = window.setInterval(() => this.pump(), PUMP_INTERVAL_MS);
    }
    this.pump();
  }

  public isMutedVideoByEngine(): boolean {
    return this.mutedVideoByEngine;
  }

  public getDebugStatus(): string {
    if (!this.active) return '';
    const ctxNow = this.audioCtx ? this.audioCtx.currentTime : 0;
    const ahead = Math.max(0, this.nextCtxTime - ctxNow);
    const producing = this.mutedVideoByEngine && this.chunks.length > 0 && ahead > 0.05;
    return producing ? 'Doğal ses tonu aktif' : 'Doğal ses tonu hazırlanıyor...';
  }

  public destroy(): void {
    this.destroyed = true;
    this.deactivate();
    this.rawSegments = [];
    this.decodedSegments = [];
    this.tsSnSet.clear();
    this.audioInitSegment = null;
    if (this.outGain) {
      try {
        this.outGain.disconnect();
      } catch {
        // Ignore
      }
      this.outGain = null;
    }
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      try {
        void ctx.close();
      } catch {
        // Ignore
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private deactivate(): void {
    this.active = false;
    if (this.pumpTimer !== null) {
      window.clearInterval(this.pumpTimer);
      this.pumpTimer = null;
    }
    this.stopChunks();
    this.resetSynthesis();
    this.needsResync = true;
    this.restoreVideoMute();
  }

  private ensureAudioGraph(): boolean {
    if (this.audioCtx && this.outGain) {
      this.resumeContext();
      return true;
    }
    try {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) return false;
      const ctx = new AudioCtxCtor();
      const gain = ctx.createGain();
      gain.gain.value = 1;
      gain.connect(ctx.destination);
      this.audioCtx = ctx;
      this.outGain = gain;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  private muteVideoForEngine(): void {
    if (this.mutedVideoByEngine) return;
    this.prevVideoMuted = this.videoEl.muted;
    this.mutedVideoByEngine = true;
    this.videoEl.muted = true;
  }

  private restoreVideoMute(): void {
    if (!this.mutedVideoByEngine) return;
    this.mutedVideoByEngine = false;
    this.videoEl.muted = this.prevVideoMuted;
  }

  private stopChunks(): void {
    for (const c of this.chunks) {
      try {
        c.node.onended = null;
        c.node.stop();
      } catch {
        // Ignore
      }
      try {
        c.node.disconnect();
      } catch {
        // Ignore
      }
    }
    this.chunks = [];
  }

  private resetSynthesis(): void {
    this.overlapL.fill(0);
    this.overlapR.fill(0);
    this.hasPrevTail = false;
    this.outQPos = 0;
    this.outQLen = 0;
    this.lastRawVideoTime = -1;
  }

  private getSmoothedVideoTime(nowMs: number): number {
    const raw = this.videoEl.currentTime || 0;
    if (this.lastRawVideoTime < 0 || Math.abs(raw - this.lastRawVideoTime) > 0.0005) {
      this.lastRawVideoTime = raw;
      this.lastRawVideoMs = nowMs;
      return raw;
    }
    if (this.videoEl.paused || this.videoEl.seeking) {
      this.lastRawVideoMs = nowMs;
      return raw;
    }
    const elapsed = Math.min(0.5, Math.max(0, (nowMs - this.lastRawVideoMs) / 1000));
    return raw + elapsed * (this.videoEl.playbackRate || this.rate);
  }

  private pruneCaches(): void {
    const cur = this.videoEl.currentTime || 0;
    this.rawSegments.sort((a, b) => a.start - b.start);
    if (this.rawSegments.length > MAX_RAW) {
      const kept = this.rawSegments.filter((s) => s.end >= cur - 12);
      this.rawSegments = (kept.length > 0 ? kept : this.rawSegments).slice(0, MAX_RAW);
    }
    this.decodedSegments.sort((a, b) => a.start - b.start);
    if (this.decodedSegments.length > MAX_DECODED) {
      const kept = this.decodedSegments.filter((s) => s.end >= cur - 4);
      this.decodedSegments = (kept.length > 0 ? kept : this.decodedSegments).slice(0, MAX_DECODED);
    }
  }

  private findPrevRaw(target: RawAudioSegment): RawAudioSegment | null {
    const snNum = Number(target.sn);
    if (target.sn !== '' && isFinite(snNum)) {
      const bySn = this.rawSegments.find((s) => s !== target && s.isAdts && Number(s.sn) === snNum - 1);
      if (bySn) return bySn;
    }
    for (const s of this.rawSegments) {
      if (s !== target && s.isAdts && Math.abs(s.end - target.start) < 0.35) return s;
    }
    return null;
  }

  /**
   * Decode one segment at a time, always prioritizing the segment covering the current time.
   */
  private pumpDecodeQueue(centerTimeSec: number): void {
    if (!this.audioCtx || this.destroyed || this.decodingInFlight || !this.active) return;

    let bestSeg: RawAudioSegment | null = null;
    let bestScore = Infinity;
    for (const seg of this.rawSegments) {
      if (seg.failed) continue;
      if (this.decodedSegments.some((d) => d.key === seg.key)) continue;
      if (seg.end < centerTimeSec - 1 || seg.start > centerTimeSec + 35) continue;
      const coversNow = centerTimeSec >= seg.start - 0.5 && centerTimeSec < seg.end;
      const score = coversNow ? -1000 : seg.start - centerTimeSec + (seg.start < centerTimeSec ? 100 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestSeg = seg;
      }
    }
    if (!bestSeg) return;

    const target = bestSeg;
    const gen = this.decodeGen;
    const ctx = this.audioCtx;

    if (!target.isAdts) {
      const converted = extractFmp4AdtsAudio(target.init || this.audioInitSegment, target.data);
      if (converted) {
        target.data = converted.adts;
        target.isAdts = true;
        target.aacRate = converted.sampleRate;
        target.init = null;
      }
    }

    let combined: ArrayBuffer;
    let dropSec = 0;
    if (target.isAdts) {
      const prev = this.findPrevRaw(target);
      const offs = prev ? scanAdtsFrameOffsets(prev.data) : [];
      const k = Math.min(ADTS_PREPEND_FRAMES, offs.length);
      if (prev && k > 0) {
        // Prepend the last ADTS frames of the previous segment so the AAC decoder is "warm"
        // at the segment start (removes the click/dropout at every segment boundary).
        combined = concatBytes(prev.data.subarray(offs[offs.length - k]), target.data);
        dropSec = (k * 1024) / (prev.aacRate || target.aacRate || 48000);
      } else {
        combined = concatBytes(null, target.data);
      }
    } else {
      combined = concatBytes(target.init, target.data);
    }

    this.decodingInFlight = true;

    const finishNext = () => {
      this.decodingInFlight = false;
      if (!this.destroyed && this.active) {
        window.setTimeout(() => {
          if (!this.destroyed && this.active) {
            this.pumpDecodeQueue(this.getSmoothedVideoTime(performance.now()));
          }
        }, 20);
      }
    };

    const onDecoded = (buf: AudioBuffer) => {
      if (!this.destroyed && gen === this.decodeGen) {
        const drop = Math.min(buf.length - 1, Math.max(0, Math.round(dropSec * buf.sampleRate)));
        const ch0 = buf.getChannelData(0);
        const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
        const left = drop > 0 ? ch0.subarray(drop) : ch0;
        const right = drop > 0 ? ch1.subarray(drop) : ch1;
        this.decodedSegments.push({
          key: target.key,
          sn: target.sn,
          start: target.start,
          end: target.start + left.length / buf.sampleRate,
          sampleRate: buf.sampleRate,
          left,
          right,
        });
        this.decodedSegments.sort((a, b) => a.start - b.start);
        this.pruneCaches();
      }
      finishNext();
    };

    const onError = () => {
      if (gen === this.decodeGen) {
        target.failed = true;
        this.decodeErrors += 1;
      }
      finishNext();
    };

    try {
      const res = ctx.decodeAudioData(combined, onDecoded, onError);
      if (res && typeof res.catch === 'function') {
        res.catch(() => {
          // Handled via error callback
        });
      }
    } catch {
      onError();
    }
  }

  private findSegmentAt(t: number): DecodedAudioSegment | null {
    let exact: DecodedAudioSegment | null = null;
    let near: DecodedAudioSegment | null = null;
    for (const s of this.decodedSegments) {
      if (t >= s.start && t < s.end) {
        exact = s;
      } else if (!near && t >= s.start - 0.15 && t < s.end + 0.05) {
        near = s;
      }
    }
    return exact || near;
  }

  private findNextSegment(seg: DecodedAudioSegment): DecodedAudioSegment | null {
    let best: DecodedAudioSegment | null = null;
    for (const s of this.decodedSegments) {
      if (s === seg) continue;
      if (s.start > seg.start + 0.5 && s.start <= seg.end + 0.2) {
        if (!best || s.start < best.start) best = s;
      }
    }
    return best;
  }

  /** Reads exactly `count` contiguous stereo samples starting at media time `startSec`. */
  private readStereoSlice(startSec: number, outL: Float32Array, outR: Float32Array, count: number): boolean {
    let seg = this.findSegmentAt(startSec);
    if (!seg) return false;
    let idx = Math.round((startSec - seg.start) * seg.sampleRate);
    if (idx < 0) idx = 0;
    let written = 0;

    while (written < count) {
      const avail = seg.left.length - idx;
      if (avail <= 0) {
        const next = this.findNextSegment(seg);
        if (!next) return false;
        idx = Math.max(0, Math.round((seg.end - next.start) * next.sampleRate));
        seg = next;
        continue;
      }
      const n = Math.min(count - written, avail);
      outL.set(seg.left.subarray(idx, idx + n), written);
      outR.set(seg.right.subarray(idx, idx + n), written);
      written += n;
      idx += n;
    }
    return true;
  }

  /** Produces one WSOLA hop (HOP_SYN output samples) into the output queue. */
  private synthesizeHop(rate: number, sampleRate: number): boolean {
    let bestOffset = 0;

    if (this.hasPrevTail) {
      const seg = this.findSegmentAt(this.playheadSec);
      if (seg) {
        const baseIdx = Math.round((this.playheadSec - seg.start) * seg.sampleRate);
        const src = seg.left;
        let bestScore = -Infinity;
        for (let off = -SEARCH_RADIUS; off <= SEARCH_RADIUS; off += SEARCH_STEP) {
          const idx = baseIdx + off;
          if (idx < 0 || idx + TEMPLATE_LEN >= src.length) continue;
          let dot = 0;
          let energy = 1e-9;
          for (let i = 0; i < TEMPLATE_LEN; i += TEMPLATE_STEP) {
            const s = src[idx + i];
            dot += s * this.prevTail[i];
            energy += s * s;
          }
          const score = dot / Math.sqrt(energy);
          if (score > bestScore) {
            bestScore = score;
            bestOffset = off;
          }
        }
      }
    }

    const grainStart = Math.max(0, this.playheadSec + bestOffset / sampleRate);
    if (!this.readStereoSlice(grainStart, this.grainL, this.grainR, GRAIN_SIZE)) {
      return false;
    }

    for (let i = 0; i < HOP_SYN; i++) {
      const wIn = HANN_WINDOW[i];
      const wOut = HANN_WINDOW[i + HOP_SYN];
      this.outQL[i] = this.overlapL[i] + this.grainL[i] * wIn;
      this.outQR[i] = this.overlapR[i] + this.grainR[i] * wIn;
      this.overlapL[i] = this.grainL[i + HOP_SYN] * wOut;
      this.overlapR[i] = this.grainR[i + HOP_SYN] * wOut;
    }
    // Natural continuation of this grain = template for the next similarity search.
    this.prevTail.set(this.grainL.subarray(HOP_SYN, HOP_SYN + TEMPLATE_LEN));
    this.hasPrevTail = true;
    this.outQPos = 0;
    this.outQLen = HOP_SYN;

    this.playheadSec += (HOP_SYN * rate) / sampleRate;
    return true;
  }

  private renderInto(outL: Float32Array, outR: Float32Array, frames: number, rate: number, sampleRate: number): number {
    let written = 0;
    while (written < frames) {
      if (this.outQPos >= this.outQLen) {
        if (!this.synthesizeHop(rate, sampleRate)) break;
      }
      const n = Math.min(frames - written, this.outQLen - this.outQPos);
      outL.set(this.outQL.subarray(this.outQPos, this.outQPos + n), written);
      outR.set(this.outQR.subarray(this.outQPos, this.outQPos + n), written);
      this.outQPos += n;
      written += n;
    }
    return written;
  }

  private pump(): void {
    if (!this.active || this.destroyed || !this.audioCtx || !this.outGain) return;
    const ctx = this.audioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const video = this.videoEl;
    const nowMs = performance.now();

    if (video.paused || video.seeking || video.ended || video.readyState < 2) {
      if (this.chunks.length > 0) this.stopChunks();
      this.needsResync = true;
      return;
    }

    const ctxNow = ctx.currentTime;
    const vt = this.getSmoothedVideoTime(nowMs);
    this.pumpDecodeQueue(vt);

    const ctxExt = ctx as AudioContext & { outputLatency?: number; baseLatency?: number };
    const outLat = Math.max(0, Math.min(0.3, ctxExt.outputLatency || ctxExt.baseLatency || 0));

    // Underrun: scheduled audio ran out -> restart cleanly at the current video position.
    if (!this.needsResync && this.nextCtxTime < ctxNow + 0.02) {
      if (this.everProduced) this.underrunCount += 1;
      this.needsResync = true;
    }

    // Drift check between the audio being heard now and the video clock.
    if (!this.needsResync) {
      const heardAt = ctxNow - outLat;
      const playing = this.chunks.find((c) => heardAt >= c.ctxStart && heardAt < c.ctxEnd);
      if (playing) {
        const mediaHeard = playing.mediaStart + (heardAt - playing.ctxStart) * playing.rate;
        const drift = vt - mediaHeard;
        this.driftEma = this.driftEma * 0.85 + drift * 0.15;
        if (Math.abs(drift) > 0.9) {
          this.needsResync = true;
        }
      }
    }

    if (this.needsResync) {
      this.stopChunks();
      const lead = 0.12;
      this.nextCtxTime = ctxNow + lead;
      this.nextMediaTime = vt + (lead + outLat) * this.rate;
      this.resetSynthesis();
      this.playheadSec = this.nextMediaTime;
      this.driftEma = 0;
      this.needsResync = false;
      this.resyncCount += 1;
    }

    if (!this.findSegmentAt(this.nextMediaTime)) {
      // Waiting for decoded audio: stay silent rather than playing chipmunk audio,
      // unless WSOLA keeps failing for several seconds.
      const waitedMs = this.everProduced ? nowMs - this.lastGoodMs : nowMs - this.activatedAtMs;
      if (waitedMs > (this.everProduced ? 4000 : 6000)) {
        this.restoreVideoMute();
      }
      if (this.nextCtxTime < ctxNow + 0.02) {
        this.needsResync = true;
      }
      return;
    }

    const sr = ctx.sampleRate;
    const corr = Math.max(-0.05, Math.min(0.05, this.driftEma * 0.12));
    const effRate = this.rate * (1 + corr);

    let guard = 0;
    while (this.nextCtxTime < ctxNow + LOOKAHEAD_SEC && guard < 12) {
      guard += 1;
      const tmp = ctx.createBuffer(2, CHUNK_FRAMES, sr);
      const L = tmp.getChannelData(0);
      const R = tmp.getChannelData(1);
      const produced = this.renderInto(L, R, CHUNK_FRAMES, effRate, sr);
      if (produced <= 0) break;

      let finalBuf = tmp;
      if (produced < CHUNK_FRAMES) {
        finalBuf = ctx.createBuffer(2, produced, sr);
        finalBuf.getChannelData(0).set(L.subarray(0, produced));
        finalBuf.getChannelData(1).set(R.subarray(0, produced));
      }

      const src = ctx.createBufferSource();
      src.buffer = finalBuf;
      src.connect(this.outGain);
      const startAt = Math.max(this.nextCtxTime, ctx.currentTime + 0.005);
      src.start(startAt);
      const dur = produced / sr;
      const chunk: ScheduledChunk = {
        node: src,
        ctxStart: startAt,
        ctxEnd: startAt + dur,
        mediaStart: this.nextMediaTime,
        rate: effRate,
      };
      src.onended = () => {
        const i = this.chunks.indexOf(chunk);
        if (i >= 0) this.chunks.splice(i, 1);
        try {
          src.disconnect();
        } catch {
          // Ignore
        }
      };
      this.chunks.push(chunk);
      this.nextCtxTime = startAt + dur;
      this.nextMediaTime += dur * effRate;
      this.everProduced = true;
      this.lastGoodMs = nowMs;
      this.muteVideoForEngine();
      if (produced < CHUNK_FRAMES) break;
    }
  }
}
