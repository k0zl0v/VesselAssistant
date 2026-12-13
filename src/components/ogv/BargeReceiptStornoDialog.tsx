import { formatTons } from '../../calc/round';
import { getDb } from '../../db';
import { useT } from '../../i18n';
import { OgvVesselService, type OgvReceiptView } from '../../services/OgvVesselService';
import { StornoDialog } from '../corrections/StornoDialog';

interface Props {
  receipt: OgvReceiptView;
  /** Re-reads the voyage after the storno. */
  onDone: () => Promise<void>;
  onClose: () => void;
}

/** Storno of a barge receipt entered by mistake: the consequence, a mandatory reason (ADR-0007, UX H-6). */
export function BargeReceiptStornoDialog({ receipt, onDone, onClose }: Props) {
  const t = useT();
  return (
    <StornoDialog
      title={t('corr.receipt_storno.title', { source: receipt.source_name, no: receipt.ogv_hold_no })}
      onConfirm={async (reason) => {
        await new OgvVesselService(await getDb()).reverseBargeReceipt(receipt.id, { reason });
        await onDone();
      }}
      onClose={onClose}
      testId="receipt-storno-dialog"
    >
      {t('corr.receipt_storno.text', { tons: formatTons(receipt.tons), no: receipt.ogv_hold_no })}
    </StornoDialog>
  );
}
