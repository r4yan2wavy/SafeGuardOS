use std::ffi::CString;
use std::fs;
use std::io;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result};
use sg_common::framing::{read_request_line, write_json_line};
use sg_common::peercred::peer_cred;
use sg_common::protocol::{Request, Response, SocketRole};
use tokio::io::BufReader;
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::Semaphore;

use crate::api;
use crate::state::AppState;
use crate::system::group_gid;

/// Bind the four local sockets and serve until termination.
pub async fn run(state: Arc<AppState>) -> Result<()> {
    fs::create_dir_all(&state.paths.socket_dir)
        .with_context(|| format!("cannot create socket directory {}", state.paths.socket_dir.display()))?;
    set_mode(&state.paths.socket_dir, 0o755)?;

    let roles = [SocketRole::Policy, SocketRole::Admin, SocketRole::Setup, SocketRole::Internal];
    let mut listeners = Vec::new();
    for role in roles {
        let path = state.paths.socket(role.socket_name());
        let listener = bind_socket(&path, role)?;
        listeners.push((role, listener, path));
    }

    let limiter = Arc::new(Semaphore::new(128));
    let mut handles = Vec::new();
    for (role, listener, _path) in listeners {
        let state = state.clone();
        let limiter = limiter.clone();
        handles.push(tokio::spawn(async move {
            accept_loop(state, role, listener, limiter).await;
        }));
    }
    handles.push(tokio::spawn(crate::maintenance::run(state.clone())));

    wait_for_shutdown().await;
    for handle in &handles {
        handle.abort();
    }
    for role in [SocketRole::Policy, SocketRole::Admin, SocketRole::Setup, SocketRole::Internal] {
        let _ = fs::remove_file(state.paths.socket(role.socket_name()));
    }
    Ok(())
}

fn bind_socket(path: &Path, role: SocketRole) -> Result<UnixListener> {
    if path.exists() {
        fs::remove_file(path).with_context(|| format!("cannot remove stale socket {}", path.display()))?;
    }
    let listener = UnixListener::bind(path)
        .with_context(|| format!("cannot bind {}", path.display()))?;
    set_mode(path, 0o660)?;
    if let Some(gid) = group_gid(role.group_name()) {
        chown(path, 0, gid).with_context(|| format!("cannot chown {} to {}", path.display(), role.group_name()))?;
    } else {
        eprintln!(
            "safeguard-policyd: group '{}' does not exist; {} remains root-only",
            role.group_name(),
            path.display()
        );
    }
    Ok(listener)
}

fn set_mode(path: &Path, mode: u32) -> Result<()> {
    let mut permissions = fs::metadata(path)?.permissions();
    permissions.set_mode(mode);
    fs::set_permissions(path, permissions)?;
    Ok(())
}

fn chown(path: &Path, uid: u32, gid: u32) -> Result<()> {
    let path = CString::new(path.as_os_str().as_bytes()).context("socket path contains a NUL byte")?;
    let result = unsafe { libc::chown(path.as_ptr(), uid, gid) };
    if result != 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok(())
}

async fn accept_loop(state: Arc<AppState>, role: SocketRole, listener: UnixListener, limiter: Arc<Semaphore>) {
    loop {
        let permit = match limiter.clone().acquire_owned().await {
            Ok(permit) => permit,
            Err(_) => return,
        };
        match listener.accept().await {
            Ok((stream, _address)) => {
                let state = state.clone();
                tokio::spawn(async move {
                    if let Err(error) = handle_connection(state, role, stream).await {
                        eprintln!("safeguard-policyd: connection error on {role:?}: {error}");
                    }
                    drop(permit);
                });
            }
            Err(error) => {
                eprintln!("safeguard-policyd: accept failed on {role:?}: {error}");
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
    }
}

async fn handle_connection(state: Arc<AppState>, role: SocketRole, stream: UnixStream) -> io::Result<()> {
    let peer = peer_cred(&stream)?;
    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);

    let line = match tokio::time::timeout(Duration::from_secs(10), read_request_line(&mut reader)).await {
        Ok(Ok(Some(line))) => line,
        Ok(Ok(None)) => return Ok(()),
        Ok(Err(error)) => {
            let response = Response::err("", "bad_request", format!("Malformed request: {error}"));
            let _ = write_json_line(&mut write_half, &response).await;
            return Ok(());
        }
        Err(_) => {
            let response = Response::err("", "timeout", "The request timed out");
            let _ = write_json_line(&mut write_half, &response).await;
            return Ok(());
        }
    };

    let request: Request = match serde_json::from_str(&line) {
        Ok(request) => request,
        Err(_) => {
            let response = Response::err("", "bad_request", "Request is not valid JSON");
            let _ = write_json_line(&mut write_half, &response).await;
            return Ok(());
        }
    };

    let response = api::dispatch(&state, role, peer, request);
    write_json_line(&mut write_half, &response).await?;
    Ok(())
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
