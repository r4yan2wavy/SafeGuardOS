use std::sync::Arc;

use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use sg_common::netstate::NetState;
use sg_common::peercred::PeerCred;

use crate::api::{now, parse, to_value};
use crate::error::{AppError, AppResult};
use crate::launch::{spawn_catalog_app, LaunchEnvironment};
use crate::model::{AppInfo, BrowserBootstrap, ChildStatus};
use crate::policy::{access_state, decide_web};
use crate::state::AppState;
use crate::store;
use crate::{api, db};

pub fn handle(state: &Arc<AppState>, peer: PeerCred, method: &str, params: Value) -> AppResult<Value> {
    if method == "health.ping" {
        let connection = state.db()?;
        return Ok(json!({
            "version": sg_common::VERSION,
            "uptimeSeconds": api::uptime_seconds(state),
            "setupComplete": db::setup_complete(&connection),
        }));
    }
    if !method.starts_with("child.") {
        return Err(AppError::not_found("Unknown method"));
    }
    let connection = state.db()?;
    let child = store::child_by_uid(&connection, peer.uid)?
        .ok_or_else(|| AppError::forbidden("This account is not a SafeguardOS child profile"))?;
    drop(connection);

    match method {
        "child.bootstrap" => child_bootstrap(state, &child),
        "child.home" => child_home(state, &child),
        "child.status" => child_status(state, &child),
        "child.decideWeb" => child_decide(state, &child, params),
        "child.requestAccess" => child_request(state, &child, params),
        "child.requestStatus" => child_request_status(state, &child, params),
        "child.launchApp" => child_launch(state, &child, params),
        _ => Err(AppError::not_found("Unknown child method")),
    }
}

fn child_bootstrap(state: &Arc<AppState>, child: &crate::model::ChildSummary) -> AppResult<Value> {
    let connection = state.db()?;
    let websites = store::website_tiles(&connection, child.id)?;
    let net = NetState::load(&state.paths.net_state_path).unwrap_or_else(|_| {
        let children = store::children(&connection).unwrap_or_default();
        NetState::new(sg_common::netstate::build_children(
            &children.iter().map(|child| (child.uid, child.username.clone())).collect::<Vec<_>>(),
        ))
    });
    let proxy_port = net
        .port_for_uid(child.uid)
        .ok_or_else(|| AppError::unavailable("No network broker port is assigned to this profile"))?;
    drop(connection);
    to_value(BrowserBootstrap { child: child.clone(), proxy_port, websites })
}

fn child_home(state: &Arc<AppState>, child: &crate::model::ChildSummary) -> AppResult<Value> {
    let connection = state.db()?;
    let websites = store::website_tiles(&connection, child.id)?;
    let approvals = store::approved_apps(&connection, child.id)?;
    let apps: Vec<AppInfo> = state
        .catalog
        .apps
        .iter()
        .filter(|app| approvals.get(&app.id).copied().unwrap_or(false))
        .map(|app| AppInfo {
            id: app.id.clone(),
            name: app.name.clone(),
            description: app.description.clone(),
            category: app.category.clone(),
            icon: app.icon.clone(),
            approved: true,
        })
        .collect();
    Ok(json!({
        "child": child,
        "websites": websites,
        "apps": apps,
    }))
}

fn status_value(state: &Arc<AppState>, child: &crate::model::ChildSummary) -> AppResult<ChildStatus> {
    let connection = state.db()?;
    let access = access_state(&connection, child, Utc::now());
    Ok(ChildStatus {
        child: child.clone(),
        locked: access.locked,
        within_schedule: access.within_schedule,
        schedule_enabled: access.schedule_enabled,
        usage_today_seconds: access.usage_seconds,
        remaining_minutes: access.remaining_minutes,
        timezone: access.timezone,
    })
}

fn child_status(state: &Arc<AppState>, child: &crate::model::ChildSummary) -> AppResult<Value> {
    to_value(status_value(state, child)?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DecideParams {
    hostname: String,
    #[serde(default)]
    source: Option<String>,
    #[serde(default)]
    scheme: Option<String>,
}

fn child_decide(state: &Arc<AppState>, child: &crate::model::ChildSummary, params: Value) -> AppResult<Value> {
    let params: DecideParams = parse(params)?;
    if let Some(scheme) = &params.scheme {
        if !matches!(scheme.as_str(), "http" | "https") {
            return Ok(json!({
                "allowed": false,
                "hostname": "",
                "displayHost": db::truncate(params.hostname.trim(), 120),
                "reason": "unsupported_protocol",
                "ruleId": null
            }));
        }
    }
    let source = sanitise_source(params.source.as_deref());
    let now = now();
    let connection = state.db()?;
    let decision = decide_web(&connection, child, &params.hostname, now);
    store::log_web_event(
        &connection,
        child.id,
        &decision.hostname,
        &decision.display_host,
        if decision.allowed { "allowed" } else { "blocked" },
        &decision.reason,
        &source,
    );
    Ok(json!({
        "allowed": decision.allowed,
        "hostname": decision.hostname,
        "displayHost": decision.display_host,
        "reason": decision.reason,
        "ruleId": decision.rule_id,
    }))
}

fn sanitise_source(source: Option<&str>) -> String {
    let value = source.unwrap_or("browser");
    if !value.is_empty()
        && value.len() <= 32
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        value.to_string()
    } else {
        "unknown".into()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestParams {
    hostname: String,
    #[serde(default)]
    note: Option<String>,
}

fn child_request(state: &Arc<AppState>, child: &crate::model::ChildSummary, params: Value) -> AppResult<Value> {
    let params: RequestParams = parse(params)?;
    let connection = state.db()?;
    let now = Utc::now();
    let decision = decide_web(&connection, child, &params.hostname, now);
    if decision.allowed {
        return Ok(json!({ "requestId": 0, "status": "already_approved" }));
    }
    if decision.reason != "not_approved" && decision.reason != "subdomain_not_allowed" {
        return Err(AppError::new(
            "not_requestable",
            match decision.reason.as_str() {
                "locked" => "The computer is locked right now.",
                "outside_schedule" | "daily_limit" => "Computer time is finished for now.",
                _ => "That address cannot be requested.",
            },
        ));
    }
    let recent: i64 = connection.query_row(
        "SELECT COUNT(*) FROM access_requests WHERE child_id = ?1 AND hostname = ?2 AND requested_at > ?3",
        rusqlite::params![child.id, decision.hostname, (now - chrono::Duration::hours(24)).to_rfc3339()],
        |row| row.get(0),
    )?;
    if recent > 0 {
        return Ok(json!({ "requestId": 0, "status": "already_pending" }));
    }
    let hourly: i64 = connection.query_row(
        "SELECT COUNT(*) FROM access_requests WHERE child_id = ?1 AND requested_at > ?2",
        rusqlite::params![child.id, (now - chrono::Duration::hours(1)).to_rfc3339()],
        |row| row.get(0),
    )?;
    if hourly >= 10 {
        return Err(AppError::new("rate_limited", "You've sent several requests. Please wait a little while."));
    }
    let note = params.note.as_deref().map(|value| db::truncate(value.trim(), 200)).filter(|value| !value.is_empty());
    connection.execute(
        "INSERT INTO access_requests(child_id, hostname, display_host, note, status, requested_at)
         VALUES (?1, ?2, ?3, ?4, 'pending', ?5)",
        rusqlite::params![child.id, decision.hostname, decision.display_host, note, now.to_rfc3339()],
    )?;
    let id = connection.last_insert_rowid();
    Ok(json!({ "requestId": id, "status": "pending" }))
}

#[derive(Deserialize)]
struct HostParams {
    hostname: String,
}

fn child_request_status(state: &Arc<AppState>, child: &crate::model::ChildSummary, params: Value) -> AppResult<Value> {
    let params: HostParams = parse(params)?;
    let connection = state.db()?;
    let decision = decide_web(&connection, child, &params.hostname, Utc::now());
    if decision.allowed {
        return Ok(json!({ "status": "approved" }));
    }
    let row: Option<(String, String)> = connection
        .query_row(
            "SELECT status, requested_at FROM access_requests
             WHERE child_id = ?1 AND hostname = ?2
             ORDER BY id DESC LIMIT 1",
            rusqlite::params![child.id, decision.hostname],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok();
    if let Some((status, requested_at)) = row {
        if status == "pending" {
            return Ok(json!({ "status": "pending" }));
        }
        if status == "denied" {
            let recent = chrono::DateTime::parse_from_rfc3339(&requested_at)
                .map(|time| Utc::now() - time.with_timezone(&Utc) < chrono::Duration::days(7))
                .unwrap_or(false);
            if recent {
                return Ok(json!({ "status": "denied" }));
            }
        }
    }
    Ok(json!({ "status": "none" }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LaunchParams {
    app_id: String,
    #[serde(default)]
    display: Option<String>,
    #[serde(default)]
    xauthority: Option<String>,
    #[serde(default)]
    dbus_address: Option<String>,
}

fn child_launch(state: &Arc<AppState>, child: &crate::model::ChildSummary, params: Value) -> AppResult<Value> {
    let params: LaunchParams = parse(params)?;
    let app = state
        .catalog
        .get(&params.app_id)
        .ok_or_else(|| AppError::not_found("That application is not installed."))?;
    let connection = state.db()?;
    if !store::app_approved(&connection, child.id, &app.id)? {
        return Err(AppError::forbidden("A parent has not approved this application."));
    }
    drop(connection);
    let environment = LaunchEnvironment {
        display: params.display,
        xauthority: params.xauthority,
        dbus_address: params.dbus_address,
    };
    let pid = spawn_catalog_app(app, child, &environment)
        .map_err(|error| AppError::internal("launch application", error))?;
    let connection = state.db()?;
    store::log_app_launch(&connection, child.id, &app.id, "launcher");
    Ok(json!({ "pid": pid }))
}

