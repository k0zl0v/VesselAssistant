import { useEffect, useState } from 'react';
import { getAppMode, leaveDemo, takeDemoSeedRequest, type AppMode } from '../appMode';
import { getDb } from '../db';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import type { Db } from '../services/db';
import { seedKavkazDemo } from '../seedDemo';
import { useVoyage } from './VoyageContext';
import '../styles/onboarding.css';

/** The seed started by this window; StrictMode mounts twice, the seed runs once. */
let pendingSeed: Promise<string> | null = null;

interface Props {
  mode?: AppMode;
  openDb?: () => Promise<Db>;
  onLeave?: () => void;
  /** True once per entry into the sandbox (`appMode.takeDemoSeedRequest`). */
  takeSeedRequest?: () => boolean;
}

/**
 * Shown on every screen of the demo sandbox (PROJ-0021/08): the operator always sees that the data
 * on screen is not the working database, and gets back with one click. On the first screen after
 * entering the sandbox it loads the demo voyage into the sandbox file.
 */
export function DemoBanner({
  mode = getAppMode(),
  openDb = getDb,
  onLeave = () => leaveDemo(),
  takeSeedRequest = takeDemoSeedRequest,
}: Props) {
  const t = useT();
  const { reload } = useVoyage();
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'demo') return;
    if (!pendingSeed && takeSeedRequest()) {
      pendingSeed = openDb().then(async (db) => (await seedKavkazDemo(db)).voyage_id);
    }
    const seed = pendingSeed;
    if (!seed) return;
    let cancelled = false;
    setSeeding(true);
    void (async () => {
      try {
        const voyage_id = await seed;
        if (!cancelled) await reload(voyage_id);
      } catch (e) {
        if (!cancelled) setError(describeError(e));
      } finally {
        if (!cancelled) setSeeding(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Once per mount: the seed request is consumed by the first call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (mode !== 'demo') return null;
  return (
    <div className="demo-banner" role="status" data-testid="demo-banner">
      <span className="demo-banner-text">{seeding ? t('demo.banner.seeding') : t('demo.banner.text')}</span>
      {error && (
        <span className="field-error" role="alert" data-testid="demo-banner-error">
          {error}
        </span>
      )}
      <button type="button" className="btn btn-sm" onClick={onLeave} data-testid="demo-leave">
        {t('demo.banner.leave')}
      </button>
    </div>
  );
}

/** Tests only: forget the seed of the previous test. */
export function resetDemoSeedForTests(): void {
  pendingSeed = null;
}
