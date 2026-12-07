use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

use chrono::{DateTime, Duration as ChronoDuration, TimeZone, Utc};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use sg_common::normalize::{display_host, normalize_hostname};
use sg_common::peercred::PeerCred;

use crate::api::{now, parse, to_value};
use crate::error::{AppError, AppResult};
use crate::model::{
    AccessRequest, ActivityEvent, AppInfo, AppReport, AuthStatus, HostReport, LoginResult,
    Overview, OverviewCounts, Report, ReportDay, ReportTotals, Schedule, SiteValidation,
    TodayUsage, WebsiteRule,
};
use crate::policy::access_state;
use crate::schedule::{local_day, parse_timezone, validate_windows};
use crate::state::AppState;
use crate::store;
use crate::backup::BackupBundle;
use crate::{api, auth, backup, db};

pub fn handle(
    state: &Arc<AppState>,
    peer: PeerCred,
    method: &str,
    params: Value,
    token: Option<&str>,
) -> AppResult<Value> {
    match method {
        "health.ping" => {
            let connection = state.db()?;
            let complete = db::setup_complete(&connection);
            return Ok(json!({
                "version": sg_common::VERSION,
                "uptimeSeconds": api::uptime_seconds(state),
                "setupComplete": complete,
            }));
        }
        "auth.login" => return login(state, peer, params),
        "auth.status" => {
            return Ok(to_value(match state.auth.status(token, peer.uid) {
                Some(info) => AuthStatus {
                    authenticated: true,
                    username: Some(info.username),
                    expires_at: Some(info.expires_at.to_rfc3339()),
                },
                None => AuthStatus { authenticated: false, username: None, expires_at: None },
            })?);
        }
        "auth.logout" => {
            if let Some(token) = token {
                state.auth.revoke(token);
            }
            return Ok(json!({ "ok": true }));
        }
        "auth.changePassword" => {
            let info = require_auth(state, peer, token, true)?;
            return change_password(state, &info.username, params);
        }
        _ => {}
    }

    if !method.starts_with("admin.") {
        return Err(AppError::not_found("Unknown admin method"));
    }
    let info = require_auth(state, peer, token, fresh_required(method))?;

    match method {
        "admin.overview" => overview(state),
        "admin.children.list" => {
            let connection = state.db()?;
            Ok(to_value(store::children(&connection)?)?)
        }
        "admin.sites.list" => sites_list(state, params),
        "admin.sites.validate" => sites_validate(params),
        "admin.sites.add" => sites_add(state, &info.username, params),
        "admin.sites.update" => sites_update(state, &info.username, params),
        "admin.sites.remove" => sites_remove(state, &info.username, params),
        "admin.activity.websites" => activity_websites(state, params),
        "admin.apps.list" => apps_list(state, params),
        "admin.apps.setApproval" => apps_set_approval(state, &info.username, params),
        "admin.schedules.get" => schedules_get(state, params),
        "admin.schedules.set" => schedules_set(state, &info.username, params),
        "admin.schedules.extend" => schedules_extend(state, &info.username, params),
        "admin.requests.list" => requests_list(state, params),
        "admin.requests.decide" => requests_decide(state, &info.username, params),
        "admin.lock.get" => lock_get(state, params),
        "admin.lock.set" => lock_set(state, &info.username, params),
        "admin.reports.get" => reports_get(state, params),
        "admin.events.security" => security_events(state, params),
        "admin.health" => Ok(to_value(api::health(state))?),
        "admin.backup.export" => {
            let connection = state.db()?;
            Ok(to_value(backup::export(&connection)?)?)
        }
        "admin.backup.restore" => backup_restore(state, &info.username, params),
        "admin.recovery.issue" => recovery_issue(state, &info.username, params),
        _ => Err(AppError::not_found("Unknown admin method")),
    }
}

fn fresh_required(method: &str) -> bool {
    matches!(method, "admin.backup.restore" | "admin.recovery.issue")
}

fn require_auth(
    state: &Arc<AppState>,
    peer: PeerCred,
    token: Option<&str>,
    fresh_required: bool,
) -> AppResult<auth::AuthInfo> {
    let info = state.auth.authorize(token, peer.uid).map_err(|error| match error {
        auth::AuthError::FreshRequired => {
            AppError::new("fresh_auth_required", "Enter your parent password again to continue.")
        }
        _ => AppError::new("not_authenticated", "Parent authentication is required."),
    })?;
    if fresh_required && !info.fresh {
        return Err(AppError::new(
            "fresh_auth_required",
            "Enter your parent password again to continue.",
        ));
    }
    Ok(info)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginParams {
    username: String,
    password: String,
}

fn login(state: &Arc<AppState>, peer: PeerCred, params: Value) -> AppResult<Value> {
    let params: LoginParams = parse(params)?;
    let username = params.username.trim().to_string();
    if username.is_empty() || username.len() > 64 || params.password.len() > 1024 {
        return Err(invalid_credentials());
    }
    if let Some(seconds) = state.auth.retry_after(&username) {
        return Err(AppError::new(
            "rate_limited",
            format!("Too many attempts. Try again in {seconds} seconds."),
        ));
    }
    let connection = state.db()?;
    let account = store::parent_by_username(&connection, &username)?;
    let account = match account {
        Some(account) if account.uid == peer.uid => account,
        _ => {
            state.auth.record_failure(&username);
            return Err(invalid_credentials());
        }
    };
    drop(connection);

    let verified = state
        .verifier
        .verify(&username, &params.password)
        .map_err(|error| {
            eprintln!("safeguard-policyd: password verification unavailable: {error}");
            AppError::unavailable("The system password database is unavailable.")
        })?;
    if !verified {
        state.auth.record_failure(&username);
        if let Ok(connection) = state.db() {
            db::log_security(&connection, "auth_failure", &format!("Failed parent login for {username}"));
        }
        return Err(invalid_credentials());
    }
    state.auth.clear_failures(&username);
    let (token, expires_at) = state.auth.issue(&username, account.uid);
    if let Ok(connection) = state.db() {
        db::log_security(&connection, "auth_success", &format!("Parent {username} signed in"));
    }
    Ok(to_value(LoginResult {
        token,
        expires_at: expires_at.to_rfc3339(),
        username: account.username,
        display_name: account.display_name,
        role: "parent".into(),
    })?)
}

fn invalid_credentials() -> AppError {
    AppError::new("invalid_credentials", "That username or password isn't correct.")
}

fn change_password(state: &Arc<AppState>, username: &str, params: Value) -> AppResult<Value> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Params {
        current_password: String,
        new_password: String,
    }
    let params: Params = parse(params)?;
    let verified = state
        .verifier
        .verify(username, &params.current_password)
        .map_err(|_| AppError::unavailable("The system password database is unavailable."))?;
    if !verified {
        if let Ok(connection) = state.db() {
            db::log_security(&connection, "auth_failure", "Password change rejected: current password incorrect");
        }
        return Err(invalid_credentials());
    }
    validate_parent_password(&params.new_password)?;
    state
        .system
        .change_password(username, &params.new_password)
        .map_err(|error| AppError::internal("change parent password", error))?;
    if let Ok(connection) = state.db() {
        connection.execute("DELETE FROM recovery", [])?;
        let account = store::parent_by_username(&connection, username)?;
        if let Some(account) = account {
            state.auth.revoke_uid(account.uid);
        }
        db::log_security(&connection, "password_change", &format!("Parent {username} changed their password"));
    }
    Ok(json!({ "ok": true }))
}

pub fn validate_parent_password(password: &str) -> AppResult<()> {
    if password.chars().count() < 12 {
        return Err(AppError::bad_request("Use at least 12 characters for the parent password."));
    }
    if password.len() > 1024 || password.contains(':') || password.contains('\n') {
        return Err(AppError::bad_request("That password contains characters that are not supported."));
    }
    if password.chars().all(|character| character.is_ascii_digit())
        || password.chars().all(|character| character.is_alphabetic())
    {
        return Err(AppError::bad_request("Use a mix of letters, numbers or symbols."));
    }
    Ok(())
}

fn overview(state: &Arc<AppState>) -> AppResult<Value> {
    let (child, lock, schedule, today, counts, recent_blocked, recent_events, setup_complete) = {
        let connection = state.db()?;
        let child = store::children(&connection)?.into_iter().next();
        let mut lock = crate::model::LockState { locked: false, reason: None, updated_at: None };
        let mut schedule = None;
        let mut today = TodayUsage { usage_seconds: 0, limit_minutes: None, remaining_minutes: None };
        let mut counts = OverviewCounts { websites: 0, apps: 0, pending_requests: 0 };
        let mut recent_blocked = Vec::new();
        let mut recent_events = Vec::new();
        if let Some(child) = &child {
            lock = store::load_lock(&connection, child.id)?;
            schedule = Some(store::effective_schedule(&connection, child.id)?);
            let access = access_state(&connection, child, now());
            today = TodayUsage {
                usage_seconds: access.usage_seconds,
                limit_minutes: access.limit_minutes,
                remaining_minutes: access.remaining_minutes,
            };
            counts.websites = connection.query_row(
                "SELECT COUNT(*) FROM website_rules WHERE child_id = ?1 AND enabled = 1",
                params![child.id],
                |row| row.get(0),
            )?;
            let approved: HashMap<String, bool> = store::approved_apps(&connection, child.id)?;
            counts.apps = approved.values().filter(|value| **value).count() as i64;
            counts.pending_requests = connection.query_row(
                "SELECT COUNT(*) FROM access_requests WHERE child_id = ?1 AND status = 'pending'",
                params![child.id],
                |row| row.get(0),
            )?;
            recent_blocked = store::recent_blocked(&connection, 5)?;
            recent_events = store::recent_events(&connection, 8)?;
        }
        (child, lock, schedule, today, counts, recent_blocked, recent_events, db::setup_complete(&connection))
    };
    let health = api::health(state);
    Ok(to_value(Overview {
        child,
        lock,
        today,
        schedule,
        counts,
        recent_blocked,
        recent_events,
        health,
        setup_complete,
    })?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SiteListParams {
    #[serde(default)]
    child_id: Option<i64>,
    #[serde(default)]
    query: Option<String>,
}

fn sites_list(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: SiteListParams = parse(params)?;
    let query = params.query.unwrap_or_default();
    let query = if query.trim().is_empty() { None } else { Some(query.trim().to_string()) };
    let connection = state.db()?;
    Ok(to_value(store::website_rules(&connection, params.child_id, query.as_deref())?)?)
}

fn sites_validate(params: Value) -> AppResult<Value> {
    #[derive(Deserialize)]
    struct Params {
        input: String,
    }
    let params: Params = parse(params)?;
    let mut warnings = Vec::new();
    if params.input.contains('?') || params.input.matches('/').count() > 2 {
        warnings.push("Only the website name is saved. Page paths and query strings are ignored.".to_string());
    }
    match normalize_hostname(&params.input) {
        Ok(host) => Ok(to_value(SiteValidation {
            valid: true,
            hostname: Some(host.ascii),
            display_host: Some(host.unicode),
            errors: Vec::new(),
            warnings,
        })?),
        Err(error) => Ok(to_value(SiteValidation {
            valid: false,
            hostname: None,
            display_host: None,
            errors: vec![error.to_string()],
            warnings,
        })?),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SiteAddParams {
    child_id: i64,
    hostname: String,
    include_subdomains: bool,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    enabled: Option<bool>,
}

fn optional_text(value: Option<String>, max: usize) -> Option<String> {
    value
        .map(|value| db::truncate(value.trim(), max))
        .filter(|value| !value.is_empty())
}

fn sites_add(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: SiteAddParams = parse(params)?;
    let host = normalize_hostname(&params.hostname).map_err(|error| AppError::invalid_hostname(error.to_string()))?;
    let label = optional_text(params.label, 80);
    let category = optional_text(params.category, 40);
    let connection = state.db()?;
    if store::child_by_id(&connection, params.child_id)?.is_none() {
        return Err(AppError::not_found("That child profile does not exist."));
    }
    let duplicate: Option<String> = connection
        .query_row(
            "SELECT id FROM website_rules WHERE child_id = ?1 AND hostname = ?2",
            params![params.child_id, host.ascii],
            |row| row.get(0),
        )
        .optional()?;
    if duplicate.is_some() {
        return Err(AppError::conflict("That website is already on the approved list."));
    }
    let id = backup::random_rule_id();
    let timestamp = db::now();
    connection.execute(
        "INSERT INTO website_rules(id, child_id, hostname, display_host, include_subdomains, enabled, label, category, created_at, updated_at, created_by)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            id,
            params.child_id,
            host.ascii,
            host.unicode,
            params.include_subdomains as i64,
            params.enabled.unwrap_or(true) as i64,
            label,
            category,
            timestamp,
            timestamp,
            actor
        ],
    )?;
    db::log_security(&connection, "policy_change", &format!("{actor} approved {}", host.ascii));
    let rule = store::website_rule_by_id(&connection, &id)?
        .ok_or_else(|| AppError::internal("reload site", "rule missing after insert"))?;
    Ok(to_value(rule)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SiteUpdateParams {
    id: String,
    #[serde(default)]
    hostname: Option<String>,
    #[serde(default)]
    include_subdomains: Option<bool>,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    enabled: Option<bool>,
}

fn sites_update(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: SiteUpdateParams = parse(params)?;
    let connection = state.db()?;
    let existing = store::website_rule_by_id(&connection, &params.id)?
        .ok_or_else(|| AppError::not_found("That website rule no longer exists."))?;
    let host = match &params.hostname {
        Some(input) => normalize_hostname(input).map_err(|error| AppError::invalid_hostname(error.to_string()))?,
        None => sg_common::normalize::NormalizedHost {
            ascii: existing.hostname.clone(),
            unicode: existing.display_host.clone(),
        },
    };
    if host.ascii != existing.hostname {
        let duplicate: Option<String> = connection
            .query_row(
                "SELECT id FROM website_rules WHERE child_id = ?1 AND hostname = ?2 AND id != ?3",
                params![existing.child_id, host.ascii, params.id],
                |row| row.get(0),
            )
            .optional()?;
        if duplicate.is_some() {
            return Err(AppError::conflict("Another approved entry already uses that website."));
        }
    }
    let label = match params.label {
        Some(_) => optional_text(params.label, 80),
        None => existing.label,
    };
    let category = match params.category {
        Some(_) => optional_text(params.category, 40),
        None => existing.category,
    };
    let include = params.include_subdomains.unwrap_or(existing.include_subdomains);
    let enabled = params.enabled.unwrap_or(existing.enabled);
    connection.execute(
        "UPDATE website_rules SET hostname = ?1, display_host = ?2, include_subdomains = ?3, enabled = ?4,
         label = ?5, category = ?6, updated_at = ?7 WHERE id = ?8",
        params![
            host.ascii,
            host.unicode,
            include as i64,
            enabled as i64,
            label,
            category,
            db::now(),
            params.id
        ],
    )?;
    db::log_security(
        &connection,
        "policy_change",
        &format!("{actor} updated the rule for {}", host.ascii),
    );
    let rule = store::website_rule_by_id(&connection, &params.id)?
        .ok_or_else(|| AppError::not_found("That website rule no longer exists."))?;
    Ok(to_value(rule)?)
}

fn sites_remove(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    #[derive(Deserialize)]
    struct Params {
        id: String,
    }
    let params: Params = parse(params)?;
    let connection = state.db()?;
    let rule = store::website_rule_by_id(&connection, &params.id)?
        .ok_or_else(|| AppError::not_found("That website rule no longer exists."))?;
    connection.execute("DELETE FROM website_rules WHERE id = ?1", params![params.id])?;
    db::log_security(
        &connection,
        "policy_change",
        &format!("{actor} removed the rule for {}", rule.hostname),
    );
    Ok(json!({ "removed": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActivityParams {
    #[serde(default)]
    child_id: Option<i64>,
    #[serde(default)]
    result: Option<String>,
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    offset: Option<i64>,
}

fn activity_websites(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: ActivityParams = parse(params)?;
    let result = match params.result.as_deref() {
        Some("allowed") => Some("allowed"),
        Some("blocked") => Some("blocked"),
        _ => None,
    };
    let limit = params.limit.unwrap_or(50).clamp(1, 200);
    let offset = params.offset.unwrap_or(0).clamp(0, 100_000);
    let connection = state.db()?;
    let total: i64 = connection.query_row(
        "SELECT COUNT(*) FROM events
         WHERE kind = 'web' AND (?1 IS NULL OR child_id = ?1) AND (?2 IS NULL OR result = ?2)",
        params![params.child_id, result],
        |row| row.get(0),
    )?;
    let mut statement = connection.prepare(
        "SELECT id, child_id, hostname, display_host, app_id, result, reason, source, created_at
         FROM events
         WHERE kind = 'web' AND (?1 IS NULL OR child_id = ?1) AND (?2 IS NULL OR result = ?2)
         ORDER BY id DESC LIMIT ?3 OFFSET ?4",
    )?;
    let rows = statement.query_map(params![params.child_id, result, limit, offset], store::event_from_row)?;
    let events: Vec<ActivityEvent> = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({ "events": events, "total": total }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppsParams {
    child_id: i64,
}

fn apps_list(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: AppsParams = parse(params)?;
    let connection = state.db()?;
    let child = store::child_by_id(&connection, params.child_id)?
        .ok_or_else(|| AppError::not_found("That child profile does not exist."))?;
    let approvals = store::approved_apps(&connection, child.id)?;
    let apps: Vec<AppInfo> = state
        .catalog
        .apps
        .iter()
        .map(|app| AppInfo {
            id: app.id.clone(),
            name: app.name.clone(),
            description: app.description.clone(),
            category: app.category.clone(),
            icon: app.icon.clone(),
            approved: approvals.get(&app.id).copied().unwrap_or(false),
        })
        .collect();
    Ok(to_value(apps)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppApprovalParams {
    child_id: i64,
    app_id: String,
    approved: bool,
}

fn apps_set_approval(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: AppApprovalParams = parse(params)?;
    let app = state
        .catalog
        .get(&params.app_id)
        .ok_or_else(|| AppError::not_found("That application is not installed."))?;
    let connection = state.db()?;
    if store::child_by_id(&connection, params.child_id)?.is_none() {
        return Err(AppError::not_found("That child profile does not exist."));
    }
    connection.execute(
        "INSERT INTO app_approvals(child_id, app_id, approved, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(child_id, app_id) DO UPDATE SET approved = excluded.approved, updated_at = excluded.updated_at",
        params![params.child_id, params.app_id, params.approved as i64, db::now()],
    )?;
    db::log_security(
        &connection,
        "app_approval",
        &format!(
            "{actor} {} {}{}",
            if params.approved { "approved" } else { "blocked" },
            app.name,
            ""
        ),
    );
    Ok(to_value(AppInfo {
        id: app.id.clone(),
        name: app.name.clone(),
        description: app.description.clone(),
        category: app.category.clone(),
        icon: app.icon.clone(),
        approved: params.approved,
    })?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScheduleParams {
    child_id: i64,
}

fn schedules_get(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: ScheduleParams = parse(params)?;
    let connection = state.db()?;
    let schedule = store::effective_schedule(&connection, params.child_id)?;
    Ok(to_value(schedule)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScheduleSetParams {
    child_id: i64,
    enabled: bool,
    timezone: String,
    daily_limit_minutes: Option<i64>,
    windows: Vec<crate::model::ScheduleWindow>,
}

fn schedules_set(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: ScheduleSetParams = parse(params)?;
    if parse_timezone(&params.timezone).is_none() {
        return Err(AppError::bad_request("Choose a valid timezone."));
    }
    if let Some(minutes) = params.daily_limit_minutes {
        if !(0..=1440).contains(&minutes) {
            return Err(AppError::bad_request("The daily limit must be between 0 and 1440 minutes."));
        }
    }
    validate_windows(&params.windows).map_err(AppError::bad_request)?;
    let mut connection = state.db()?;
    if store::child_by_id(&connection, params.child_id)?.is_none() {
        return Err(AppError::not_found("That child profile does not exist."));
    }
    let transaction = connection.transaction()?;
    transaction.execute(
        "INSERT INTO schedules(child_id, enabled, timezone, daily_limit_minutes, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(child_id) DO UPDATE SET enabled = excluded.enabled, timezone = excluded.timezone,
           daily_limit_minutes = excluded.daily_limit_minutes, updated_at = excluded.updated_at",
        params![
            params.child_id,
            params.enabled as i64,
            params.timezone,
            params.daily_limit_minutes,
            db::now()
        ],
    )?;
    transaction.execute("DELETE FROM schedule_windows WHERE child_id = ?1", params![params.child_id])?;
    for window in &params.windows {
        transaction.execute(
            "INSERT INTO schedule_windows(child_id, weekday, start_time, end_time) VALUES (?1, ?2, ?3, ?4)",
            params![params.child_id, window.weekday, window.start, window.end],
        )?;
    }
    transaction.execute(
        "INSERT INTO settings(key, value) VALUES ('timezone', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![params.timezone],
    )?;
    transaction.commit()?;
    db::log_security(&connection, "policy_change", &format!("{actor} updated the child schedule"));
    let schedule: Schedule = store::effective_schedule(&connection, params.child_id)?;
    Ok(to_value(schedule)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExtendParams {
    child_id: i64,
    minutes: i64,
}

fn schedules_extend(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: ExtendParams = parse(params)?;
    if !(1..=240).contains(&params.minutes) {
        return Err(AppError::bad_request("Extensions must be between 1 and 240 minutes."));
    }
    let connection = state.db()?;
    if store::child_by_id(&connection, params.child_id)?.is_none() {
        return Err(AppError::not_found("That child profile does not exist."));
    }
    let now = Utc::now();
    let expires = now + ChronoDuration::minutes(params.minutes);
    connection.execute(
        "INSERT INTO temp_exceptions(child_id, kind, hostname, minutes, expires_at, created_at, created_by)
         VALUES (?1, 'usage_extension', NULL, ?2, ?3, ?4, ?5)",
        params![
            params.child_id,
            params.minutes,
            expires.to_rfc3339(),
            now.to_rfc3339(),
            actor
        ],
    )?;
    db::log_security(
        &connection,
        "policy_change",
        &format!("{actor} extended computer time by {} minutes", params.minutes),
    );
    Ok(json!({ "extendedUntil": expires.to_rfc3339() }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestsListParams {
    #[serde(default)]
    status: Option<String>,
}

fn requests_list(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: RequestsListParams = parse(params)?;
    let status = match params.status.as_deref() {
        Some("pending") => Some("pending"),
        Some("approved") => Some("approved"),
        Some("denied") => Some("denied"),
        Some("all") | None => None,
        _ => None,
    };
    let connection = state.db()?;
    let mut statement = connection.prepare(
        "SELECT r.id, r.child_id, a.username, r.hostname, r.display_host, r.note, r.status,
                r.requested_at, r.decided_at, r.decided_by, r.resulting_rule_id
         FROM access_requests r JOIN accounts a ON a.id = r.child_id
         WHERE (?1 IS NULL OR r.status = ?1)
         ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.requested_at DESC
         LIMIT 500",
    )?;
    let rows = statement.query_map(params![status], |row| {
        Ok(AccessRequest {
            id: row.get(0)?,
            child_id: row.get(1)?,
            child_username: row.get(2)?,
            hostname: row.get(3)?,
            display_host: row.get(4)?,
            note: row.get(5)?,
            status: row.get(6)?,
            requested_at: row.get(7)?,
            decided_at: row.get(8)?,
            decided_by: row.get(9)?,
            resulting_rule_id: row.get(10)?,
        })
    })?;
    Ok(to_value(rows.collect::<rusqlite::Result<Vec<_>>>()?)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestDecisionParams {
    id: i64,
    approve: bool,
    #[serde(default)]
    include_subdomains: Option<bool>,
    #[serde(default)]
    label: Option<String>,
}

fn requests_decide(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: RequestDecisionParams = parse(params)?;
    let mut connection = state.db()?;
    let request = connection
        .query_row(
            "SELECT r.id, r.child_id, a.username, r.hostname, r.display_host, r.note, r.status,
                    r.requested_at, r.decided_at, r.decided_by, r.resulting_rule_id
             FROM access_requests r JOIN accounts a ON a.id = r.child_id WHERE r.id = ?1",
            params![params.id],
            |row| {
                Ok(AccessRequest {
                    id: row.get(0)?,
                    child_id: row.get(1)?,
                    child_username: row.get(2)?,
                    hostname: row.get(3)?,
                    display_host: row.get(4)?,
                    note: row.get(5)?,
                    status: row.get(6)?,
                    requested_at: row.get(7)?,
                    decided_at: row.get(8)?,
                    decided_by: row.get(9)?,
                    resulting_rule_id: row.get(10)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::not_found("That access request no longer exists."))?;
    if request.status != "pending" {
        return Err(AppError::conflict("That request has already been reviewed."));
    }
    let timestamp = db::now();
    if !params.approve {
        connection.execute(
            "UPDATE access_requests SET status = 'denied', decided_at = ?1, decided_by = ?2 WHERE id = ?3",
            params![timestamp, actor, request.id],
        )?;
        db::log_security(&connection, "policy_change", &format!("{actor} declined a request for {}", request.hostname));
        let updated = reload_request(&connection, request.id)?;
        return Ok(json!({ "request": updated, "rule": null }));
    }

    let normalized = normalize_hostname(&request.hostname)
        .map_err(|error| AppError::invalid_hostname(format!("This request is no longer valid: {error}")))?;
    let include = params.include_subdomains.unwrap_or(false);
    let label = optional_text(params.label, 80).unwrap_or_else(|| normalized.ascii.clone());
    let existing: Option<String> = connection
        .query_row(
            "SELECT id FROM website_rules WHERE child_id = ?1 AND hostname = ?2",
            params![request.child_id, normalized.ascii],
            |row| row.get(0),
        )
        .optional()?;
    let rule_id = if let Some(id) = existing {
        connection.execute(
            "UPDATE website_rules SET enabled = 1, include_subdomains = ?1, updated_at = ?2 WHERE id = ?3",
            params![include as i64, timestamp, id],
        )?;
        id
    } else {
        let id = backup::random_rule_id();
        connection.execute(
            "INSERT INTO website_rules(id, child_id, hostname, display_host, include_subdomains, enabled, label, category, created_at, updated_at, created_by)
             VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, 'Requested', ?7, ?8, ?9)",
            params![
                id,
                request.child_id,
                normalized.ascii,
                normalized.unicode,
                include as i64,
                label,
                timestamp,
                timestamp,
                actor
            ],
        )?;
        id
    };
    connection.execute(
        "UPDATE access_requests SET status = 'approved', decided_at = ?1, decided_by = ?2, resulting_rule_id = ?3 WHERE id = ?4",
        params![timestamp, actor, rule_id, request.id],
    )?;
    db::log_security(
        &connection,
        "policy_change",
        &format!("{actor} approved {} from an access request", normalized.ascii),
    );
    let rule: Option<WebsiteRule> = store::website_rule_by_id(&connection, &rule_id)?;
    let updated = reload_request(&connection, request.id)?;
    let _ = &mut connection;
    Ok(json!({ "request": updated, "rule": rule }))
}

fn reload_request(connection: &rusqlite::Connection, id: i64) -> AppResult<AccessRequest> {
    Ok(connection.query_row(
        "SELECT r.id, r.child_id, a.username, r.hostname, r.display_host, r.note, r.status,
                r.requested_at, r.decided_at, r.decided_by, r.resulting_rule_id
         FROM access_requests r JOIN accounts a ON a.id = r.child_id WHERE r.id = ?1",
        params![id],
        |row| {
            Ok(AccessRequest {
                id: row.get(0)?,
                child_id: row.get(1)?,
                child_username: row.get(2)?,
                hostname: row.get(3)?,
                display_host: row.get(4)?,
                note: row.get(5)?,
                status: row.get(6)?,
                requested_at: row.get(7)?,
                decided_at: row.get(8)?,
                decided_by: row.get(9)?,
                resulting_rule_id: row.get(10)?,
            })
        },
    )?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockParams {
    child_id: i64,
}

fn lock_get(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: LockParams = parse(params)?;
    let connection = state.db()?;
    Ok(to_value(store::load_lock(&connection, params.child_id)?)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LockSetParams {
    child_id: i64,
    locked: bool,
    #[serde(default)]
    reason: Option<String>,
}

fn lock_set(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: LockSetParams = parse(params)?;
    let connection = state.db()?;
    let child = store::child_by_id(&connection, params.child_id)?
        .ok_or_else(|| AppError::not_found("That child profile does not exist."))?;
    let reason = optional_text(params.reason, 120);
    connection.execute(
        "INSERT INTO locks(child_id, locked, reason, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(child_id) DO UPDATE SET locked = excluded.locked, reason = excluded.reason, updated_at = excluded.updated_at",
        params![child.id, params.locked as i64, reason, db::now()],
    )?;
    if params.locked {
        let _ = state.system.terminate_user(&child.username);
    }
    db::log_security(
        &connection,
        "lock",
        &format!("{actor} {} Child Mode", if params.locked { "locked" } else { "unlocked" }),
    );
    Ok(to_value(store::load_lock(&connection, child.id)?)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportParams {
    days: i64,
}

fn reports_get(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: ReportParams = parse(params)?;
    let days = params.days.clamp(1, 90);
    let connection = state.db()?;
    let Some(child) = store::children(&connection)?.into_iter().next() else {
        return Ok(to_value(Report {
            days,
            daily: Vec::new(),
            top_hosts: Vec::new(),
            apps: Vec::new(),
            totals: ReportTotals { usage_seconds: 0, allowed: 0, blocked: 0, launches: 0 },
        })?);
    };
    let schedule = store::effective_schedule(&connection, child.id)?;
    let tz = parse_timezone(&schedule.timezone).unwrap_or(chrono_tz::UTC);
    let now_local = Utc::now().with_timezone(&tz);
    let today = now_local.date_naive();
    let start = today - ChronoDuration::days(days - 1);
    let mut daily: BTreeMap<String, ReportDay> = BTreeMap::new();
    for offset in 0..days {
        let date = start + ChronoDuration::days(offset);
        let key = date.format("%Y-%m-%d").to_string();
        daily.insert(key.clone(), ReportDay { date: key, usage_seconds: 0, allowed: 0, blocked: 0 });
    }
    let start_text = start.format("%Y-%m-%d").to_string();
    {
        let mut statement = connection.prepare(
            "SELECT day, seconds FROM usage_days WHERE child_id = ?1 AND day >= ?2",
        )?;
        let rows = statement.query_map(params![child.id, start_text], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })?;
        for row in rows {
            let (day, seconds) = row?;
            if let Some(entry) = daily.get_mut(&day) {
                entry.usage_seconds = seconds;
            }
        }
    }

    let start_utc = tz
        .from_local_datetime(&start.and_hms_opt(0, 0, 0).unwrap_or_default())
        .single()
        .map(|value| value.with_timezone(&Utc))
        .unwrap_or_else(|| Utc::now() - ChronoDuration::days(days + 1));
    let mut hosts: HashMap<String, (i64, i64)> = HashMap::new();
    let mut apps: HashMap<String, i64> = HashMap::new();
    let mut allowed_total = 0i64;
    let mut blocked_total = 0i64;
    let mut launches_total = 0i64;
    {
        let mut statement = connection.prepare(
            "SELECT kind, hostname, result, app_id, created_at FROM events
             WHERE child_id = ?1 AND created_at >= ?2 AND kind IN ('web', 'app_launch')",
        )?;
        let rows = statement.query_map(params![child.id, start_utc.to_rfc3339()], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, String>(4)?,
            ))
        })?;
        for row in rows {
            let (kind, hostname, result, app_id, created_at) = row?;
            let Ok(parsed) = DateTime::parse_from_rfc3339(&created_at) else {
                continue;
            };
            let day = local_day(parsed.with_timezone(&tz));
            if kind == "web" {
                if let Some(entry) = daily.get_mut(&day) {
                    if result == "allowed" {
                        entry.allowed += 1;
                        allowed_total += 1;
                    } else {
                        entry.blocked += 1;
                        blocked_total += 1;
                    }
                }
                if let Some(host) = hostname {
                    let counts = hosts.entry(host).or_insert((0, 0));
                    if result == "allowed" {
                        counts.0 += 1;
                    } else {
                        counts.1 += 1;
                    }
                }
            } else if kind == "app_launch" {
                if let Some(app_id) = app_id {
                    *apps.entry(app_id).or_insert(0) += 1;
                    launches_total += 1;
                }
            }
        }
    }

    let mut top_hosts: Vec<HostReport> = hosts
        .into_iter()
        .map(|(hostname, (allowed, blocked))| HostReport {
            display_host: display_host(&hostname),
            hostname,
            allowed,
            blocked,
        })
        .collect();
    top_hosts.sort_by(|left, right| {
        (right.allowed + right.blocked)
            .cmp(&(left.allowed + left.blocked))
            .then_with(|| left.hostname.cmp(&right.hostname))
    });
    top_hosts.truncate(8);

    let app_reports: Vec<AppReport> = state
        .catalog
        .apps
        .iter()
        .map(|app| AppReport {
            app_id: app.id.clone(),
            name: app.name.clone(),
            launches: apps.get(&app.id).copied().unwrap_or(0),
        })
        .collect();

    let usage_total: i64 = daily.values().map(|entry| entry.usage_seconds).sum();
    Ok(to_value(Report {
        days,
        daily: daily.into_values().collect(),
        top_hosts,
        apps: app_reports,
        totals: ReportTotals {
            usage_seconds: usage_total,
            allowed: allowed_total,
            blocked: blocked_total,
            launches: launches_total,
        },
    })?)
}

#[derive(Deserialize)]
struct SecurityParams {
    #[serde(default)]
    limit: Option<i64>,
}

fn security_events(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: SecurityParams = parse(params)?;
    let limit = params.limit.unwrap_or(50).clamp(1, 200);
    let connection = state.db()?;
    let mut statement = connection.prepare(
        "SELECT id, kind, detail, created_at FROM security_events ORDER BY id DESC LIMIT ?1",
    )?;
    let rows = statement.query_map(params![limit], |row| {
        Ok(json!({
            "id": row.get::<_, i64>(0)?,
            "kind": row.get::<_, String>(1)?,
            "detail": row.get::<_, String>(2)?,
            "createdAt": row.get::<_, String>(3)?,
        }))
    })?;
    Ok(Value::Array(rows.collect::<rusqlite::Result<Vec<_>>>()?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RestoreParams {
    bundle: BackupBundle,
}

fn backup_restore(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: RestoreParams = parse(params)?;
    let mut connection = state.db()?;
    let validated = backup::validate(&params.bundle, &state.catalog, &connection)?;
    let site_count = validated.sites;
    let schedule_count = validated.schedules;
    backup::apply(&mut connection, validated)?;
    db::log_security(
        &connection,
        "backup_restore",
        &format!("{actor} restored a policy backup ({site_count} websites, {schedule_count} schedules)"),
    );
    Ok(json!({ "restored": true, "sites": site_count, "schedules": schedule_count }))
}

#[derive(Deserialize)]
struct RecoveryIssueParams {
    password: String,
}

fn recovery_issue(state: &Arc<AppState>, actor: &str, params: Value) -> AppResult<Value> {
    let params: RecoveryIssueParams = parse(params)?;
    let verified = state
        .verifier
        .verify(actor, &params.password)
        .map_err(|_| AppError::unavailable("The system password database is unavailable."))?;
    if !verified {
        let _ = state.auth.record_failure(actor);
        return Err(invalid_credentials());
    }
    state.auth.clear_failures(actor);
    let code = auth::generate_recovery_code();
    let hash = auth::hash_recovery_code(&code).map_err(|error| AppError::internal("recovery code", error))?;
    let connection = state.db()?;
    connection.execute(
        "INSERT INTO recovery(id, code_hash, created_at) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash, created_at = excluded.created_at",
        params![hash, db::now()],
    )?;
    db::log_security(&connection, "recovery_issue", &format!("{actor} generated a recovery code"));
    Ok(json!({ "code": code }))
}
