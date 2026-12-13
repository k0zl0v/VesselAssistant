/**
 * A small page layout over pdf-lib: A4 pages, a running header per document, tables that repeat
 * their header row after a page break, a footer «Generated … · Page n of N» per document.
 * Pure JS, no eval, fonts embedded from bytes — fits the strict CSP of the webview (ADR 0004, ADR 0008).
 */
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { PdfFontBytes } from './fonts';

export const A4_PORTRAIT: [number, number] = [595.28, 841.89];
export const A4_LANDSCAPE: [number, number] = [841.89, 595.28];

const MARGIN = 36;
const FOOTER_SPACE = 28;
const BODY = 8.5;
const LINE = 1.35;
// Grey levels of print: ink, rules, header fill (a PDF is paper, not a theme; ADR 0005 covers the screen).
const INK = rgb(0, 0, 0);
const RULE = rgb(0.55, 0.55, 0.55);
const FILL = rgb(0.91, 0.92, 0.94);

export type Align = 'left' | 'right';

export interface PdfColumn {
  label: string;
  /** Relative width; the table spreads the content width by weight. */
  weight: number;
  align?: Align;
}

export interface PdfRow {
  cells: string[];
  bold?: boolean;
}

interface Section {
  title: string;
  pages: PDFPage[];
}

export class PdfLayout {
  private page!: PDFPage;
  private y = 0;
  private size: [number, number] = A4_PORTRAIT;
  private readonly sections: Section[] = [];
  private header: { title: string; subtitle: string } = { title: '', subtitle: '' };
  private glyphs: Set<number>;

  private constructor(
    private readonly doc: PDFDocument,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    private readonly footer: (n: number, total: number, title: string) => string,
  ) {
    this.glyphs = new Set(regular.getCharacterSet());
  }

  static async create(
    fonts: PdfFontBytes,
    meta: { title: string; footer: (n: number, total: number, title: string) => string },
  ): Promise<PdfLayout> {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    doc.setTitle(meta.title);
    doc.setCreator('VesselAssistant');
    doc.setProducer('VesselAssistant');
    const regular = await doc.embedFont(fonts.regular, { subset: true });
    const bold = await doc.embedFont(fonts.bold, { subset: true });
    return new PdfLayout(doc, regular, bold, meta.footer);
  }

  get contentWidth(): number {
    return this.size[0] - 2 * MARGIN;
  }

  /** Starts a document of the pack on a new page; its pages are numbered on their own. */
  section(title: string, subtitle: string, orientation: 'portrait' | 'landscape' = 'portrait'): void {
    this.size = orientation === 'portrait' ? A4_PORTRAIT : A4_LANDSCAPE;
    this.header = { title, subtitle };
    this.sections.push({ title, pages: [] });
    this.newPage();
  }

  private newPage(): void {
    this.page = this.doc.addPage(this.size);
    this.sections[this.sections.length - 1]!.pages.push(this.page);
    this.y = this.size[1] - MARGIN;
    for (const line of this.wrap(this.header.title, this.contentWidth, 13, this.bold)) {
      this.text(line, MARGIN, 13, this.bold);
      this.y -= 13 * LINE;
    }
    for (const line of this.wrap(this.header.subtitle, this.contentWidth, 9.5)) {
      this.text(line, MARGIN, 9.5, this.regular);
      this.y -= 9.5 * LINE;
    }
    this.y -= 6;
  }

  private ensure(height: number): boolean {
    if (this.y - height >= MARGIN + FOOTER_SPACE) return false;
    this.newPage();
    return true;
  }

  /** Characters the embedded font cannot draw become «?» instead of a blank box. */
  private safe(s: string): string {
    let out = '';
    for (const ch of s) out += this.glyphs.has(ch.codePointAt(0)!) || ch === ' ' ? ch : '?';
    return out;
  }

  private text(s: string, x: number, size: number, font: PDFFont, y = this.y - size): void {
    this.page.drawText(this.safe(s), { x, y, size, font, color: INK });
  }

  private width(s: string, size: number, font: PDFFont): number {
    return font.widthOfTextAtSize(this.safe(s), size);
  }

  /** Word wrap to `width`; a word longer than the line is cut by characters. */
  wrap(s: string, width: number, size = BODY, font: PDFFont = this.regular): string[] {
    const lines: string[] = [];
    for (const para of s.split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (this.width(candidate, size, font) <= width) {
          line = candidate;
          continue;
        }
        if (line) lines.push(line);
        line = '';
        let rest = word;
        while (this.width(rest, size, font) > width && rest.length > 1) {
          let n = rest.length - 1;
          while (n > 1 && this.width(rest.slice(0, n), size, font) > width) n--;
          lines.push(rest.slice(0, n));
          rest = rest.slice(n);
        }
        line = rest;
      }
      lines.push(line);
    }
    return lines;
  }

  heading(s: string): void {
    this.ensure(30);
    this.y -= 6;
    this.text(s, MARGIN, 10.5, this.bold);
    this.y -= 10.5 * LINE + 2;
  }

  paragraph(s: string, size = BODY): void {
    for (const line of this.wrap(s, this.contentWidth, size)) {
      this.ensure(size * LINE);
      this.text(line, MARGIN, size, this.regular);
      this.y -= size * LINE;
    }
    this.y -= 3;
  }

  /** «label: value» pairs in `columns` columns, label in bold. */
  fields(pairs: readonly [string, string][], columns = 2): void {
    const gap = 14;
    const colWidth = (this.contentWidth - gap * (columns - 1)) / columns;
    for (let i = 0; i < pairs.length; i += columns) {
      const row = pairs.slice(i, i + columns).map(([label, value]) => {
        const head = `${label}: `;
        const headWidth = Math.min(this.width(head, BODY, this.bold), colWidth * 0.55);
        return { head, headWidth, lines: this.wrap(value, colWidth - headWidth) };
      });
      const height = Math.max(...row.map((c) => c.lines.length)) * BODY * LINE + 2;
      this.ensure(height);
      row.forEach((c, k) => {
        const x = MARGIN + k * (colWidth + gap);
        this.text(c.head, x, BODY, this.bold);
        c.lines.forEach((line, j) => this.text(line, x + c.headWidth, BODY, this.regular, this.y - BODY - j * BODY * LINE));
      });
      this.y -= height;
    }
    this.y -= 4;
  }

  table(columns: readonly PdfColumn[], rows: readonly PdfRow[]): void {
    const total = columns.reduce((s, c) => s + c.weight, 0);
    const widths = columns.map((c) => (c.weight / total) * this.contentWidth);
    const pad = 3;
    const drawRow = (cells: readonly string[], font: PDFFont, fill: boolean): void => {
      const wrapped = cells.map((c, i) => this.wrap(c, widths[i]! - 2 * pad, BODY, font));
      const height = Math.max(1, ...wrapped.map((w) => w.length)) * BODY * LINE + 2 * pad;
      if (this.ensure(height) && !fill) drawHeader();
      if (fill) {
        this.page.drawRectangle({ x: MARGIN, y: this.y - height, width: this.contentWidth, height, color: FILL });
      }
      let x = MARGIN;
      wrapped.forEach((lines, i) => {
        const align = columns[i]!.align ?? 'left';
        lines.forEach((line, j) => {
          const w = this.width(line, BODY, font);
          const tx = align === 'right' ? x + widths[i]! - pad - w : x + pad;
          this.text(line, tx, BODY, font, this.y - pad - BODY - j * BODY * LINE + 1.5);
        });
        x += widths[i]!;
      });
      this.y -= height;
      this.page.drawLine({
        start: { x: MARGIN, y: this.y },
        end: { x: MARGIN + this.contentWidth, y: this.y },
        thickness: fill ? 0.8 : 0.3,
        color: RULE,
      });
    };
    const drawHeader = (): void => drawRow(columns.map((c) => c.label), this.bold, true);
    this.ensure(BODY * LINE * 3);
    drawHeader();
    for (const r of rows) drawRow(r.cells, r.bold ? this.bold : this.regular, false);
    this.y -= 8;
  }

  /** An empty framed box to write in by hand (remarks). */
  box(label: string, height: number): void {
    this.ensure(height + BODY * LINE + 4);
    this.text(label, MARGIN, BODY, this.bold);
    this.y -= BODY * LINE + 2;
    this.page.drawRectangle({
      x: MARGIN,
      y: this.y - height,
      width: this.contentWidth,
      height,
      borderColor: RULE,
      borderWidth: 0.6,
    });
    this.y -= height + 10;
  }

  /** Side-by-side signature blocks: role, then a ruled line per field (name, signature, date, stamp). */
  signatures(parties: readonly { role: string; lines: readonly string[] }[]): void {
    const gap = 24;
    const width = (this.contentWidth - gap * (parties.length - 1)) / parties.length;
    const rowHeight = 22;
    const height = BODY * LINE + 6 + Math.max(...parties.map((p) => p.lines.length)) * rowHeight;
    this.ensure(height + 6);
    const top = this.y;
    parties.forEach((p, k) => {
      const x = MARGIN + k * (width + gap);
      this.text(p.role, x, 10, this.bold, top - 10);
      p.lines.forEach((label, j) => {
        const base = top - BODY * LINE - 6 - (j + 1) * rowHeight + 6;
        this.text(label, x, BODY, this.regular, base + 2);
        const lx = x + this.width(`${label} `, BODY, this.regular) + 4;
        this.page.drawLine({ start: { x: lx, y: base }, end: { x: x + width, y: base }, thickness: 0.5, color: INK });
      });
    });
    this.y = top - height - 6;
  }

  async save(): Promise<Uint8Array> {
    for (const s of this.sections) {
      s.pages.forEach((page, i) => {
        const label = this.safe(this.footer(i + 1, s.pages.length, s.title));
        page.drawText(label, { x: MARGIN, y: MARGIN - 6, size: 7.5, font: this.regular, color: INK });
      });
    }
    return this.doc.save();
  }
}
