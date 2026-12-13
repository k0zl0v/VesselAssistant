import { useCallback } from 'react';
import { useLang, useT, type StringKey } from '../../i18n';
import type { Db } from '../../services/db';
import type { DocumentEngine } from '../../services/DocumentEngine';
import type { DocumentKind, DocumentRevision } from '../../services/DocumentRevisionService';
import type { DocLang } from '../../services/documents/text';
import { PDF_FILTER, useRecordedExport, XLSX_FILTER, type RecordedExport } from './useRecordedExport';
import { sanitizeFilePart } from './useWorkbookExport';

/** Exports besides the workbook: the PDF pack, the SOF PDF for signature, the cargo origin report. */
export type ExtraExportKind = Exclude<DocumentKind, 'load_plan' | 'audit_log'>;

interface Spec {
  file: string;
  ext: 'pdf' | 'xlsx';
  dialogTitle: StringKey;
  generate: (engine: DocumentEngine, voyage_id: string, lang: DocLang) => Promise<Uint8Array>;
}

const SPECS: Record<ExtraExportKind, Spec> = {
  documents_pdf: {
    file: 'Documents',
    ext: 'pdf',
    dialogTitle: 'documents.export.dialog.documents_pdf',
    generate: (e, id, lang) => e.generatePdf(id, { lang }),
  },
  sof_pdf: {
    file: 'SOF',
    ext: 'pdf',
    dialogTitle: 'documents.export.dialog.sof_pdf',
    generate: (e, id, lang) => e.generatePdf(id, { lang, documents: ['sof'] }),
  },
  cargo_origin_xlsx: {
    file: 'Cargo Origin',
    ext: 'xlsx',
    dialogTitle: 'documents.export.dialog.cargo_origin',
    generate: (e, id, lang) => e.generateCargoOriginXlsx(id, { lang }),
  },
  cargo_origin_pdf: {
    file: 'Cargo Origin',
    ext: 'pdf',
    dialogTitle: 'documents.export.dialog.cargo_origin',
    generate: (e, id, lang) => e.generateCargoOriginPdf(id, { lang }),
  },
};

export function extraExportFileName(kind: ExtraExportKind, vessel_name: string, voyage_no: string): string {
  const spec = SPECS[kind];
  return `${spec.file} ${sanitizeFilePart(vessel_name)} ${sanitizeFilePart(voyage_no)}.${spec.ext}`;
}

export interface DocumentExportTarget {
  voyage_id: string;
  voyage_no: string;
  vessel_name: string;
  /** Document language; omitted — the UI language at the moment of export. */
  lang?: DocLang;
  onRecorded?: (revision: DocumentRevision) => void;
}

/** Save dialog → DocumentEngine (lazy chunk) → file → revision of `kind`. */
export function useDocumentExport(kind: ExtraExportKind, target: DocumentExportTarget): RecordedExport {
  const t = useT();
  const uiLang = useLang();
  const lang = target.lang ?? uiLang;
  const spec = SPECS[kind];
  const { voyage_id } = target;
  const generate = useCallback(
    async (db: Db) => {
      // Lazy: DocumentEngine pulls ExcelJS, and its PDF path pulls pdf-lib and the fonts.
      const { DocumentEngine } = await import('../../services/DocumentEngine');
      return spec.generate(new DocumentEngine(db), voyage_id, lang);
    },
    [spec, voyage_id, lang],
  );
  return useRecordedExport({
    voyage_id,
    document_type: kind,
    dialogTitle: t(spec.dialogTitle),
    defaultPath: extraExportFileName(kind, target.vessel_name, target.voyage_no),
    filter: spec.ext === 'pdf' ? PDF_FILTER : XLSX_FILTER,
    generate,
    onRecorded: target.onRecorded,
  });
}
