import { useT } from '../../i18n';
import { useDocumentExport } from '../documents/useDocumentExport';
import { Icon } from '../ui/Icon';

interface Props {
  voyage_id: string;
  voyage_no: string;
  vessel_name: string;
}

/** S-6 step 3: the remains-by-source report goes to a file in the UI language (XLSX or PDF). */
export function CargoOriginExport(target: Props) {
  const t = useT();
  const xlsx = useDocumentExport('cargo_origin_xlsx', target);
  const pdf = useDocumentExport('cargo_origin_pdf', target);
  const error = xlsx.error ?? pdf.error;
  return (
    <div className="layers-origin-export" data-testid="layers-origin-export">
      <span className="layers-origin-export-label">{t('layers.sources.export')}</span>
      <button type="button" className="btn btn-sm" onClick={() => void xlsx.run()} disabled={xlsx.busy} data-testid="layers-origin-xlsx">
        <Icon name="export" size={12} />
        XLSX
      </button>
      <button type="button" className="btn btn-sm" onClick={() => void pdf.run()} disabled={pdf.busy} data-testid="layers-origin-pdf">
        <Icon name="export" size={12} />
        PDF
      </button>
      {error && (
        <span className="field-error" role="alert" data-testid="layers-origin-error">
          {error}
        </span>
      )}
    </div>
  );
}
