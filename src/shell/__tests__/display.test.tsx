/** @vitest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTests, setLang } from '../../i18n';
import {
  SCALE_KEY,
  THEME_KEY,
  __resetDisplayForTests,
  applyDisplay,
  getDisplay,
  installZoomHotkeys,
  setScale,
  setTheme,
  stepScale,
  zoomKeyAction,
} from '../display';
import { DisplaySwitcher } from '../DisplaySwitcher';

const root = () => document.documentElement;

/**
 * Node 26 defines its own global `localStorage` (undefined without
 * `--localstorage-file`) over jsdom's; the WebView has a real one. A
 * Map-backed Storage stands in for it.
 */
function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (k) => items.get(k) ?? null,
    key: (i) => [...items.keys()][i] ?? null,
    removeItem: (k) => void items.delete(k),
    setItem: (k, v) => void items.set(k, String(v)),
  };
}

beforeAll(() => {
  vi.stubGlobal('localStorage', memoryStorage());
});

beforeEach(() => {
  localStorage.clear();
  __resetDisplayForTests();
  applyDisplay();
});

afterEach(() => {
  localStorage.clear();
  __resetForTests();
});

describe('display settings: theme and UI scale', () => {
  it('defaults to the day theme at 100 % and writes both onto <html>', () => {
    expect(getDisplay()).toEqual({ theme: 'day', scale: 100 });
    expect(root().dataset.theme).toBe('day');
    expect(root().dataset.scale).toBe('100');
  });

  it('a chosen theme and scale are stored and read back on the next launch', () => {
    setTheme('night');
    setScale(130);
    expect(localStorage.getItem(THEME_KEY)).toBe('night');
    expect(localStorage.getItem(SCALE_KEY)).toBe('130');
    expect(root().dataset.theme).toBe('night');
    expect(root().dataset.scale).toBe('130');

    // Next launch: the module state is rebuilt from storage.
    __resetDisplayForTests();
    expect(getDisplay()).toEqual({ theme: 'night', scale: 130 });
  });

  it('ignores a stored value outside the allowed set', () => {
    localStorage.setItem(THEME_KEY, 'sepia');
    localStorage.setItem(SCALE_KEY, '175');
    __resetDisplayForTests();
    expect(getDisplay()).toEqual({ theme: 'day', scale: 100 });
  });

  it('steps along 100 / 115 / 130 and stops at the ends', () => {
    stepScale(-1);
    expect(getDisplay().scale).toBe(100);
    stepScale(1);
    expect(getDisplay().scale).toBe(115);
    stepScale(1);
    stepScale(1);
    expect(getDisplay().scale).toBe(130);
  });

  it('maps the zoom hotkeys: Ctrl/⌘ + «+»/«=», «−», «0»; other keys are left alone', () => {
    const k = (key: string, mods: Partial<KeyboardEvent> = { ctrlKey: true }) =>
      zoomKeyAction({ key, code: '', ctrlKey: false, metaKey: false, altKey: false, ...mods });
    expect(k('=')).toBe(1);
    expect(k('+')).toBe(1);
    expect(k('-')).toBe(-1);
    expect(k('0')).toBe(0);
    expect(k('=', { metaKey: true })).toBe(1);
    expect(k('=', {})).toBeNull();
    expect(k('=', { ctrlKey: true, altKey: true })).toBeNull();
    expect(k('p')).toBeNull();
  });

  it('the hotkeys change the persisted scale and swallow the native zoom', () => {
    const uninstall = installZoomHotkeys(window);
    const press = (key: string) => {
      const e = new KeyboardEvent('keydown', { key, ctrlKey: true, cancelable: true });
      window.dispatchEvent(e);
      return e;
    };
    expect(press('=').defaultPrevented).toBe(true);
    expect(getDisplay().scale).toBe(115);
    press('=');
    expect(root().dataset.scale).toBe('130');
    press('0');
    expect(getDisplay().scale).toBe(100);
    expect(localStorage.getItem(SCALE_KEY)).toBe('100');
    uninstall();
    press('=');
    expect(getDisplay().scale).toBe(100);
  });
});

describe('DisplaySwitcher', () => {
  it('switches the theme and the scale from the rail, in Russian', () => {
    setLang('ru');
    render(<DisplaySwitcher />);
    expect(screen.getByRole('group', { name: 'Тема' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ночь' }));
    expect(root().dataset.theme).toBe('night');
    expect(screen.getByRole('button', { name: 'Ночь' })).toHaveAttribute('aria-pressed', 'true');

    expect(screen.getByRole('button', { name: 'Мельче (Ctrl −)' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Крупнее (Ctrl +)' }));
    expect(screen.getByTestId('display-scale-value').textContent).toBe('115\u00a0%');
    fireEvent.click(screen.getByRole('button', { name: 'Крупнее (Ctrl +)' }));
    expect(screen.getByRole('button', { name: 'Крупнее (Ctrl +)' })).toBeDisabled();
    expect(root().dataset.scale).toBe('130');
  });
});
