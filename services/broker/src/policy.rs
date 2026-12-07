use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixStream;

/// Ask the policy service for a network decision. Any failure is an error and
/// the caller denies; there is no permissive fallback.
pub async fn decide(socket: &Path, uid: u32, hostname: &str) -> Result<bool, String> {
    let request = json!({
        "id": format!("broker-{uid}-{}", std::process::id()),
        "method": "internal.netDecide",
        "params": { "uid": uid, "hostname": hostname }
    });
    let mut payload = serde_json::to_vec(&request).map_err(|error| error.to_string())?;
    payload.push(b'\n');

    let mut stream = tokio::time::timeout(Duration::from_secs(2), UnixStream::connect(socket))
        .await
        .map_err(|_| "policy service timed out".to_string())?
        .map_err(|error| format!("policy service unavailable: {error}"))?;
    stream
        .write_all(&payload)
        .await
        .map_err(|error| format!("policy request failed: {error}"))?;

    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    tokio::time::timeout(Duration::from_secs(2), reader.read_line(&mut line))
        .await
        .map_err(|_| "policy service response timed out".to_string())?
        .map_err(|error| format!("policy response failed: {error}"))?;
    if line.len() > 16 * 1024 {
        return Err("policy response too large".into());
    }
    let response: Value = serde_json::from_str(line.trim())
        .map_err(|error| format!("invalid policy response: {error}"))?;
    if !response.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        return Err("policy service denied the request".into());
    }
    Ok(response
        .get("result")
        .and_then(|result| result.get("allowed"))
        .and_then(Value::as_bool)
        .unwrap_or(false))
}

#[cfg(test)]
mod tests {
    use super::decide;

    #[tokio::test]
    async fn an_unavailable_policy_service_is_an_error_not_an_allow() {
        let missing = std::path::Path::new("/nonexistent/safeguard/internal.sock");
        let result = decide(missing, 1001, "en.wikipedia.org").await;
        assert!(result.is_err(), "a missing policy service must fail closed");
    }
}
