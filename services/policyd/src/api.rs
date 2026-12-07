use std::sync::Arc;
use std::time::Instant;

use chrono::Utc;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use sg_common::peercred::PeerCred;
use sg_common::protocol::{Request, Response, SocketRole, MAX_ID_LEN, MAX_METHOD_LEN};

use crate::error::{AppError, AppResult};
use crate::model::Health;
use crate::state::AppState;
use crate::{handlers_admin, handlers_child, handlers_internal, handlers_setup};

pub fn dispatch(state: &Arc<AppState>, role: SocketRole, peer: PeerCred, request: Request) -> Response {
    let id = request.id.clone();
    if id.is_empty() || id.len() > MAX_ID_LEN || request.method.is_empty() || request.method.len() > MAX_METHOD_LEN {
        return Response::err(id, "bad_request", "Malformed request");
    }
    let method = request.method.clone();
    let result = match role {
        SocketRole::Policy => handlers_child::handle(state, peer, &method, request.params),
        SocketRole::Admin => handlers_admin::handle(state, peer, &method, request.params, request.token.as_deref()),
        SocketRole::Setup => handlers_setup::handle(state, peer, &method, request.params),
        SocketRole::Internal => handlers_internal::handle(state, peer, &method, request.params),
    };
    match result {
        Ok(value) => Response::ok(id, value),
        Err(error) => Response::err(id, &error.code, error.message),
    }
}

pub fn to_value<T: Serialize>(value: T) -> AppResult<Value> {
    serde_json::to_value(value).map_err(|error| AppError::internal("serialise response", error))
}

pub fn parse<T: DeserializeOwned>(params: Value) -> AppResult<T> {
    serde_json::from_value(params).map_err(|error| AppError::bad_request(format!("Invalid parameters: {error}")))
}

pub fn now() -> chrono::DateTime<Utc> {
    Utc::now()
}

pub fn health(state: &AppState) -> Health {
    let database = match state.db() {
        Ok(connection) => match connection.query_row("SELECT 1", [], |row| row.get::<_, i64>(0)) {
            Ok(_) => "ok",
            Err(_) => "error",
        },
        Err(_) => "error",
    };
    let firewall = if crate::nft::firewall_marker(&state.paths).exists() {
        "ok"
    } else if state.paths.nft_path.exists() {
        // Rules were rendered but nftables did not accept them.
        "error"
    } else {
        "unknown"
    };
    let broker = broker_health(&state.paths.broker_health_path);
    let detail = if database == "error" {
        Some("The policy database could not be read.".to_string())
    } else if firewall == "unknown" {
        Some("Firewall rules have not been generated yet.".to_string())
    } else if firewall == "error" {
        Some("Firewall rules were generated but nftables did not accept them.".to_string())
    } else {
        None
    };
    Health {
        policy_service: "ok".into(),
        database: database.into(),
        firewall: firewall.into(),
        broker,
        checked_at: crate::db::now(),
        detail,
    }
}

fn broker_health(path: &std::path::Path) -> String {
    let Ok(metadata) = std::fs::metadata(path) else {
        return "down".into();
    };
    let fresh = metadata
        .modified()
        .ok()
        .and_then(|modified| modified.elapsed().ok())
        .map(|age| age.as_secs() < 90)
        .unwrap_or(false);
    if !fresh {
        return "down".into();
    }
    let Ok(bytes) = std::fs::read(path) else {
        return "down".into();
    };
    let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
        return "down".into();
    };
    if value.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        "ok".into()
    } else {
        "down".into()
    }
}

pub fn uptime_seconds(state: &AppState) -> u64 {
    Instant::now().saturating_duration_since(state.started).as_secs()
}
