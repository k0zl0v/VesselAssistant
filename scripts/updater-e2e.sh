#!/usr/bin/env bash
# S-23 end to end on macOS (PROJ-0021/09, ADR-0016): a locally built, signed 0.0.1 updates itself
# to 0.0.2 through latest.json served from 127.0.0.1, and refuses a package whose signature does
# not verify.
#
#   bash scripts/updater-e2e.sh
#
# What is real: tauri-plugin-updater of the app, `tauri build` with createUpdaterArtifacts, the
# minisign signature of the bundle, latest.json from scripts/updater-manifest.mjs, the replace of
# the .app bundle and the restart. What is not: the key (a throwaway pair, never the project key),
# the endpoint (http://127.0.0.1 with dangerousInsecureTransportProtocol), the identifier
# (`…updatee2e`, so the owner's database and logs are never touched) and the click — the
# `update-selftest` feature (src-tauri/src/update_selftest.rs) runs the check at start instead
# of the About button. No release build enables that feature.
set -euo pipefail

cd "$(dirname "$0")/.."
. "$HOME/.cargo/env"
# On the Mac of PROJ-0021/09 (rustc 1.95, ld-27106) `strip` of a release build broke the
# sqlx-macros proc-macro dylib («mis-aligned LINKEDIT string pool»); debug builds and CI are fine.
# Build scripts and proc-macros are left unstripped; the app binary is stripped as usual.
export CARGO_PROFILE_RELEASE_BUILD_OVERRIDE_STRIP=false

PORT="${VA_UPDATE_E2E_PORT:-18765}"
ID="io.github.k0zl0v.vesselassistant.updatee2e"
# Resolved path: /var and /tmp are symlinks on macOS, and Tauri refuses a current_exe() under a
# symlink («StartingBinary found current_exe() that contains a symlink»).
WORK="$(cd "$(mktemp -d "${TMPDIR:-/tmp}/va-updater-e2e.XXXXXX")" && pwd -P)"
SERVER_PID=""
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  rm -rf "$WORK" "$HOME/Library/Application Support/$ID" "$HOME/Library/Logs/$ID" \
    "$HOME/Library/WebKit/$ID" "$HOME/Library/Caches/$ID"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

step "throwaway updater key"
KEY_PASSWORD="e2e-$(openssl rand -hex 8)"
npx tauri signer generate --ci -w "$WORK/e2e.key" -p "$KEY_PASSWORD" >/dev/null
# The .pub file already holds what plugins.updater.pubkey takes: base64 of the minisign key text.
PUBKEY="$(tr -d "\n" < "$WORK/e2e.key.pub")"
# tauri build reads a path or the key text here (CLI 2.13 does not read TAURI_SIGNING_PRIVATE_KEY_PATH).
export TAURI_SIGNING_PRIVATE_KEY="$WORK/e2e.key"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$KEY_PASSWORD"

config() {
  cat <<JSON
{"version":"$1","identifier":"$ID",
 "plugins":{"updater":{"pubkey":"$PUBKEY","endpoints":["http://127.0.0.1:$PORT/latest.json"],"dangerousInsecureTransportProtocol":true}}}
JSON
}

BUNDLE=src-tauri/target/release/bundle/macos
build() {
  step "build $1"
  if ! npx tauri build --bundles app --features update-selftest --config "$(config "$1")" >"$WORK/build-$1.log" 2>&1; then
    tail -30 "$WORK/build-$1.log"
    fail "tauri build $1"
  fi
  tail -3 "$WORK/build-$1.log"
  plist_version "$BUNDLE/VesselAssistant.app" | grep -qx "$1" || fail "the built bundle is not $1"
}
plist_version() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$1/Contents/Info.plist"; }

build 0.0.1
mkdir -p "$WORK/pristine"
cp -R "$BUNDLE/VesselAssistant.app" "$WORK/pristine/"

build 0.0.2
mkdir -p "$WORK/serve" "$WORK/bad"
cp "$BUNDLE/VesselAssistant.app.tar.gz" "$WORK/serve/VesselAssistant_0.0.2_darwin_aarch64.app.tar.gz"
cp "$BUNDLE/VesselAssistant.app.tar.gz.sig" "$WORK/serve/VesselAssistant_0.0.2_darwin_aarch64.app.tar.gz.sig"
node scripts/updater-manifest.mjs --dir "$WORK/serve" --version 0.0.2 --notes-file /dev/null \
  --base-url "http://127.0.0.1:$PORT" --pubkey "$PUBKEY" --only darwin-aarch64-app --out "$WORK/good.json"

# The same package announced with the signature of another file: the updater must refuse it.
echo tampered > "$WORK/bad/other.bin"
# `signer sign` reads TAURI_SIGNING_PRIVATE_KEY as key text and refuses it next to -f.
env -u TAURI_SIGNING_PRIVATE_KEY npx tauri signer sign -f "$WORK/e2e.key" -p "$KEY_PASSWORD" "$WORK/bad/other.bin" >/dev/null 2>&1
node -e '
  const [good, sig, out] = process.argv.slice(1);
  const fs = require("node:fs");
  const m = JSON.parse(fs.readFileSync(good, "utf8"));
  for (const p of Object.values(m.platforms)) p.signature = fs.readFileSync(sig, "utf8").trim();
  fs.writeFileSync(out, JSON.stringify(m, null, 2));
' "$WORK/good.json" "$WORK/bad/other.bin.sig" "$WORK/bad.json"

step "serve $WORK/serve on 127.0.0.1:$PORT"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$WORK/serve" >"$WORK/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 50); do curl -fsS "http://127.0.0.1:$PORT/" >/dev/null 2>&1 && break; sleep 0.2; done

# True when one JSON line of the report holds every key/value of $2 (key order free).
has() {
  node -e '
    const [file, want] = [process.argv[1], JSON.parse(process.argv[2])];
    const lines = require("node:fs").readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    process.exit(lines.some((l) => Object.entries(want).every(([k, v]) => l[k] === v)) ? 0 : 1);
  ' "$1" "$2"
}

# Runs the installed copy with the self-test and waits for a final line in its report.
run_selftest() {
  local app="$1" report="$2"
  : > "$report"
  VA_UPDATE_SELFTEST_REPORT="$report" "$app/Contents/MacOS/vessel-assistant" >"$report.stdout" 2>&1 &
  for _ in $(seq 1 240); do
    grep -qE '"phase":"(current|error)"' "$report" 2>/dev/null && break   # serde_json sorts keys: "phase" is not first
    sleep 0.5
  done
  sleep 1
  cat "$report"
}

step "1. a signature that does not verify is refused, the bundle stays 0.0.1"
cp "$WORK/bad.json" "$WORK/serve/latest.json"
mkdir -p "$WORK/install-bad"
cp -R "$WORK/pristine/VesselAssistant.app" "$WORK/install-bad/"
run_selftest "$WORK/install-bad/VesselAssistant.app" "$WORK/report-bad.jsonl"
has "$WORK/report-bad.jsonl" '{"phase":"installing","from":"0.0.1","to":"0.0.2"}' || fail "0.0.1 did not see 0.0.2"
has "$WORK/report-bad.jsonl" '{"phase":"error","version":"0.0.1","error":"The signature verification failed"}' || fail "a bad signature was not refused"
[ "$(plist_version "$WORK/install-bad/VesselAssistant.app")" = "0.0.1" ] || fail "the bundle changed after a refused update"
echo "ok: refused, still 0.0.1"

step "2. 0.0.1 installs 0.0.2, restarts into it, 0.0.2 finds nothing newer"
cp "$WORK/good.json" "$WORK/serve/latest.json"
mkdir -p "$WORK/install"
cp -R "$WORK/pristine/VesselAssistant.app" "$WORK/install/"
run_selftest "$WORK/install/VesselAssistant.app" "$WORK/report.jsonl"
has "$WORK/report.jsonl" '{"phase":"installing","from":"0.0.1","to":"0.0.2"}' || fail "0.0.1 did not install 0.0.2"
has "$WORK/report.jsonl" '{"phase":"restarting"}' || fail "no restart after the install"
has "$WORK/report.jsonl" '{"phase":"current","version":"0.0.2"}' || fail "the restarted app is not 0.0.2"
[ "$(plist_version "$WORK/install/VesselAssistant.app")" = "0.0.2" ] || fail "the bundle on disk is not 0.0.2"
grep -c 'GET /latest.json' "$WORK/server.log" | xargs -I{} echo "latest.json requests: {}"
grep -q 'GET /VesselAssistant_0.0.2_darwin_aarch64.app.tar.gz' "$WORK/server.log" || fail "the package was not downloaded"
echo "ok: updated 0.0.1 → 0.0.2"

printf '\nupdater-e2e: PASS\n'
