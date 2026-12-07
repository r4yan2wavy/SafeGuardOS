//! SafeguardOS allowlisting network broker.
//!
//! One loopback HTTP proxy port per child. nftables only permits a child UID to
//! reach its own port, so the port is a kernel-enforced identity that the broker
//! uses for attribution. Only HTTPS CONNECT on port 443 is accepted; the
//! destination is checked against the policy service and the TLS SNI must match
//! the CONNECT host. No TLS interception is performed.

mod http;
mod net;
mod policy;
mod tls;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result};
use serde_json::json;
use sg_common::config::Paths;
use sg_common::netstate::NetState;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Semaphore;

const MAX_HEADER_BYTES: usize = 16 * 1024;
const IDLE_TIMEOUT: Duration = Duration::from_secs(10 * 60);

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("sg-broker: {error:#}");
        std::process::exit(1);
    }
}

async fn run() -> Result<()> {
    let paths = Paths::from_env();
    let state = wait_for_state(&paths).await?;
    let children: HashMap<u16, (u32, String)> = state
        .children
        .iter()
        .map(|child| (child.port, (child.uid, child.username.clone())))
        .collect();

    let limiter = Arc::new(Semaphore::new(256));
    let mut handles = Vec::new();
    for child in &state.children {
        let address = SocketAddr::from(([127, 0, 0, 1], child.port));
        let listener = TcpListener::bind(address)
            .await
            .with_context(|| format!("cannot bind proxy port {}", child.port))?;
        eprintln!(
            "sg-broker: child {} (uid {}) proxy on 127.0.0.1:{}",
            child.username, child.uid, child.port
        );
        let socket = paths.socket("internal");
        let limiter = limiter.clone();
        let children = children.clone();
        handles.push(tokio::spawn(async move {
            accept_loop(listener, socket, children, limiter).await;
        }));
    }
    if state.children.is_empty() {
        eprintln!("sg-broker: no child profiles configured yet; waiting for a restart after setup");
    }

    let health_path = paths.broker_health_path.clone();
    let ports: Vec<u16> = state.children.iter().map(|child| child.port).collect();
    let health_task = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(10));
        loop {
            interval.tick().await;
            let _ = write_health(&health_path, &ports);
        }
    });

    wait_for_shutdown().await;
    health_task.abort();
    for handle in handles {
        handle.abort();
    }
    Ok(())
}

async fn wait_for_state(paths: &Paths) -> Result<NetState> {
    loop {
        match NetState::load(&paths.net_state_path) {
            Ok(state) => return Ok(state),
            Err(error) => {
                eprintln!("sg-broker: waiting for {error}");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
    }
}

async fn accept_loop(
    listener: TcpListener,
    policy_socket: PathBuf,
    children: HashMap<u16, (u32, String)>,
    limiter: Arc<Semaphore>,
) {
    loop {
        let permit = match limiter.clone().acquire_owned().await {
            Ok(permit) => permit,
            Err(_) => return,
        };
        match listener.accept().await {
            Ok((stream, _address)) => {
                let Some((uid, username)) = listener.local_addr().ok().and_then(|address| children.get(&address.port()).cloned()) else {
                    drop(permit);
                    continue;
                };
                let policy_socket = policy_socket.clone();
                tokio::spawn(async move {
                    if let Err(error) = handle_client(stream, uid, username, policy_socket).await {
                        eprintln!("sg-broker: {error}");
                    }
                    drop(permit);
                });
            }
            Err(error) => {
                eprintln!("sg-broker: accept failed: {error}");
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
    }
}

async fn handle_client(
    mut client: TcpStream,
    uid: u32,
    username: String,
    policy_socket: PathBuf,
) -> Result<()> {
    let head = match tokio::time::timeout(Duration::from_secs(10), read_head(&mut client)).await {
        Ok(Ok(head)) => head,
        _ => return Ok(()),
    };
    let mut lines = head.split("\r\n");
    let Some(request_line) = lines.next() else {
        return respond_and_close(&mut client, "400 Bad Request", "Malformed proxy request.").await;
    };
    let host = match http::parse_connect_request(request_line) {
        Ok(host) => host,
        Err(http::ConnectError::BadRequest(message)) => {
            return respond_and_close(&mut client, "400 Bad Request", message).await;
        }
        Err(http::ConnectError::Forbidden(message)) => {
            return respond_and_close(&mut client, "403 Forbidden", message).await;
        }
    };

    let allowed = match policy::decide(&policy_socket, uid, &host.ascii).await {
        Ok(allowed) => allowed,
        Err(error) => {
            eprintln!("sg-broker: policy unavailable for {username}/{host}: {error}");
            return respond_and_close(
                &mut client,
                "503 Service Unavailable",
                "SafeguardOS could not verify this destination, so access was denied.",
            )
            .await;
        }
    };
    if !allowed {
        eprintln!("sg-broker: blocked {host} for {username}");
        return respond_and_close(&mut client, "403 Forbidden", "This website hasn't been approved by a parent.").await;
    }

    let upstream_address = match resolve_public(&host.ascii).await {
        Ok(address) => address,
        Err(error) => {
            eprintln!("sg-broker: refusing {host} for {username}: {error}");
            return respond_and_close(&mut client, "403 Forbidden", "That website cannot be reached safely.").await;
        }
    };
    let mut upstream = match tokio::time::timeout(Duration::from_secs(10), TcpStream::connect(upstream_address)).await {
        Ok(Ok(stream)) => stream,
        _ => {
            return respond_and_close(&mut client, "502 Bad Gateway", "The approved website could not be reached.").await;
        }
    };

    client
        .write_all(b"HTTP/1.1 200 Connection Established\r\nProxy-Agent: SafeguardOS\r\n\r\n")
        .await?;

    let hello = match tokio::time::timeout(Duration::from_secs(8), tls::read_client_hello(&mut client)).await {
        Ok(Ok(hello)) => hello,
        _ => {
            eprintln!("sg-broker: no valid TLS ClientHello from {username} for {host}; closing");
            return Ok(());
        }
    };
    if !tls::server_name_matches(&host.ascii, hello.server_name.as_deref()) {
        eprintln!(
            "sg-broker: SNI mismatch for {username}: CONNECT {} but TLS SNI {:?}",
            host.ascii, hello.server_name
        );
        return Ok(());
    }

    upstream.write_all(&hello.raw).await?;
    let _ = tokio::time::timeout(IDLE_TIMEOUT, tokio::io::copy_bidirectional(&mut client, &mut upstream)).await;
    Ok(())
}

async fn read_head(stream: &mut TcpStream) -> Result<String> {
    let mut buffer = Vec::with_capacity(2048);
    let mut chunk = [0u8; 2048];
    loop {
        let read = stream.read(&mut chunk).await?;
        if read == 0 {
            anyhow::bail!("client closed before sending a proxy request");
        }
        buffer.extend_from_slice(&chunk[..read]);
        if buffer.len() > MAX_HEADER_BYTES {
            anyhow::bail!("proxy request headers are too large");
        }
        if let Some(position) = find_header_end(&buffer) {
            buffer.truncate(position);
            return Ok(String::from_utf8_lossy(&buffer).into_owned());
        }
    }
}

fn find_header_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(4).position(|window| window == b"\r\n\r\n").map(|position| position + 4)
}

async fn respond_and_close(stream: &mut TcpStream, status: &str, message: &str) -> Result<()> {
    let body = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>SafeguardOS</title></head>\
         <body style=\"font-family:system-ui;background:#0a1f38;color:#f8fafc;padding:3rem\">\
         <h1>SafeguardOS blocked this connection</h1><p>{message}</p></body></html>"
    );
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
    Ok(())
}

async fn resolve_public(hostname: &str) -> Result<SocketAddr> {
    let addresses = tokio::net::lookup_host((hostname, 443u16))
        .await
        .with_context(|| format!("DNS lookup failed for {hostname}"))?;
    for address in addresses {
        if net::is_public_ip(address.ip()) {
            return Ok(address);
        }
    }
    anyhow::bail!("no public address for {hostname}")
}

fn write_health(path: &Path, ports: &[u16]) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).ok();
    }
    let document = json!({
        "ok": true,
        "version": sg_common::VERSION,
        "ports": ports,
        "checkedAt": chrono_now(),
    });
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, serde_json::to_vec(&document)?)?;
    std::fs::rename(&temporary, path)?;
    Ok(())
}

fn chrono_now() -> String {
    // Avoid a chrono dependency in the broker: seconds since the epoch is
    // sufficient for the dashboard's freshness check, but include RFC3339 for
    // consistency with the rest of the IPC.
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    format!("@{seconds}")
}

async fn wait_for_shutdown() {
    let mut terminate = match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
        Ok(signal) => signal,
        Err(_) => {
            let _ = tokio::signal::ctrl_c().await;
            return;
        }
    };
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        _ = terminate.recv() => {}
    }
}

