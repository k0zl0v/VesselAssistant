import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cssRules, parseColor, parseThemes, ratio, resolve, tokenRatio, type CssRule } from './contrast';
import { DYNAMIC_BACKGROUNDS, EXEMPT, PAPER, TEXT_PAIRS } from './text-pairs';

const SRC = join(__dirname, '..', '..');
const TOKENS = readFileSync(join(SRC, 'styles', 'tokens.css'), 'utf8');
const THEMES = parseThemes(TOKENS);

const CSS_FILES = [join(SRC, 'App.css'), ...readdirSync(join(SRC, 'styles')).filter((f) => f.endsWith('.css')).map((f) => join(SRC, 'styles', f))];
const RULES: CssRule[] = CSS_FILES.flatMap((f) => cssRules(f.slice(SRC.length + 1), readFileSync(f, 'utf8')));

/** WCAG 2.2 SC 1.4.3 (AA): 4.5:1 for text; the app has no large-text exception worth taking. */
const AA = 4.5;
/** The contrast theme promises more: its main inks reach AAA 7:1 on the working surfaces. */
const AAA = 7;

describe('design tokens: text contrast (WCAG AA)', () => {
  it('declares the day, night and contrast themes', () => {
    expect([...THEMES.keys()].sort()).toEqual(['contrast', 'day', 'night']);
  });

  it('the formula matches the WCAG reference values', () => {
    expect(ratio(parseColor('#000000'), parseColor('#ffffff'))).toBeCloseTo(21, 5);
    expect(ratio(parseColor('#777777'), parseColor('#ffffff'))).toBeCloseTo(4.48, 2);
    // The two values the UX review measured before the fix (Research/06, H-13).
    expect(ratio(parseColor('#7a8a99'), parseColor('#ffffff'))).toBeCloseTo(3.55, 2);
    expect(ratio(parseColor('#aab6bf'), parseColor('#ffffff'))).toBeCloseTo(2.07, 2);
  });

  for (const [theme, palette] of THEMES) {
    it(`${theme}: every text / background pair is at least ${AA}:1`, () => {
      const failures: string[] = [];
      for (const [fg, bgs] of Object.entries(TEXT_PAIRS)) {
        for (const bg of bgs) {
          const r = tokenRatio(palette, fg, bg);
          if (r < AA) failures.push(`${fg} (${resolve(palette, fg)}) on ${bg} (${resolve(palette, bg)}): ${r.toFixed(2)}`);
        }
      }
      expect(failures).toEqual([]);
    });
  }

  it(`contrast: the inks of data and labels reach ${AAA}:1 on the working surfaces`, () => {
    const palette = THEMES.get('contrast')!;
    const failures: string[] = [];
    for (const fg of ['--ink', '--ink-muted', '--ink-faint', '--ink-col']) {
      for (const bg of PAPER) {
        const r = tokenRatio(palette, fg, bg);
        if (r < AAA) failures.push(`${fg} on ${bg}: ${r.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('night: no blue light in the large surfaces (blue channel not above red)', () => {
    const palette = THEMES.get('night')!;
    for (const token of ['--ground', '--surface', '--surface-sunken', '--chrome', '--ink', '--accent']) {
      const c = parseColor(resolve(palette, token));
      expect(c.b, `${token} ${resolve(palette, token)}`).toBeLessThanOrEqual(c.r);
    }
  });
});

describe('app CSS: every text colour is covered by the pair table', () => {
  it('finds the rules', () => {
    expect(RULES.filter((r) => r.color).length).toBeGreaterThan(300);
  });

  it('every token used as `color:` is listed in TEXT_PAIRS or EXEMPT', () => {
    const unknown = RULES.filter((r) => r.color && !(r.color in TEXT_PAIRS) && !(r.color in EXEMPT)).map(
      (r) => `${r.file}: ${r.selector} → ${r.color}`,
    );
    expect(unknown).toEqual([]);
  });

  it('a rule that sets both `color:` and `background:` uses a listed pair', () => {
    const unlisted = RULES.filter(
      (r) =>
        r.color &&
        r.background &&
        !(r.color in EXEMPT) &&
        !DYNAMIC_BACKGROUNDS.has(r.background) &&
        !TEXT_PAIRS[r.color]?.includes(r.background),
    ).map((r) => `${r.file}: ${r.selector} → ${r.color} on ${r.background}`);
    expect(unlisted).toEqual([]);
  });

  it('no literal colour outside tokens.css', () => {
    const literal = /#[0-9a-f]{3,8}\b|rgba?\(/i;
    const offenders = CSS_FILES.filter((f) => !f.endsWith('tokens.css')).flatMap((f) =>
      readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => literal.test(line))
        .map(({ line, i }) => `${f.slice(SRC.length + 1)}:${i + 1} ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});
