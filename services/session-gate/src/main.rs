//! PAM session gate for SafeguardOS child accounts.
//!
//! LightDM and TTY PAM stacks run this binary with pam_exec. Parent, setup and
//! system accounts are not listed in /etc/safeguard/child-users and pass through
//! immediately. A listed child must obtain an explicit allow decision from the
//! policy service; if that service is unavailable the gate denies (fail closed).

use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::time::Duration;

use serde_json::{json, Value};

fn main() {
    match run() {
        Ok(()) => {}
        Err(message) => {
            eprintln!("safeguard session gate: {message}");
            std::process::exit(1);
        }
    }
}

fn run() -> Result<(), String> {
    let username = std::env::var("PAM_USER")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_default();
    let username = username.trim();
    if username.is_empty() {
        return Err("no PAM_USER was supplied".into());
    }
    let child_users = child_users_path();
    let contents = std::fs::read_to_string(&child_users)
        .map_err(|error| format!("cannot read {}: {error}", child_users.display()))?;
    if !is_child(username, &contents) {
        return Ok(());
    }

    if !firewall_ready() {
        return Err("SafeguardOS network enforcement is not active, so Child Mode is unavailable".into());
    }

    let pam_type = std::env::var("PAM_TYPE").unwrap_or_default();
    let socket = socket_path();
    let decision = call(&socket, "internal.sessionCheck", json!({ "username": username }))?;
    let allowed = decision
        .get("allowed")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if !allowed {
        let reason = decision
            .get("reason")
            .and_then(Value::as_str)
            .unwrap_or("not allowed now");
        return Err(format!("Screen time is not available for {username} right now ({reason})"));
    }
    if pam_type == "open_session" {
        // Best effort: usage accounting itself is derived from logind sessions.
        let _ = call(&socket, "internal.sessionStarted", json!({ "username": username }));
    }
    Ok(())
}

fn child_users_path() -> PathBuf {
    std::env::var("SAFEGUARD_CHILD_USERS")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("/etc/safeguard/child-users"))
}

fn socket_path() -> PathBuf {
    socket_dir().join("internal.sock")
}

fn firewall_ready() -> bool {
    firewall_ready_at(&socket_dir())
}

fn firewall_ready_at(directory: &std::path::Path) -> bool {
    directory.join("firewall-ok").is_file()
}

fn socket_dir() -> PathBuf {
    PathBuf::from(std::env::var("SAFEGUARD_SOCKET_DIR").unwrap_or_else(|_| "/run/safeguard".into()))
}

fn is_child(username: &str, contents: &str) -> bool {
    contents
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .any(|line| line == username)
}

fn call(socket: &PathBuf, method: &str, params: Value) -> Result<Value, String> {
    let request = json!({
        "id": format!("pam-gate-{}", std::process::id()),
        "method": method,
        "params": params,
    });
    let mut payload = serde_json::to_vec(&request).map_err(|error| error.to_string())?;
    payload.push(b'\n');

    let mut stream = UnixStream::connect(socket)
        .map_err(|error| format!("policy service unavailable at {}: {error}", socket.display()))?;
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(3)))
        .map_err(|error| error.to_string())?;
    stream.write_all(&payload).map_err(|error| error.to_string())?;
    let mut buffer = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let read = stream.read(&mut chunk).map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        buffer.extend_from_slice(&chunk[..read]);
        if buffer.contains(&b'\n') || buffer.len() > 1024 * 1024 {
            break;
        }
    }
    let line = buffer.split(|byte| *byte == b'\n').next().unwrap_or(&buffer);
    let response: Value = serde_json::from_slice(line).map_err(|error| format!("invalid policy response: {error}"))?;
    if !response.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        return Err("the policy service refused the session check".into());
    }
    Ok(response.get("result").cloned().unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::{firewall_ready_at, is_child};

    #[test]
    fn recognises_only_listed_children() {
        let contents = "# managed\nava\nnoah\n";
        assert!(is_child("ava", contents));
        assert!(is_child("noah", contents));
        assert!(!is_child("parent", contents));
        assert!(!is_child("av", contents));
        assert!(!is_child("", contents));
    }

    #[test]
    fn firewall_marker_is_required_for_children() {
        // The gate checks the marker before consulting the policy service; this
        // test documents the filename contract shared with sg-policyd and the
        // safeguard-net unit.
        let directory = std::env::temp_dir().join(format!("sg-gate-{}", std::process::id()));
        std::fs::create_dir_all(&directory).unwrap();
        let marker = directory.join("firewall-ok");
        assert!(!firewall_ready_at(&directory));
        std::fs::write(&marker, "applied\n1").unwrap();
        assert!(firewall_ready_at(&directory));
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn commented_and_blank_lines_are_ignored() {
        let contents = "\n# parent\n\n  ava  \n";
        assert!(is_child("ava", contents));
        assert!(!is_child("# parent", contents));
    }
}
