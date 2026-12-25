#!/usr/bin/env bash
# npm run verify — runs locally what the CI jobs `specs`, `web`, `audit` and `rust` of
# .github/workflows/ci.yml run, with the same commands and flags, plus a lint of the workflow
# files. Every push to main passes it first (CLAUDE.md § «Перед push в main»).
#
#   npm run verify                 all stages: lint, specs, audit, web, rust (npm ci from scratch first)
#   npm run verify -- --no-install keep node_modules (faster; CI always runs npm ci)
#   npm run verify -- web rust     only the named stages (lint|specs|audit|web|rust|mutation)
#   npm run verify -- mutation     opt-in, not in the default set: mutation testing of the files changed
#                                  against origin/main (Stryker + cargo-mutants), as the CI jobs
#                                  mutation-ts and mutation-rust do for a push
#
# When ci.yml changes a command of these jobs, change it here in the same commit.
# Not covered: the windows-smoke job (Windows host, real WebView2 and native dialogs) — see CLAUDE.md.
set -euo pipefail
cd "$(dirname "$0")/.."

install=1
stages=()
for arg in "$@"; do
  case "$arg" in
    --no-install) install=0 ;;
    lint|specs|audit|web|rust|mutation) stages+=("$arg") ;;
    *) echo "verify: unknown argument '$arg' (stages: lint specs audit web rust mutation; flag: --no-install)" >&2; exit 2 ;;
  esac
done
[ ${#stages[@]} -eq 0 ] && stages=(lint specs audit web rust)
has() { local s; for s in "${stages[@]}"; do [ "$s" = "$1" ] && return 0; done; return 1; }

step() { printf '\n\033[1m== verify: %s\033[0m\n' "$*"; }
die() { printf '\n\033[31mverify: %s\033[0m\n' "$*" >&2; exit 1; }

# CI reads node-version-file: .nvmrc; a different major builds better-sqlite3 for another ABI.
pinned="$(tr -d '[:space:]' < .nvmrc)"
current="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo none)"
[ "$current" = "$pinned" ] || die "Node $current is running, .nvmrc pins $pinned. Put Node $pinned first on PATH (mise, nvm or e.g. /opt/homebrew/Cellar/node/$pinned.*/bin)."

[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"

if has lint; then
  # A workflow GitHub cannot parse runs no job at all (run 49130431464: the audit job pasted into
  # the paths-filter block) — nothing else in this script would notice.
  step "lint: actionlint .github/workflows/*.yml"
  actionlint_bin="$(command -v actionlint || true)"
  [ -z "$actionlint_bin" ] && [ -x "$HOME/go/bin/actionlint" ] && actionlint_bin="$HOME/go/bin/actionlint"
  [ -n "$actionlint_bin" ] || die "actionlint is not installed: brew install actionlint"
  "$actionlint_bin" .github/workflows/*.yml
fi

if has specs; then
  step "specs: openspec validate --all --strict"
  OPENSPEC_TELEMETRY=0 npm run openspec:validate
  step "specs: requirement → scenario → test (scripts/openspec-trace.mjs)"
  node scripts/openspec-trace.mjs --check
fi

if has audit; then
  step "audit: npm audit --omit=dev --audit-level=high"
  npm audit --omit=dev --audit-level=high
  step "audit: cargo audit --file src-tauri/Cargo.lock"
  command -v cargo-audit >/dev/null || die "cargo-audit is not installed: brew install cargo-audit (or cargo install cargo-audit --locked)"
  cargo audit --file src-tauri/Cargo.lock
fi

if has web; then
  if [ "$install" = 1 ]; then
    step "web: npm ci"
    npm ci
  fi
  step "web: npm run typecheck"
  npm run typecheck
  mkdir -p reports
  step "web: Vitest (default + json reporter, reports/unit.json)"
  npm run test:unit -- --reporter=default --reporter=json --outputFile.json=reports/unit.json
  step "web: playwright install chromium"
  if [ "$(uname -s)" = Linux ]; then npx playwright install --with-deps chromium; else npx playwright install chromium; fi
  step "web: CI=true npm run test:e2e"
  # CI=true as in ci.yml: forbidOnly, the json report test-results/e2e.json, no server reuse.
  CI=true npm run test:e2e
  step "web: assert-no-skips (Vitest + Playwright)"
  node scripts/assert-no-skips.mjs reports/unit.json test-results/e2e.json
  step "web: every test a spec cites ran and passed"
  node scripts/openspec-trace.mjs --results reports/unit.json test-results/e2e.json
fi

if has rust; then
  step "rust: cargo test --manifest-path src-tauri/Cargo.toml"
  mkdir -p test-results
  cargo test --manifest-path src-tauri/Cargo.toml 2>&1 | tee test-results/rust.log
  step "rust: assert-no-skips (cargo log)"
  node scripts/assert-no-skips.mjs test-results/rust.log
  step "rust: every test a spec cites ran and passed"
  node scripts/openspec-trace.mjs --results test-results/rust.log
fi

if has mutation; then
  # The push's base in CI is the previous main; locally the merge-base with origin/main.
  base="$(git merge-base HEAD origin/main)"
  step "mutation: npm run test:mutation:changed -- --base $base"
  npm run test:mutation:changed -- --base "$base"
  step "mutation: npm run test:mutation:rust -- --base $base"
  npm run test:mutation:rust -- --base "$base"
fi

printf '\n\033[32mverify: green (%s)\033[0m\n' "${stages[*]}"
