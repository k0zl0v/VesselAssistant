import { useT, type StringKey } from '../../i18n';
import type { DocumentRevision } from '../../services/DocumentRevisionService';
import type { DocLang } from '../../services/documents/text';
import { Icon } from '../ui/Icon';
import { DocLangPicker } from './DocLangPicker';
import { useDocumentExport, type ExtraExportKind } from './useDocumentExport';

interface Props {
  voyage_id: string;
  voyage_no: string;
  vessel_name: string;
  lang: DocLang;
  onLangChange: (lang: DocLang) => void;
  onRecorded: (revision: DocumentRevision) => void;
}

const BUTTONS: readonly { kind: ExtraExportKind; label: StringKey }[] = [
  { kind: 'documents_pdf', label: 'documents.export.pdf_all' },
  { kind: 'sof_pdf', label: 'documents.export.pdf_sof' },
  { kind: 'cargo_origin_xlsx', label: 'documents.export.origin_xlsx' },
  { kind: 'cargo_origin_pdf', label: 'documents.export.origin_pdf' },
];

function ExportAction({ kind, label, ...target }: Omit<Props, 'onLangChange'> & { kind: ExtraExportKind; label: StringKey }) {
  const t = useT();
  const { busy, error, run } = useDocumentExport(kind, target);
  return (
    <span className="doc-export-action">
      <button type="button" className="btn" onClick={() => void run()} disabled={busy} data-testid={`documents-export-${kind}`}>
        <Icon name="export" size={14} />
        {busy ? t('documents.export.busy') : t(label)}
      </button>
      {error && (
        <span className="field-error" role="alert" data-testid={`documents-export-${kind}-error`}>
          {error}
        </span>
      )}
    </span>
  );
}

/** «Печатные формы и отчёты»: document language, the PDF pack, the SOF PDF, the cargo origin report (FR-09, FR-18). */
export function DocumentExports({ lang, onLangChange, ...target }: Props) {
  const t = useT();
  return (
    <section className="card doc-exports" data-testid="documents-exports">
      <div className="doc-exports-head">
        <h2 className="card-title">{t('documents.export.title')}</h2>
        <DocLangPicker value={lang} onChange={onLangChange} />
      </div>
      <div className="doc-exports-actions">
        {BUTTONS.map((b) => (
          <ExportAction key={b.kind} kind={b.kind} label={b.label} lang={lang} {...target} />
        ))}
      </div>
      <p className="doc-exports-note">{t('documents.export.note')}</p>
    </section>
  );
}
