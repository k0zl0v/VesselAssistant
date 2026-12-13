/**
 * WCAG 2.x contrast over the design tokens of `src/styles/tokens.css`.
 *
 * The tokens file declares the day theme in `:root` and each other theme as
 * an override block `:root[data-theme='<name>']`. A theme's palette is the
 * day palette with its overrides applied; `var(--x)` references are resolved
 * inside the palette, so a token that points at another token follows it.
 */

export type Rgba = { r: number; g: number; b: number; a: number };
export type Palette = Map<string, string>;

const BLOCK_RE = /(:root(?:\[data-theme='([a-z-]+)'\])?)\s*\{([^}]*)\}/g;
const DECL_RE = /(--[\w-]+)\s*:\s*([^;]+);/g;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Declarations of `:root` (key `day`) and of every `:root[data-theme=…]` block. */
export function parseThemes(css: string): Map<string, Palette> {
  const themes = new Map<string, Palette>();
  for (const m of stripComments(css).matchAll(BLOCK_RE)) {
    const name = m[2] ?? 'day';
    const palette = themes.get(name) ?? new Map<string, string>();
    for (const d of m[3].matchAll(DECL_RE)) palette.set(d[1], d[2].trim());
    themes.set(name, palette);
  }
  const day = themes.get('day');
  if (!day) throw new Error('tokens.css has no :root block');
  for (const [name, overrides] of themes) {
    if (name === 'day') continue;
    themes.set(name, new Map([...day, ...overrides]));
  }
  return themes;
}

/** Resolves `var(--x)` chains to the literal value. */
export function resolve(palette: Palette, token: string, depth = 0): string {
  const raw = palette.get(token);
  if (raw === undefined) throw new Error(`token ${token} is not declared`);
  const ref = raw.match(/^var\((--[\w-]+)\)$/);
  if (!ref) return raw;
  if (depth > 10) throw new Error(`token ${token}: var() cycle`);
  return resolve(palette, ref[1], depth + 1);
}

export function parseColor(value: string): Rgba {
  const v = value.trim().toLowerCase();
  const hex = v.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) throw new Error(`bad hex ${value}`);
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }
  const fn = v.match(/^rgba?\(([^)]+)\)$/);
  if (fn) {
    const [r, g, b, a = '1'] = fn[1].split(/[\s,/]+/).filter(Boolean);
    return { r: Number(r), g: Number(g), b: Number(b), a: Number(a) };
  }
  throw new Error(`not a colour: ${value}`);
}

/** `fg` with alpha composited over an opaque `bg`. */
export function over(fg: Rgba, bg: Rgba): Rgba {
  const mix = (f: number, b: number) => f * fg.a + b * (1 - fg.a);
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 1 };
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(c: Rgba): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

export function ratio(fg: Rgba, bg: Rgba): number {
  const solidBg = bg.a < 1 ? over(bg, { r: 255, g: 255, b: 255, a: 1 }) : bg;
  const solidFg = fg.a < 1 ? over(fg, solidBg) : fg;
  const [hi, lo] = [luminance(solidFg), luminance(solidBg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function tokenRatio(palette: Palette, fg: string, bg: string): number {
  return ratio(parseColor(resolve(palette, fg)), parseColor(resolve(palette, bg)));
}

export interface CssRule {
  file: string;
  selector: string;
  color: string | null;
  background: string | null;
}

/** Flat rules (also those nested in `@media`) with their `color:` and `background:` tokens. */
export function cssRules(file: string, css: string): CssRule[] {
  const rules: CssRule[] = [];
  for (const m of stripComments(css).matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const body = m[2];
    const color = body.match(/(?:^|[;\s])color\s*:\s*var\((--[\w-]+)\)/)?.[1] ?? null;
    const background = body.match(/background(?:-color)?\s*:\s*var\((--[\w-]+)\)/)?.[1] ?? null;
    rules.push({ file, selector: m[1].trim().replace(/\s+/g, ' '), color, background });
  }
  return rules;
}
