/**
 * FR-12: limits of the Excel import against a zip bomb. An XLSX is a zip archive; ExcelJS inflates
 * every part into memory, so the declared unpacked size is read from the archive's central directory
 * before ExcelJS sees the bytes. Pure: bytes in, numbers out.
 */

/** The packed file the import reads at all. The operators' working file is about 0.25 MB. */
export const IMPORT_MAX_FILE_BYTES = 20 * 1024 * 1024;
/** The sum of the unpacked parts; the working file unpacks to a few MB. */
export const IMPORT_MAX_UNPACKED_BYTES = 100 * 1024 * 1024;
/** Rows with values on one sheet; the working file's SOF sheet has about 2 700. */
export const IMPORT_MAX_SHEET_ROWS = 20_000;

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;

/**
 * The unpacked size the archive declares for all its entries, or `Infinity` when the directory is
 * missing, damaged or ZIP64 (a size the 32-bit fields cannot hold) — the caller refuses those.
 */
export function declaredUnpackedBytes(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEnd = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= minEnd; i--) {
    if (view.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return Infinity;
  const entries = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  if (entries === 0xffff || offset === 0xffffffff) return Infinity;
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== CENTRAL) return Infinity;
    const size = view.getUint32(offset + 24, true);
    if (size === 0xffffffff) return Infinity;
    total += size;
    offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  return total;
}
