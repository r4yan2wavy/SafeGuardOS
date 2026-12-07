use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use sg_common::catalog::CatalogApp;

use crate::model::ChildSummary;
use crate::system::passwd_entry;

#[derive(Debug, Clone, Default)]
pub struct LaunchEnvironment {
    pub display: Option<String>,
    pub xauthority: Option<String>,
    pub dbus_address: Option<String>,
}

/// Execute a catalog application as the authenticated child. The executable is
/// an absolute root-owned catalog path, never a shell; the environment is
/// re-created from scratch. Supplementary groups are cleared before dropping
/// UID/GID so a child never inherits privileges from the root service.
pub fn spawn_catalog_app(
    app: &CatalogApp,
    child: &ChildSummary,
    environment: &LaunchEnvironment,
) -> Result<u32, String> {
    let (uid, gid, home, _shell) = passwd_entry(&child.username)
        .ok_or_else(|| "the child account is missing from the system".to_string())?;
    if uid != child.uid {
        return Err("the child account UID does not match the policy database".into());
    }
    if !app.exec.starts_with('/') {
        return Err("catalog executable must be absolute".into());
    }
    let display = environment.display.clone().unwrap_or_else(|| ":0".to_string());
    if !valid_display(&display) {
        return Err("invalid display environment".into());
    }
    let xauthority = environment.xauthority.clone();
    if let Some(value) = &xauthority {
        if !value.starts_with('/') || value.contains('\0') || value.len() > 4096 {
            return Err("invalid XAUTHORITY environment".into());
        }
    }
    let dbus_address = environment
        .dbus_address
        .clone()
        .unwrap_or_else(|| format!("unix:path=/run/user/{uid}/bus"));
    if !dbus_address.starts_with(&format!("unix:path=/run/user/{uid}/")) {
        return Err("invalid session bus address".into());
    }

    let home_path = PathBuf::from(home);
    let mut command = Command::new(&app.exec);
    command
        .env_clear()
        .env("HOME", &home_path)
        .env("USER", &child.username)
        .env("LOGNAME", &child.username)
        .env("SHELL", "/bin/bash")
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .env("LANG", "C.UTF-8")
        .env("DISPLAY", &display)
        .env("XDG_RUNTIME_DIR", format!("/run/user/{uid}"))
        .env("DBUS_SESSION_BUS_ADDRESS", &dbus_address)
        .current_dir(&home_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(xauthority) = xauthority {
        command.env("XAUTHORITY", xauthority);
    }

    unsafe {
        command.pre_exec(move || {
            if libc::setgroups(0, std::ptr::null()) != 0 {
                return Err(std::io::Error::last_os_error());
            }
            if libc::setgid(gid) != 0 {
                return Err(std::io::Error::last_os_error());
            }
            if libc::setuid(uid) != 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }

    let child_process = command.spawn().map_err(|error| format!("cannot launch {}: {error}", app.name))?;
    Ok(child_process.id())
}

fn valid_display(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b':' | b'.' | b'-' | b'_'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_validation_is_strict() {
        assert!(valid_display(":0"));
        assert!(valid_display("localhost:10.0"));
        assert!(!valid_display(""));
        assert!(!valid_display(":0; rm -rf /"));
        assert!(!valid_display(":0\n"));
    }
}
