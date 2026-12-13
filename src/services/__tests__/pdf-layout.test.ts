import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { pdfFontBytes } from '../documents/fonts';
import { A4_LANDSCAPE, A4_PORTRAIT, PdfLayout, type PdfColumn } from '../documents/pdf';
import { pdfShape } from './documentShape';
import { pdfPages } from './pdfText';

/** PdfLayout on its own: wrapping, page breaks, repeated table headers, per-section page numbers. */
const footer = (n: number, total: number, section: string) => `${section} · Page ${n} of ${total}`;
const layout = () => PdfLayout.create(pdfFontBytes(), { title: 'Layout test — NORD STAR NS-07', footer });

const COLUMNS: PdfColumn[] = [
  { label: 'Hold', weight: 1 },
  { label: 'Source vessel', weight: 3 },
  { label: 'Tons', weight: 2, align: 'right' },
];

describe('PdfLayout', () => {
  it('given a word longer than the line, when wrapped, then it is cut by characters and every piece fits', async () => {
    const pdf = await layout();
    pdf.section('T', 'S');
    const lines = pdf.wrap('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA tail', 40);
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.join('').replace(/ /g, '')).toBe(`${'A'.repeat(30)}tail`);
    expect(lines[lines.length - 1]).toMatch(/tail$/);
    for (const l of lines.slice(0, -1)) expect(l).toMatch(/^A{2,}$/);
  });

  it('given words that fit, when wrapped, then they share a line; a new line in the text starts a new line', async () => {
    const pdf = await layout();
    pdf.section('T', 'S');
    expect(pdf.wrap('one two three', 1000)).toEqual(['one two three']);
    expect(pdf.wrap('one  two\nthree', 1000)).toEqual(['one two', 'three']);
    expect(pdf.wrap('one two three', 30)).toEqual(['one', 'two', 'three']);
    expect(pdf.wrap('', 100)).toEqual(['']);
  });

  it('given a portrait and a landscape section, when created, then pages are A4 in that orientation and the content width follows', async () => {
    const pdf = await layout();
    pdf.section('Portrait', 'p');
    expect(pdf.contentWidth).toBeCloseTo(A4_PORTRAIT[0] - 72, 6);
    pdf.section('Landscape', 'l', 'landscape');
    expect(pdf.contentWidth).toBeCloseTo(A4_LANDSCAPE[0] - 72, 6);
    const doc = await PDFDocument.load(await pdf.save());
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([A4_PORTRAIT, A4_LANDSCAPE]);
    expect(doc.getTitle()).toBe('Layout test — NORD STAR NS-07');
    expect(doc.getCreator()).toBe('VesselAssistant');
  });

  it('given a table longer than a page, when drawn, then the header repeats on the next page and each section numbers its own pages', async () => {
    const pdf = await layout();
    pdf.section('Load plan', 'm/v NORD STAR');
    pdf.table(
      COLUMNS,
      Array.from({ length: 70 }, (_, i) => ({ cells: [`№${(i % 5) + 1}`, `BARGE ${i + 1}`, (i * 10.5).toFixed(3)], bold: i === 69 })),
    );
    pdf.section('SOF', 'm/v NORD STAR');
    pdf.paragraph('Single page');
    const pages = await pdfPages(await pdf.save());
    expect(pages.length).toBe(3);
    for (const p of pages.slice(0, 2)) expect(p).toContain('Hold Source vessel Tons');
    expect(pages[0]).toContain('Load plan · Page 1 of 2');
    expect(pages[1]).toContain('Load plan · Page 2 of 2');
    expect(pages[1]).toContain('BARGE 70');
    expect(pages[2]).toContain('SOF · Page 1 of 1');
  });

  it('given characters the font cannot draw, when printed, then each becomes «?» and spaces stay', async () => {
    const pdf = await layout();
    pdf.section('Glyphs', 'm/v 東京 MARU');
    pdf.paragraph('Cargo 小麦 ok');
    const [page] = await pdfPages(await pdf.save());
    expect(page).toContain('m/v ?? MARU');
    expect(page).toContain('Cargo ?? ok');
  });

  it('given every block of the layout, when a document is drawn, then pages, text and drawing match the reviewed shape', async () => {
    const pdf = await layout();
    pdf.section('A VERY LONG DOCUMENT TITLE THAT DOES NOT FIT ON ONE LINE OF AN A4 PAGE IN THIRTEEN POINT BOLD TYPE', 'm/v NORD STAR · Voyage No NS-07 · a subtitle that is long enough to wrap onto a second line of the page header too');
    pdf.heading('Fields');
    pdf.fields([
      ['Shipping Co', 'BLACK SEA AGENCY'],
      ['Charter Party', 'GENCON 1994 dd 2026-04-01 with a long rider that wraps in its column several times over'],
      ['Odd one', 'alone'],
    ]);
    pdf.fields([['Three', 'a'], ['columns', 'b'], ['here', 'c']], 3);
    pdf.paragraph('First paragraph line.\nSecond paragraph line after a break.', 9.5);
    pdf.table(COLUMNS, [
      { cells: ['№1', 'DIANA MARIA', '1600.000'] },
      { cells: ['№1', 'VELES — a source vessel name long enough to wrap in its column', '1200.000'] },
      { cells: ['TOTAL', '', '2800.000'], bold: true },
    ]);
    pdf.box('Remarks', 60);
    pdf.signatures([
      { role: 'Master', lines: ['Name', 'Signature', 'Date'] },
      { role: 'Agent', lines: ['Name', 'Signature'] },
    ]);
    for (let i = 0; i < 40; i++) pdf.heading(`Heading ${i + 1}`);
    pdf.section('Landscape part', 'second section', 'landscape');
    pdf.box('Tall box', 400);
    pdf.signatures([{ role: 'Chief Officer', lines: ['Name'] }]);
    await expect(await pdfShape(await pdf.save())).toMatchFileSnapshot('__snapshots__/documents/pdf-layout-blocks.txt');
  });
});
