import { useId, useState } from 'react';
import { nextIsoDate, parseTimeInput } from '../calc/input';
import { timeToMinutes } from '../calc/time';
import { useT, type StringKey } from '../i18n';
import { describeError } from '../i18n/errors';
import type { CreateSofEventInput, SofEvent } from '../services/SofService';
import { SOF_EVENT_TYPE_SEED } from '../services/sofCategories';
import type { SofEventType } from '../services/SofEventTypeService';
import { typeLabel } from './sof/labels';
import { ReasonField } from './corrections/ReasonField';
import { Dialog } from './ui/Dialog';
import { TimeInput } from './ui/TimeInput';

export type SofEventValues = Omit<CreateSofEventInput, 'voyage_id'>;

interface Props {
  /** Present → edit mode, prefilled from the event. */
  event?: SofEvent;
  /** Date prefilled in add mode (the last logged day, else today). */
  defaultDate: string;
  /** The second argument is the reason, given only when `requireReason` is set. */
  onSubmit: (values: SofEventValues, reason?: string) => Promise<void>;
  onClose: () => void;
  /** A closed voyage corrected by a supervisor (S-14): the form asks for the reason. */
  requireReason?: boolean;
  /** The last event of the log; in add mode «From» starts where it ended (TZ §10 «автозаполнение from/to»). */
  previous?: Pick<SofEvent, 'event_date' | 'time_to'>;
  /** Injectable clock for the «now» buttons. */
  now?: () => Date;
  /** The active typical events of the reference (FR-02); the built-in seed until it is read. */
  types?: readonly SofEventType[];
}

interface Draft {
  date: string;
  from: string;
  to: string;
  category: string;
  description: string;
  reason: string;
}

/** Where the next event starts: the end of the previous one; after 24:00 — 00:00 of the next day. */
export function nextStart(
  previous: Pick<SofEvent, 'event_date' | 'time_to'> | undefined,
  fallbackDate: string,
): { date: string; from: string } {
  if (!previous?.time_to) return { date: previous?.event_date ?? fallbackDate, from: '' };
  if (previous.time_to === '24:00') return { date: nextIsoDate(previous.event_date), from: '00:00' };
  return { date: previous.event_date, from: previous.time_to };
}

type FieldError = { field: 'date' | 'from' | 'to'; key: StringKey };


/** `0830`, `8.30` and `08:30` alike (`parseTimeInput`), then the SOF rules of `timeToMinutes`. */
function parseTime(value: string): number | null | 'invalid' {
  const normalized = parseTimeInput(value);
  if (normalized === 'invalid') return 'invalid';
  try {
    return timeToMinutes(normalized);
  } catch {
    return 'invalid';
  }
}

const normalizedTime = (value: string): string | null => {
  const n = parseTimeInput(value);
  return n === 'invalid' ? value.trim() || null : n;
};

/** Client-side check with the same rules as SofService.validate, so the message names the field. */
function validate(date: string, from: string, to: string): FieldError | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { field: 'date', key: 'sof.form.error.date' };
  const a = parseTime(from);
  if (a === 'invalid') return { field: 'from', key: 'sof.form.error.time' };
  if (a === 1440) return { field: 'from', key: 'sof.form.error.from_midnight' };
  const b = parseTime(to);
  if (b === 'invalid') return { field: 'to', key: 'sof.form.error.time' };
  if (a !== null && b !== null && b < a) return { field: 'to', key: 'sof.form.error.order' };
  return null;
}

/** «Добавить событие» / «Изменить событие» dialog. */
export function AddSofEventForm({ event, defaultDate, onSubmit, onClose, requireReason, previous, now, types = SOF_EVENT_TYPE_SEED }: Props) {
  const t = useT();
  const id = useId();
  const defaultDescription = (key: string): string => types.find((c) => c.key === key)?.default_description ?? '';
  const firstKey = types[0]?.key ?? 'other';
  const [pristine, setPristine] = useState<Draft>(() => {
    if (event) {
      return {
        date: event.event_date,
        from: event.time_from ?? '',
        to: event.time_to ?? '',
        category: event.category ?? 'other',
        description: event.description ?? '',
        reason: '',
      };
    }
    const start = nextStart(previous, defaultDate);
    return { date: start.date, from: start.from, to: '', category: firstKey, description: defaultDescription(firstKey), reason: '' };
  });
  const [date, setDate] = useState(pristine.date);
  const [timeFrom, setTimeFrom] = useState(pristine.from);
  const [timeTo, setTimeTo] = useState(pristine.to);
  const [category, setCategory] = useState(pristine.category);
  const [description, setDescription] = useState(pristine.description);
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  // «Save and next» only while adding to an open voyage: an edit or a closed-voyage correction is one event.
  const canAddNext = !event && !requireReason;
  const dirty =
    date !== pristine.date ||
    timeFrom !== pristine.from ||
    timeTo !== pristine.to ||
    category !== pristine.category ||
    description !== pristine.description ||
    reason !== pristine.reason;

  function load(d: Draft): void {
    setPristine(d);
    setDate(d.date);
    setTimeFrom(d.from);
    setTimeTo(d.to);
    setCategory(d.category);
    setDescription(d.description);
    setReason(d.reason);
  }

  function pickCategory(key: string): void {
    // Replace the description only while it is still the previous template (or empty).
    if (!description.trim() || description === defaultDescription(category)) {
      setDescription(defaultDescription(key));
    }
    setCategory(key);
  }

  async function submit(next = false): Promise<void> {
    const invalid = validate(date, timeFrom, timeTo);
    setFieldError(invalid);
    setSubmitError(null);
    setSavedNote(null);
    if (invalid) return;
    if (requireReason && !reason.trim()) {
      setSubmitError(t('error.correction.reason_required'));
      return;
    }
    setBusy(true);
    const values: SofEventValues = {
      event_date: date,
      time_from: normalizedTime(timeFrom),
      time_to: normalizedTime(timeTo),
      category,
      description: description.trim() || null,
    };
    try {
      await (requireReason ? onSubmit(values, reason.trim()) : onSubmit(values));
    } catch (err) {
      setSubmitError(describeError(err));
      setBusy(false);
      return;
    }
    setBusy(false);
    if (!next) {
      onClose();
      return;
    }
    // The dialog stays: the next event starts where this one ended, with a clean form.
    const start = nextStart({ event_date: values.event_date, time_to: values.time_to ?? null }, values.event_date);
    load({ date: start.date, from: start.from, to: '', category: firstKey, description: defaultDescription(firstKey), reason: '' });
    setSavedNote(
      t('sof.form.saved_next', {
        category: typeLabel(values.category ?? 'other'),
        from: values.time_from ?? '—',
        to: values.time_to ?? '—',
        next: start.from || '—',
      }),
    );
    document.getElementById(`${id}-${start.from ? 'to' : 'from'}`)?.focus();
  }

  const error = fieldError ? t(fieldError.key) : submitError;
  const invalid = (f: FieldError['field']) => (fieldError?.field === f ? true : undefined);
  const categoryKnown = types.some((c) => c.key === category);

  return (
    <Dialog
      title={t(event ? 'sof.dialog.edit_title' : 'sof.form.title')}
      subtitle={t('sof.dialog.subtitle')}
      onClose={onClose}
      testId="sof-dialog"
      dirty={dirty}
    >
      <form
        className="sof-form"
        data-testid="sof-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          if (canAddNext && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy) {
            e.preventDefault();
            void submit(true);
          }
        }}
      >
        <div className="dialog-body">
          <div className="form-grid">
            <div className="field">
              <label className="field-label" htmlFor={`${id}-date`}>
                {t('sof.col.date')}
              </label>
              <input
                id={`${id}-date`}
                type="date"
                className="input mono"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                aria-invalid={invalid('date')}
                data-testid="sof-form-date"
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-category`}>
                {t('sof.col.category')}
              </label>
              <select
                id={`${id}-category`}
                className="input"
                value={category}
                onChange={(e) => pickCategory(e.target.value)}
                data-testid="sof-form-category"
              >
                {!categoryKnown && <option value={category}>{typeLabel(category)}</option>}
                {types.map((c) => (
                  <option key={c.key} value={c.key}>
                    {typeLabel(c.key, c)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-from`}>
                {t('sof.col.from')}
              </label>
              <TimeInput
                id={`${id}-from`}
                withNow
                now={now}
                fieldLabel={t('sof.col.from')}
                value={timeFrom}
                onChange={setTimeFrom}
                placeholder={t('sof.form.from_placeholder')}
                title={t('sof.form.time_title')}
                aria-invalid={invalid('from')}
                data-testid="sof-form-from"
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-to`}>
                {t('sof.col.to')}
              </label>
              <TimeInput
                id={`${id}-to`}
                withNow
                now={now}
                fieldLabel={t('sof.col.to')}
                value={timeTo}
                onChange={setTimeTo}
                placeholder={t('sof.form.to_placeholder')}
                title={t('sof.form.time_title')}
                aria-invalid={invalid('to')}
                data-testid="sof-form-to"
              />
            </div>
            <div className="field span-2">
              <label className="field-label" htmlFor={`${id}-description`}>
                {t('sof.col.description')}
              </label>
              <input
                id={`${id}-description`}
                type="text"
                className="input"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('sof.form.description_placeholder')}
                data-testid="sof-form-description"
              />
            </div>
            {requireReason && <ReasonField value={reason} onChange={setReason} testId="sof-form-reason" />}
          </div>
          {requireReason && (
            <p className="field-hint" data-testid="sof-form-closed-note">
              {t('corr.sof.closed_note')}
            </p>
          )}
          {error && (
            <p className="field-error" role="alert" data-testid="sof-form-error">
              {error}
            </p>
          )}
          {!error && savedNote && (
            <p className="field-hint" role="status" data-testid="sof-form-saved">
              {savedNote}
            </p>
          )}
          {canAddNext && <p className="field-hint">{t('sof.form.add_next_hint')}</p>}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose} disabled={busy} data-testid="sof-form-cancel">
            {t('sof.form.cancel')}
          </button>
          {canAddNext && (
            <button type="button" className="btn" onClick={() => void submit(true)} disabled={busy} data-testid="sof-form-submit-next">
              {t('sof.form.add_next')}
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy} data-testid="sof-form-submit">
            {t(event ? 'sof.form.save' : 'sof.form.add')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
