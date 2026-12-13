import { describe, expect, it } from 'vitest';
import { declaredUnpackedBytes } from '../xlsxLimits';

/**
 * FR-12 zip-bomb guard: the declared unpacked size read from a zip's central directory. Archives
 * are built byte by byte, so every field the reader trusts is under the test's control.
 */
interface Entry {
  size: number;
  name?: number;
  extra?: number;
  comment?: number;
  signature?: number;
}

/** `lead` zero bytes, the central directory, then the end record (and `tail` comment bytes). */
function zip(entries: Entry[], opts: { lead?: number; tail?: number; count?: number; cdOffset?: number } = {}): Uint8Array {
  const lead = opts.lead ?? 0;
  const cdLen = entries.reduce((s, e) => s + 46 + (e.name ?? 0) + (e.extra ?? 0) + (e.comment ?? 0), 0);
  const total = lead + cdLen + 22 + (opts.tail ?? 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  let at = lead;
  for (const e of entries) {
    view.setUint32(at, e.signature ?? 0x02014b50, true);
    view.setUint32(at + 24, e.size, true);
    view.setUint16(at + 28, e.name ?? 0, true);
    view.setUint16(at + 30, e.extra ?? 0, true);
    view.setUint16(at + 32, e.comment ?? 0, true);
    at += 46 + (e.name ?? 0) + (e.extra ?? 0) + (e.comment ?? 0);
  }
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 10, opts.count ?? entries.length, true);
  view.setUint32(at + 16, opts.cdOffset ?? lead, true);
  view.setUint16(at + 20, opts.tail ?? 0, true);
  return bytes;
}

describe('declaredUnpackedBytes (FR-12)', () => {
  it('given entries with names, extra fields and comments, when read, then the sizes of all entries add up', () => {
    const bytes = zip([
      { size: 100, name: 7, extra: 3, comment: 5 },
      { size: 250, name: 11, extra: 2, comment: 9 },
      { size: 4, name: 1 },
    ]);
    expect(declaredUnpackedBytes(bytes)).toBe(354);
  });

  it('given an archive of no entries whose end record is its first byte, when read, then 0', () => {
    expect(declaredUnpackedBytes(zip([]))).toBe(0);
  });

  it('given bytes without an end record, when read, then Infinity', () => {
    expect(declaredUnpackedBytes(new Uint8Array(200))).toBe(Infinity);
  });

  it('given an end record at the farthest place a 64 KB comment allows, when read, then it is found', () => {
    const bytes = zip([{ size: 42, name: 3 }], { lead: 5_000, tail: 0xffff });
    expect(declaredUnpackedBytes(bytes)).toBe(42);
  });

  it('given an end record one byte farther than a comment can reach, when read, then Infinity', () => {
    const bytes = zip([{ size: 42 }], { tail: 0xffff });
    const shifted = new Uint8Array(bytes.length + 1);
    shifted.set(bytes, 0);
    expect(declaredUnpackedBytes(shifted)).toBe(Infinity);
  });

  it('given ZIP64 markers in the entry count, the directory offset or an entry size, when read, then Infinity', () => {
    expect(declaredUnpackedBytes(zip([{ size: 1 }], { count: 0xffff }))).toBe(Infinity);
    expect(declaredUnpackedBytes(zip([{ size: 1 }], { cdOffset: 0xffffffff }))).toBe(Infinity);
    expect(declaredUnpackedBytes(zip([{ size: 1 }, { size: 0xffffffff }]))).toBe(Infinity);
  });

  it('given a directory offset past the end or an entry without its signature, when read, then Infinity', () => {
    const bytes = zip([{ size: 1 }]);
    expect(declaredUnpackedBytes(zip([{ size: 1 }], { cdOffset: bytes.length + 100 }))).toBe(Infinity);
    expect(declaredUnpackedBytes(zip([{ size: 1 }, { size: 2, signature: 0x01020304 }]))).toBe(Infinity);
    expect(declaredUnpackedBytes(zip([{ size: 1 }], { count: 2 }))).toBe(Infinity);
    // An offset inside the last 46 bytes: the entry would run past the end.
    const near = zip([{ size: 1 }]);
    expect(declaredUnpackedBytes(zip([{ size: 1 }], { cdOffset: near.length - 2 }))).toBe(Infinity);
  });

  it('given a directory of exactly 65 535 real entries, when read, then Infinity: the count field is the ZIP64 marker', () => {
    const entries = Array.from({ length: 0xffff }, () => ({ size: 0 }));
    expect(declaredUnpackedBytes(zip(entries))).toBe(Infinity);
  });
});
