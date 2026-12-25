#!/usr/bin/env node
/**
 * Requirement traceability over OpenSpec (ADR-0019).
 *
 * The trace lives in the specs: a requirement ends with `Sources: FR-05, AT-01`, a scenario with
 * `- **TEST** \`<file>\` › \`<part of the title>\`` or `- **GAP** <reason>`. This script checks the
 * chain source → requirement → scenario → test and prints it as docs/testing/requirements-traceability.md.
 *
 *   node scripts/openspec-trace.mjs --check               problems of the specs, stale matrix → exit 1
 *   node scripts/openspec-trace.mjs --write               regenerate the matrix
 *   node scripts/openspec-trace.mjs --results <report>…   did every cited test run and pass? Reads the
 *       Vitest and Playwright json reports and the cargo test log; suites without a report are not judged
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MATRIX = 'docs/testing/requirements-traceability.md';
const SOURCE_ID = /^(FR-\d{2}|NFR-\d+|AT-\d{2}|S-\d+|ADR-\d{4})$/;
const TEST_FILE = /\.(test|spec)\.tsx?$/;
const TEST_ROOTS = ['src', 'e2e', 'e2e-smoke', 'src-tauri/tests'];
const OWNED_ROOTS = ['src/calc', 'src/services', 'src/components', 'src/shell', 'src/pages', 'src-tauri/src'];

/** `# …`, `### Requirement:`, `Sources:`, `#### Scenario:` and its bullets; removed requirements are left out. */
export function parseSpec(text) {
  const requirements = [];
  let requirement = null;
  let scenario = null;
  let removed = false;
  for (const line of text.split('\n')) {
    let m;
    if ((m = /^## (.+)$/.exec(line))) {
      removed = /^(REMOVED|RENAMED)/.test(m[1]);
      requirement = scenario = null;
    } else if ((m = /^### Requirement: (.+)$/.exec(line))) {
      requirement = { name: m[1].trim(), sources: [], scenarios: [] };
      scenario = null;
      if (!removed) requirements.push(requirement);
    } else if (requirement && (m = /^#### Scenario: (.+)$/.exec(line))) {
      scenario = { name: m[1].trim(), tests: [], gap: null, malformed: [] };
      requirement.scenarios.push(scenario);
    } else if (requirement && !scenario && (m = /^Sources: (.+)$/.exec(line))) {
      requirement.sources = m[1].split(',').map((s) => s.trim());
    } else if (scenario && line.startsWith('- **TEST**')) {
      m = /^- \*\*TEST\*\* `([^`]+)` › `([^`]+)`$/.exec(line);
      if (m) scenario.tests.push({ file: m[1], title: m[2] });
      else scenario.malformed.push(line);
    } else if (scenario && (m = /^- \*\*GAP\*\*\s*(.*)$/.exec(line))) {
      scenario.gap = m[1].trim();
    }
  }
  return requirements;
}

/** `openspec/specs/a/b/spec.md` → where it sits; `change` is null for a main spec. */
export function locate(path) {
  const parts = path.split('/');
  const change = parts[1] === 'changes' ? parts[2] : null;
  const below = parts.slice(change ? 4 : 2, -1);
  return { change, domain: below[0] ?? '', capability: below[1] ?? '', depth: below.length };
}

/** Every fault of the chain, one line each. `specs`: path → text; `testText(file)`: text or null. */
export function findProblems({ specs, domains, sources, adrs, testText }) {
  const problems = [];
  const covered = new Set();
  for (const [path, text] of specs) {
    const at = locate(path);
    if (at.depth !== 2) problems.push(`${path}: not <domain>/<capability>/spec.md`);
    if (!(at.domain in domains)) problems.push(`${path}: '${at.domain}' is not a domain of openspec/domains.json`);
    const requirements = parseSpec(text);
    if (requirements.length === 0 && !/^## (REMOVED|RENAMED)/m.test(text)) problems.push(`${path}: no requirement`);
    for (const r of requirements) {
      const here = `${path}: «${r.name}»`;
      if (r.sources.length === 0) problems.push(`${here}: no Sources line`);
      for (const id of r.sources) {
        if (!SOURCE_ID.test(id) || !(id.startsWith('ADR-') ? adrs.has(id) : id in sources)) {
          problems.push(`${here}: unknown source '${id}'`);
        } else covered.add(id);
      }
      for (const s of r.scenarios) {
        const scenario = `${here} / «${s.name}»`;
        for (const line of s.malformed) problems.push(`${scenario}: cannot read '${line}'`);
        if (s.gap === '') problems.push(`${scenario}: GAP without a reason`);
        if (s.tests.length === 0 && s.gap === null) problems.push(`${scenario}: neither TEST nor GAP`);
        for (const t of s.tests) {
          const source = testText(t.file);
          if (source === null) problems.push(`${scenario}: no test file ${t.file}`);
          else if (!source.includes(t.title)) problems.push(`${scenario}: no test «${t.title}» in ${t.file}`);
        }
      }
    }
  }
  for (const id of Object.keys(sources)) if (!covered.has(id)) problems.push(`${id}: no requirement names it as a source`);
  return problems;
}

/** The domain whose longest module prefix the file starts with; null when nobody owns it. */
export function ownerOf(file, domains) {
  let best = null;
  for (const [domain, { modules }] of Object.entries(domains)) {
    for (const prefix of modules) {
      if (file.startsWith(prefix) && (best === null || prefix.length > best.length)) best = { domain, length: prefix.length };
    }
  }
  return best?.domain ?? null;
}

function walk(root, dir, keep) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join('/'))
    .filter(keep)
    .sort();
}

export function loadRepository(root) {
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const paths = [
    ...walk(root, 'openspec/specs', (p) => p.endsWith('/spec.md')),
    ...walk(root, 'openspec/changes', (p) => p.endsWith('/spec.md') && !p.startsWith('openspec/changes/archive/')),
  ];
  const cache = new Map();
  const testText = (file) => {
    if (!cache.has(file)) cache.set(file, existsSync(join(root, file)) ? read(file) : null);
    return cache.get(file);
  };
  const { domains, technicalTests } = JSON.parse(read('openspec/domains.json'));
  return {
    specs: new Map(paths.map((p) => [p, read(p)])),
    domains,
    technicalTests,
    sources: JSON.parse(read('openspec/sources.json')),
    adrs: new Set(walk(root, 'docs/adr', (p) => /\/\d{4}-/.test(p)).map((p) => `ADR-${p.split('/').pop().slice(0, 4)}`)),
    testText,
    testFiles: TEST_ROOTS.flatMap((d) =>
      walk(root, d, (p) => TEST_FILE.test(p) || /^src-tauri\/tests\/[^/]+\.rs$/.test(p)),
    ),
    modules: OWNED_ROOTS.flatMap((d) => walk(root, d, (p) => /\.(ts|tsx|rs)$/.test(p) && !p.includes('/__tests__/'))),
  };
}

/** Faults of the domain map: a module nobody owns, a test file no scenario cites and no reason explains. */
export function findMapProblems({ specs, domains, technicalTests, testFiles, modules }) {
  const cited = new Set([...specs.values()].flatMap((t) => parseSpec(t).flatMap((r) => r.scenarios.flatMap((s) => s.tests.map((x) => x.file)))));
  return [
    ...modules.filter((m) => ownerOf(m, domains) === null).map((m) => `${m}: no domain of openspec/domains.json owns it`),
    ...testFiles.filter((f) => !cited.has(f) && !(f in technicalTests)).map((f) => `${f}: no scenario cites it and technicalTests does not explain it`),
    ...Object.keys(technicalTests).filter((f) => !testFiles.includes(f)).map((f) => `${f}: listed in technicalTests but does not exist`),
  ];
}

const cell = (text) => text.replaceAll('|', '\\|');

export function renderMatrix({ specs, domains, sources, technicalTests }) {
  const main = [];
  const planned = [];
  for (const [path, text] of specs) {
    const at = locate(path);
    for (const r of parseSpec(text)) (at.change ? planned : main).push({ ...at, path, ...r });
  }
  const scenarios = (rows) => rows.flatMap((r) => r.scenarios.map((s) => ({ ...s, r })));
  const link = (r) => `[${r.domain}/${r.capability}](../../${r.path})`;
  const tested = (s) => s.gap === null;
  const out = [
    '# Трассировка требований',
    '',
    '<!-- Файл строит `npm run openspec:trace`. Руками не править: источник — строки Sources, TEST и GAP в openspec/. -->',
    '',
    'Цепочка: источник (FR, NFR, AT, S-N) → требование OpenSpec → сценарий → тест. Правила — [ADR-0019](../adr/0019-openspec-by-domain.md), порядок работы — [bdd-tdd-mutation.md](./bdd-tdd-mutation.md).',
    '',
    '## Сводка по доменам',
    '',
    '| Домен | Что описывает | Требований | Сценариев | С тестом | С пробелом |',
    '|---|---|---:|---:|---:|---:|',
  ];
  const row = (name, title, rows) => {
    const all = scenarios(rows);
    return `| ${name} | ${title} | ${rows.length} | ${all.length} | ${all.filter(tested).length} | ${all.filter((s) => !tested(s)).length} |`;
  };
  for (const [domain, { title }] of Object.entries(domains)) out.push(row(`\`${domain}\``, title, main.filter((r) => r.domain === domain)));
  out.push(row('**Всего**', '', main), '');

  out.push('## Источник → требования', '', '**Полностью** — у всех сценариев есть тест и нет открытого изменения. **Частично** — есть пробел или часть источника ждёт изменения. Статус относится к спецификации; где продукт сознательно отступает от текста сценария S-N, сказано в [scenario-traceability.md](./scenario-traceability.md).', '', '| Источник | Содержание | Статус | Требования |', '|---|---|---|---|');
  for (const [id, title] of Object.entries(sources)) {
    const rows = main.filter((r) => r.sources.includes(id));
    const open = planned.filter((r) => r.sources.includes(id));
    const full = rows.length > 0 && open.length === 0 && scenarios(rows).every(tested);
    const names = [...rows.map((r) => `${link(r)}: ${r.name}`), ...open.map((r) => `изменение \`${r.change}\`: ${r.name}`)];
    out.push(`| ${id} | ${cell(title)} | ${full ? 'полностью' : rows.length ? 'частично' : 'не реализован'} | ${cell(names.join('<br>'))} |`);
  }

  out.push('', '## Пробелы: поведение описано, доказательства нет', '');
  for (const s of scenarios(main).filter((x) => !tested(x))) out.push(`- ${link(s.r)}, «${s.r.name}» / «${s.name}»: ${s.gap}`);

  out.push('', '## Открытые изменения: требование есть, реализации нет', '');
  for (const r of planned) out.push(`- \`${r.change}\` — ${link(r)}, «${r.name}» (${r.sources.join(', ')})`);
  if (planned.length === 0) out.push('Нет.');

  out.push('', '## Требование → сценарий → тест', '');
  for (const domain of Object.keys(domains)) {
    out.push(`### ${domain}`, '', '| Требование | Источники | Сценарий | Доказательство |', '|---|---|---|---|');
    for (const s of scenarios(main.filter((r) => r.domain === domain))) {
      const proof = [...s.tests.map((t) => `\`${t.file}\` › ${t.title}`), ...(tested(s) ? [] : [`**пробел:** ${s.gap}`])];
      out.push(`| ${link(s.r)}: ${cell(s.r.name)} | ${s.r.sources.join(', ')} | ${cell(s.name)} | ${cell(proof.join('<br>'))} |`);
    }
    out.push('');
  }

  out.push('## Тесты вне сценариев', '', 'Файлы, на которые не ссылается ни один сценарий, и причина.', '');
  for (const [file, why] of Object.entries(technicalTests)) out.push(`- \`${file}\` — ${why}`);
  return `${out.join('\n')}\n`;
}

/** Tests of the reports: `{ suite, file, title, ok }`; cargo prints no file, so its `file` is null. */
export function readReport(text, root) {
  if (!text.trimStart().startsWith('{')) {
    return [...text.matchAll(/^test (\S+) \.\.\. (\w+)/gm)].map((m) => ({ suite: 'rust', file: null, title: m[1], ok: m[2] === 'ok' }));
  }
  const report = JSON.parse(text);
  if (report.testResults) {
    return report.testResults.flatMap((f) =>
      f.assertionResults.map((t) => ({ suite: 'unit', file: relative(root, f.name).split(sep).join('/'), title: t.fullName, ok: t.status === 'passed' })),
    );
  }
  const specsOf = (suite) => [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(specsOf)];
  return report.suites.flatMap(specsOf).map((t) => ({ suite: 'e2e', file: `e2e/specs/${t.file.split('/').pop()}`, title: t.title, ok: t.ok }));
}

export const suiteOf = (file) =>
  file.endsWith('.rs') ? 'rust' : file.startsWith('e2e-smoke/') ? 'smoke' : file.startsWith('e2e/specs/') ? 'e2e' : 'unit';

/** Cited tests of the main specs against the reports: how many scenarios are proven, which are not. */
export function judge({ specs }, tests) {
  const suites = new Set(tests.map((t) => t.suite));
  const verdict = { proven: 0, gaps: 0, notJudged: 0, problems: [] };
  for (const [path, text] of specs) {
    if (locate(path).change) continue;
    for (const s of parseSpec(text).flatMap((r) => r.scenarios)) {
      if (s.gap !== null) {
        verdict.gaps += 1;
        continue;
      }
      let failed = false;
      let judged = 0;
      for (const cited of s.tests.filter((t) => suites.has(suiteOf(t.file)))) {
        judged += 1;
        const runs = tests.filter((t) => (t.file === null ? suiteOf(cited.file) === 'rust' : t.file === cited.file) && t.title.includes(cited.title));
        if (runs.length > 0 && runs.every((t) => t.ok)) continue;
        failed = true;
        verdict.problems.push(`${path} «${s.name}»: ${runs.length === 0 ? 'did not run' : 'failed'}: ${cited.file} › ${cited.title}`);
      }
      if (judged < s.tests.length && !failed) verdict.notJudged += 1;
      else if (!failed) verdict.proven += 1;
    }
  }
  return verdict;
}

function main(args) {
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
  const repo = loadRepository(root);
  if (args[0] === '--results' && args.length > 1) {
    const v = judge(repo, args.slice(1).flatMap((p) => readReport(readFileSync(p, 'utf8'), root)));
    for (const p of v.problems) console.error(p);
    console.log(`openspec-trace: ${v.proven} scenarios proven by these reports, ${v.notJudged} also need another suite, ${v.gaps} with a stated gap, ${v.problems.length} problems`);
    return v.problems.length ? 1 : 0;
  }
  if (args[0] !== '--check' && args[0] !== '--write') {
    console.error('usage: openspec-trace.mjs --check | --write | --results <report>…');
    return 2;
  }
  const problems = [...findProblems(repo), ...findMapProblems(repo)];
  const matrix = renderMatrix(repo);
  if (args[0] === '--write') writeFileSync(join(root, MATRIX), matrix);
  else if (!existsSync(join(root, MATRIX)) || readFileSync(join(root, MATRIX), 'utf8') !== matrix) {
    problems.push(`${MATRIX} is out of date: npm run openspec:trace`);
  }
  for (const p of problems) console.error(p);
  console.log(`openspec-trace: ${repo.specs.size} specs, ${problems.length} problems`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
