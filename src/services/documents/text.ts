import { en } from '../../i18n/en';
import { ru } from '../../i18n/ru';
import { AUDIT_ACTION_LABELS, AUDIT_ENTITY_LABELS, AUDIT_ROLE_LABELS, auditLabelKey } from '../auditLabels';
import { SOF_CATEGORIES } from '../sofCategories';
import type { CraneMode } from '../CraneShiftService';

/** Language of an exported document; chosen at export, independent of the UI language (NFR-13). */
export type DocLang = 'en' | 'ru';
export const DOC_LANGS: readonly DocLang[] = ['en', 'ru'];

type Key = keyof typeof en;
const DICTS: Record<DocLang, Record<Key, string>> = { en, ru };

/** `t()` for a document: the dictionary is picked by the argument, not by the UI store. */
export function docT(lang: DocLang, key: Key, params?: Record<string, string | number>): string {
  let s = DICTS[lang][key] ?? en[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/**
 * Human-readable SOF category: the operator's name of the type from the reference (FR-02), else a
 * built-in type in the document language, else the category as stored.
 */
export function sofCategoryText(lang: DocLang, key: string | null, names?: ReadonlyMap<string, string>): string {
  if (!key) return '';
  const own = names?.get(key);
  if (own) return own;
  return SOF_CATEGORIES.some((c) => c.key === key) ? docT(lang, `sof.category.${key}` as Key) : key;
}

export function craneModeText(lang: DocLang, mode: CraneMode): string {
  return docT(lang, `cranes.mode.${mode}` as Key);
}

export function voyageStatusText(lang: DocLang, status: string): string {
  return status === 'open' || status === 'closed' ? docT(lang, `voyage.status.${status}` as Key) : status;
}

/**
 * Audit log export (FR-11): a table, an action and a role print as words of the document language; a
 * value the labels do not know prints as stored, a missing role as empty.
 */
export function auditEntityText(lang: DocLang, entityType: string): string {
  const key = auditLabelKey(AUDIT_ENTITY_LABELS, entityType);
  return key ? docT(lang, key) : entityType;
}

export function auditActionText(lang: DocLang, action: string): string {
  const key = auditLabelKey(AUDIT_ACTION_LABELS, action);
  return key ? docT(lang, key) : action;
}

export function auditRoleText(lang: DocLang, role: string | null): string {
  if (role === null) return '';
  const key = auditLabelKey(AUDIT_ROLE_LABELS, role);
  return key ? docT(lang, key) : role;
}

/** `0.000` as text — the PDF twin of the XLSX number format (AT-13); no digit grouping. */
export const fixed3 = (x: number): string => (Math.round(x * 1000) / 1000).toFixed(3);
/** Percentages keep one decimal, as the XLSX `0.0` column. */
export const fixed1 = (x: number): string => (Math.round(x * 10) / 10).toFixed(1);
