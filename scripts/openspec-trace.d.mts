// Types of scripts/openspec-trace.mjs for its gate (src/__tests__/openspec-traceability.test.ts).
export interface CitedTest {
  file: string;
  title: string;
}
export interface Scenario {
  name: string;
  tests: CitedTest[];
  gap: string | null;
  malformed: string[];
}
export interface Requirement {
  name: string;
  sources: string[];
  scenarios: Scenario[];
}
export interface SpecSet {
  specs: Map<string, string>;
  domains: Record<string, { title: string; modules: string[] }>;
  sources: Record<string, string>;
  adrs: Set<string>;
  testText: (file: string) => string | null;
}
export interface Repository extends SpecSet {
  technicalTests: Record<string, string>;
  testFiles: string[];
  modules: string[];
}
export interface TestRun {
  suite: 'unit' | 'e2e' | 'rust';
  file: string | null;
  title: string;
  ok: boolean;
}
export const MATRIX: string;
export function parseSpec(text: string): Requirement[];
export function locate(path: string): { change: string | null; domain: string; capability: string; depth: number };
export function findProblems(input: SpecSet): string[];
export function ownerOf(file: string, domains: SpecSet['domains']): string | null;
export function loadRepository(root: string): Repository;
export function findMapProblems(repo: Repository): string[];
export function renderMatrix(repo: Repository): string;
export function readReport(text: string, root: string): TestRun[];
export function judge(
  input: Pick<SpecSet, 'specs'>,
  tests: TestRun[],
): { proven: number; gaps: number; notJudged: number; problems: string[] };
