import { extractText, getDocumentProxy } from 'unpdf';

/**
 * Text of every page of a PDF as a parser reads it. `unpdf` ships a serverless pdf.js build:
 * no native canvas and no DOMMatrix needed, so it runs the same on macOS, Linux CI and Windows.
 * Throws if the file does not open.
 */
export async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: false });
  return text;
}
