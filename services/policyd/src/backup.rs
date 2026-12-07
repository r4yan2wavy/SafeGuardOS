use std::collections::{BTreeMap, HashSet};

use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sg_common::normalize::normalize_hostname;

use sg_common::catalog::AppCatalog;
use crate::db;
use crate::error::{AppError, AppResult};
use crate::model::{Schedule, ScheduleWindow, WebsiteRule};
use crate::schedule::{parse_timezone, validate_windows};
use crate::store;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppApprovalRecord {
    pub child_id: i64,
    pub app_id: String,
    pub approved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockRecord {
    pub child_id: i64,
    pub locked: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupData {
    pub sites: Vec<WebsiteRule>,
    pub schedules: Vec<Schedule>,
    pub app_approvals: Vec<AppApprovalRecord>,
    pub locks: Vec<LockRecord>,
    pub settings: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupBundle {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    pub checksum: String,
    pub data: BackupData,
}

pub const FORMAT: &str = "safeguard-policy-backup";
pub const VERSION: u32 = 1;

pub fn export(connection: &Connection) -> AppResult<BackupBundle> {
    let sites = store::website_rules(connection, None, None).map_err(|error| AppError::internal("backup sites", error))?;
    let children = store::children(connection).map_err(|error| AppError::internal("backup children", error))?;
    let mut schedules = Vec::new();
    let mut locks = Vec::new();
    let mut app_approvals = Vec::new();
    for child in &children {
        schedules.push(store::effective_schedule(connection, child.id).map_err(|error| AppError::internal("backup schedule", error))?);
        let lock = store::load_lock(connection, child.id).map_err(|error| AppError::internal("backup lock", error))?;
        locks.push(LockRecord { child_id: child.id, locked: lock.locked, reason: lock.reason });
        for (app_id, approved) in store::approved_apps(connection, child.id).map_err(|error| AppError::internal("backup apps", error))? {
            app_approvals.push(AppApprovalRecord { child_id: child.id, app_id, approved });
        }
    }
    let mut settings = BTreeMap::new();
    if let Ok(Some(value)) = db::get_setting(connection, "timezone") {
        settings.insert("timezone".to_string(), value);
    }
    let data = BackupData { sites, schedules, app_approvals, locks, settings };
    let checksum = checksum(&data)?;
    Ok(BackupBundle {
        format: FORMAT.into(),
        version: VERSION,
        exported_at: db::now(),
        checksum,
        data,
    })
}

fn checksum(data: &BackupData) -> AppResult<String> {
    let bytes = serde_json::to_vec(data).map_err(|error| AppError::internal("serialise backup", error))?;
    let digest = Sha256::digest(bytes);
    Ok(hex::encode(digest))
}

pub struct ValidatedBackup {
    pub data: BackupData,
    pub sites: usize,
    pub schedules: usize,
}

/// Validate a backup before touching the database. A backup can never restore
/// accounts, passwords or recovery codes: those keys are not part of the file
/// format and are rejected rather than ignored.
pub fn validate(bundle: &BackupBundle, catalog: &AppCatalog, connection: &Connection) -> AppResult<ValidatedBackup> {
    if bundle.format != FORMAT {
        return Err(AppError::bad_request("This is not a SafeguardOS policy backup."));
    }
    if bundle.version != VERSION {
        return Err(AppError::bad_request(format!(
            "This backup was created by an unsupported SafeguardOS version (format {}).",
            bundle.version
        )));
    }
    if bundle.checksum.len() != 64 || !bundle.checksum.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::bad_request("The backup checksum is malformed."));
    }
    let computed = checksum(&bundle.data)?;
    if !constant_time_eq(computed.as_bytes(), bundle.checksum.to_ascii_lowercase().as_bytes()) {
        return Err(AppError::bad_request("The backup checksum does not match its contents. The file may be damaged or edited."));
    }
    if bundle.data.sites.len() > 5000 || bundle.data.schedules.len() > 200 || bundle.data.app_approvals.len() > 5000 {
        return Err(AppError::bad_request("The backup contains an unreasonable number of records."));
    }
    for key in bundle.data.settings.keys() {
        if key != "timezone" {
            return Err(AppError::bad_request(format!("The backup contains a setting that cannot be restored: {key}")));
        }
    }
    if let Some(timezone) = bundle.data.settings.get("timezone") {
        if parse_timezone(timezone).is_none() {
            return Err(AppError::bad_request("The backup contains an invalid timezone."));
        }
    }

    let children = store::children(connection).map_err(|error| AppError::internal("backup children", error))?;
    let child_ids: HashSet<i64> = children.iter().map(|child| child.id).collect();
    let mut seen_hosts: HashSet<(i64, String)> = HashSet::new();
    let mut sites = Vec::with_capacity(bundle.data.sites.len());
    for site in &bundle.data.sites {
        if !child_ids.contains(&site.child_id) {
            return Err(AppError::bad_request("The backup refers to a child account that no longer exists."));
        }
        let normalized = normalize_hostname(&site.hostname)
            .map_err(|error| AppError::bad_request(format!("The backup contains an invalid website: {error}")))?;
        if !seen_hosts.insert((site.child_id, normalized.ascii.clone())) {
            return Err(AppError::bad_request("The backup contains duplicate website rules."));
        }
        sites.push(WebsiteRule {
            id: if site.id.is_empty() { random_rule_id() } else { site.id.clone() },
            child_id: site.child_id,
            hostname: normalized.ascii,
            display_host: normalized.unicode,
            include_subdomains: site.include_subdomains,
            enabled: site.enabled,
            label: site.label.clone().map(|value| db::truncate(value.trim(), 80)).filter(|value| !value.is_empty()),
            category: site.category.clone().map(|value| db::truncate(value.trim(), 40)).filter(|value| !value.is_empty()),
            created_at: site.created_at.clone(),
            updated_at: db::now(),
            created_by: db::truncate(&site.created_by, 64),
        });
    }

    let mut schedules = Vec::with_capacity(bundle.data.schedules.len());
    for schedule in &bundle.data.schedules {
        if !child_ids.contains(&schedule.child_id) {
            return Err(AppError::bad_request("The backup refers to a child account that no longer exists."));
        }
        if parse_timezone(&schedule.timezone).is_none() {
            return Err(AppError::bad_request("The backup contains an invalid schedule timezone."));
        }
        if let Some(minutes) = schedule.daily_limit_minutes {
            if !(0..=1440).contains(&minutes) {
                return Err(AppError::bad_request("The backup contains an invalid daily limit."));
            }
        }
        validate_windows(&schedule.windows).map_err(AppError::bad_request)?;
        schedules.push(Schedule {
            child_id: schedule.child_id,
            enabled: schedule.enabled,
            timezone: schedule.timezone.clone(),
            daily_limit_minutes: schedule.daily_limit_minutes,
            windows: schedule.windows.iter().map(|window| ScheduleWindow {
                weekday: window.weekday,
                start: window.start.clone(),
                end: window.end.clone(),
            }).collect(),
        });
    }

    let mut approvals = Vec::with_capacity(bundle.data.app_approvals.len());
    for approval in &bundle.data.app_approvals {
        if !child_ids.contains(&approval.child_id) {
            return Err(AppError::bad_request("The backup refers to a child account that no longer exists."));
        }
        if catalog.get(&approval.app_id).is_none() {
            return Err(AppError::bad_request(format!(
                "The backup refers to an application that is not installed: {}",
                approval.app_id
            )));
        }
        approvals.push(approval.clone());
    }

    for lock in &bundle.data.locks {
        if !child_ids.contains(&lock.child_id) {
            return Err(AppError::bad_request("The backup refers to a child account that no longer exists."));
        }
    }

    Ok(ValidatedBackup {
        data: BackupData {
            sites: sites.clone(),
            schedules: schedules.clone(),
            app_approvals: approvals,
            locks: bundle.data.locks.clone(),
            settings: bundle.data.settings.clone(),
        },
        sites: sites.len(),
        schedules: schedules.len(),
    })
}

pub fn apply(connection: &mut Connection, validated: ValidatedBackup) -> AppResult<()> {
    let transaction = connection
        .transaction()
        .map_err(|error| AppError::internal("begin restore", error))?;
    transaction
        .execute("DELETE FROM website_rules", [])
        .map_err(|error| AppError::internal("restore sites", error))?;
    transaction
        .execute("DELETE FROM schedule_windows", [])
        .map_err(|error| AppError::internal("restore windows", error))?;
    transaction
        .execute("DELETE FROM schedules", [])
        .map_err(|error| AppError::internal("restore schedules", error))?;
    transaction
        .execute("DELETE FROM app_approvals", [])
        .map_err(|error| AppError::internal("restore apps", error))?;
    transaction
        .execute("DELETE FROM locks", [])
        .map_err(|error| AppError::internal("restore locks", error))?;

    for site in &validated.data.sites {
        transaction
            .execute(
                "INSERT INTO website_rules(id, child_id, hostname, display_host, include_subdomains, enabled, label, category, created_at, updated_at, created_by)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![
                    site.id,
                    site.child_id,
                    site.hostname,
                    site.display_host,
                    site.include_subdomains as i64,
                    site.enabled as i64,
                    site.label,
                    site.category,
                    site.created_at,
                    site.updated_at,
                    site.created_by
                ],
            )
            .map_err(|error| AppError::internal("restore site", error))?;
    }
    for schedule in &validated.data.schedules {
        transaction
            .execute(
                "INSERT INTO schedules(child_id, enabled, timezone, daily_limit_minutes, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    schedule.child_id,
                    schedule.enabled as i64,
                    schedule.timezone,
                    schedule.daily_limit_minutes,
                    Utc::now().to_rfc3339()
                ],
            )
            .map_err(|error| AppError::internal("restore schedule", error))?;
        for window in &schedule.windows {
            transaction
                .execute(
                    "INSERT INTO schedule_windows(child_id, weekday, start_time, end_time) VALUES (?1, ?2, ?3, ?4)",
                    params![schedule.child_id, window.weekday, window.start, window.end],
                )
                .map_err(|error| AppError::internal("restore window", error))?;
        }
    }
    for approval in &validated.data.app_approvals {
        transaction
            .execute(
                "INSERT INTO app_approvals(child_id, app_id, approved, updated_at) VALUES (?1, ?2, ?3, ?4)",
                params![approval.child_id, approval.app_id, approval.approved as i64, Utc::now().to_rfc3339()],
            )
            .map_err(|error| AppError::internal("restore approval", error))?;
    }
    for lock in &validated.data.locks {
        transaction
            .execute(
                "INSERT INTO locks(child_id, locked, reason, updated_at) VALUES (?1, ?2, ?3, ?4)",
                params![lock.child_id, lock.locked as i64, lock.reason, Utc::now().to_rfc3339()],
            )
            .map_err(|error| AppError::internal("restore lock", error))?;
    }
    if let Some(timezone) = validated.data.settings.get("timezone") {
        transaction
            .execute(
                "INSERT INTO settings(key, value) VALUES ('timezone', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![timezone],
            )
            .map_err(|error| AppError::internal("restore timezone", error))?;
    }
    transaction.commit().map_err(|error| AppError::internal("commit restore", error))?;
    Ok(())
}

pub fn random_rule_id() -> String {
    let mut bytes = [0u8; 16];
    use rand::RngCore;
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut difference = 0u8;
    for (a, b) in left.iter().zip(right.iter()) {
        difference |= a ^ b;
    }
    difference == 0
}
