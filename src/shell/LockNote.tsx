import { Icon } from '../components/ui/Icon';
import { useT, type StringKey } from '../i18n';
import { useVoyage } from './VoyageContext';

/** Banner above a voyage screen that says why input is hidden: the voyage is closed, or the role only views. */
export function LockNote({ closedText = 'shell.closed_note' }: { closedText?: StringKey }) {
  const t = useT();
  const { lock } = useVoyage();
  if (!lock) return null;
  return (
    <div className="closed-note banner banner-info" data-testid={lock === 'viewer' ? 'viewer-note' : 'voyage-closed-note'}>
      <Icon name="info" size={14} />
      {t(lock === 'viewer' ? 'shell.viewer_note' : closedText)}
    </div>
  );
}
