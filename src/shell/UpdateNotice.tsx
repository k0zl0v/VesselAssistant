import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import type { CheckOutcome } from '../services/UpdateService';
import { startupUpdateCheck } from '../updater';
import { useNavigation } from './navigation';
import '../styles/onboarding.css';

/**
 * S-25: one line above the workspace when the start-up check found a new version. Every other
 * outcome — no internet, nothing published, a fault — shows nothing here; the About screen has
 * the details.
 */
const STARTUP = (): Promise<CheckOutcome> => startupUpdateCheck();

export function UpdateNotice({ startup = STARTUP }: { startup?: () => Promise<CheckOutcome> }) {
  const t = useT();
  const { navigate } = useNavigation();
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void startup().then((outcome) => {
      if (!cancelled && outcome.kind === 'available') setVersion(outcome.update.version);
    });
    return () => {
      cancelled = true;
    };
  }, [startup]);

  if (!version) return null;
  return (
    <div className="update-notice" role="status" data-testid="update-notice">
      <span className="update-notice-text">{t('updates.notice', { version })}</span>
      <button type="button" className="btn btn-sm" onClick={() => navigate('about')} data-testid="update-notice-open">
        {t('updates.notice.open')}
      </button>
      <button type="button" className="btn btn-sm btn-quiet" onClick={() => setVersion(null)} data-testid="update-notice-dismiss">
        {t('updates.notice.dismiss')}
      </button>
    </div>
  );
}
