use std::collections::HashMap;

use anyhow::Result;
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::db;
use crate::model::{
    ChildSummary, LockState, Schedule, ScheduleWindow, WebsiteRule, WebsiteTile,
};

fn child_from_row(row: &Row<'_>) -> rusqlite::Result<ChildSummary> {
    Ok(ChildSummary {
        id: row.get("id")?,
        username: row.get("username")?,
        display_name: row.get("display_name")?,
        uid: row.get::<_, i64>("linux_uid")? as u32,
    })
}

pub fn child_by_uid(connection: &Connection, uid: u32) -> Result<Option<ChildSummary>> {
    Ok(connection
        .query_row(
            "SELECT id, username, display_name, linux_uid FROM accounts WHERE role = 'child' AND linux_uid = ?1",
            params![uid as i64],
            child_from_row,
        )
        .optional()?)
}

pub fn child_by_username(connection: &Connection, username: &str) -> Result<Option<ChildSummary>> {
    Ok(connection
        .query_row(
            "SELECT id, username, display_name, linux_uid FROM accounts WHERE role = 'child' AND username = ?1",
            params![username],
            child_from_row,
        )
        .optional()?)
}

pub fn child_by_id(connection: &Connection, id: i64) -> Result<Option<ChildSummary>> {
    Ok(connection
        .query_row(
            "SELECT id, username, display_name, linux_uid FROM accounts WHERE role = 'child' AND id = ?1",
            params![id],
            child_from_row,
        )
        .optional()?)
}

pub fn children(connection: &Connection) -> Result<Vec<ChildSummary>> {
    let mut statement = connection.prepare(
        "SELECT id, username, display_name, linux_uid FROM accounts WHERE role = 'child' ORDER BY id",
    )?;
    let rows = statement.query_map([], child_from_row)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn parent_by_username(connection: &Connection, username: &str) -> Result<Option<ChildSummary>> {
    Ok(connection
        .query_row(
            "SELECT id, username, display_name, linux_uid FROM accounts WHERE role = 'parent' AND username = ?1",
            params![username],
            child_from_row,
        )
        .optional()?)
}

pub fn first_parent(connection: &Connection) -> Result<Option<ChildSummary>> {
    Ok(connection
        .query_row(
            "SELECT id, username, display_name, linux_uid FROM accounts WHERE role = 'parent' ORDER BY id LIMIT 1",
            [],
            child_from_row,
        )
        .optional()?)
}

pub fn account_count(connection: &Connection, role: &str) -> Result<i64> {
    Ok(connection.query_row(
        "SELECT COUNT(*) FROM accounts WHERE role = ?1",
        params![role],
        |row| row.get(0),
    )?)
}

fn rule_from_row(row: &Row<'_>) -> rusqlite::Result<WebsiteRule> {
    Ok(WebsiteRule {
        id: row.get("id")?,
        child_id: row.get("child_id")?,
        hostname: row.get("hostname")?,
        display_host: row.get("display_host")?,
        include_subdomains: row.get::<_, i64>("include_subdomains")? != 0,
        enabled: row.get::<_, i64>("enabled")? != 0,
        label: row.get("label")?,
        category: row.get("category")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
        created_by: row.get("created_by")?,
    })
}

pub fn website_rule_by_id(connection: &Connection, id: &str) -> Result<Option<WebsiteRule>> {
    Ok(connection
        .query_row("SELECT * FROM website_rules WHERE id = ?1", params![id], rule_from_row)
        .optional()?)
}

pub fn website_rules(
    connection: &Connection,
    child_id: Option<i64>,
    query: Option<&str>,
) -> Result<Vec<WebsiteRule>> {
    let query_like = query.map(|value| format!("%{}%", value.replace('%', "\\%").replace('_', "\\_")));
    let mut statement = connection.prepare(
        "SELECT * FROM website_rules
         WHERE (?1 IS NULL OR child_id = ?1)
           AND (?2 IS NULL OR hostname LIKE ?2 ESCAPE '\\' OR COALESCE(label, '') LIKE ?2 ESCAPE '\\')
         ORDER BY hostname, child_id",
    )?;
    let rows = statement.query_map(params![child_id, query_like], rule_from_row)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn enabled_rules_for_child(connection: &Connection, child_id: i64) -> Result<Vec<WebsiteRule>> {
    let mut statement = connection.prepare(
        "SELECT * FROM website_rules WHERE child_id = ?1 AND enabled = 1 ORDER BY hostname",
    )?;
    let rows = statement.query_map(params![child_id], rule_from_row)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn website_tiles(connection: &Connection, child_id: i64) -> Result<Vec<WebsiteTile>> {
    Ok(enabled_rules_for_child(connection, child_id)?
        .into_iter()
        .map(|rule| WebsiteTile {
            rule_id: rule.id,
            hostname: rule.hostname.clone(),
            display_host: rule.display_host,
            label: rule.label.unwrap_or(rule.hostname),
            category: rule.category,
        })
        .collect())
}

pub fn schedule_windows(connection: &Connection, child_id: i64) -> Result<Vec<ScheduleWindow>> {
    let mut statement = connection.prepare(
        "SELECT weekday, start_time, end_time FROM schedule_windows WHERE child_id = ?1 ORDER BY weekday, start_time",
    )?;
    let rows = statement.query_map(params![child_id], |row| {
        Ok(ScheduleWindow {
            weekday: row.get::<_, i64>(0)? as u32,
            start: row.get(1)?,
            end: row.get(2)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn load_schedule(connection: &Connection, child_id: i64) -> Result<Option<Schedule>> {
    let row: Option<(i64, String, Option<i64>)> = connection
        .query_row(
            "SELECT enabled, timezone, daily_limit_minutes FROM schedules WHERE child_id = ?1",
            params![child_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    match row {
        None => Ok(None),
        Some((enabled, timezone, limit)) => Ok(Some(Schedule {
            child_id,
            enabled: enabled != 0,
            timezone,
            daily_limit_minutes: limit,
            windows: schedule_windows(connection, child_id)?,
        })),
    }
}

pub fn effective_schedule(connection: &Connection, child_id: i64) -> Result<Schedule> {
    Ok(load_schedule(connection, child_id)?.unwrap_or_else(|| Schedule {
        child_id,
        enabled: false,
        timezone: db::timezone(connection),
        daily_limit_minutes: None,
        windows: Vec::new(),
    }))
}

pub fn load_lock(connection: &Connection, child_id: i64) -> Result<LockState> {
    Ok(connection
        .query_row(
            "SELECT locked, reason, updated_at FROM locks WHERE child_id = ?1",
            params![child_id],
            |row| {
                Ok(LockState {
                    locked: row.get::<_, i64>(0)? != 0,
                    reason: row.get(1)?,
                    updated_at: row.get(2)?,
                })
            },
        )
        .optional()?
        .unwrap_or(LockState { locked: false, reason: None, updated_at: None }))
}

pub fn usage_seconds(connection: &Connection, child_id: i64, day: &str) -> Result<i64> {
    Ok(connection
        .query_row(
            "SELECT seconds FROM usage_days WHERE child_id = ?1 AND day = ?2",
            params![child_id, day],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or(0))
}

pub fn bonus_minutes(connection: &Connection, child_id: i64, now: DateTime<Utc>) -> Result<i64> {
    let now_text = now.to_rfc3339();
    let total: Option<i64> = connection.query_row(
        "SELECT SUM(minutes) FROM temp_exceptions
         WHERE child_id = ?1 AND kind = 'usage_extension' AND expires_at > ?2",
        params![child_id, now_text],
        |row| row.get(0),
    )?;
    Ok(total.unwrap_or(0))
}

pub fn active_website_exceptions(connection: &Connection, child_id: i64, now: DateTime<Utc>) -> Result<Vec<String>> {
    let now_text = now.to_rfc3339();
    let mut statement = connection.prepare(
        "SELECT hostname FROM temp_exceptions
         WHERE child_id = ?1 AND kind = 'website' AND hostname IS NOT NULL AND expires_at > ?2",
    )?;
    let rows = statement.query_map(params![child_id, now_text], |row| row.get::<_, String>(0))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn approved_apps(connection: &Connection, child_id: i64) -> Result<HashMap<String, bool>> {
    let mut statement = connection.prepare(
        "SELECT app_id, approved FROM app_approvals WHERE child_id = ?1",
    )?;
    let rows = statement.query_map(params![child_id], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? != 0))
    })?;
    Ok(rows.collect::<rusqlite::Result<HashMap<_, _>>>()?)
}

pub fn app_approved(connection: &Connection, child_id: i64, app_id: &str) -> Result<bool> {
    Ok(connection
        .query_row(
            "SELECT approved FROM app_approvals WHERE child_id = ?1 AND app_id = ?2",
            params![child_id, app_id],
            |row| row.get::<_, i64>(0),
        )
        .optional()?
        .map(|value| value != 0)
        .unwrap_or(false))
}

pub fn log_web_event(
    connection: &Connection,
    child_id: i64,
    hostname: &str,
    display_host: &str,
    result: &str,
    reason: &str,
    source: &str,
) {
    // Deduplicate the same decision arriving from the browser and the broker
    // within a short window, so activity logs remain readable.
    let window_start = (Utc::now() - chrono::Duration::seconds(5)).to_rfc3339();
    let duplicate: i64 = connection
        .query_row(
            "SELECT COUNT(*) FROM events
             WHERE child_id = ?1 AND kind = 'web' AND hostname = ?2 AND result = ?3 AND created_at > ?4",
            params![child_id, hostname, result, window_start],
            |row| row.get(0),
        )
        .unwrap_or(0);
    if duplicate > 0 {
        return;
    }
    let _ = connection.execute(
        "INSERT INTO events(child_id, kind, hostname, display_host, app_id, result, reason, source, created_at)
         VALUES (?1, 'web', ?2, ?3, NULL, ?4, ?5, ?6, ?7)",
        params![child_id, hostname, display_host, result, reason, source, db::now()],
    );
}

pub fn log_app_launch(connection: &Connection, child_id: i64, app_id: &str, source: &str) {
    let _ = connection.execute(
        "INSERT INTO events(child_id, kind, hostname, display_host, app_id, result, reason, source, created_at)
         VALUES (?1, 'app_launch', NULL, NULL, ?2, 'allowed', 'launched', ?3, ?4)",
        params![child_id, app_id, source, db::now()],
    );
}

pub fn recent_events(connection: &Connection, limit: i64) -> Result<Vec<crate::model::ActivityEvent>> {
    let mut statement = connection.prepare(
        "SELECT id, child_id, hostname, display_host, app_id, result, reason, source, created_at
         FROM events ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = statement.query_map(params![limit], event_from_row)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn recent_blocked(connection: &Connection, limit: i64) -> Result<Vec<crate::model::ActivityEvent>> {
    let mut statement = connection.prepare(
        "SELECT id, child_id, hostname, display_host, app_id, result, reason, source, created_at
         FROM events WHERE kind = 'web' AND result = 'blocked' ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = statement.query_map(params![limit], event_from_row)?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn event_from_row(row: &Row<'_>) -> rusqlite::Result<crate::model::ActivityEvent> {
    Ok(crate::model::ActivityEvent {
        id: row.get(0)?,
        child_id: row.get(1)?,
        hostname: row.get(2)?,
        display_host: row.get(3)?,
        app_id: row.get(4)?,
        result: row.get(5)?,
        reason: row.get(6)?,
        source: row.get(7)?,
        created_at: row.get(8)?,
    })
}

pub fn pending_request_count(connection: &Connection) -> Result<i64> {
    Ok(connection.query_row("SELECT COUNT(*) FROM access_requests WHERE status = 'pending'", [], |row| row.get(0))?)
}
