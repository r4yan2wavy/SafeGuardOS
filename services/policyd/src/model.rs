use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChildSummary {
    pub id: i64,
    pub username: String,
    pub display_name: String,
    pub uid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebsiteRule {
    pub id: String,
    pub child_id: i64,
    pub hostname: String,
    pub display_host: String,
    pub include_subdomains: bool,
    pub enabled: bool,
    pub label: Option<String>,
    pub category: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub created_by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebsiteTile {
    pub rule_id: String,
    pub hostname: String,
    pub display_host: String,
    pub label: String,
    pub category: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub icon: String,
    pub approved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleWindow {
    pub weekday: u32,
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    pub child_id: i64,
    pub enabled: bool,
    pub timezone: String,
    pub daily_limit_minutes: Option<i64>,
    pub windows: Vec<ScheduleWindow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessRequest {
    pub id: i64,
    pub child_id: i64,
    pub child_username: String,
    pub hostname: String,
    pub display_host: String,
    pub note: Option<String>,
    pub status: String,
    pub requested_at: String,
    pub decided_at: Option<String>,
    pub decided_by: Option<String>,
    pub resulting_rule_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEvent {
    pub id: i64,
    pub child_id: i64,
    pub hostname: Option<String>,
    pub display_host: Option<String>,
    pub app_id: Option<String>,
    pub result: String,
    pub reason: String,
    pub source: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    pub policy_service: String,
    pub database: String,
    pub firewall: String,
    pub broker: String,
    pub checked_at: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockState {
    pub locked: bool,
    pub reason: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayUsage {
    pub usage_seconds: i64,
    pub limit_minutes: Option<i64>,
    pub remaining_minutes: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewCounts {
    pub websites: i64,
    pub apps: i64,
    pub pending_requests: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub child: Option<ChildSummary>,
    pub lock: LockState,
    pub today: TodayUsage,
    pub schedule: Option<Schedule>,
    pub counts: OverviewCounts,
    pub recent_blocked: Vec<ActivityEvent>,
    pub recent_events: Vec<ActivityEvent>,
    pub health: Health,
    pub setup_complete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDay {
    pub date: String,
    pub usage_seconds: i64,
    pub allowed: i64,
    pub blocked: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostReport {
    pub hostname: String,
    pub display_host: String,
    pub allowed: i64,
    pub blocked: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppReport {
    pub app_id: String,
    pub name: String,
    pub launches: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub days: i64,
    pub daily: Vec<ReportDay>,
    pub top_hosts: Vec<HostReport>,
    pub apps: Vec<AppReport>,
    pub totals: ReportTotals,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportTotals {
    pub usage_seconds: i64,
    pub allowed: i64,
    pub blocked: i64,
    pub launches: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginResult {
    pub token: String,
    pub expires_at: String,
    pub username: String,
    pub display_name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    pub authenticated: bool,
    pub username: Option<String>,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChildStatus {
    pub child: ChildSummary,
    pub locked: bool,
    pub within_schedule: bool,
    pub schedule_enabled: bool,
    pub usage_today_seconds: i64,
    pub remaining_minutes: Option<i64>,
    pub timezone: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserBootstrap {
    pub child: ChildSummary,
    pub proxy_port: u16,
    pub websites: Vec<WebsiteTile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteValidation {
    pub valid: bool,
    pub hostname: Option<String>,
    pub display_host: Option<String>,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupStatus {
    pub complete: bool,
    pub parent_exists: bool,
    pub child_exists: bool,
    pub parent_username: Option<String>,
    pub child_username: Option<String>,
    pub timezone: String,
    pub setup_allowed: bool,
    pub recovery_allowed: bool,
}
