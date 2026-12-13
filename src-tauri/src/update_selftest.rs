//! Update self-test for `scripts/updater-e2e.sh` (PROJ-0021/09, S-25). Compiled only with the
//! `update-selftest` feature, which no release build enables.
//!
//! With `VA_UPDATE_SELFTEST_REPORT=<file>` set, the app checks the configured endpoint at start
//! through the same `tauri-plugin-updater` the About screen uses, installs what it finds and
//! restarts into it; each step appends one JSON line to the report. Without an update it reports
//! its own version and exits. The script reads the report and the replaced bundle.

use std::io::Write;

use tauri::{AppHandle, Runtime};
use tauri_plugin_updater::UpdaterExt;

fn report(path: &str, line: serde_json::Value) {
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "{line}");
    }
}

async fn run<R: Runtime>(app: AppHandle<R>, path: String) {
    let current = app.package_info().version.to_string();
    let checked = match app.updater() {
        Ok(updater) => updater.check().await,
        Err(e) => Err(e),
    };
    match checked {
        Ok(Some(update)) => {
            report(&path, serde_json::json!({ "phase": "installing", "from": current, "to": update.version }));
            match update.download_and_install(|_, _| {}, || {}).await {
                Ok(()) => {
                    report(&path, serde_json::json!({ "phase": "restarting" }));
                    app.restart();
                }
                Err(e) => {
                    report(&path, serde_json::json!({ "phase": "error", "version": current, "error": e.to_string() }));
                    app.exit(1);
                }
            }
        }
        Ok(None) => {
            report(&path, serde_json::json!({ "phase": "current", "version": current }));
            app.exit(0);
        }
        Err(e) => {
            report(&path, serde_json::json!({ "phase": "error", "version": current, "error": e.to_string() }));
            app.exit(1);
        }
    }
}

pub fn setup<R: Runtime>(app: &mut tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    if let Ok(path) = std::env::var("VA_UPDATE_SELFTEST_REPORT") {
        let handle = app.handle().clone();
        tauri::async_runtime::spawn(run(handle, path));
    }
    Ok(())
}
