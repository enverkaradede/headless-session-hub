//! Hook events that found no engine (the app closed, restarting or being updated) are kept on disk and
//! replayed by the engine when it next starts, so a `claude -p` run in that window still shows up in the hub.
//!
//! One file per event, `<unix nanos, 24 digits>-<pid>.json`: names sort in the order the events happened.
//! A file is written under a `.tmp` name and renamed, so the engine never reads half an event.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};

/// Directory under the Session Hub data directory; the engine drains the same path.
pub(crate) const SPOOL_DIR: &str = "hook-spool";
/// A long night of runs with the app closed fits. Past it new events are dropped rather than old ones, so a
/// session never loses its start to its later events.
pub(crate) const MAX_SPOOLED_EVENTS: usize = 5000;
/// Format of a spooled file; the engine skips versions it does not know.
const SPOOL_FORMAT: u64 = 1;
const SPOOLED_EXTENSION: &str = "json";

fn spool_file_name(nanos: u128, pid: u32) -> String {
    format!("{nanos:024}-{pid}.{SPOOLED_EXTENSION}")
}

fn spooled_count(dir: &Path) -> usize {
    fs::read_dir(dir)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .filter(|entry| entry.path().extension().is_some_and(|ext| ext == SPOOLED_EXTENSION))
                .count()
        })
        .unwrap_or(0)
}

/// Writes one hook envelope for later replay, stamped with the time it happened. Fails when the spool already
/// holds `max_events` events or the directory is not writable.
pub(crate) fn write_event(dir: &Path, envelope: &Value, now: SystemTime, max_events: usize) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|err| format!("cannot create the hook spool: {err}"))?;
    if spooled_count(dir) >= max_events {
        return Err(format!("the hook spool is full ({max_events} events); this event is dropped"));
    }
    let nanos = now.duration_since(UNIX_EPOCH).map_err(|_| "the system clock is before 1970".to_owned())?.as_nanos();
    let occurred_at_ms = u64::try_from(nanos / 1_000_000).map_err(|_| "the system clock is out of range".to_owned())?;
    let entry = json!({ "version": SPOOL_FORMAT, "occurredAt": occurred_at_ms, "envelope": envelope });
    let name = spool_file_name(nanos, std::process::id());
    let partial = dir.join(format!("{name}.tmp"));
    let target = dir.join(&name);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        // Prompts and answers are in there: readable by the owner only, like the engine's database.
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&partial).map_err(|err| format!("cannot write the hook spool: {err}"))?;
    let written = file.write_all(entry.to_string().as_bytes()).and_then(|()| file.sync_all());
    drop(file);
    if let Err(err) = written.and_then(|()| fs::rename(&partial, &target)) {
        let _ = fs::remove_file(&partial);
        return Err(format!("cannot write the hook spool: {err}"));
    }
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn scratch_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("hubctl-spool-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn stores_the_envelope_with_the_time_it_happened() {
        let dir = scratch_dir("stamp");
        let at = UNIX_EPOCH + Duration::from_millis(1_765_000_000_123);
        let envelope = json!({ "event": "SessionStart", "payload": { "session_id": "s1" } });
        let path = write_event(&dir, &envelope, at, MAX_SPOOLED_EVENTS).expect("spooled");
        let stored: Value = serde_json::from_slice(&fs::read(&path).expect("readable")).expect("json");
        assert_eq!(stored["version"], json!(1));
        assert_eq!(stored["occurredAt"], json!(1_765_000_000_123_u64));
        assert_eq!(stored["envelope"], envelope);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn file_names_sort_in_the_order_events_happened() {
        let dir = scratch_dir("order");
        let earlier = write_event(&dir, &json!({ "n": 1 }), UNIX_EPOCH + Duration::from_nanos(999), MAX_SPOOLED_EVENTS).expect("spooled");
        let later = write_event(&dir, &json!({ "n": 2 }), UNIX_EPOCH + Duration::from_nanos(1_000), MAX_SPOOLED_EVENTS).expect("spooled");
        assert!(earlier.file_name() < later.file_name(), "{earlier:?} should sort before {later:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn drops_new_events_once_the_spool_is_full_and_leaves_no_partial_files() {
        let dir = scratch_dir("full");
        let start = UNIX_EPOCH + Duration::from_secs(1_765_000_000);
        write_event(&dir, &json!({ "n": 1 }), start, 2).expect("first fits");
        write_event(&dir, &json!({ "n": 2 }), start + Duration::from_millis(1), 2).expect("second fits");
        assert!(write_event(&dir, &json!({ "n": 3 }), start + Duration::from_millis(2), 2).is_err());
        let names: Vec<String> = fs::read_dir(&dir).expect("dir").filter_map(Result::ok).map(|entry| entry.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names.len(), 2);
        assert!(names.iter().all(|name| name.ends_with(".json")), "{names:?}");
        let _ = fs::remove_dir_all(&dir);
    }
}
