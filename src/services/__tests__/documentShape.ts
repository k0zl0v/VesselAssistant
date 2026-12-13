import type ExcelJS from 'exceljs';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFPage } from 'pdf-lib';
import { loadXlsx } from './documentSeeds';
import { pdfPages } from './pdfText';

/**
 * Exported documents as reviewable text for file snapshots (document-snapshot.test.ts,
 * pdf-layout.test.ts). Machine-dependent parts become tokens: the «Generated» stamp, UUIDs,
 * database timestamps, the random resource names pdf-lib gives fonts.
 */
const STAMP = /\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC[+−]\d{2}:\d{2}/g;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const DB_TIME = /\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?Z?/g;

export function norm(s: string): string {
  return s.replace(STAMP, '<STAMP>').replace(UUID, '<UUID>').replace(DB_TIME, '<DB_TIME>');
}

function plain(v: unknown): unknown {
  if (v === undefined || v === null) return v;
  if (typeof v === 'string') return norm(v);
  if (v instanceof Date) return '<DATE>';
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) out[k] = plain(x);
    }
    return out;
  }
  return v;
}

function sheetShape(sheet: ExcelJS.Worksheet): string[] {
  const j = (v: unknown) => JSON.stringify(plain(v));
  const out = [
    `== sheet ${norm(sheet.name)}`,
    `columns ${j((sheet.columns ?? []).map((c) => c.width ?? null))}`,
    `merges ${j([...((sheet.model as { merges?: string[] }).merges ?? [])].sort())}`,
    `pageSetup ${j({ ...sheet.pageSetup })}`,
    `headerFooter ${j({ ...sheet.headerFooter })}`,
  ];
  sheet.eachRow({ includeEmpty: false }, (row, n) => {
    out.push(`row ${n}${row.height === undefined ? '' : ` height=${row.height}`}`);
    // A cell with no value but a style (a ruled signature line, a number format on an empty value) counts too.
    row.eachCell({ includeEmpty: true }, (c) => {
      if (c.value === null && Object.keys(c.style ?? {}).length === 0) return;
      out.push(
        `  ${c.address} ${j({ v: c.value, numFmt: c.numFmt, font: c.font, fill: c.fill, alignment: c.alignment, border: c.border })}`,
      );
    });
  });
  return out;
}

export async function workbookShape(bytes: Uint8Array): Promise<string> {
  const wb = await loadXlsx(bytes);
  const lines: string[] = [`creator ${wb.creator}`];
  wb.eachSheet((s) => lines.push(...sheetShape(s)));
  return `${lines.join('\n')}\n`;
}

function contentOps(doc: PDFDocument, page: PDFPage, fontNames: Map<string, string>): string[] {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
  const text = streams
    .map((s) => Buffer.from(decodePDFRawStream(s as PDFRawStream).decode()).toString('latin1'))
    .join('\n');
  // pdf-lib names font resources with a random numeric suffix; name them by first appearance instead.
  return text
    .replace(/\/[A-Za-z][\w-]*?-\d{4,}/g, (m) => {
      if (!fontNames.has(m)) fontNames.set(m, `/Font${fontNames.size + 1}`);
      return fontNames.get(m)!;
    })
    .split('\n')
    .filter(Boolean);
}

export async function pdfShape(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  const texts = await pdfPages(bytes);
  const fontNames = new Map<string, string>();
  const lines = [`title ${norm(doc.getTitle() ?? '')}`, `creator ${doc.getCreator()}`];
  doc.getPages().forEach((p, i) => {
    const { width, height } = p.getSize();
    lines.push(`== page ${i + 1} ${width}x${height}`, ...norm(texts[i] ?? '').split('\n').map((l) => `text ${l}`));
    lines.push(...contentOps(doc, p, fontNames));
  });
  return `${lines.join('\n')}\n`;
}

