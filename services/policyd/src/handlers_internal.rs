use std::sync::Arc;

use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use sg_common::peercred::PeerCred;

use crate::api::parse;
use crate::error::{AppError, AppResult};
use crate::db;
use crate::policy::{access_state, decide_web};
use crate::state::AppState;
use crate::store;

pub fn handle(state: &Arc<AppState>, peer: PeerCred, method: &str, params: Value) -> AppResult<Value> {
    if !state.is_broker_peer(peer.uid) {
        return Err(AppError::forbidden("This socket is reserved for the network broker"));
    }
    match method {
        "internal.netDecide" => net_decide(state, params),
        "internal.sessionCheck" => session_check(state, params),
        "internal.sessionStarted" => session_started(state, params),
        _ => Err(AppError::not_found("Unknown internal method")),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NetDecideParams {
    uid: u32,
    hostname: String,
}

fn net_decide(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: NetDecideParams = parse(params)?;
    let connection = state.db()?;
    let Some(child) = store::child_by_uid(&connection, params.uid)? else {
        return Ok(json!({ "allowed": false, "reason": "unknown_account" }));
    };
    let decision = decide_web(&connection, &child, &params.hostname, Utc::now());
    store::log_web_event(
        &connection,
        child.id,
        &decision.hostname,
        &decision.display_host,
        if decision.allowed { "allowed" } else { "blocked" },
        &decision.reason,
        "network",
    );
    Ok(json!({ "allowed": decision.allowed, "reason": decision.reason }))
}

#[derive(Deserialize)]
struct SessionParams {
    username: String,
}

fn session_check(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: SessionParams = parse(params)?;
    let connection = state.db()?;
    let Some(child) = store::child_by_username(&connection, &params.username)? else {
        // The PAM gate only calls this for names in child-users. A known parent
        // is allowed here for diagnostics, but an unknown or stale name is not:
        // it must not inherit non-child treatment.
        if store::parent_by_username(&connection, &params.username)?.is_some() {
            return Ok(json!({ "allowed": true, "reason": "not_a_child_account" }));
        }
        return Ok(json!({ "allowed": false, "reason": "unknown_account" }));
    };
    // A child row exists as soon as setup.child.create succeeds, before the
    // wizard is finished. Never let that half-configured account log in.
    if !db::setup_complete(&connection) {
        return Ok(json!({ "allowed": false, "reason": "setup_incomplete" }));
    }
    let access = access_state(&connection, &child, Utc::now());
    Ok(json!({
        "allowed": access.allowed,
        "reason": access.reason.unwrap_or_else(|| "allowed".into()),
    }))
}

fn session_started(state: &Arc<AppState>, params: Value) -> AppResult<Value> {
    let params: SessionParams = parse(params)?;
    let connection = state.db()?;
    let _ = store::child_by_username(&connection, &params.username)?;
    Ok(json!({ "ok": true }))
}
