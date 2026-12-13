// IBM Plex Sans (SIL OFL 1.1, `src/assets/fonts/OFL-IBM-Plex.txt`), embedded into the lazy PDF chunk as
// base64: the strict CSP allows no remote font and no `fetch` of an asset (connect-src is IPC only).
import regularDataUrl from '../../assets/fonts/IBMPlexSans-Regular.woff?inline';
import semiBoldDataUrl from '../../assets/fonts/IBMPlexSans-SemiBold.woff?inline';

export interface PdfFontBytes {
  regular: Uint8Array;
  bold: Uint8Array;
}

function decodeDataUrl(url: string): Uint8Array {
  const base64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let cached: PdfFontBytes | null = null;

export function pdfFontBytes(): PdfFontBytes {
  cached ??= { regular: decodeDataUrl(regularDataUrl), bold: decodeDataUrl(semiBoldDataUrl) };
  return cached;
}
