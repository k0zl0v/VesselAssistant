import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  findMapProblems,
  findProblems,
  judge,
  loadRepository,
  locate,
  MATRIX,
  ownerOf,
  parseSpec,
  readReport,
  renderMatrix,
  type SpecSet,
} from '../../scripts/openspec-trace.mjs';

/** Gate of ADR-0019: source → requirement → scenario → test, over openspec/. */
const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');

const spec = (proof: string, sources = 'Sources: FR-01') =>
  ['## Requirements', '### Requirement: Loads', 'It MUST load.', sources, '#### Scenario: One lot', '- **GIVEN** a', proof].join('\n');
const GOOD = spec('- **TEST** `a.test.ts` › `loads one lot`');
const PATH = 'openspec/specs/cargo/lots/spec.md';

function check(path: string, text: string, over: Partial<SpecSet> = {}): string[] {
  return findProblems({
    specs: new Map([[path, text]]),
    domains: { cargo: { title: 'Cargo', modules: ['src/services/Cargo'] } },
    sources: { 'FR-01': 'Voyage' },
    adrs: new Set(['ADR-0002']),
    testText: (file) => (file === 'a.test.ts' ? "it('loads one lot of 5 t')" : null),
    ...over,
  });
}

describe('BDD gate: OpenSpec requirements ↔ sources ↔ tests', () => {
  it('given the repository, when its specs are traced, then there is no problem', () => {
    const repo = loadRepository(root);
    expect(repo.specs.size).toBeGreaterThan(30);
    expect([...findProblems(repo), ...findMapProblems(repo)]).toEqual([]);
  });

  it('given the repository, when the matrix is generated, then it equals the committed one', () => {
    expect(readFileSync(join(root, MATRIX), 'utf8') === renderMatrix(loadRepository(root)), 'run npm run openspec:trace').toBe(true);
  });

  it('given a sound spec, when it is checked, then nothing is reported', () => {
    expect(check(PATH, GOOD)).toEqual([]);
    expect(check('openspec/changes/fix-x/specs/cargo/lots/spec.md', GOOD)).toEqual([]);
  });

  it('given a spec at a wrong depth or of an unknown domain, when it is checked, then its path is named', () => {
    expect(check('openspec/specs/cargo/spec.md', GOOD)).toEqual(['openspec/specs/cargo/spec.md: not <domain>/<capability>/spec.md']);
    expect(check('openspec/specs/tides/lots/spec.md', GOOD)).toEqual([
      "openspec/specs/tides/lots/spec.md: 'tides' is not a domain of openspec/domains.json",
    ]);
  });

  it('given a requirement without a known source, when it is checked, then the requirement is named', () => {
    const proof = '- **TEST** `a.test.ts` › `loads one lot`';
    expect(check(PATH, spec(proof, ''), { sources: {} })).toEqual([`${PATH}: «Loads»: no Sources line`]);
    expect(check(PATH, spec(proof, 'Sources: FR-01, FR-99, ADR-0002, ADR-0099'))).toEqual([
      `${PATH}: «Loads»: unknown source 'FR-99'`,
      `${PATH}: «Loads»: unknown source 'ADR-0099'`,
    ]);
  });

  it('given a scenario without a test, or with one that does not exist, when it is checked, then the scenario is named', () => {
    const here = `${PATH}: «Loads» / «One lot»`;
    expect(check(PATH, spec('- **WHEN** b'))).toEqual([`${here}: neither TEST nor GAP`]);
    expect(check(PATH, spec('- **TEST** `b.test.ts` › `loads one lot`'))).toEqual([`${here}: no test file b.test.ts`]);
    expect(check(PATH, spec('- **TEST** `a.test.ts` › `loads two lots`'))).toEqual([`${here}: no test «loads two lots» in a.test.ts`]);
    expect(check(PATH, spec('- **GAP**'))).toEqual([`${here}: GAP without a reason`]);
    expect(check(PATH, spec('- **TEST** a.test.ts'))).toEqual([
      `${here}: cannot read '- **TEST** a.test.ts'`,
      `${here}: neither TEST nor GAP`,
    ]);
  });

  it('given a source no requirement names, when the specs are checked, then the source is named', () => {
    expect(check(PATH, GOOD, { sources: { 'FR-01': 'a', 'S-3': 'b' } })).toEqual(['S-3: no requirement names it as a source']);
  });

  it('given a removed requirement of a change, when it is parsed, then it is left out', () => {
    expect(parseSpec(`## REMOVED Requirements\n${GOOD.split('\n').slice(1).join('\n')}`)).toEqual([]);
    expect(locate('openspec/changes/fix-x/specs/cargo/lots/spec.md')).toEqual({ change: 'fix-x', domain: 'cargo', capability: 'lots', depth: 2 });
  });

  it('given nested module prefixes, when an owner is looked up, then the longest prefix wins', () => {
    const domains = { a: { title: '', modules: ['src/x/'] }, b: { title: '', modules: ['src/x/y'] } };
    expect([ownerOf('src/x/yes.ts', domains), ownerOf('src/x/no.ts', domains), ownerOf('src/z.ts', domains)]).toEqual(['b', 'a', null]);
  });

  it('given test reports, when the cited tests are judged, then a failed or missing one is named and an absent suite is not judged', () => {
    const unit = (status: string, fullName = 'lots loads one lot of 5 t') =>
      readReport(JSON.stringify({ testResults: [{ name: join(root, 'a.test.ts'), assertionResults: [{ fullName, status }] }] }), root);
    const specs = new Map([[PATH, GOOD]]);
    expect(judge({ specs }, unit('passed'))).toEqual({ proven: 1, gaps: 0, notJudged: 0, problems: [] });
    expect(judge({ specs }, unit('failed')).problems).toEqual([`${PATH} «One lot»: failed: a.test.ts › loads one lot`]);
    expect(judge({ specs }, unit('passed', 'other')).problems).toEqual([`${PATH} «One lot»: did not run: a.test.ts › loads one lot`]);
    expect(judge({ specs }, readReport('test x ... ok\n', root))).toEqual({ proven: 0, gaps: 0, notJudged: 1, problems: [] });
  });

  it('given a cargo log and a Playwright report, when read, then each test carries its result', () => {
    expect(readReport('running 2 tests\ntest rolls_back ... ok\ntest commits ... FAILED\n', root)).toEqual([
      { suite: 'rust', file: null, title: 'rolls_back', ok: true },
      { suite: 'rust', file: null, title: 'commits', ok: false },
    ]);
    const report = { suites: [{ specs: [], suites: [{ specs: [{ title: 'S-1: x', ok: true, file: 's-01.spec.ts' }] }] }] };
    expect(readReport(JSON.stringify(report), root)).toEqual([{ suite: 'e2e', file: 'e2e/specs/s-01.spec.ts', title: 'S-1: x', ok: true }]);
  });
});
