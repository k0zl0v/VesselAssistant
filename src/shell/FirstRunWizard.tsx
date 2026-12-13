import { useEffect, useState } from 'react';
import { enterDemo, getAppMode, type AppMode } from '../appMode';
import { parseDecimal } from '../calc/input';
import { Dialog } from '../components/ui/Dialog';
import { NumericInput } from '../components/ui/NumericInput';
import { getDb } from '../db';
import { reportError } from '../errorReporting';
import { useT } from '../i18n';
import { describeError } from '../i18n/errors';
import type { Db } from '../services/db';
import { MAX_ONBOARDING_HOLDS, OnboardingService } from '../services/OnboardingService';
import { useVoyage } from './VoyageContext';
import '../styles/onboarding.css';

/** Set once the wizard was finished or skipped on this machine. */
export const ONBOARDING_KEY = 'vessel-assistant.onboarding';

export function onboardingDone(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === 'done';
  } catch {
    return true;
  }
}

function markOnboardingDone(): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, 'done');
  } catch {
    /* ignore */
  }
}

type Step = 0 | 1 | 2 | 3;
const STEPS = ['wizard.step.vessel', 'wizard.step.holds', 'wizard.step.cargoes', 'wizard.step.voyage'] as const;

interface Props {
  /** The voyage was created: select it. */
  onDone: (voyage_id: string) => void | Promise<void>;
  onSkip: () => void;
  openDb?: () => Promise<Db>;
  onDemo?: () => void;
}

/**
 * The first run on an empty working database (PROJ-0021/08): vessel → holds → cargoes → voyage,
 * written by `OnboardingService.setUp` in one batch. The language is chosen before sign-in, on the
 * session gate. «Try the demo data first» opens the demo sandbox instead.
 */
export function FirstRunWizard({ onDone, onSkip, openDb = getDb, onDemo = () => enterDemo() }: Props) {
  const t = useT();
  const [step, setStep] = useState<Step>(0);
  const [name, setName] = useState('');
  const [imo, setImo] = useState('');
  const [flag, setFlag] = useState('');
  const [holdCount, setHoldCount] = useState('5');
  const [volumes, setVolumes] = useState<string[]>([]);
  const [cargoes, setCargoes] = useState<{ name: string; is_wheat: boolean }[]>([{ name: '', is_wheat: false }]);
  const [voyageNo, setVoyageNo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const count = Math.trunc(parseDecimal(holdCount));
  const countValid = Number.isFinite(count) && count >= 1 && count <= MAX_ONBOARDING_HOLDS;
  const holds = countValid ? Array.from({ length: count }, (_, i) => volumes[i] ?? '') : [];
  const holdsValid = countValid && holds.every((v) => parseDecimal(v) > 0);
  const cargoesValid = cargoes.some((c) => c.name.trim() !== '');
  const stepValid = [name.trim() !== '', holdsValid, cargoesValid, voyageNo.trim() !== ''][step];

  function skip(): void {
    markOnboardingDone();
    onSkip();
  }

  function advance(): void {
    if (!stepValid || busy) return;
    if (step < 3) setStep((step + 1) as Step);
    else void finish();
  }

  async function finish(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const result = await new OnboardingService(await openDb()).setUp({
        vessel: { name, imo, flag },
        holds: holds.map(parseDecimal),
        cargoes,
        voyage_no: voyageNo,
      });
      markOnboardingDone();
      await onDone(result.voyage_id);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  const footer = (
    <>
      <span className="dialog-footer-note">
        <button type="button" className="btn btn-ghost" onClick={skip} disabled={busy} data-testid="wizard-skip">
          {t('wizard.skip')}
        </button>
        <button type="button" className="btn" onClick={onDemo} disabled={busy} data-testid="wizard-demo">
          {t('wizard.demo')}
        </button>
      </span>
      {step > 0 && (
        <button type="button" className="btn" onClick={() => setStep((step - 1) as Step)} disabled={busy} data-testid="wizard-back">
          {t('wizard.back')}
        </button>
      )}
      {step < 3 ? (
        <button
          type="button"
          className="btn btn-primary"
          onClick={advance}
          disabled={!stepValid || busy}
          data-testid="wizard-next"
        >
          {t('wizard.next')}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          onClick={advance}
          disabled={!stepValid || busy}
          data-testid="wizard-finish"
        >
          {t('wizard.finish')}
        </button>
      )}
    </>
  );

  return (
    <Dialog
      title={t('wizard.title')}
      subtitle={`${t('wizard.step', { n: step + 1 })} · ${t(STEPS[step])}`}
      onClose={skip}
      footer={footer}
      testId="first-run-wizard"
    >
      <form
        className="dialog-body wizard-body"
        onSubmit={(e) => {
          e.preventDefault();
          advance();
        }}
      >
        {step === 0 && <p className="state-text">{t('wizard.lead')}</p>}
        {step === 0 && (
          <div className="form-grid">
            <label className="field">
              <span className="field-label">{t('wizard.vessel.name')}</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus data-testid="wizard-vessel-name" />
            </label>
            <label className="field">
              <span className="field-label">{t('wizard.vessel.imo')}</span>
              <input className="input mono" value={imo} onChange={(e) => setImo(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">{t('wizard.vessel.flag')}</span>
              <input className="input" value={flag} onChange={(e) => setFlag(e.target.value)} />
            </label>
          </div>
        )}
        {step === 1 && (
          <div className="form-grid">
            <label className="field">
              <span className="field-label">{t('wizard.holds.count')}</span>
              <NumericInput integer value={holdCount} onChange={setHoldCount} autoFocus data-testid="wizard-hold-count" />
            </label>
            {holds.map((v, i) => (
              <label className="field" key={i}>
                <span className="field-label">{t('wizard.holds.volume', { n: i + 1 })}</span>
                <NumericInput
                  value={v}
                  onChange={(next) => {
                    const copy = [...holds];
                    copy[i] = next;
                    setVolumes(copy);
                  }}
                  data-testid={`wizard-hold-volume-${i + 1}`}
                />
              </label>
            ))}
          </div>
        )}
        {step === 2 && (
          <div className="wizard-cargoes">
            {cargoes.map((c, i) => (
              <div className="wizard-cargo-row" key={i}>
                <label className="field">
                  <span className="field-label">{t('wizard.cargoes.name', { n: i + 1 })}</span>
                  <input
                    className="input"
                    value={c.name}
                    autoFocus={i === cargoes.length - 1}
                    onChange={(e) => setCargoes(cargoes.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    data-testid={`wizard-cargo-name-${i + 1}`}
                  />
                </label>
                <label className="wizard-check">
                  <input
                    type="checkbox"
                    checked={c.is_wheat}
                    onChange={(e) => setCargoes(cargoes.map((x, j) => (j === i ? { ...x, is_wheat: e.target.checked } : x)))}
                    data-testid={`wizard-cargo-wheat-${i + 1}`}
                  />
                  {t('wizard.cargoes.wheat')}
                </label>
                {cargoes.length > 1 && (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setCargoes(cargoes.filter((_, j) => j !== i))}>
                    {t('wizard.cargoes.remove')}
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setCargoes([...cargoes, { name: '', is_wheat: false }])}
              data-testid="wizard-cargo-add"
            >
              {t('wizard.cargoes.add')}
            </button>
          </div>
        )}
        {step === 3 && (
          <div className="form-grid">
            <p className="state-text" data-testid="wizard-summary">
              {t('wizard.voyage.summary', {
                vessel: name.trim(),
                holds: holds.length,
                cargoes: cargoes.filter((c) => c.name.trim()).length,
              })}
            </p>
            <label className="field">
              <span className="field-label">{t('wizard.voyage.no')}</span>
              <input
                className="input mono"
                value={voyageNo}
                onChange={(e) => setVoyageNo(e.target.value)}
                autoFocus
                data-testid="wizard-voyage-no"
              />
            </label>
          </div>
        )}
        {error && (
          <p className="field-error" role="alert" data-testid="wizard-error">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/**
 * Opens the wizard once: working database, nothing in it yet, and the wizard neither finished nor
 * skipped on this machine. The demo sandbox never shows it.
 */
export function FirstRun({ openDb = getDb, mode = getAppMode() }: { openDb?: () => Promise<Db>; mode?: AppMode }) {
  const { reload } = useVoyage();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (mode !== 'work' || onboardingDone()) return;
    let cancelled = false;
    openDb()
      .then((db) => new OnboardingService(db).isEmpty())
      .then(
        (empty) => !cancelled && setOpen(empty),
        (e: unknown) => void reportError('first-run', e),
      );
    return () => {
      cancelled = true;
    };
  }, [openDb, mode]);

  if (!open) return null;
  return (
    <FirstRunWizard
      openDb={openDb}
      onSkip={() => setOpen(false)}
      onDone={async (voyage_id) => {
        setOpen(false);
        await reload(voyage_id);
      }}
    />
  );
}
