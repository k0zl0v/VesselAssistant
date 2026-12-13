/**
 * Every text colour of the app and the backgrounds it is drawn on.
 *
 * The contrast test checks each pair in every theme against WCAG AA 4.5:1.
 * A second test walks all CSS rules: a token used as `color:` must be listed
 * here (or in `EXEMPT`), and a rule that sets both `color:` and `background:`
 * must name a listed pair — a new combination cannot slip past the check.
 */

/** Light working surfaces: cards, table rows, headers, sunken and read-only fields. */
export const PAPER = [
  '--surface',
  '--surface-sunken',
  '--surface-raised',
  '--surface-key',
  '--surface-readonly',
  '--ground',
  '--line-soft',
  '--line-faint',
  '--warning-row',
  '--ogv-row-main',
  '--ogv-over-surface',
  '--cranes-row-active',
] as const;

/** The navigation rail and the dark key-metric tiles. */
export const CHROME = ['--chrome', '--chrome-raised'] as const;

export const TEXT_PAIRS: Record<string, readonly string[]> = {
  '--ink': [...PAPER, '--accent-soft', '--warning-soft', '--danger-soft', '--positive-soft'],
  '--ink-muted': [...PAPER, '--sheet-tab', '--accent-soft', '--warning-soft', '--danger-soft', '--positive-soft'],
  '--ink-faint': [...PAPER, '--accent-soft', '--warning-soft'],
  '--ink-col': [...PAPER],
  '--ink-zero': [...PAPER],
  '--accent': [...PAPER],
  '--accent-press': [...PAPER, '--accent-soft'],
  '--accent-ink': ['--accent', '--accent-press', '--danger'],
  '--danger': [...PAPER, '--danger-soft'],
  '--danger-ink': ['--danger-soft'],
  '--danger-ink-soft': [...PAPER, '--danger-soft'],
  '--warning': ['--warning-soft'],
  '--warning-ink': [...PAPER, '--warning-soft'],
  '--warning-badge-ink': ['--warning-ink'],
  '--positive': [...PAPER, '--positive-soft'],
  '--positive-deep': ['--positive-soft'],
  '--positive-ink': ['--positive-soft'],
  '--chrome-ink': [...CHROME],
  '--chrome-ink-strong': [...CHROME, '--chrome-border'],
  '--chrome-ink-muted': [...CHROME],
  '--chrome-ink-faint': [...CHROME],
  '--chrome-ink-dim': [...CHROME],
  '--cranes-op-ink': [...PAPER],
  '--sof-axis': [...PAPER],
  '--sof-sheet-no': [...PAPER],
  '--sof-bar-ink': ['--sof-loading', '--sof-discharging', '--sof-weather', '--sof-port', '--sof-other'],
  '--layer-seq-ink': ['--layer-discharged', '--layer-discharged-stripe'],
  '--cargo-sfm-ink': ['--cargo-sfm'],
  '--cargo-wheat-ink': ['--cargo-wheat'],
  '--cargo-fallback-ink': ['--cargo-fallback'],
};

/**
 * Tokens used as `color:` that carry no text a user has to read, with the reason.
 * `--layer-ink` is the per-cargo ink set inline from `cargoInk()`; its values
 * are the three `--cargo-*-ink` pairs above.
 */
export const EXEMPT: Record<string, string> = {
  '--ink-disabled': 'disabled controls (WCAG 1.4.3 exception for inactive components)',
  '--line-strong': 'decorative «|» separator in the page meta line',
  '--layer-ink': 'set inline per cargo from cargoInk(); checked as the --cargo-*-ink pairs',
};

/**
 * Rules whose `background:` is a dynamic per-element variable; the colours
 * behind it are listed in `TEXT_PAIRS` under the matching ink.
 */
export const DYNAMIC_BACKGROUNDS = new Set(['--layer-color', '--sof-color']);
