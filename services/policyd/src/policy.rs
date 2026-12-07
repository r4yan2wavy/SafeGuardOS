use chrono::{DateTime, Utc};
use rusqlite::Connection;
use sg_common::matching::rule_matches;
use sg_common::normalize::{display_host, normalize_hostname};

use crate::model::ChildSummary;
use crate::schedule::{in_any_window, local_day, parse_timezone};
use crate::store;

#[derive(Debug, Clone)]
pub struct AccessState {
    pub allowed: bool,
    pub reason: Option<String>,
    pub locked: bool,
    pub within_schedule: bool,
    pub schedule_enabled: bool,
    pub usage_seconds: i64,
    pub remaining_minutes: Option<i64>,
    pub timezone: String,
    pub limit_minutes: Option<i64>,
}

impl AccessState {
    fn deny(reason: &str, timezone: String) -> Self {
        Self {
            allowed: false,
            reason: Some(reason.to_string()),
            locked: false,
            within_schedule: reason != "outside_schedule" && reason != "daily_limit",
            schedule_enabled: true,
            usage_seconds: 0,
            remaining_minutes: None,
            timezone,
            limit_minutes: None,
        }
    }
}

/// Evaluate lock, schedule, daily allowance and usage. Database or timezone
/// failures produce a deny, never an allow.
pub fn access_state(connection: &Connection, child: &ChildSummary, now: DateTime<Utc>) -> AccessState {
    let schedule = match store::load_schedule(connection, child.id) {
        Ok(Some(schedule)) => schedule,
        Ok(None) => crate::model::Schedule {
            child_id: child.id,
            enabled: false,
            timezone: crate::db::timezone(connection),
            daily_limit_minutes: None,
            windows: Vec::new(),
        },
        Err(error) => {
            eprintln!("safeguard-policyd: schedule read failed for {}: {error}", child.username);
            return AccessState::deny("policy_error", "UTC".into());
        }
    };

    let timezone = schedule.timezone.clone();
    let tz = match parse_timezone(&timezone) {
        Some(tz) => tz,
        None => {
            eprintln!("safeguard-policyd: invalid configured timezone '{timezone}'");
            return AccessState::deny("policy_error", "UTC".into());
        }
    };
    let local = now.with_timezone(&tz);
    let day = local_day(local);

    let locked = match store::load_lock(connection, child.id) {
        Ok(lock) => lock.locked,
        Err(error) => {
            eprintln!("safeguard-policyd: lock read failed for {}: {error}", child.username);
            return AccessState::deny("policy_error", timezone);
        }
    };
    if locked {
        return AccessState {
            allowed: false,
            reason: Some("locked".into()),
            locked: true,
            within_schedule: true,
            schedule_enabled: schedule.enabled,
            usage_seconds: 0,
            remaining_minutes: None,
            timezone,
            limit_minutes: schedule.daily_limit_minutes,
        };
    }

    let usage = match store::usage_seconds(connection, child.id, &day) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("safeguard-policyd: usage read failed for {}: {error}", child.username);
            return AccessState::deny("policy_error", timezone);
        }
    };

    if !schedule.enabled {
        return AccessState {
            allowed: true,
            reason: None,
            locked: false,
            within_schedule: true,
            schedule_enabled: false,
            usage_seconds: usage,
            remaining_minutes: None,
            timezone,
            limit_minutes: None,
        };
    }

    let within = in_any_window(local, &schedule.windows);
    if !within {
        return AccessState {
            allowed: false,
            reason: Some("outside_schedule".into()),
            locked: false,
            within_schedule: false,
            schedule_enabled: true,
            usage_seconds: usage,
            remaining_minutes: None,
            timezone,
            limit_minutes: schedule.daily_limit_minutes,
        };
    }

    let bonus = match store::bonus_minutes(connection, child.id, now) {
        Ok(value) => value,
        Err(error) => {
            eprintln!("safeguard-policyd: exception read failed for {}: {error}", child.username);
            return AccessState::deny("policy_error", timezone);
        }
    };
    let limit = schedule.daily_limit_minutes.map(|value| value + bonus);
    if let Some(limit_minutes) = limit {
        if usage >= limit_minutes.saturating_mul(60) {
            return AccessState {
                allowed: false,
                reason: Some("daily_limit".into()),
                locked: false,
                within_schedule: true,
                schedule_enabled: true,
                usage_seconds: usage,
                remaining_minutes: Some(0),
                timezone,
                limit_minutes: limit,
            };
        }
    }
    let remaining = limit.map(|value| ((value.saturating_mul(60) - usage) / 60).max(0));
    AccessState {
        allowed: true,
        reason: None,
        locked: false,
        within_schedule: true,
        schedule_enabled: true,
        usage_seconds: usage,
        remaining_minutes: remaining,
        timezone,
        limit_minutes: limit,
    }
}

#[derive(Debug, Clone)]
pub struct Decision {
    pub allowed: bool,
    pub reason: String,
    pub hostname: String,
    pub display_host: String,
    pub rule_id: Option<String>,
}

impl Decision {
    fn deny(reason: &str, hostname: String, display_host: String) -> Self {
        Self { allowed: false, reason: reason.into(), hostname, display_host, rule_id: None }
    }
}

/// Authoritative website decision. Always normalises first; invalid
/// destinations deny without consulting the rules.
pub fn decide_web(
    connection: &Connection,
    child: &ChildSummary,
    input: &str,
    now: DateTime<Utc>,
) -> Decision {
    let normalized = match normalize_hostname(input) {
        Ok(host) => host,
        Err(_) => {
            return Decision::deny("invalid_hostname", String::new(), invalid_display(input));
        }
    };

    let access = access_state(connection, child, now);
    if !access.allowed {
        let reason = access.reason.unwrap_or_else(|| "policy_error".into());
        return Decision::deny(&reason, normalized.ascii.clone(), normalized.unicode);
    }

    match store::active_website_exceptions(connection, child.id, now) {
        Ok(exceptions) => {
            for hostname in exceptions {
                if rule_matches(&normalized.ascii, &hostname, false) {
                    return Decision {
                        allowed: true,
                        reason: "temp_exception".into(),
                        hostname: normalized.ascii,
                        display_host: normalized.unicode,
                        rule_id: None,
                    };
                }
            }
        }
        Err(error) => {
            eprintln!("safeguard-policyd: exception evaluation failed: {error}");
            return Decision::deny("policy_error", normalized.ascii.clone(), normalized.unicode);
        }
    }

    let rules = match store::enabled_rules_for_child(connection, child.id) {
        Ok(rules) => rules,
        Err(error) => {
            eprintln!("safeguard-policyd: rule evaluation failed: {error}");
            return Decision::deny("policy_error", normalized.ascii.clone(), normalized.unicode);
        }
    };

    for rule in rules {
        if normalized.ascii == rule.hostname {
            return Decision {
                allowed: true,
                reason: "matched_rule".into(),
                hostname: normalized.ascii,
                display_host: normalized.unicode,
                rule_id: Some(rule.id),
            };
        }
        if rule.include_subdomains && rule_matches(&normalized.ascii, &rule.hostname, true) {
            return Decision {
                allowed: true,
                reason: "matched_subdomain".into(),
                hostname: normalized.ascii,
                display_host: normalized.unicode,
                rule_id: Some(rule.id),
            };
        }
    }

    Decision::deny("not_approved", normalized.ascii, normalized.unicode)
}

/// Websites a child may open, for the browser/launcher home surfaces.
pub fn approved_tiles(connection: &Connection, child_id: i64) -> Vec<crate::model::WebsiteTile> {
    store::website_tiles(connection, child_id).unwrap_or_default()
}

pub fn unicode_display(hostname: &str) -> String {
    display_host(hostname)
}

/// Display text for an input that failed hostname parsing. It is deliberately
/// stripped of schemes, credentials, paths, queries and fragments so a typed
/// URL cannot put tokens or search terms into the parent's activity log.
fn invalid_display(input: &str) -> String {
    let without_scheme = input.trim().split_once("://").map(|(_, rest)| rest).unwrap_or(input.trim());
    let authority = without_scheme
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .rsplit('@')
        .next()
        .unwrap_or("")
        .trim();
    if authority.is_empty() {
        "Unrecognized website".to_string()
    } else {
        crate::db::truncate(authority, 120)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::model::ChildSummary;

    fn fixture() -> (Connection, ChildSummary) {
        let mut connection = rusqlite::Connection::open_in_memory().unwrap();
        connection.pragma_update(None, "foreign_keys", "ON").unwrap();
        db::migrate(&mut connection).unwrap();
        connection
            .execute(
                "INSERT INTO accounts(id, username, display_name, role, linux_uid, created_at) VALUES (1, 'ava', 'Ava', 'child', 1001, '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO accounts(id, username, display_name, role, linux_uid, created_at) VALUES (2, 'parent', 'Parent', 'parent', 1000, '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO website_rules(id, child_id, hostname, display_host, include_subdomains, enabled, label, category, created_at, updated_at, created_by)
                 VALUES ('r1', 1, 'wikipedia.org', 'wikipedia.org', 0, 1, 'Wikipedia', 'Learning', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'parent')",
                [],
            )
            .unwrap();
        let child = store::child_by_id(&connection, 1).unwrap().unwrap();
        (connection, child)
    }

    #[test]
    fn approved_destination_is_allowed() {
        let (connection, child) = fixture();
        let decision = decide_web(&connection, &child, "wikipedia.org", Utc::now());
        assert!(decision.allowed);
        assert_eq!(decision.reason, "matched_rule");
    }

    #[test]
    fn unapproved_destination_is_blocked_by_default() {
        let (connection, child) = fixture();
        let decision = decide_web(&connection, &child, "example.com", Utc::now());
        assert!(!decision.allowed);
        assert_eq!(decision.reason, "not_approved");
    }

    #[test]
    fn similar_domain_is_not_covered_by_substring() {
        let (connection, child) = fixture();
        let decision = decide_web(&connection, &child, "notwikipedia.org", Utc::now());
        assert!(!decision.allowed);
    }

    #[test]
    fn subdomain_requires_explicit_flag() {
        let (connection, child) = fixture();
        let decision = decide_web(&connection, &child, "en.wikipedia.org", Utc::now());
        assert!(!decision.allowed);
        connection
            .execute("UPDATE website_rules SET include_subdomains = 1 WHERE id = 'r1'", [])
            .unwrap();
        let decision = decide_web(&connection, &child, "en.wikipedia.org", Utc::now());
        assert!(decision.allowed);
        assert_eq!(decision.reason, "matched_subdomain");
    }

    #[test]
    fn direct_ip_and_invalid_hosts_are_blocked() {
        let (connection, child) = fixture();
        for input in ["127.0.0.1", "https://[::1]/", "not a host", "javascript:alert(1)"] {
            let decision = decide_web(&connection, &child, input, Utc::now());
            assert!(!decision.allowed, "{input} should not be allowed");
        }
    }

    #[test]
    fn invalid_inputs_do_not_store_queries_or_credentials() {
        let (connection, child) = fixture();
        let decision = decide_web(
            &connection,
            &child,
            "https://user:secret@not a host/path?private=TOPSECRET#frag",
            Utc::now(),
        );
        assert!(!decision.allowed);
        assert!(!decision.display_host.contains("TOPSECRET"));
        assert!(!decision.display_host.contains("secret"));
        assert!(!decision.display_host.contains('?'));
        assert!(!decision.display_host.contains('#'));
    }

    #[test]
    fn disabled_rule_blocks_immediately() {
        let (connection, child) = fixture();
        connection.execute("UPDATE website_rules SET enabled = 0 WHERE id = 'r1'", []).unwrap();
        assert!(!decide_web(&connection, &child, "wikipedia.org", Utc::now()).allowed);
    }

    #[test]
    fn lock_and_schedule_override_allow_rules() {
        let (connection, child) = fixture();
        connection
            .execute(
                "INSERT INTO locks(child_id, locked, reason, updated_at) VALUES (1, 1, 'dinner', '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
        assert_eq!(decide_web(&connection, &child, "wikipedia.org", Utc::now()).reason, "locked");
    }

    #[test]
    fn schedule_denies_outside_windows_and_uses_the_configured_timezone() {
        let (connection, child) = fixture();
        connection
            .execute(
                "INSERT INTO schedules(child_id, enabled, timezone, daily_limit_minutes, updated_at)
                 VALUES (1, 1, 'UTC', NULL, '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
        // 2026-12-09 is a Wednesday.
        connection
            .execute(
                "INSERT INTO schedule_windows(child_id, weekday, start_time, end_time) VALUES (1, 3, '07:00', '09:00')",
                [],
            )
            .unwrap();
        let inside = chrono::TimeZone::with_ymd_and_hms(&Utc, 2026, 12, 9, 8, 0, 0).unwrap();
        let outside = chrono::TimeZone::with_ymd_and_hms(&Utc, 2026, 12, 9, 10, 0, 0).unwrap();
        assert!(decide_web(&connection, &child, "wikipedia.org", inside).allowed);
        assert_eq!(decide_web(&connection, &child, "wikipedia.org", outside).reason, "outside_schedule");
    }

    #[test]
    fn daily_limit_blocks_after_usage_is_exhausted() {
        let (connection, child) = fixture();
        connection
            .execute(
                "INSERT INTO schedules(child_id, enabled, timezone, daily_limit_minutes, updated_at)
                 VALUES (1, 1, 'UTC', 10, '2026-01-01T00:00:00Z')",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO schedule_windows(child_id, weekday, start_time, end_time) VALUES (1, 3, '00:00', '23:59')",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO usage_days(child_id, day, seconds) VALUES (1, '2026-12-09', 600)",
                [],
            )
            .unwrap();
        let now = chrono::TimeZone::with_ymd_and_hms(&Utc, 2026, 12, 9, 8, 0, 0).unwrap();
        assert_eq!(decide_web(&connection, &child, "wikipedia.org", now).reason, "daily_limit");
    }

    #[test]
    fn temporary_exception_allows_only_the_requested_host() {
        let (connection, child) = fixture();
        connection
            .execute(
                "INSERT INTO temp_exceptions(child_id, kind, hostname, minutes, expires_at, created_at, created_by)
                 VALUES (1, 'website', 'scratch.mit.edu', NULL, '2099-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'parent')",
                [],
            )
            .unwrap();
        let now = Utc::now();
        assert!(decide_web(&connection, &child, "scratch.mit.edu", now).allowed);
        assert!(!decide_web(&connection, &child, "evil.example", now).allowed);
    }
}
