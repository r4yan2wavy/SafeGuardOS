//! Small administrative CLI for SafeguardOS policy inspection and VM tests.
//!
//! It speaks the same newline-delimited JSON protocol as the UIs. The token is
//! read from --token or SG_TOKEN and is never written to disk by this tool.

use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::time::Duration;

use serde_json::{json, Value};

fn main() {
    let mut socket_dir = std::env::var("SAFEGUARD_SOCKET_DIR").unwrap_or_else(|_| "/run/safeguard".into());
    let mut token = std::env::var("SG_TOKEN").ok();
    let mut socket_override: Option<String> = None;
    let mut filtered: Vec<String> = Vec::new();
    let mut arguments = std::env::args().skip(1);
    while let Some(argument) = arguments.next() {
        match argument.as_str() {
            "--socket-dir" => {
                if let Some(value) = arguments.next() {
                    socket_dir = value;
                }
            }
            "--token" => {
                if let Some(value) = arguments.next() {
                    token = Some(value);
                }
            }
            "--socket" => {
                if let Some(value) = arguments.next() {
                    socket_override = Some(value);
                }
            }
            "-h" | "--help" => {
                print_help();
                return;
            }
            _ => filtered.push(argument),
        }
    }
    if filtered.is_empty() {
        print_help();
        std::process::exit(2);
    }
    let command = filtered.remove(0);
    let mut socket = socket_override.unwrap_or_else(|| "admin".into());
    let (method, params): (String, Value) = match command.as_str() {
        "health" => {
            socket = "admin".into();
            ("health.ping".into(), json!({}))
        }
        "decide" => {
            socket = "internal".into();
            let uid = flag_value(&filtered, "--uid").and_then(|value| value.parse::<u32>().ok());
            let hostname = flag_value(&filtered, "--hostname").unwrap_or_default();
            let Some(uid) = uid else {
                fail("decide requires --uid N --hostname HOST");
            };
            ("internal.netDecide".into(), json!({ "uid": uid, "hostname": hostname }))
        }
        "session-check" => {
            socket = "internal".into();
            let username = flag_value(&filtered, "--username").unwrap_or_default();
            ("internal.sessionCheck".into(), json!({ "username": username }))
        }
        "auth-login" => {
            socket = "admin".into();
            let username = flag_value(&filtered, "--username").unwrap_or_default();
            let mut password = String::new();
            if std::io::stdin().read_to_string(&mut password).is_err() {
                fail("could not read the password from stdin");
            }
            ("auth.login".into(), json!({ "username": username, "password": password.trim_end_matches('\n') }))
        }
        "sites" => {
            socket = "admin".into();
            let action = filtered.first().map(String::as_str).unwrap_or("list");
            match action {
                "list" => {
                    let child = flag_value(&filtered, "--child").and_then(|value| value.parse::<i64>().ok());
                    ("admin.sites.list".into(), json!({ "childId": child }))
                }
                "add" => {
                    let child = flag_value(&filtered, "--child").and_then(|value| value.parse::<i64>().ok());
                    let hostname = flag_value(&filtered, "--hostname").unwrap_or_default();
                    let include = flag_value(&filtered, "--subdomains").is_some();
                    ("admin.sites.add".into(), json!({
                        "childId": child,
                        "hostname": hostname,
                        "includeSubdomains": include
                    }))
                }
                "remove" => {
                    let id = flag_value(&filtered, "--id").unwrap_or_default();
                    ("admin.sites.remove".into(), json!({ "id": id }))
                }
                other => fail(&format!("unknown sites action: {other}")),
            }
        }
        "requests" => {
            socket = "admin".into();
            let status = flag_value(&filtered, "--status");
            ("admin.requests.list".into(), json!({ "status": status }))
        }
        "backup" => {
            socket = "admin".into();
            let action = filtered.first().map(String::as_str).unwrap_or("export");
            match action {
                "export" => ("admin.backup.export".into(), json!({})),
                "restore" => {
                    let path = flag_value(&filtered, "--file").unwrap_or_default();
                    let Ok(text) = std::fs::read_to_string(&path) else {
                        fail("could not read the backup file");
                    };
                    let Ok(bundle) = serde_json::from_str::<Value>(&text) else {
                        fail("the backup file is not valid JSON");
                    };
                    ("admin.backup.restore".into(), json!({ "bundle": bundle }))
                }
                other => fail(&format!("unknown backup action: {other}")),
            }
        }
        "raw" => {
            if filtered.len() < 2 {
                fail("raw requires <socket> <method> [json]");
            }
            socket = filtered[0].clone();
            let method = filtered[1].clone();
            let params = filtered
                .get(2)
                .map(|value| serde_json::from_str::<Value>(value).unwrap_or_else(|_| json!({})))
                .unwrap_or_else(|| json!({}));
            (method, params)
        }
        other => {
            if other.contains('.') && !other.starts_with('-') {
                let params = filtered
                    .first()
                    .map(|value| serde_json::from_str::<Value>(value).unwrap_or_else(|_| json!({})))
                    .unwrap_or_else(|| json!({}));
                (other.to_string(), params)
            } else {
                fail(&format!("unknown command: {other}"));
            }
        }
    };

    let path = format!("{socket_dir}/{socket}.sock");
    let request = json!({
        "id": format!("sgctl-{}", std::process::id()),
        "method": method,
        "params": params,
        "token": token,
    });
    let response = match call(&path, &request) {
        Ok(response) => response,
        Err(error) => {
            eprintln!("sgctl: {error}");
            std::process::exit(1);
        }
    };
    println!("{}", serde_json::to_string_pretty(&response).unwrap_or_default());
    if response.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        return;
    }
    std::process::exit(1);
}

fn call(path: &str, request: &Value) -> Result<Value, String> {
    let mut stream = UnixStream::connect(path).map_err(|error| format!("cannot connect to {path}: {error}"))?;
    stream
        .set_read_timeout(Some(Duration::from_secs(15)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(5)))
        .map_err(|error| error.to_string())?;
    let mut payload = serde_json::to_vec(request).map_err(|error| error.to_string())?;
    payload.push(b'\n');
    stream.write_all(&payload).map_err(|error| error.to_string())?;
    let mut buffer = Vec::new();
    let mut byte = [0u8; 8192];
    loop {
        let read = stream.read(&mut byte).map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        buffer.extend_from_slice(&byte[..read]);
        if buffer.contains(&b'\n') || buffer.len() > 4 * 1024 * 1024 {
            break;
        }
    }
    if buffer.is_empty() {
        return Err("the policy service closed the connection without a response".into());
    }
    let line = buffer.split(|value| *value == b'\n').next().unwrap_or(&buffer);
    serde_json::from_slice(line).map_err(|error| format!("invalid response: {error}"))
}

fn flag_value(arguments: &[String], flag: &str) -> Option<String> {
    let position = arguments.iter().position(|value| value == flag)?;
    arguments.get(position + 1).cloned()
}

fn fail(message: &str) -> ! {
    eprintln!("sgctl: {message}");
    std::process::exit(2);
}

fn print_help() {
    println!(
        "sgctl — SafeguardOS policy CLI\n\n\
         Usage: sgctl [--socket-dir DIR] [--token TOKEN] COMMAND [options]\n\n\
         Commands:\n\
           health                                   policy service health\n\
           decide --uid N --hostname HOST           authoritative network decision\n\
           session-check --username USER            schedule/lock gate result\n\
           auth-login --username USER               password on stdin; prints a token\n\
           sites list [--child ID]                  approved websites\n\
           sites add --child ID --hostname HOST [--subdomains]\n\
           sites remove --id RULE_ID\n\
           requests [--status pending|approved|denied|all]\n\
           backup export | backup restore --file path\n\
           raw <socket> <method> [json]\n\n\
         Admin commands require --token or SG_TOKEN (from auth-login)."
    );
}
