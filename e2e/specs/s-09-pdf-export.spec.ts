import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ru } from '../../src/i18n/ru';
import { SofService } from '../../src/services/SofService';
import { expect, test } from '../fixtures';
import { seedNordStarDischarged } from '../seeds';

async function pdfText(bytes: Uint8Array): Promise<string> {
  const doc = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '));
  }
  await doc.destroy();
  return pages.join('\n');
}

// The production build under the Tauri CSP (vite preview): pdf-lib, fontkit and the inline IBM Plex
// chunk load lazily, the PDF is generated in the page, and any CSP violation fails the fixture.
test('S-9: the Documents screen saves the four documents as a PDF in the chosen language, and the SOF PDF for signature', async ({
  page,
  host,
  db,
  login,
}) => {
  const { voyageId } = await seedNordStarDischarged(db);
  await new SofService(db).create({
    voyage_id: voyageId, event_date: '2026-05-01', time_from: '22:00', time_to: '24:00',
    category: 'loading_commenced', description: 'Loading operations commenced',
  });
  await login('Иван Петров');
  await page.getByTestId('nav-documents').click();

  // Russian UI → Russian document by default.
  await expect(page.getByTestId('doc-lang-ru')).toHaveAttribute('aria-pressed', 'true');
  host.dialogs.enqueue('save', '/exports/s-09-ru.pdf');
  await page.getByTestId('documents-export-documents_pdf').click();
  await expect.poll(() => host.fs.files.has('/exports/s-09-ru.pdf')).toBe(true);
  const ruText = await pdfText(new Uint8Array(host.fs.files.get('/exports/s-09-ru.pdf')!));
  for (const s of ['ГРУЗОВОЙ ПЛАН', '23683.955', '15881.924', '1177.000', '824.000', 'Погрузка начата', 'Капитан', 'Агент']) {
    expect(ruText).toContain(s);
  }

  // The operator switches the document to English; the UI stays Russian.
  await page.getByTestId('doc-lang-en').click();
  host.dialogs.enqueue('save', '/exports/s-09-sof.pdf');
  await page.getByTestId('documents-export-sof_pdf').click();
  await expect.poll(() => host.fs.files.has('/exports/s-09-sof.pdf')).toBe(true);
  const sof = await pdfText(new Uint8Array(host.fs.files.get('/exports/s-09-sof.pdf')!));
  for (const s of ['STATEMENT OF FACTS / STANDARD TIME SHEET', 'm/v NORD STAR', 'Loading commenced', '24:00', 'Master', 'Agent']) {
    expect(sof).toContain(s);
  }
  expect(sof).not.toContain('loading_commenced');
  await expect(page.getByTestId('documents-export-sof_pdf')).toHaveText(ru['documents.export.pdf_sof']);

  // Both files are revisions of their own kind, listed with their paths.
  await expect(page.getByTestId('documents-revision')).toHaveCount(2);
  expect(
    (await db.select<{ document_type: string }>(`SELECT document_type FROM documents ORDER BY rowid`)).map((r) => r.document_type),
  ).toEqual(['documents_pdf', 'sof_pdf']);
});
