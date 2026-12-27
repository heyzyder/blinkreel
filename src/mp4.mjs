// Writes everything of an MP4 that stands in front of the pictures and the sound, and says how the two take turns behind it. Header first, so it streams.
const u32 = (...v) => {
  const b = Buffer.alloc(4 * v.length);
  v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4));
  return b;
}, u16 = (...v) => {
  const b = Buffer.alloc(2 * v.length);
  v.forEach((x, i) => b.writeUInt16BE(x & 65535, i * 2));
  return b;
};
const box = (t, ...p) => {
  const d = Buffer.concat(p.map((x) => typeof x === "string" ? Buffer.from(x, "latin1") : x));
  return Buffer.concat([u32(d.length + 8), Buffer.from(t, "latin1"), d]);
}, full = (t, v, f, ...p) => box(t, u32((v << 24) | f), ...p);
const list = (a) => {
  const b = Buffer.alloc(a.length * 4);
  for (let i = 0; i < a.length; i++) b.writeUInt32BE(a[i], i * 4);
  return b;
};
const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
// segs: [{ sizes: number[], spans: number[] (how many frames each picture stays), later?: number[] (pictures are stored in the order they are decoded: how many frames after its turn each one is shown), delay: by how many frames that is too late for all }], every one starts with a key frame unless key is false
// audio: { sizes: bytes of every AAC packet, config: AudioSpecificConfig, rate, channels }
// returns { head, weave }: weave says [frame, bytes, frame, bytes ..]: so many bytes of the sound stand before that picture. Half a second of sound, half a second of pictures: players that read a file from front to back (phones, upload sites) then always have both
export function mp4({segs, w, h, fps, codec, config, audio}) {
  const S = 1000, sizes = segs.flatMap((s) => s.sizes), spans = segs.flatMap((s) => s.spans), total = spans.reduce((a, b) => a + b, 0) * S,
        ts = Math.round(fps * S), ms = Math.round(total / ts * 1000);
  const stts = [];
  for (const d of spans) {
    const l = stts[stts.length - 1];
    if (l && l[1] === d * S)
      l[0]++;
    else
      stts.push([1, d * S]);
  }
  const late = segs[0].later ? segs.flatMap((s) => s.later) : null, ctts = [];
  if (late)
    for (const d of late) {
      const l = ctts[ctts.length - 2];
      if (ctts.length && l !== undefined && ctts[ctts.length - 1] === d * S)
        ctts[ctts.length - 2]++;
      else
        ctts.push(1, d * S);
    }
  const keys = [];
  let n = 1;
  for (const s of segs) {
    if (s.key !== false) keys.push(n);
    n += s.sizes.length;
  }
  const [entry, conf] = { h264: ["avc1", "avcC"], hevc: ["hvc1", "hvcC"], av1: ["av01", "av1C"] }[codec];
  const vis =
      box(entry, Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(w, h), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xffff), box(conf, config),
          box("colr", "nclx", u16(1, 1, 1), Buffer.from([0])), box("pasp", u32(1, 1)));
  const each = audio ? Math.max(1, Math.round(fps / 2)) : sizes.length, chunks = [], stsc = [], packets = audio?.sizes ?? [];
  for (let f = 0, k = 0; f < sizes.length; f += each) {
    const end = Math.min(f + each, sizes.length), c = { frame: f, n: end - f, bytes: 0, sound: 0, packets: 0 };
    for (let i = f; i < end; i++) c.bytes += sizes[i];
    for (const until = end === sizes.length ? packets.length : (end / fps * audio?.rate + PRIME) / 1024; k < until; k++, c.packets++) c.sound += packets[k];
    if (!chunks.length || chunks.at(-1).n !== c.n) stsc.push(chunks.length + 1, c.n, 1);
    chunks.push(c);
  }
  const moov = (base) => {
    let o = base;
    const off = [], heard = [];
    for (const c of chunks) {
      if (c.packets) heard.push([o, c.packets]);
      off.push(o += c.sound);
      o += c.bytes;
    }
    return box(
        "moov", full("mvhd", 0, 0, u32(0, 0, 1000, ms, 0x10000), u16(0x100, 0), u32(0, 0), matrix, Buffer.alloc(24), u32(audio ? 3 : 2)),
        box("trak", full("tkhd", 0, 3, u32(0, 0, 1, 0, ms, 0, 0), u16(0, 0, 0, 0), matrix, u32(w << 16, h << 16)),
            ...(late ? [box("edts", full("elst", 0, 0, u32(1, ms, S * segs[0].delay, 0x10000)))] : []),
            box("mdia", full("mdhd", 0, 0, u32(0, 0, ts, total), u16(0x55c4, 0)), full("hdlr", 0, 0, u32(0), "vide", Buffer.alloc(12), "VideoHandler\0"),
                box("minf", full("vmhd", 0, 1, Buffer.alloc(8)), box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
                    box("stbl", full("stsd", 0, 0, u32(1), vis), full("stts", 0, 0, u32(stts.length), list(stts.flat())),
                        ...(late ? [full("ctts", 0, 0, u32(ctts.length / 2), list(ctts))] : []), full("stss", 0, 0, u32(keys.length), list(keys)),
                        full("stsc", 0, 0, u32(stsc.length / 3), list(stsc)), full("stsz", 0, 0, u32(0, sizes.length), list(sizes)),
                        full("stco", 0, 0, u32(off.length), list(off)))))),
        ...(audio ? [soundTrack(audio, heard, ms)] : []));
  };
  const ftyp = box("ftyp", "isom", u32(512), "isomiso2mp41", { h264: "avc1", hevc: "hvc1", av1: "av01" }[codec]),
        body = chunks.reduce((a, c) => a + c.bytes + c.sound, 0), size = moov(0).length;
  return {
    head: Buffer.concat([ftyp, moov(ftyp.length + size + 8), u32(body + 8), Buffer.from("mdat")]),
    weave: new Int32Array(audio ? chunks.flatMap((c) => [c.frame, c.sound]) : [])
  };
}
// heard: [byte in the file, packets there] of every piece of sound
// the coder's first 1024 samples are its run-up: the edit list skips them, so that sound and picture begin together
const PRIME = 1024;
function soundTrack({ sizes, config, rate, channels }, heard, ms) {
  const tag = (t, ...p) => {
    const d = Buffer.concat(p);
    return Buffer.concat([Buffer.from([t, 0x80, 0x80, 0x80, d.length]), d]);
  }, u8 = (...v) => Buffer.from(v), total = sizes.length * 1024, runs = [];
  heard.forEach(([, n], i) => { if (!i || heard[i - 1][1] !== n) runs.push(i + 1, n, 1); });
  const rateOf = Math.round(sizes.reduce((a, b) => a + b, 0) * 8 / (total / rate)),
        esds = full("esds", 0, 0, tag(3, u16(2), u8(0), tag(4, u8(0x40, 0x15, 0, 0, 0), u32(rateOf, rateOf), tag(5, config)), tag(6, u8(2))));
  const mp4a = box("mp4a", Buffer.alloc(6), u16(1), Buffer.alloc(8), u16(channels, 16, 0, 0), u32(rate << 16 >>> 0), esds);
  return box(
      "trak", full("tkhd", 0, 3, u32(0, 0, 2, 0, ms, 0, 0), u16(0, 1, 0x100, 0), matrix, u32(0, 0)),
      box("edts", full("elst", 0, 0, u32(1, ms, PRIME, 0x10000))),
      box("mdia", full("mdhd", 0, 0, u32(0, 0, rate, total), u16(0x55c4, 0)), full("hdlr", 0, 0, u32(0), "soun", Buffer.alloc(12), "SoundHandler\0"),
          box("minf", full("smhd", 0, 0, u32(0)), box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
              box("stbl", full("stsd", 0, 0, u32(1), mp4a), full("stts", 0, 0, u32(1, sizes.length, 1024)),
                  full("stsc", 0, 0, u32(runs.length / 3), list(runs)), full("stsz", 0, 0, u32(0, sizes.length), list(sizes)),
                  full("stco", 0, 0, u32(heard.length), list(heard.map((x) => x[0])))))));
}
