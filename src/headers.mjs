// The small description box players read before the pictures: avcC for H.264, hvcC for HEVC, from the encoder's own headers.
const split = (b) => {
  const o = [];
  for (let i = 0; i < b.length;) {
    const n = b.readUInt32BE(i);
    o.push(b.subarray(i + 4, i + 4 + n));
    i += 4 + n;
  }
  return o;
}, u16 = (n) => Buffer.from([n >> 8, n & 255]);
export function headers(codec, raw) {
  const n = split(raw);
  if (codec === "h264") {
    const s = n.find((x) => (x[0] & 31) === 7), p = n.find((x) => (x[0] & 31) === 8);
    return Buffer.concat(
        [Buffer.from([1, s[1], s[2], s[3], 0xff, 0xe1]), u16(s.length), s, Buffer.from([1]), u16(p.length), p, Buffer.from([0xfd, 0xf8, 0xf8, 0])]);
  }
  const type = (t) => n.filter((x) => (x[0] >> 1 & 63) === t), sps = type(33)[0], plain = [];
  for (let i = 0, z = 0; i < sps.length; i++) {
    if (z >= 2 && sps[i] === 3) {
      z = 0;
      continue;
    }
    z = sps[i] ? 0 : z + 1;
    plain.push(sps[i]);
  }
  return Buffer.concat([
    Buffer.from([1, ...plain.slice(3, 15), 0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, 0x0f, 3]),
    ...[32, 33, 34].map((t) => Buffer.concat([Buffer.from([0x80 | t]), u16(type(t).length), ...type(t).flatMap((x) => [u16(x.length), x])]))
  ]);
}
