use std::path::Path;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use chrono::{DateTime, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension};

const MIGRATIONS: &[&str] = &[include_str!("../migrations/0001_init.sql")];

pub fn open(path: &Path) -> Result<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .with_context(|| format!("cannot create database directory {}", parent.display()))?;
    }
    let mut connection = Connection::open(path)
        .with_context(|| format!("cannot open policy database {}", path.display()))?;
    connection.pragma_update(None, "journal_mode", "WAL")?;
    connection.pragma_update(None, "foreign_keys", "ON")?;
    connection.pragma_update(None, "synchronous", "NORMAL")?;
    connection.busy_timeout(Duration::from_secs(5))?;
    migrate(&mut connection)?;
    if !integrity_ok(&connection) {
        bail!("policy database failed its integrity check");
    }
    Ok(connection)
}

pub fn migrate(connection: &mut Connection) -> Result<()> {
    let current: i64 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if current < 0 {
        bail!("invalid database schema version {current}");
    }
    let target = MIGRATIONS.len() as i64;
    if current > target {
        bail!("policy database schema is newer than this build (version {current}, supported {target})");
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(current as usize) {
        let transaction = connection.transaction()?;
        transaction.execute_batch(sql)?;
        transaction.pragma_update(None, "user_version", (index + 1) as i64)?;
        transaction.commit()?;
    }
    Ok(())
}

pub fn integrity_ok(connection: &Connection) -> bool {
    connection
        .query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))
        .map(|value| value == "ok")
        .unwrap_or(false)
}

pub fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true)
}

pub fn now_dt() -> DateTime<Utc> {
    Utc::now()
}

pub fn get_setting(connection: &Connection, key: &str) -> Result<Option<String>> {
    Ok(connection
        .query_row("SELECT value FROM settings WHERE key = ?1", params![key], |row| row.get(0))
        .optional()?)
}

pub fn set_setting(connection: &Connection, key: &str, value: &str) -> Result<()> {
    connection.execute(
        "INSERT INTO settings(key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn setup_complete(connection: &Connection) -> bool {
    get_setting(connection, "setup_complete")
        .ok()
        .flatten()
        .as_deref()
        == Some("1")
}

pub fn timezone(connection: &Connection) -> String {
    get_setting(connection, "timezone")
        .ok()
        .flatten()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "UTC".to_string())
}

pub fn log_security(connection: &Connection, kind: &str, detail: &str) {
    let result = connection.execute(
        "INSERT INTO security_events(kind, detail, created_at) VALUES (?1, ?2, ?3)",
        params![kind, truncate(detail, 500), now()],
    );
    if let Err(error) = result {
        eprintln!("safeguard-policyd: could not record security event {kind}: {error}");
    }
}

pub fn prune(connection: &Connection) -> Result<()> {
    connection.execute(
        "DELETE FROM events WHERE created_at < datetime('now', '-90 days')",
        [],
    )?;
    connection.execute(
        "DELETE FROM security_events WHERE created_at < datetime('now', '-365 days')",
        [],
    )?;
    connection.execute(
        "DELETE FROM access_requests WHERE status != 'pending' AND decided_at < datetime('now', '-180 days')",
        [],
    )?;
    connection.execute(
        "DELETE FROM usage_days WHERE day < date('now', '-90 days')",
        [],
    )?;
    connection.execute(
        "DELETE FROM temp_exceptions WHERE expires_at < datetime('now')",
        [],
    )?;
    Ok(())
}

pub fn truncate(value: &str, max: usize) -> String {
    if value.chars().count() <= max {
        return value.to_string();
    }
    let mut out: String = value.chars().take(max).collect();
    out.push('…');
    out
}
