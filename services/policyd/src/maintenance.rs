use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Utc;
use rusqlite::params;

use crate::db;
use crate::policy::access_state;
use crate::schedule::{local_day, parse_timezone};
use crate::state::AppState;
use crate::store;

/// Enforce schedules and daily limits against real login sessions, and accrue
/// usage while a child is signed in. Runs every 30 seconds.
pub async fn run(state: Arc<AppState>) {
    let mut interval = tokio::time::interval(Duration::from_secs(30));
    let mut terminations: HashMap<i64, Instant> = HashMap::new();
    let mut ticks: u64 = 0;
    loop {
        interval.tick().await;
        if let Err(error) = tick(&state, &mut terminations) {
            eprintln!("safeguard-policyd: maintenance tick failed: {error}");
        }
        ticks = ticks.wrapping_add(1);
        if ticks % 120 == 0 {
            if let Ok(connection) = state.db() {
                if let Err(error) = db::prune(&connection) {
                    eprintln!("safeguard-policyd: retention pruning failed: {error}");
                }
            }
        }
    }
}

fn tick(state: &Arc<AppState>, terminations: &mut HashMap<i64, Instant>) -> anyhow::Result<()> {
    let sessions = active_logind_users();
    let connection = state.db()?;
    let children = store::children(&connection)?;
    let now = Utc::now();
    let mut actions: Vec<(i64, String, String)> = Vec::new();

    for child in &children {
        let access = access_state(&connection, child, now);
        let tz = match parse_timezone(&access.timezone) {
            Some(tz) => tz,
            None => continue,
        };
        let day = local_day(now.with_timezone(&tz));
        if sessions.contains(&child.username) {
            connection.execute(
                "INSERT INTO usage_days(child_id, day, seconds) VALUES (?1, ?2, 30)
                 ON CONFLICT(child_id, day) DO UPDATE SET seconds = seconds + 30",
                params![child.id, day],
            )?;
            if !access.allowed {
                let reason = access.reason.unwrap_or_else(|| "policy_error".into());
                actions.push((child.id, child.username.clone(), reason));
            }
        }
    }
    drop(connection);

    for (child_id, username, reason) in actions {
        let last = terminations.get(&child_id).copied();
        if last.is_some_and(|instant| instant.elapsed() < Duration::from_secs(60)) {
            continue;
        }
        terminations.insert(child_id, Instant::now());
        if let Err(error) = state.system.terminate_user(&username) {
            eprintln!("safeguard-policyd: could not end session for {username}: {error}");
        }
        if let Ok(connection) = state.db() {
            db::log_security(
                &connection,
                "session_enforced",
                &format!("Ended the session for {username}: {reason}"),
            );
        }
    }
    Ok(())
}

/// Parse `loginctl list-sessions --no-legend` for usernames with an active
/// session. If logind is unavailable (development container), no usage is
/// accrued and no session termination is attempted.
fn active_logind_users() -> HashSet<String> {
    let output = match std::process::Command::new("loginctl")
        .args(["list-sessions", "--no-legend", "--no-pager"])
        .output()
    {
        Ok(output) if output.status.success() => output,
        _ => return HashSet::new(),
    };
    let mut users = HashSet::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() >= 3 {
            users.insert(fields[2].to_string());
        }
    }
    users
}
