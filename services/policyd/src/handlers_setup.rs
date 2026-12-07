use std::sync::Arc;

use rusqlite::params;
use serde::Deserialize;
use serde_json::{json, Value};
use sg_common::normalize::normalize_hostname;
use sg_common::peercred::PeerCred;

use crate::api::{parse, to_value};
use crate::auth;
use crate::error::{AppError, AppResult};
use crate::handlers_admin::validate_parent_password;
use crate::model::{AppInfo, SetupStatus};
use crate::nft;
use crate::schedule::{parse_timezone, validate_windows};
use crate::state::AppState;
use crate::store;
use crate::{backup, db};

pub fn handle(state: &Arc<AppState>, peer: PeerCred, method: &str, params: Value) -> AppResult<Value> {
    if !state.is_setup_peer(peer.uid) {
        return Err(AppError::forbidden("First-time setup is only available to the setup session"));
    }
    match method {
        "setup.status" => status(state, peer),
        "setup.catalog" => catalog(state),
        "setup.parent.create" => parent_create(state, params),
        "setup.child.create" => child_create(state, params),
        "setup.configure" => configure(state, params),
        "setup.finish" => finish(state),
        "setup.recovery" => recovery(state, params),
        _ => Err(AppError::not_found("Unknown setup method")),
    }
}

fn complete(state: &Arc<AppState>) -> AppResult<bool> {
    let connection = state.db()?;
    Ok(db::setup_complete(&connection))
}

fn status(state: &Arc<AppState>, peer: PeerCred) -> AppResult<Value> {
    let connection = state.db()?;
    let complete = db::setup_complete(&connection);
    let parent = store::first_parent(&connection)?;
    let child = store::children(&connection)?.into_iter().next();
    let has_recovery: bool = connection
        .query_row("SELECT COUNT(*) FROM recovery", [], |row| row.get::<_, i64>(0))
        .map(|count| count > 0)
        .unwrap_or(false);
    Ok(to_value(SetupStatus {
        complete,
        parent_exists: parent.is_some(),
        child_exists: child.is_some(),
        parent_username: parent.map(|account| account.username),
        child_username: child.map(|child| child.username),
        timezone: db::timezone(&connection),
        setup_allowed: state.is_setup_peer(peer.uid) && !complete,
        recovery_allowed: complete && has_recovery && state.is_setup_peer(peer.uid),
    })?)
}

fn catalog(state: &Arc<AppState>) -> AppResult<Value> {
    if complete(state)? {
        return Err(AppError::forbidden("Setup is already complete"));
    }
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
            approved: false,
        })
        .collect();
    Ok(json!({ "apps": apps }))
}

const RESERVED: &[&str] = &[
    "root",
    "daemon",
    "bin",
    "sys",
    "sync",
    "games",
    "man",
    "lp",
    "mail",
    "news",
    "uucp",
    "proxy",
    "www-data",
    "backup",
    "list",
    "irc",
    "nobody",
    "systemd",
    "systemd-network",
    "systemd-resolve",
    "messagebus",
    "sshd",
    "safeguard-setup",
    "safeguard-broker",
    "safeguard",
    "admin",
];

fn validate_username(value: &str) -> AppResult<String> {
    let username = value.trim();
    let mut characters = username.chars();
    let first_ok = characters.next().is_some_and(|character| character.is_ascii_lowercase());
    if !first_ok
        || username.len() < 3
        || username.len() > 32
        || !username
            .chars()
            .all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '_' || character == '-')
    {
        return Err(AppError::bad_request(
            "Use 3–32 lowercase letters, numbers, underscores or hyphens, starting with a letter.",
        ));
    }
    if RESERVED.contains(&username) {
        return Err(AppError::bad_request("That account name is reserved by the system."));
    }
    Ok(username.to_string())
}

fn validate_display_name(value: &str) -> AppResult<String> {
    let name = value.trim();
    if name.is_empty() || name.chars().count() > 64 || name.chars().any(|character| character.is_control()) {
        return Err(AppError::bad_request("Enter a display name of 1–64 characters."));
    }
    Ok(name.to_string())
}

fn validate_password(value: &str, minimum: usize) -> AppResult<()> {
    if value.chars().count() < minimum {
        return Err(AppError::bad_request(format!(
            "Use at least {minimum} characters for this password."
        )));
    }
    if value.len() > 1024 || value.contains(':') || value.contains('\n') {
        return Err(AppError::bad_request("That password contains unsupported characters."));
    }
    if value.chars().all(|character| character.is_ascii_digit()) {
        return Err(AppError::bad_request("Use a password that is not only digits."));
    }
    Ok(())
}

fn ensure_setup_open(state: &Arc<AppState>) -> AppResult<()> {
    if complete(state)? {
        return Err(AppError::forbidden("Setup is already complete"));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParentParams {
    username: String,
    display_name: String,
    password: String,
}

fn parent_create(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    ensure_setup_open(state)?;
    let params: ParentParams = parse(params)?;
    let username = validate_username(&params.username)?;
    let display_name = validate_display_name(&params.display_name)?;
    validate_parent_password(&params.password)?;
    {
        let connection = state.db()?;
        if store::account_count(&connection, "parent")? > 0 {
            return Err(AppError::conflict("A parent account already exists."));
        }
    }
    if state.system.uid_of(&username).map_err(|error| AppError::internal("lookup account", error))?.is_some() {
        return Err(AppError::conflict("An account with that name already exists on this computer."));
    }
    let uid = state
        .system
        .create_user(&username, &display_name, &params.password, &["safeguard-admin", "sudo"], Some("/etc/skel-parent"))
        .map_err(|error| AppError::new("account_creation_failed", format!("The parent account could not be created: {error}")))?;
    let connection = state.db()?;
    if let Err(error) = connection.execute(
        "INSERT INTO accounts(username, display_name, role, linux_uid, created_at) VALUES (?1, ?2, 'parent', ?3, ?4)",
        params![username, display_name, uid as i64, db::now()],
    ) {
        drop(connection);
        let _ = state.system.delete_user(&username);
        return Err(AppError::internal("create parent", error));
    }
    db::log_security(&connection, "setup_parent", &format!("Created parent account {username}"));
    Ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChildParams {
    username: String,
    display_name: String,
    password: String,
}

fn child_create(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    ensure_setup_open(state)?;
    let params: ChildParams = parse(params)?;
    let username = validate_username(&params.username)?;
    let display_name = validate_display_name(&params.display_name)?;
    validate_password(&params.password, 8)?;
    {
        let connection = state.db()?;
        if store::account_count(&connection, "parent")? == 0 {
            return Err(AppError::bad_request("Create the parent account first."));
        }
        if store::account_count(&connection, "child")? > 0 {
            return Err(AppError::conflict("A child profile already exists. More profiles can be added from the parent dashboard in a future release."));
        }
    }
    if state.system.uid_of(&username).map_err(|error| AppError::internal("lookup account", error))?.is_some() {
        return Err(AppError::conflict("An account with that name already exists on this computer."));
    }

    // Create the Linux account with a random temporary password, lock it, and
    // only set the parent-chosen password after the UID is in the nftables
    // ruleset and child-users. The account is therefore never a usable login
    // outside the broker, even during the setup transaction.
    let pending_password = auth::generate_recovery_code();
    let uid = state
        .system
        .create_user(&username, &display_name, &pending_password, &["safeguard-child"], Some("/etc/skel-child"))
        .map_err(|error| {
            AppError::new(
                "account_creation_failed",
                format!("The child account could not be created: {error}"),
            )
        })?;
    if let Err(error) = state.system.lock_user(&username, true) {
        let _ = state.system.delete_user(&username);
        return Err(AppError::internal("lock child account", error));
    }
    let connection = state.db()?;
    if let Err(error) = connection.execute(
        "INSERT INTO accounts(username, display_name, role, linux_uid, created_at) VALUES (?1, ?2, 'child', ?3, ?4)",
        params![username, display_name, uid as i64, db::now()],
    ) {
        drop(connection);
        let cleanup = rollback_child(state, &username, uid);
        return Err(AppError::new(
            "create_child_failed",
            format!("The child account could not be recorded: {error}{}", cleanup_note(cleanup)),
        ));
    }
    if let Err(error) = nft::refresh_network_state(&connection, &state.paths) {
        drop(connection);
        let cleanup = rollback_child(state, &username, uid);
        return Err(AppError::new(
            "network_policy_failed",
            format!("Network enforcement could not be applied: {error}{}", cleanup_note(cleanup)),
        ));
    }
    if let Err(error) = state.system.change_password(&username, &params.password) {
        drop(connection);
        let cleanup = rollback_child(state, &username, uid);
        return Err(AppError::new(
            "account_password_failed",
            format!("The child password could not be set: {error}{}", cleanup_note(cleanup)),
        ));
    }
    if let Err(error) = state.system.lock_user(&username, false) {
        // Do not roll back here. If userdel fails, a rollback would remove the
        // DB row, child-users entry and nft rule while the Linux account may
        // still be unlocked with the real password. Keep enforcement in place,
        // try to re-lock, and let the parent retry or repair from setup.
        let _ = state.system.lock_user(&username, true);
        return Err(AppError::new(
            "account_created_locked",
            format!("The child account was created and its enforcement kept, but it could not be unlocked: {error}. Retry finish or repair the account."),
        ));
    }
    db::log_security(&connection, "setup_child", &format!("Created child account {username}"));
    let child = store::child_by_uid(&connection, uid)?
        .ok_or_else(|| AppError::internal("load child", "child missing after creation"))?;
    Ok(to_value(child)?)
}

/// Undo a failed child provisioning attempt. Deletion is attempted before the
/// DB/rules are removed: if the Linux account cannot be deleted, keeping its DB
/// row, child-users entry and nft drop rule is safer than leaving an unlocked
/// account outside the child list. Returns an error describing incomplete
/// cleanup for the caller's message.
fn rollback_child(state: &Arc<AppState>, username: &str, uid: u32) -> Result<(), String> {
    state.system.delete_user(username)?;
    if let Ok(connection) = state.db() {
        connection
            .execute("DELETE FROM accounts WHERE linux_uid = ?1", params![uid as i64])
            .map_err(|error| format!("the database row could not be removed: {error}"))?;
    }
    if let Ok(connection) = state.db() {
        nft::refresh_network_state(&connection, &state.paths)
            .map_err(|error| format!("network rules could not be refreshed: {error}"))?;
    }
    Ok(())
}

fn cleanup_note(result: Result<(), String>) -> String {
    match result {
        Ok(()) => String::new(),
        Err(error) => format!(" Cleanup is incomplete; do not let the child log in: {error}"),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetupSite {
    hostname: String,
    include_subdomains: bool,
    #[serde(default)]
    label: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetupSchedule {
    enabled: bool,
    daily_limit_minutes: Option<i64>,
    windows: Vec<crate::model::ScheduleWindow>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConfigureParams {
    timezone: String,
    sites: Vec<SetupSite>,
    approved_app_ids: Vec<String>,
    #[serde(default)]
    schedule: Option<SetupSchedule>,
}

fn configure(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    ensure_setup_open(state)?;
    let params: ConfigureParams = parse(params)?;
    if parse_timezone(&params.timezone).is_none() {
        return Err(AppError::bad_request("Choose a valid timezone."));
    }
    if params.sites.len() > 100 {
        return Err(AppError::bad_request("Add at most 100 websites during setup."));
    }
    let mut normalized_sites = Vec::new();
    for site in &params.sites {
        let host = normalize_hostname(&site.hostname).map_err(|error| AppError::invalid_hostname(error.to_string()))?;
        normalized_sites.push((host, site.include_subdomains, site.label.clone()));
    }
    if params.approved_app_ids.len() > state.catalog.apps.len() {
        return Err(AppError::bad_request("Unknown applications selected."));
    }
    for app_id in &params.approved_app_ids {
        if state.catalog.get(app_id).is_none() {
            return Err(AppError::bad_request(format!("Unknown application selected: {app_id}")));
        }
    }
    if let Some(schedule) = &params.schedule {
        if let Some(minutes) = schedule.daily_limit_minutes {
            if !(0..=1440).contains(&minutes) {
                return Err(AppError::bad_request("The daily limit must be between 0 and 1440 minutes."));
            }
        }
        validate_windows(&schedule.windows).map_err(AppError::bad_request)?;
    }

    let mut connection = state.db()?;
    let child = store::children(&connection)?
        .into_iter()
        .next()
        .ok_or_else(|| AppError::bad_request("Create the child account before choosing websites."))?;

    let transaction = connection.transaction()?;
    for (host, include, label) in &normalized_sites {
        let exists: Option<String> = transaction
            .query_row(
                "SELECT id FROM website_rules WHERE child_id = ?1 AND hostname = ?2",
                params![child.id, host.ascii],
                |row| row.get(0),
            )
            .ok();
        if exists.is_none() {
            transaction.execute(
                "INSERT INTO website_rules(id, child_id, hostname, display_host, include_subdomains, enabled, label, category, created_at, updated_at, created_by)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, 'Learning', ?7, ?8, 'setup')",
                params![
                    backup::random_rule_id(),
                    child.id,
                    host.ascii,
                    host.unicode,
                    *include as i64,
                    label.as_deref().map(|value| db::truncate(value.trim(), 80)).filter(|value| !value.is_empty()),
                    db::now(),
                    db::now()
                ],
            )?;
        }
    }
    transaction.execute("DELETE FROM app_approvals WHERE child_id = ?1", params![child.id])?;
    for app_id in &params.approved_app_ids {
        transaction.execute(
            "INSERT INTO app_approvals(child_id, app_id, approved, updated_at) VALUES (?1, ?2, 1, ?3)",
            params![child.id, app_id, db::now()],
        )?;
    }
    if let Some(schedule) = &params.schedule {
        transaction.execute(
            "INSERT INTO schedules(child_id, enabled, timezone, daily_limit_minutes, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(child_id) DO UPDATE SET enabled = excluded.enabled, timezone = excluded.timezone,
               daily_limit_minutes = excluded.daily_limit_minutes, updated_at = excluded.updated_at",
            params![
                child.id,
                schedule.enabled as i64,
                params.timezone,
                schedule.daily_limit_minutes,
                db::now()
            ],
        )?;
        transaction.execute("DELETE FROM schedule_windows WHERE child_id = ?1", params![child.id])?;
        for window in &schedule.windows {
            transaction.execute(
                "INSERT INTO schedule_windows(child_id, weekday, start_time, end_time) VALUES (?1, ?2, ?3, ?4)",
                params![child.id, window.weekday, window.start, window.end],
            )?;
        }
    }
    transaction.execute(
        "INSERT INTO settings(key, value) VALUES ('timezone', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![params.timezone],
    )?;
    transaction.commit()?;
    db::log_security(&connection, "setup_configure", "Initial policy and schedule configured");
    Ok(json!({ "ok": true }))
}

fn finish(state: &Arc<AppState>) -> AppResult<Value> {
    ensure_setup_open(state)?;
    let code = auth::generate_recovery_code();
    let hash = auth::hash_recovery_code(&code).map_err(|error| AppError::internal("recovery code", error))?;
    let connection = state.db()?;
    if store::account_count(&connection, "parent")? == 0 {
        return Err(AppError::bad_request("Create the parent account first."));
    }
    if store::account_count(&connection, "child")? == 0 {
        return Err(AppError::bad_request("Create the child account first."));
    }
    connection.execute(
        "INSERT INTO recovery(id, code_hash, created_at) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash, created_at = excluded.created_at",
        params![hash, db::now()],
    )?;
    // Enforcement is a prerequisite, not a post-step: if nftables rejects the
    // ruleset, setup stays incomplete so the parent can repair it and retry.
    nft::refresh_network_state(&connection, &state.paths)
        .map_err(|error| AppError::internal("apply network policy", error))?;
    db::set_setting(&connection, "setup_complete", "1")?;
    db::log_security(&connection, "setup_complete", "First-time setup completed");
    drop(connection);

    if let Err(error) = state.system.disable_setup_autologin(&state.paths.lightdm_dropin) {
        eprintln!("safeguard-policyd: could not disable setup autologin: {error}");
    }
    if let Err(error) = state.system.restart_broker() {
        eprintln!("safeguard-policyd: broker restart after setup failed: {error}");
    }
    if let Err(error) = state.system.lock_user(&state.paths.setup_user, true) {
        eprintln!("safeguard-policyd: could not lock the setup account: {error}");
    }
    Ok(json!({ "complete": true, "recoveryCode": code }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecoveryParams {
    code: String,
    new_password: String,
}

fn recovery(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: RecoveryParams = parse(params)?;
    if !complete(state)? {
        return Err(AppError::bad_request("Setup is not complete."));
    }
    if let Some(seconds) = state.auth.retry_after("recovery") {
        return Err(AppError::new(
            "rate_limited",
            format!("Too many attempts. Try again in {seconds} seconds."),
        ));
    }
    let hash: Option<String> = {
        let connection = state.db()?;
        connection
            .query_row("SELECT code_hash FROM recovery WHERE id = 1", [], |row| row.get(0))
            .ok()
    };
    let Some(hash) = hash else {
        return Err(AppError::new("recovery_unavailable", "No recovery code is configured."));
    };
    if !auth::verify_recovery_code(params.code.trim(), &hash) {
        state.auth.record_failure("recovery");
        if let Ok(connection) = state.db() {
            db::log_security(&connection, "auth_failure", "Recovery code rejected");
        }
        return Err(AppError::new("invalid_recovery", "That recovery code is not valid."));
    }
    validate_parent_password(&params.new_password)?;
    let parent = {
        let connection = state.db()?;
        store::first_parent(&connection)?
    }
    .ok_or_else(|| AppError::not_found("No parent account exists."))?;
    // Clear any PAM lockout before changing the password. If this fails, the
    // recovery code remains valid and the password is unchanged, so the parent
    // is not left in the dead end of a successful reset that cannot log in.
    state.system.reset_faillock(&parent.username).map_err(|error| {
        eprintln!("safeguard-policyd: clear recovery lockout: {error}");
        AppError::new(
            "recovery_lockout_failed",
            "The parent account could not be released from its login lockout. The password was not changed; try again or use the root console.",
        )
    })?;
    state
        .system
        .change_password(&parent.username, &params.new_password)
        .map_err(|error| AppError::internal("recovery password change", error))?;
    let connection = state.db()?;
    connection.execute("DELETE FROM recovery", [])?;
    state.auth.revoke_uid(parent.uid);
    db::log_security(
        &connection,
        "recovery_used",
        &format!("Parent password reset with a recovery code ({})", parent.username),
    );
    drop(connection);
    // A recovery boot uses a transient LightDM autologin drop-in. Remove it and
    // re-lock the setup account so a normal reboot returns to the greeter.
    if let Err(error) = state.system.disable_setup_autologin(&state.paths.lightdm_dropin) {
        eprintln!("safeguard-policyd: could not clear recovery autologin: {error}");
    }
    if let Err(error) = state.system.lock_user(&state.paths.setup_user, true) {
        eprintln!("safeguard-policyd: could not re-lock the setup account: {error}");
    }
    Ok(json!({ "ok": true }))
}

