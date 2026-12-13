import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * BDD gate (docs/testing/bdd-tdd-mutation.md): a scenario `S-N` of `Requirements/scenarios.md`
 * lives in three places — the row of docs/testing/scenario-traceability.md, and at least one test
 * whose title starts with `S-N:`. The two lists are compared both ways, so a scenario cannot be
 * declared without a test, and a test cannot cite a scenario the table does not have.
 */
const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const TABLE = 'docs/testing/scenario-traceability.md';
const TEST_DIRS = ['src', 'e2e', 'e2e-smoke'];
const TEST_FILE = /\.(test|spec)\.tsx?$/;
/** A string literal that opens with `S-N:` — the title of an `it`/`test`/`describe`. */
const TITLE = /['"`]S-(\d+):/g;
/** A row of the table: `| S-12. Перенос данных … |`. */
const ROW = /^\|\s*S-(\d+)\./;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (TEST_FILE.test(name)) out.push(path);
  }
  return out;
}

function scenarioRows(markdown: string): Set<number> {
  const rows = new Set<number>();
  for (const line of markdown.split('\n')) {
    const m = ROW.exec(line);
    if (m) rows.add(Number(m[1]));
  }
  return rows;
}

function scenarioTitles(sources: ReadonlyMap<string, string>): Map<number, string[]> {
  const titles = new Map<number, string[]>();
  for (const [file, text] of sources) {
    for (const m of text.matchAll(TITLE)) {
      const n = Number(m[1]);
      titles.set(n, [...(titles.get(n) ?? []), file]);
    }
  }
  return titles;
}

describe('BDD traceability: S-N rows ↔ S-N: tests', () => {
  it('given a table and test sources, when parsed, then rows and titles are found by number', () => {
    const rows = scenarioRows('| Сценарий |\n|---|\n| S-1. Погрузка | e2e |\n| S-12. Перенос | x |\nS-3. not a row');
    expect([...rows]).toEqual([1, 12]);
    const titles = scenarioTitles(
      new Map([
        ['a.test.ts', `it('S-1: given …', () => {}); test("S-12: when …"); it('covers S-3 too')`],
        ['b.spec.ts', 'test(`S-1: then …`)'],
      ]),
    );
    expect(Object.fromEntries(titles)).toEqual({ 1: ['a.test.ts', 'b.spec.ts'], 12: ['a.test.ts'] });
  });

  const rows = scenarioRows(readFileSync(join(root, TABLE), 'utf8'));
  // This file's own sample titles must not count as tests of S-1 and S-12.
  const self = fileURLToPath(import.meta.url);
  const sources = new Map(
    TEST_DIRS.flatMap((d) => walk(join(root, d)))
      .filter((f) => f !== self)
      .map((f) => [relative(root, f), readFileSync(f, 'utf8')] as const),
  );
  const titles = scenarioTitles(sources);

  it('given the traceability table, when read, then it lists every scenario S-1…S-23', () => {
    expect([...rows].sort((a, b) => a - b)).toEqual(Array.from({ length: 23 }, (_, i) => i + 1));
  });

  it('given every row S-N of the table, when the tests are searched, then each has a test titled «S-N: …»', () => {
    const untested = [...rows].filter((n) => !titles.has(n)).map((n) => `S-${n}`);
    expect(untested).toEqual([]);
  });

  it('given every test titled «S-N: …», when the table is read, then S-N has a row', () => {
    const orphans = [...titles].filter(([n]) => !rows.has(n)).map(([n, files]) => `S-${n} (${files.join(', ')})`);
    expect(orphans).toEqual([]);
  });
});
