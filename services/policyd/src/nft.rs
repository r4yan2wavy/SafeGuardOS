use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, Result};
use rusqlite::Connection;
use sg_common::netstate::{build_children, render_child_users, render_nft, NetState};

use sg_common::config::Paths;

/// Marker written only after nftables accepted the generated rules. The PAM
/// session gate refuses child logins without it. The firewall unit also writes
/// it after applying the same ruleset at boot.
pub fn firewall_marker(paths: &Paths) -> PathBuf {
    paths.socket_dir.join("firewall-ok")
}

pub fn refresh_network_state(connection: &Connection, paths: &Paths) -> Result<NetState> {
    // A refresh invalidates the previous success marker before any fallible
    // step. If rendering or nft application fails, the gate must see no marker.
    let marker = firewall_marker(paths);
    let _ = std::fs::remove_file(&marker);
    let mut statement =
        connection.prepare("SELECT linux_uid, username FROM accounts WHERE role = 'child' ORDER BY id")?;
    let accounts = statement
        .query_map([], |row| Ok((row.get::<_, i64>(0)? as u32, row.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let state = NetState::new(build_children(&accounts));

    std::fs::create_dir_all(&paths.socket_dir)
        .with_context(|| format!("cannot create {}", paths.socket_dir.display()))?;
    state
        .write_atomic(&paths.net_state_path)
        .map_err(|error| anyhow::anyhow!(error))?;
    set_mode(&paths.net_state_path, 0o644)?;

    let nft = render_nft(&state);
    std::fs::write(&paths.nft_path, nft)
        .with_context(|| format!("cannot write {}", paths.nft_path.display()))?;
    set_mode(&paths.nft_path, 0o644)?;

    if let Some(parent) = paths.child_users_path.parent() {
        std::fs::create_dir_all(parent).ok();
    }
    // PAM may read child-users at any moment. Write a sibling temp file and
    // rename it so a reader never sees a truncated allowlist.
    let child_users_temp = paths.child_users_path.with_extension("tmp");
    std::fs::write(&child_users_temp, render_child_users(&state.children))
        .with_context(|| format!("cannot write {}", child_users_temp.display()))?;
    set_mode(&child_users_temp, 0o644)?;
    std::fs::rename(&child_users_temp, &paths.child_users_path)
        .with_context(|| format!("cannot replace {}", paths.child_users_path.display()))?;

    if std::env::var("SAFEGUARD_SKIP_NFT").as_deref() != Ok("1") {
        apply(paths)?;
        std::fs::write(&marker, format!("applied\n{}", state.version))
            .with_context(|| format!("cannot write {}", marker.display()))?;
        set_mode(&marker, 0o644)?;
    }
    Ok(state)
}

pub fn apply(paths: &Paths) -> Result<()> {
    let nft = std::env::var("SAFEGUARD_NFT_BIN").unwrap_or_else(|_| {
        ["/usr/sbin/nft", "/usr/bin/nft", "nft"]
            .iter()
            .find(|candidate| Path::new(candidate).exists())
            .copied()
            .unwrap_or("nft")
            .to_string()
    });
    let output = Command::new(&nft)
        .arg("-f")
        .arg(&paths.nft_path)
        .output()
        .with_context(|| format!("cannot execute {nft}"))?;
    if !output.status.success() {
        anyhow::bail!("nftables rejected the rules: {}", String::from_utf8_lossy(&output.stderr).trim());
    }
    Ok(())
}

fn set_mode(path: &Path, mode: u32) -> Result<()> {
    let mut permissions = std::fs::metadata(path)?.permissions();
    permissions.set_mode(mode);
    std::fs::set_permissions(path, permissions)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn paths(directory: &Path) -> Paths {
        Paths {
            socket_dir: directory.join("run"),
            state_dir: directory.join("state"),
            db_path: directory.join("state/policy.db"),
            catalog_path: directory.join("catalog.json"),
            net_state_path: directory.join("run/net.json"),
            nft_path: directory.join("run/safeguard.nft"),
            child_users_path: directory.join("etc/child-users"),
            broker_health_path: directory.join("run/broker-health.json"),
            setup_user: "safeguard-setup".into(),
            timezone_file: PathBuf::from("/etc/timezone"),
            lightdm_dropin: directory.join("etc/lightdm.conf"),
        }
    }

    #[test]
    fn a_rejected_ruleset_returns_an_error_and_leaves_no_success_marker() {
        let directory = std::env::temp_dir().join(format!("sg-nft-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&directory);
        std::fs::create_dir_all(directory.join("run")).unwrap();
        let paths = paths(&directory);
        let connection = rusqlite::Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE accounts (linux_uid INTEGER, username TEXT, role TEXT);
                 INSERT INTO accounts VALUES (1001, 'ava', 'child');",
            )
            .unwrap();
        std::fs::write(firewall_marker(&paths), "stale").unwrap();
        std::env::set_var("SAFEGUARD_NFT_BIN", "/bin/false");
        std::env::remove_var("SAFEGUARD_SKIP_NFT");
        let result = refresh_network_state(&connection, &paths);
        std::env::remove_var("SAFEGUARD_NFT_BIN");
        assert!(result.is_err(), "a rejected nft ruleset must not be reported as applied");
        assert!(!firewall_marker(&paths).exists(), "a failed apply must remove the success marker");
        let _ = std::fs::remove_dir_all(&directory);
    }
}
