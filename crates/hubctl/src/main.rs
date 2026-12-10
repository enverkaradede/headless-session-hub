//! hubctl — bridges Claude Code hooks and `claude -p` scripts to the local Session Hub engine.
//!
//! Commands:
//!   hubctl hook <Event> [--from-run]     read a hook payload on stdin, forward it, print the decision
//!   hubctl run [--name N] [--label L]... [--env E] [--no-question-hint] -- <claude args>
//!   hubctl sessions [--status a,b] [--label L] [--env E] [--json]
//!   hubctl requests [<session>] [--json]       what each waiting session is asking
//!   hubctl answer <session> <request> allow|allow-session|deny [--message M]
//!   hubctl answer <session> <request> --answer <choice> [--answer <choice>]...
//!   hubctl reply <session> <text>              answer a plain-text question / continue a session
//!   hubctl status
//! Session and request ids may be given as unique prefixes.

use std::env;
use std::ffi::OsString;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::time::Duration;

mod inbox;
mod spool;

use serde::Deserialize;
use serde_json::{json, Value};

const APP_IDENTIFIER: &str = "dev.sessionhub.desktop";
const DISCOVERY_FILE: &str = "engine.json";
/// PermissionRequest hooks time out at 600 s; stop just after the engine's own 570 s budget.
const PERMISSION_TIMEOUT: Duration = Duration::from_secs(590);
const STATUS_TIMEOUT: Duration = Duration::from_secs(8);
const API_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_HOOK_INPUT_BYTES: u64 = 4 * 1024 * 1024;
/// Set by `hubctl run`; globally installed hooks then step aside for the run's own injected hooks.
const RUN_HOOKS_ENV: &str = "HUB_RUN_HOOKS";
const RUN_META_ENV: &str = "HUB_RUN_META";
/// Set by the engine on every Claude process it starts itself; those are driven through the SDK, not hooks.
const MANAGED_SESSION_ENV: &str = "HUB_MANAGED_SESSION";
/// Names the test environment of a run (dev, next…); scripts set it, `hubctl run --env` sets it for them.
const ENVIRONMENT_ENV: &str = "HUB_ENV";
const HOOK_EVENTS: [&str; 6] = ["SessionStart", "SessionEnd", "Stop", "Notification", "PermissionRequest", "UserPromptSubmit"];
/// `claude -p` cannot use AskUserQuestion, so runs are told how to ask in a way the hub recognises.
const QUESTION_HINT: &str = "This run is unattended and supervised through Session Hub. If you need a decision or information from the user, finish your reply with exactly one clear question on its own last line, ending with a question mark, and stop.";
const APPEND_PROMPT_FLAG: &str = "--append-system-prompt";
const PERMISSION_MODE_FLAG: &str = "--permission-mode";
/// Working modes of the app a run can be given; "default" is left out, since a run without the flag asks anyway.
const RUN_PERMISSION_MODES: [&str; 4] = ["auto", "acceptEdits", "plan", "dontAsk"];
const RESULT_REPORT_TIMEOUT: Duration = Duration::from_secs(5);
/// Upper bound on the stdout kept to find the final result line of a JSON run.
const MAX_CAPTURED_OUTPUT: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
struct Discovery {
    port: u16,
    token: String,
}

fn data_dir() -> Option<PathBuf> {
    if let Some(dir) = env::var_os("HUB_DATA_DIR") {
        return Some(PathBuf::from(dir));
    }
    dirs::data_dir().map(|dir| dir.join(APP_IDENTIFIER))
}

fn discover() -> Result<Discovery, String> {
    let dir = data_dir().ok_or("cannot determine the Session Hub data directory")?;
    let raw = std::fs::read(dir.join(DISCOVERY_FILE)).map_err(|_| "Session Hub is not running (no engine.json)".to_owned())?;
    serde_json::from_slice(&raw).map_err(|err| format!("engine.json is unreadable: {err}"))
}

fn agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .http_status_as_error(false)
        .build()
        .into()
}

/// Why a call to the local API failed.
enum SendError {
    /// No engine took the request (not running, restarting, being updated): it was certainly not processed.
    Unreachable(String),
    /// The request may have reached the engine.
    Failed(String),
}

impl SendError {
    fn message(self) -> String {
        match self {
            SendError::Unreachable(message) | SendError::Failed(message) => message,
        }
    }
}

/// Whether a transport error means the request never reached an engine. A timeout after connecting does not
/// count: the engine may have handled the event, and replaying it would record it twice.
fn is_unreachable(err: &ureq::Error) -> bool {
    match err {
        ureq::Error::ConnectionFailed | ureq::Error::HostNotFound => true,
        ureq::Error::Timeout(ureq::Timeout::Connect | ureq::Timeout::Resolve) => true,
        ureq::Error::Io(io_err) => matches!(io_err.kind(), io::ErrorKind::ConnectionRefused | io::ErrorKind::AddrNotAvailable),
        _ => false,
    }
}

fn send(method: &str, path: &str, body: Option<&Value>, timeout: Duration) -> Result<(u16, Value), SendError> {
    let discovery = discover().map_err(SendError::Unreachable)?;
    let url = format!("http://127.0.0.1:{}{}", discovery.port, path);
    let auth = format!("Bearer {}", discovery.token);
    let agent = agent(timeout);
    let response = match (method, body) {
        ("GET", _) => agent.get(&url).header("Authorization", &auth).call(),
        (_, Some(payload)) => agent.post(&url).header("Authorization", &auth).send_json(payload),
        (_, None) => agent.post(&url).header("Authorization", &auth).send_empty(),
    };
    let mut response = response.map_err(|err| {
        let message = format!("request failed: {err}");
        if is_unreachable(&err) { SendError::Unreachable(message) } else { SendError::Failed(message) }
    })?;
    let status = response.status().as_u16();
    let value = response.body_mut().read_json::<Value>().unwrap_or(Value::Null);
    Ok((status, value))
}

/// One call to the local API. Returns (status, body).
pub(crate) fn api(method: &str, path: &str, body: Option<&Value>, timeout: Duration) -> Result<(u16, Value), String> {
    send(method, path, body, timeout).map_err(SendError::message)
}

/// Posts a hook envelope. If no engine is there, keeps it for the engine to replay on its next start;
/// a PermissionRequest is never kept, since Claude Code needs its answer now (in -p mode it is denied).
fn deliver_hook(envelope: &Value, timeout: Duration) -> Result<(u16, Value), String> {
    match send("POST", "/v1/hooks", Some(envelope), timeout) {
        Ok(answer) => Ok(answer),
        Err(SendError::Unreachable(reason)) if envelope.get("event").and_then(Value::as_str) != Some("PermissionRequest") => {
            let spooled = data_dir()
                .ok_or_else(|| "cannot determine the Session Hub data directory".to_owned())
                .and_then(|dir| spool::write_event(&dir.join(spool::SPOOL_DIR), envelope, std::time::SystemTime::now(), spool::MAX_SPOOLED_EVENTS));
            match spooled {
                Ok(_) => Err(format!("{reason}; kept for Session Hub to pick up when it starts")),
                Err(spool_err) => Err(format!("{reason}; {spool_err}")),
            }
        }
        Err(err) => Err(err.message()),
    }
}

// ── hook ─────────────────────────────────────────────────────────────────────

/// Whether a globally installed hook should do nothing for this process: the hub started it itself (it already
/// drives it through the SDK), or `hubctl run` injected its own hooks for it.
fn hook_steps_aside(managed_by_hub: bool, run_injected_hooks: bool, from_run: bool) -> bool {
    managed_by_hub || (run_injected_hooks && !from_run)
}

/// Forwards one hook event. Every failure path prints nothing and exits 0, so Claude Code falls
/// back to its own behaviour (a permission request in -p mode is then denied, never allowed).
fn hook(event: &str, from_run: bool) -> ExitCode {
    if !HOOK_EVENTS.contains(&event) {
        eprintln!("hubctl: unknown hook event {event}");
        return ExitCode::SUCCESS;
    }
    if hook_steps_aside(env::var_os(MANAGED_SESSION_ENV).is_some(), env::var_os(RUN_HOOKS_ENV).is_some(), from_run) {
        return ExitCode::SUCCESS;
    }
    let mut raw = Vec::new();
    if io::stdin().take(MAX_HOOK_INPUT_BYTES).read_to_end(&mut raw).is_err() {
        return ExitCode::SUCCESS;
    }
    let Ok(payload) = serde_json::from_slice::<Value>(&raw) else { return ExitCode::SUCCESS };
    let run_meta = env::var(RUN_META_ENV).ok().and_then(|meta| serde_json::from_str::<Value>(&meta).ok());
    let envelope = json!({
        "event": event,
        "entrypoint": env::var("CLAUDE_CODE_ENTRYPOINT").ok(),
        "hubRun": run_meta,
        "hubEnv": env::var(ENVIRONMENT_ENV).ok(),
        "payload": payload,
    });
    let timeout = if event == "PermissionRequest" { PERMISSION_TIMEOUT } else { STATUS_TIMEOUT };
    match deliver_hook(&envelope, timeout) {
        Ok((200, decision)) if decision.as_object().is_some_and(|object| !object.is_empty()) => {
            let mut stdout = io::stdout().lock();
            let _ = writeln!(stdout, "{decision}");
        }
        Ok((200, _)) => {}
        Ok((status, body)) => eprintln!("hubctl: engine answered {status}: {body}"),
        Err(err) => eprintln!("hubctl: {err}"),
    }
    ExitCode::SUCCESS
}

// ── run ──────────────────────────────────────────────────────────────────────

fn is_executable_file(path: &Path) -> bool {
    path.is_file()
}

/// The real claude executable. `.cmd`/`.ps1` shims are skipped: they need a shell and mangle non-ASCII args.
fn find_claude() -> Option<PathBuf> {
    if let Some(explicit) = env::var_os("HUB_CLAUDE_PATH") {
        return Some(PathBuf::from(explicit));
    }
    let exe = if cfg!(windows) { "claude.exe" } else { "claude" };
    let mut candidates = Vec::new();
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local").join("bin").join(exe));
    }
    if let Some(path) = env::var_os("PATH") {
        candidates.extend(env::split_paths(&path).map(|dir| dir.join(exe)));
    }
    candidates.into_iter().find(|candidate| is_executable_file(candidate))
}

fn self_command(event: &str) -> Result<String, String> {
    let exe = env::current_exe().map_err(|err| format!("cannot locate hubctl: {err}"))?;
    let path = exe.to_string_lossy().replace('\\', "/");
    Ok(format!("\"{path}\" hook {event} --from-run"))
}

fn injected_settings() -> Result<String, String> {
    let mut hooks = serde_json::Map::new();
    for event in HOOK_EVENTS {
        let timeout = if event == "PermissionRequest" { 600 } else { 10 };
        let mut entry = json!({ "hooks": [{ "type": "command", "command": self_command(event)?, "timeout": timeout }] });
        if event == "PermissionRequest" {
            entry["matcher"] = json!("*");
        }
        hooks.insert(event.to_owned(), json!([entry]));
    }
    Ok(json!({ "hooks": hooks }).to_string())
}

struct RunArgs {
    name: Option<String>,
    labels: Vec<String>,
    environment: Option<String>,
    question_hint: bool,
    claude_args: Vec<OsString>,
}

fn parse_run_args(args: Vec<OsString>) -> Result<RunArgs, String> {
    let mut name = None;
    let mut labels = Vec::new();
    let mut environment = None;
    let mut question_hint = true;
    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        match arg.to_str() {
            Some("--") => return Ok(RunArgs { name, labels, environment, question_hint, claude_args: iter.collect() }),
            Some("--no-question-hint") => question_hint = false,
            Some("--name") => name = Some(iter.next().ok_or("--name needs a value")?.to_string_lossy().into_owned()),
            Some("--label") => labels.push(iter.next().ok_or("--label needs a value")?.to_string_lossy().into_owned()),
            Some("--env") => environment = Some(iter.next().ok_or("--env needs a value")?.to_string_lossy().into_owned()),
            _ => return Err(format!("unexpected argument before --: {}", arg.to_string_lossy())),
        }
    }
    Err("usage: hubctl run [--name N] [--label L]... [--env E] [--no-question-hint] -- <claude args>".to_owned())
}

/// Adds the question hint, merging with an --append-system-prompt the caller already passed.
fn with_question_hint(mut args: Vec<OsString>) -> Vec<OsString> {
    if let Some(index) = args.iter().position(|arg| arg == APPEND_PROMPT_FLAG)
        && let Some(existing) = args.get(index + 1)
    {
        let merged = format!("{}\n\n{QUESTION_HINT}", existing.to_string_lossy());
        args[index + 1] = OsString::from(merged);
        return args;
    }
    let prefix = format!("{APPEND_PROMPT_FLAG}=");
    if let Some(index) = args.iter().position(|arg| arg.to_string_lossy().starts_with(&prefix)) {
        let merged = format!("{}\n\n{QUESTION_HINT}", args[index].to_string_lossy());
        args[index] = OsString::from(merged);
        return args;
    }
    args.push(OsString::from(APPEND_PROMPT_FLAG));
    args.push(OsString::from(QUESTION_HINT));
    args
}

/// True when the run prints machine-readable JSON whose final result carries cost and usage.
fn json_output(args: &[OsString]) -> bool {
    args.windows(2).any(|pair| pair[0] == "--output-format" && (pair[1] == "json" || pair[1] == "stream-json"))
        || args.iter().any(|arg| arg == "--output-format=json" || arg == "--output-format=stream-json")
}

/// The CLI's final `{"type":"result",...}` object from captured stdout (json or stream-json).
fn final_result(output: &[u8]) -> Option<Value> {
    let text = String::from_utf8_lossy(output);
    if let Ok(value) = serde_json::from_str::<Value>(text.trim())
        && value.get("type").and_then(Value::as_str) == Some("result")
    {
        return Some(value);
    }
    text.lines()
        .rev()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .find(|value| value.get("type").and_then(Value::as_str) == Some("result"))
}

/// Sends cost and usage of a finished JSON run to the hub; best effort.
fn report_result(result: &Value, meta: &str, environment: Option<&str>) {
    let Some(session_id) = result.get("session_id").and_then(Value::as_str) else { return };
    let envelope = json!({
        "event": "RunResult",
        "entrypoint": "sdk-cli",
        "hubRun": serde_json::from_str::<Value>(meta).ok(),
        "hubEnv": environment,
        "payload": {
            "session_id": session_id,
            "hook_event_name": "RunResult",
            "total_cost_usd": result.get("total_cost_usd").cloned().unwrap_or(Value::Null),
            "modelUsage": result.get("modelUsage").cloned().unwrap_or(Value::Null),
        },
    });
    if let Err(err) = deliver_hook(&envelope, RESULT_REPORT_TIMEOUT) {
        eprintln!("hubctl: could not report the run result: {err}");
    }
}

/// The variables of an environment as the hub answers `/v1/environments/resolve`: `Ok(None)` when the project
/// defines no environment of that name (the run is only labelled with it).
fn environment_variables(answer: &Value) -> Result<Option<Vec<(String, String)>>, String> {
    if answer.get("defined").and_then(Value::as_bool) != Some(true) {
        return Ok(None);
    }
    let variables = answer.get("variables").and_then(Value::as_object).ok_or("the hub's answer has no variables")?;
    variables
        .iter()
        .map(|(name, value)| value.as_str().map(|text| (name.clone(), text.to_owned())).ok_or_else(|| format!("variable {name} is not text")))
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

/// Asks the hub for the variables of `environment` in the project holding the current directory.
fn load_environment(environment: &str) -> Result<Option<Vec<(String, String)>>, String> {
    let cwd = env::current_dir().map_err(|err| format!("cannot read the current directory: {err}"))?;
    let body = json!({ "cwd": cwd.to_string_lossy(), "environment": environment });
    match api("POST", "/v1/environments/resolve", Some(&body), API_TIMEOUT)? {
        (200, answer) => environment_variables(&answer),
        (404, _) => Err("this Session Hub is too old to hand out environment variables (update it)".to_owned()),
        (status, answer) => Err(format!("the hub answered {status}: {answer}")),
    }
}

/// Whether the claude args already choose how permissions are handled; then the app's default stays out.
fn sets_permission_mode(args: &[OsString]) -> bool {
    args.iter().any(|arg| {
        let arg = arg.to_string_lossy();
        arg == PERMISSION_MODE_FLAG || arg.starts_with(&format!("{PERMISSION_MODE_FLAG}=")) || arg == "--dangerously-skip-permissions"
    })
}

/// Whether Claude Code settings choose a default working mode of their own. "default" (or "manual") is the same
/// as choosing none: claude then asks for every permission, which is what the app's mode is there to avoid.
fn declares_default_mode(settings: &Value) -> bool {
    settings
        .get("permissions")
        .and_then(|permissions| permissions.get("defaultMode"))
        .and_then(Value::as_str)
        .is_some_and(|mode| mode != "default" && mode != "manual")
}

fn settings_file_declares_mode(path: &Path) -> bool {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .is_some_and(|settings| declares_default_mode(&settings))
}

/// The settings files that can choose a run's mode: the project's, from `cwd` up to its repository root, and
/// the user's. Walking past the project root can only find more reasons to leave the mode alone.
fn mode_settings_files(cwd: &Path, user_config_dir: Option<PathBuf>) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for dir in cwd.ancestors() {
        files.push(dir.join(".claude").join("settings.json"));
        files.push(dir.join(".claude").join("settings.local.json"));
        if dir.join(".git").exists() {
            break;
        }
    }
    if let Some(config_dir) = user_config_dir {
        files.push(config_dir.join("settings.json"));
    }
    files
}

/// A `--settings` the caller passes: inline JSON or a file.
fn settings_arg_declares_mode(args: &[OsString]) -> bool {
    args.windows(2).filter(|pair| pair[0] == "--settings").any(|pair| {
        let value = pair[1].to_string_lossy();
        if value.trim_start().starts_with('{') {
            serde_json::from_str::<Value>(&value).is_ok_and(|settings| declares_default_mode(&settings))
        } else {
            settings_file_declares_mode(Path::new(value.as_ref()))
        }
    })
}

/// Whether the run's own configuration already picks its working mode, so the app's default stays out.
fn configuration_sets_mode(args: &[OsString]) -> bool {
    if settings_arg_declares_mode(args) {
        return true;
    }
    let Ok(cwd) = env::current_dir() else { return false };
    let user_config_dir = env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).or_else(|| dirs::home_dir().map(|home| home.join(".claude")));
    mode_settings_files(&cwd, user_config_dir).iter().any(|file| settings_file_declares_mode(file))
}

/// The `--permission-mode` value for the app's default working mode, as `/v1/runs/defaults` answers it. None for
/// "default" (claude's own) and for anything this hubctl does not know, so an unknown mode never breaks a run.
fn run_permission_mode(answer: &Value) -> Option<&str> {
    let mode = answer.get("permissionMode").and_then(Value::as_str)?;
    RUN_PERMISSION_MODES.contains(&mode).then_some(mode)
}

/// The working mode chosen in the app, for a run that sets none. Without it a skill's claude -p run starts in
/// claude's own mode and asks for every permission, though the app is set to decide automatically.
fn default_permission_mode() -> Option<String> {
    match api("GET", "/v1/runs/defaults", None, STATUS_TIMEOUT) {
        Ok((200, answer)) => run_permission_mode(&answer).map(str::to_owned),
        // An engine from before 0.6 has no defaults to give: the run keeps claude's own mode, as it always did.
        Ok((404, _)) => None,
        Ok((status, answer)) => {
            eprintln!("hubctl: could not read the app's working mode ({status}: {answer}); claude uses its own");
            None
        }
        Err(err) => {
            eprintln!("hubctl: could not read the app's working mode ({err}); claude uses its own");
            None
        }
    }
}

/// What a run does when its environment's variables cannot be loaded. `--env` promises them, so the run stops
/// rather than test against whatever the shell points at; an inherited HUB_ENV only labels the run.
fn must_load_environment(from_flag: bool) -> bool {
    from_flag
}

fn run(args: Vec<OsString>) -> ExitCode {
    let parsed = match parse_run_args(args) {
        Ok(parsed) => parsed,
        Err(err) => {
            eprintln!("hubctl: {err}");
            return ExitCode::from(2);
        }
    };
    let Some(claude) = find_claude() else {
        eprintln!("hubctl: claude executable not found (set HUB_CLAUDE_PATH)");
        return ExitCode::from(127);
    };
    let settings = match injected_settings() {
        Ok(settings) => settings,
        Err(err) => {
            eprintln!("hubctl: {err}");
            return ExitCode::from(1);
        }
    };
    let meta = json!({ "name": parsed.name, "labels": parsed.labels }).to_string();
    let claude_args = if parsed.question_hint { with_question_hint(parsed.claude_args) } else { parsed.claude_args };
    let capture = json_output(&claude_args);
    let mut command = Command::new(&claude);
    command.arg("--settings").arg(settings);
    // Before the caller's args: anything after a `--` among them would be read as the prompt.
    // A mode chosen on the command line or in settings files stays; only a run that chooses none gets the app's.
    if !sets_permission_mode(&claude_args)
        && !configuration_sets_mode(&claude_args)
        && let Some(mode) = default_permission_mode()
    {
        command.arg(PERMISSION_MODE_FLAG).arg(mode);
    }
    command.args(&claude_args).env(RUN_HOOKS_ENV, "1").env(RUN_META_ENV, &meta);
    // --env wins over an inherited HUB_ENV; the tests the session runs see the same value. The environment's
    // variables win over the shell's: `--env next` must not test against a BASE_URL left over from dev.
    let environment = parsed.environment.clone().or_else(|| env::var(ENVIRONMENT_ENV).ok());
    if let Some(name) = &environment {
        match load_environment(name) {
            Ok(Some(variables)) => {
                let names: Vec<&str> = variables.iter().map(|(variable, _)| variable.as_str()).collect();
                if !names.is_empty() {
                    eprintln!("hubctl: {name}: {}", names.join(", "));
                }
                command.envs(variables);
            }
            Ok(None) => eprintln!("hubctl: this project has no environment {name} in Session Hub; the run is only labelled {name}"),
            Err(err) if must_load_environment(parsed.environment.is_some()) => {
                eprintln!("hubctl: cannot load the variables of {name}: {err}");
                return ExitCode::from(1);
            }
            Err(err) => eprintln!("hubctl: running without the variables of {name}: {err}"),
        }
        command.env(ENVIRONMENT_ENV, name);
    }
    if capture {
        command.stdout(Stdio::piped());
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(err) => {
            eprintln!("hubctl: failed to start claude: {err}");
            return ExitCode::from(1);
        }
    };
    let mut captured = Vec::new();
    if let Some(stdout) = child.stdout.take() {
        // Pass every byte through unchanged while keeping the tail to read the final result.
        let mut reader = BufReader::new(stdout);
        let mut out = io::stdout().lock();
        let mut line = Vec::new();
        while reader.read_until(b'\n', &mut line).unwrap_or(0) > 0 {
            let _ = out.write_all(&line);
            let _ = out.flush();
            captured.extend_from_slice(&line);
            if captured.len() > MAX_CAPTURED_OUTPUT {
                let excess = captured.len() - MAX_CAPTURED_OUTPUT;
                captured.drain(..excess);
            }
            line.clear();
        }
    }
    let status = match child.wait() {
        Ok(status) => status,
        Err(err) => {
            eprintln!("hubctl: waiting for claude failed: {err}");
            return ExitCode::from(1);
        }
    };
    if let Some(result) = final_result(&captured) {
        report_result(&result, &meta, environment.as_deref());
    }
    ExitCode::from(status.code().and_then(|code| u8::try_from(code).ok()).unwrap_or(1))
}

// ── sessions / status ────────────────────────────────────────────────────────

fn print_api(method: &str, path: &str) -> ExitCode {
    match api(method, path, None, API_TIMEOUT) {
        Ok((200, body)) => {
            println!("{}", serde_json::to_string_pretty(&body).unwrap_or_default());
            ExitCode::SUCCESS
        }
        Ok((status, body)) => {
            eprintln!("hubctl: {status}: {body}");
            ExitCode::from(1)
        }
        Err(err) => {
            eprintln!("hubctl: {err}");
            ExitCode::from(1)
        }
    }
}

const SESSIONS_USAGE: &str = "usage: hubctl sessions [--status a,b] [--label L] [--env E] [--json]";

/// Query parameter of a `hubctl sessions` filter flag (--env filters by environment).
fn sessions_query_key(flag: &str) -> &str {
    if flag == "--env" { "environment" } else { &flag[2..] }
}

fn sessions(args: &[String]) -> ExitCode {
    let mut query = Vec::new();
    let mut as_json = false;
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match (arg.as_str(), arg.as_str() == "--json") {
            (_, true) => as_json = true,
            ("--status", _) | ("--label", _) | ("--env", _) => match iter.next() {
                Some(value) => query.push(format!("{}={}", sessions_query_key(arg), encode(value))),
                None => {
                    eprintln!("{SESSIONS_USAGE}");
                    return ExitCode::from(2);
                }
            },
            _ => {
                eprintln!("{SESSIONS_USAGE}");
                return ExitCode::from(2);
            }
        }
    }
    let suffix = if query.is_empty() { String::new() } else { format!("?{}", query.join("&")) };
    inbox::sessions(&suffix, as_json)
}

/// Minimal percent-encoding for query values.
fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b',' => (byte as char).to_string(),
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

fn strings(args: &[OsString]) -> Vec<String> {
    args.iter().map(|arg| arg.to_string_lossy().into_owned()).collect()
}

fn usage() -> ExitCode {
    eprintln!(
        "usage:\n  hubctl run [--name N] [--label L]... [--env E] [--no-question-hint] -- <claude args>\n  hubctl sessions [--status a,b] [--label L] [--env E] [--json]\n  hubctl requests [<session>] [--json]\n  hubctl answer <session> <request> allow|allow-session|deny [--message M]\n  hubctl answer <session> <request> --answer <choice>...\n  hubctl reply <session> <text>\n  hubctl status\n  hubctl hook <Event>"
    );
    ExitCode::from(2)
}

fn main() -> ExitCode {
    let mut args: Vec<OsString> = env::args_os().skip(1).collect();
    if args.is_empty() {
        return usage();
    }
    let command = args.remove(0);
    match command.to_str() {
        Some("hook") => {
            let event = args.first().map(|arg| arg.to_string_lossy().into_owned()).unwrap_or_default();
            let from_run = args.iter().any(|arg| arg == "--from-run");
            hook(&event, from_run)
        }
        Some("run") => run(args),
        Some("sessions") => sessions(&strings(&args)),
        Some("requests") => {
            let args = strings(&args);
            let as_json = args.iter().any(|arg| arg == "--json");
            let session = args.iter().find(|arg| !arg.starts_with("--")).map(String::as_str);
            inbox::requests(session, as_json)
        }
        Some("answer") => inbox::answer(&strings(&args)),
        Some("reply") => inbox::reply(&strings(&args)),
        Some("status") => print_api("GET", "/v1/info"),
        _ => usage(),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn treats_a_refused_or_failed_connection_as_no_engine() {
        assert!(super::is_unreachable(&ureq::Error::Io(std::io::Error::from(std::io::ErrorKind::ConnectionRefused))));
        assert!(super::is_unreachable(&ureq::Error::ConnectionFailed));
        assert!(super::is_unreachable(&ureq::Error::Timeout(ureq::Timeout::Connect)));
    }

    #[test]
    fn does_not_treat_a_timeout_after_connecting_as_no_engine() {
        // The engine may already have recorded the event; replaying it later would record it twice.
        assert!(!super::is_unreachable(&ureq::Error::Timeout(ureq::Timeout::Global)));
        assert!(!super::is_unreachable(&ureq::Error::Io(std::io::Error::from(std::io::ErrorKind::ConnectionReset))));
    }


    #[test]
    fn global_hooks_ignore_processes_the_hub_started_and_defer_to_run_hooks() {
        assert!(hook_steps_aside(true, false, false), "hub-managed process");
        assert!(hook_steps_aside(true, true, true), "hub-managed wins even inside hubctl run");
        assert!(hook_steps_aside(false, true, false), "global copy steps aside for hubctl run's own hooks");
        assert!(!hook_steps_aside(false, true, true), "hubctl run's own hooks forward");
        assert!(!hook_steps_aside(false, false, false), "plain claude -p forwards");
    }
    use super::*;

    #[test]
    fn parses_run_args_up_to_the_separator() {
        let args = ["--name", "nightly", "--label", "ci", "--", "-p", "çalıştır", "--resume"].map(OsString::from).to_vec();
        let parsed = parse_run_args(args).expect("valid args");
        assert_eq!(parsed.name.as_deref(), Some("nightly"));
        assert_eq!(parsed.labels, vec!["ci"]);
        assert_eq!(parsed.environment, None);
        assert_eq!(parsed.claude_args, ["-p", "çalıştır", "--resume"].map(OsString::from).to_vec());
    }

    #[test]
    fn parses_the_environment_of_a_run() {
        let args = ["--env", "next", "--label", "smoke", "--", "-p", "test"].map(OsString::from).to_vec();
        let parsed = parse_run_args(args).expect("valid args");
        assert_eq!(parsed.environment.as_deref(), Some("next"));
        assert_eq!(parsed.labels, vec!["smoke"]);
        assert!(parse_run_args(vec![OsString::from("--env")]).is_err());
    }

    #[test]
    fn maps_the_env_filter_to_the_environment_query() {
        assert_eq!(sessions_query_key("--env"), "environment");
        assert_eq!(sessions_query_key("--label"), "label");
    }

    #[test]
    fn rejects_run_without_separator() {
        assert!(parse_run_args(vec![OsString::from("-p")]).is_err());
    }

    #[test]
    fn reads_the_variables_of_a_defined_environment_and_none_of_an_unknown_one() {
        let defined = json!({ "name": "next", "defined": true, "variables": { "BASE_URL": "https://next.example.test", "QA_PASSWORD": "pw" } });
        let mut variables = environment_variables(&defined).expect("valid").expect("defined");
        variables.sort();
        assert_eq!(variables, vec![("BASE_URL".to_owned(), "https://next.example.test".to_owned()), ("QA_PASSWORD".to_owned(), "pw".to_owned())]);
        assert_eq!(environment_variables(&json!({ "name": "staging", "defined": false, "variables": {} })), Ok(None));
        assert!(environment_variables(&json!({ "defined": true, "variables": { "N": 1 } })).is_err());
    }

    #[test]
    fn stops_an_env_flag_run_without_its_variables_but_not_one_that_only_inherited_hub_env() {
        assert!(must_load_environment(true));
        assert!(!must_load_environment(false));
    }

    #[test]
    fn injected_settings_contain_every_hook_with_from_run() {
        let settings: Value = serde_json::from_str(&injected_settings().expect("settings")).expect("json");
        for event in HOOK_EVENTS {
            let command = settings["hooks"][event][0]["hooks"][0]["command"].as_str().expect("command");
            assert!(command.ends_with(&format!("hook {event} --from-run")), "{command}");
        }
        assert_eq!(settings["hooks"]["PermissionRequest"][0]["matcher"], "*");
    }

    #[test]
    fn adds_the_question_hint_or_merges_it_into_an_existing_append_prompt() {
        let plain = with_question_hint(["-p", "x"].map(OsString::from).to_vec());
        assert_eq!(plain[2], OsString::from(APPEND_PROMPT_FLAG));
        assert_eq!(plain[3], OsString::from(QUESTION_HINT));
        let merged = with_question_hint(["-p", "x", "--append-system-prompt", "Be brief."].map(OsString::from).to_vec());
        assert_eq!(merged.len(), 4);
        assert!(merged[3].to_string_lossy().starts_with("Be brief.\n\n"));
        assert!(merged[3].to_string_lossy().ends_with(QUESTION_HINT));
    }

    #[test]
    fn finds_the_final_result_in_json_and_stream_json_output() {
        let json = br#"{"type":"result","session_id":"s","total_cost_usd":0.5}"#;
        assert_eq!(final_result(json).and_then(|v| v["total_cost_usd"].as_f64()), Some(0.5));
        let stream = b"{\"type\":\"system\"}\n{\"type\":\"result\",\"session_id\":\"s\",\"total_cost_usd\":0.25}\n";
        assert_eq!(final_result(stream).and_then(|v| v["total_cost_usd"].as_f64()), Some(0.25));
        assert!(final_result(b"plain text answer").is_none());
        assert!(json_output(&["-p", "x", "--output-format", "stream-json"].map(OsString::from)));
        assert!(!json_output(&["-p", "x"].map(OsString::from)));
    }

    #[test]
    fn leaves_the_working_mode_to_a_run_that_chooses_one() {
        let args = |list: &[&str]| list.iter().map(OsString::from).collect::<Vec<_>>();
        assert!(sets_permission_mode(&args(&["-p", "test", "--permission-mode", "plan"])));
        assert!(sets_permission_mode(&args(&["--permission-mode=acceptEdits", "-p", "test"])));
        assert!(sets_permission_mode(&args(&["--dangerously-skip-permissions", "-p", "test"])));
        assert!(!sets_permission_mode(&args(&["-p", "test"])));
        // A prompt that merely mentions the flag is not the flag.
        assert!(!sets_permission_mode(&args(&["-p", "explain --permission-mode"])));
        assert!(!sets_permission_mode(&args(&["--allow-dangerously-skip-permissions", "-p", "test"])));
    }

    #[test]
    fn respects_a_working_mode_chosen_in_settings_but_not_an_explicit_default() {
        assert!(declares_default_mode(&json!({ "permissions": { "defaultMode": "bypassPermissions" } })));
        assert!(declares_default_mode(&json!({ "permissions": { "defaultMode": "acceptEdits" } })));
        assert!(!declares_default_mode(&json!({ "permissions": { "defaultMode": "default" } })));
        assert!(!declares_default_mode(&json!({ "permissions": { "defaultMode": "manual" } })));
        assert!(!declares_default_mode(&json!({ "permissions": { "allow": ["Bash"] } })));
        let args = |list: &[&str]| list.iter().map(OsString::from).collect::<Vec<_>>();
        assert!(settings_arg_declares_mode(&args(&["--settings", r#"{"permissions":{"defaultMode":"plan"}}"#, "-p", "x"])));
        assert!(!settings_arg_declares_mode(&args(&["--settings", r#"{"hooks":{}}"#, "-p", "x"])));
    }

    #[test]
    fn finds_project_settings_up_to_the_repository_root_and_the_users() {
        let root = env::temp_dir().join(format!("hubctl-mode-{}", std::process::id()));
        let repo = root.join("repo");
        let nested = repo.join("e2e").join("checkout");
        std::fs::create_dir_all(nested.join(".claude")).expect("nested dir");
        std::fs::create_dir_all(repo.join(".git")).expect("repo marker");
        std::fs::create_dir_all(repo.join(".claude")).expect("project settings dir");
        std::fs::create_dir_all(root.join(".claude")).expect("outside dir");
        let files = mode_settings_files(&nested, Some(root.join("user")));
        assert!(files.contains(&repo.join(".claude").join("settings.local.json")));
        assert!(files.contains(&root.join("user").join("settings.json")));
        assert!(!files.contains(&root.join(".claude").join("settings.json")), "stops at the repository root");
        std::fs::write(repo.join(".claude").join("settings.json"), r#"{"permissions":{"defaultMode":"acceptEdits"}}"#).expect("write settings");
        assert!(files.iter().any(|file| settings_file_declares_mode(file)));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn passes_only_working_modes_claude_takes_as_a_flag() {
        assert_eq!(run_permission_mode(&json!({ "permissionMode": "auto" })), Some("auto"));
        assert_eq!(run_permission_mode(&json!({ "permissionMode": "acceptEdits" })), Some("acceptEdits"));
        assert_eq!(run_permission_mode(&json!({ "permissionMode": "default" })), None, "claude's own mode needs no flag");
        assert_eq!(run_permission_mode(&json!({ "permissionMode": "someFutureMode" })), None);
        assert_eq!(run_permission_mode(&json!({})), None);
    }

    #[test]
    fn percent_encodes_query_values() {
        assert_eq!(encode("waiting_input,done"), "waiting_input,done");
        assert_eq!(encode("ay şe"), "ay%20%C5%9Fe");
    }
}
