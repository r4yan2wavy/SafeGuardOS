use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

/// Operations that touch real Linux accounts and services. The trait exists so
/// first-boot and policy logic can be tested without root.
pub trait SystemOps: Send + Sync {
    fn create_user(
        &self,
        username: &str,
        display_name: &str,
        password: &str,
        groups: &[&str],
        skel: Option<&str>,
    ) -> Result<u32, String>;
    fn change_password(&self, username: &str, password: &str) -> Result<(), String>;
    fn delete_user(&self, username: &str) -> Result<(), String>;
    fn lock_user(&self, username: &str, lock: bool) -> Result<(), String>;
    fn reset_faillock(&self, username: &str) -> Result<(), String>;
    fn terminate_user(&self, username: &str) -> Result<(), String>;
    fn uid_of(&self, username: &str) -> Result<Option<u32>, String>;
    fn disable_setup_autologin(&self, path: &Path) -> Result<(), String>;
    fn restart_broker(&self) -> Result<(), String>;
}

pub struct HostSystem;

impl SystemOps for HostSystem {
    fn create_user(
        &self,
        username: &str,
        display_name: &str,
        password: &str,
        groups: &[&str],
        skel: Option<&str>,
    ) -> Result<u32, String> {
        validate_account_fields(username, display_name, password)?;
        let mut arguments: Vec<String> = vec![
            "-m".into(),
            "-s".into(),
            "/bin/bash".into(),
            "-c".into(),
            display_name.to_string(),
        ];
        if !groups.is_empty() {
            arguments.push("-G".into());
            arguments.push(groups.join(","));
        }
        if let Some(skel) = skel {
            arguments.push("-k".into());
            arguments.push(skel.to_string());
        }
        arguments.push(username.to_string());
        run("useradd", &arguments)?;
        if let Err(error) = self.change_password(username, password) {
            let _ = self.delete_user(username);
            return Err(error);
        }
        match self.uid_of(username) {
            Ok(Some(uid)) => Ok(uid),
            Ok(None) => {
                let _ = self.delete_user(username);
                Err("the account was created but its UID could not be read".into())
            }
            Err(error) => {
                let _ = self.delete_user(username);
                Err(error)
            }
        }
    }

    fn change_password(&self, username: &str, password: &str) -> Result<(), String> {
        if username.is_empty() || username.contains(':') || username.contains('\n') {
            return Err("invalid account name".into());
        }
        if password.is_empty() || password.contains('\n') || password.contains(':') || password.len() > 1024 {
            return Err("invalid password".into());
        }
        let mut child = Command::new("chpasswd")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| format!("cannot run chpasswd: {error}"))?;
        {
            let stdin = child.stdin.as_mut().ok_or_else(|| "chpasswd stdin unavailable".to_string())?;
            stdin
                .write_all(format!("{username}:{password}\n").as_bytes())
                .map_err(|error| format!("cannot send password to chpasswd: {error}"))?;
        }
        let output = child.wait_with_output().map_err(|error| format!("chpasswd failed: {error}"))?;
        if !output.status.success() {
            return Err("the system rejected the password change".into());
        }
        Ok(())
    }

    fn delete_user(&self, username: &str) -> Result<(), String> {
        if username.is_empty() || username.contains(':') || username.contains('\n') {
            return Err("invalid account name".into());
        }
        run("userdel", &["-r".to_string(), username.to_string()])
    }

    fn lock_user(&self, username: &str, lock: bool) -> Result<(), String> {
        run("usermod", &[if lock { "-L" } else { "-U" }.to_string(), username.to_string()])
    }

    fn reset_faillock(&self, username: &str) -> Result<(), String> {
        let reset = Command::new("faillock")
            .args(["--user", username, "--reset"])
            .output()
            .map_err(|error| format!("cannot run faillock reset: {error}"))?;
        if !reset.status.success() {
            return Err("faillock reset returned a non-zero exit status".into());
        }
        // Do not report success on the strength of the command exit alone: some
        // failures leave a valid entry behind. Query the account again and
        // require that no valid failure row remains.
        let status = Command::new("faillock")
            .args(["--user", username])
            .output()
            .map_err(|error| format!("cannot verify faillock reset: {error}"))?;
        if !status.status.success() {
            return Err("faillock status query returned a non-zero exit status".into());
        }
        let listing = String::from_utf8_lossy(&status.stdout);
        if has_valid_faillock_entry(&listing) {
            return Err("the account still has a valid faillock entry".into());
        }
        Ok(())
    }

    fn terminate_user(&self, username: &str) -> Result<(), String> {
        let output = Command::new("loginctl")
            .args(["terminate-user", username])
            .output()
            .map_err(|error| format!("cannot run loginctl: {error}"))?;
        if !output.status.success() {
            // A user with no session makes loginctl return non-zero; this is
            // not an error for enforcement.
            return Ok(());
        }
        Ok(())
    }

    fn uid_of(&self, username: &str) -> Result<Option<u32>, String> {
        Ok(passwd_entry(username).map(|entry| entry.0))
    }

    fn disable_setup_autologin(&self, path: &Path) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| format!("cannot create {}: {error}", parent.display()))?;
            // A recovery boot writes a later, overriding drop-in. Remove it so
            // a normal reboot returns to the greeter after the reset.
            let recovery = parent.join("99-safeguard-recovery.conf");
            if recovery.exists() {
                std::fs::remove_file(&recovery)
                    .map_err(|error| format!("cannot remove recovery autologin: {error}"))?;
            }
        }
        let body = "# Written by SafeguardOS after first-time setup.\n[Seat:*]\nautologin-user=\nautologin-user-timeout=0\n";
        std::fs::write(path, body).map_err(|error| format!("cannot disable setup autologin: {error}"))
    }

    fn restart_broker(&self) -> Result<(), String> {
        let output = Command::new("systemctl")
            .args(["try-restart", "safeguard-broker.service"])
            .output()
            .map_err(|error| format!("cannot run systemctl: {error}"))?;
        if !output.status.success() {
            return Err("the network broker could not be restarted".into());
        }
        Ok(())
    }
}

fn has_valid_faillock_entry(listing: &str) -> bool {
    listing.lines().any(|line| {
        let line = line.trim();
        !line.is_empty()
            && !line.to_ascii_lowercase().contains("when")
            && line.split_whitespace().last() == Some("V")
    })
}

fn validate_account_fields(username: &str, display_name: &str, password: &str) -> Result<(), String> {
    if username.is_empty()
        || !username.bytes().next().is_some_and(|byte| byte.is_ascii_lowercase())
        || !username.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_' || byte == b'-')
    {
        return Err("invalid account name".into());
    }
    if display_name.trim().is_empty() || display_name.chars().any(|character| character.is_control()) {
        return Err("invalid display name".into());
    }
    if password.is_empty() || password.contains('\n') || password.contains(':') {
        return Err("invalid password".into());
    }
    Ok(())
}

fn run(program: &str, arguments: &[String]) -> Result<(), String> {
    let output = Command::new(program)
        .args(arguments)
        .output()
        .map_err(|error| format!("cannot run {program}: {error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("{program} failed: {}", stderr.trim()));
    }
    Ok(())
}

/// (uid, gid, home, shell) for a local account, read from /etc/passwd.
pub fn passwd_entry(username: &str) -> Option<(u32, u32, String, String)> {
    let passwd = std::fs::read_to_string("/etc/passwd").ok()?;
    for line in passwd.lines() {
        let fields: Vec<&str> = line.split(':').collect();
        if fields.len() < 7 || fields[0] != username {
            continue;
        }
        let uid = fields[2].parse().ok()?;
        let gid = fields[3].parse().ok()?;
        return Some((uid, gid, fields[5].to_string(), fields[6].to_string()));
    }
    None
}

pub fn uid_named(username: &str) -> Option<u32> {
    passwd_entry(username).map(|entry| entry.0)
}

pub fn group_gid(group: &str) -> Option<u32> {
    let groups = std::fs::read_to_string("/etc/group").ok()?;
    for line in groups.lines() {
        let fields: Vec<&str> = line.split(':').collect();
        if fields.len() >= 3 && fields[0] == group {
            return fields[2].parse().ok();
        }
    }
    None
}

pub fn username_for_uid(uid: u32) -> Option<String> {
    let passwd = std::fs::read_to_string("/etc/passwd").ok()?;
    for line in passwd.lines() {
        let fields: Vec<&str> = line.split(':').collect();
        if fields.len() >= 3 && fields[2].parse::<u32>().ok() == Some(uid) {
            return Some(fields[0].to_string());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::has_valid_faillock_entry;

    #[test]
    fn detects_a_remaining_valid_faillock_row() {
        let listing = "parent:\nWhen\t\tType\tSource\tValid\n2026-12-07 10:00:00\tTTY\t/dev/tty1\tV\n";
        assert!(has_valid_faillock_entry(listing));
    }

    #[test]
    fn accepts_a_cleared_faillock_listing() {
        let listing = "parent:\nWhen\t\tType\tSource\tValid\n";
        assert!(!has_valid_faillock_entry(listing));
        assert!(!has_valid_faillock_entry(""));
    }
}

