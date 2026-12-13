import { useSyncExternalStore } from 'react';

/**
 * Display settings of the workstation: colour theme and UI scale.
 *
 * They belong to the screen, not to the voyage data, so they live in
 * `localStorage` (the WebView profile keeps it between launches, like the
 * UI language in `src/i18n`) and not in SQLite: a backup restore or an import
 * must not switch the night watch back to a white screen.
 *
 * The values are applied as `data-theme` / `data-scale` on `<html>`; the
 * palettes and the zoom live in `src/styles/tokens.css` and `App.css`.
 */

export const THEMES = ['day', 'night', 'contrast'] as const;
export type Theme = (typeof THEMES)[number];

export const SCALES = [100, 115, 130] as const;
export type Scale = (typeof SCALES)[number];

export interface DisplaySettings {
  theme: Theme;
  scale: Scale;
}

export const THEME_KEY = 'vessel-assistant.theme';
export const SCALE_KEY = 'vessel-assistant.scale';

const DEFAULTS: DisplaySettings = { theme: 'day', scale: 100 };

function read<T>(key: string, allowed: readonly T[], parse: (raw: string) => T): T | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    if (raw === null) return null;
    const value = parse(raw);
    return allowed.includes(value) ? value : null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* localStorage unavailable: the setting lasts until the window closes */
  }
}

function load(): DisplaySettings {
  return {
    theme: read<Theme>(THEME_KEY, THEMES, (raw) => raw as Theme) ?? DEFAULTS.theme,
    scale: read<Scale>(SCALE_KEY, SCALES, (raw) => Number(raw) as Scale) ?? DEFAULTS.scale,
  };
}

let current: DisplaySettings = load();
const listeners = new Set<() => void>();

/** Writes the settings onto `<html>`; the CSS does the rest. */
export function applyDisplay(root: HTMLElement | undefined = globalThis.document?.documentElement): void {
  if (!root) return;
  root.dataset.theme = current.theme;
  root.dataset.scale = String(current.scale);
}

function update(next: DisplaySettings): void {
  if (next.theme === current.theme && next.scale === current.scale) return;
  current = next;
  write(THEME_KEY, next.theme);
  write(SCALE_KEY, String(next.scale));
  applyDisplay();
  listeners.forEach((l) => l());
}

export function getDisplay(): DisplaySettings {
  return current;
}

export function setTheme(theme: Theme): void {
  update({ ...current, theme });
}

export function setScale(scale: Scale): void {
  update({ ...current, scale });
}

/** One step up or down the 100 / 115 / 130 ladder; stays at the ends. */
export function stepScale(direction: 1 | -1): void {
  const i = SCALES.indexOf(current.scale) + direction;
  if (i >= 0 && i < SCALES.length) setScale(SCALES[i]);
}

export function subscribeDisplay(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useDisplay(): DisplaySettings {
  return useSyncExternalStore(subscribeDisplay, getDisplay, () => DEFAULTS);
}

/**
 * Ctrl/⌘ + «+» / «=» — larger, Ctrl/⌘ + «−» — smaller, Ctrl/⌘ + 0 — 100 %.
 * The keys are taken from the WebView so they move the persisted scale and
 * not the native page zoom, which nobody would restore on the next launch.
 */
export function zoomKeyAction(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey'>): 1 | -1 | 0 | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') return 1;
  if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') return -1;
  if (e.key === '0' || e.code === 'Numpad0') return 0;
  return null;
}

export function installZoomHotkeys(target: Window = window): () => void {
  const onKey = (e: KeyboardEvent) => {
    const action = zoomKeyAction(e);
    if (action === null) return;
    e.preventDefault();
    if (action === 0) setScale(100);
    else stepScale(action);
  };
  target.addEventListener('keydown', onKey);
  return () => target.removeEventListener('keydown', onKey);
}

/** Test-only: re-read storage and drop listeners. */
export function __resetDisplayForTests(): void {
  current = load();
  listeners.clear();
}
