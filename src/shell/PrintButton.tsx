import { useT } from '../i18n';

/**
 * System print of the current screen. `@media print` in `src/styles/print.css`
 * drops the rail and the controls and prints in the day palette at 100 %.
 */
export function PrintButton() {
  const t = useT();
  return (
    <button type="button" className="btn btn-quiet" onClick={() => window.print()} data-testid="page-print">
      {t('display.print')}
    </button>
  );
}
