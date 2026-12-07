use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const MAX_REQUEST_BYTES: usize = 1024 * 1024;
pub const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_ID_LEN: usize = 128;
pub const MAX_METHOD_LEN: usize = 64;

/// One newline-delimited JSON request. `params` is validated per method by the
/// policy service; an absent token is simply unauthenticated.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Request {
    pub id: String,
    pub method: String,
    #[serde(default)]
    pub params: Value,
    #[serde(default)]
    pub token: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiError {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Response {
    pub id: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<ApiError>,
}

impl Response {
    pub fn ok(id: impl Into<String>, result: impl Serialize) -> Self {
        let value = serde_json::to_value(result).unwrap_or(Value::Null);
        Self { id: id.into(), ok: true, result: Some(value), error: None }
    }

    pub fn err(id: impl Into<String>, code: &str, message: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            ok: false,
            result: None,
            error: Some(ApiError { code: code.to_string(), message: message.into() }),
        }
    }
}

/// Socket roles enforced with SO_PEERCRED plus, for the admin socket, a token.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SocketRole {
    Policy,
    Admin,
    Setup,
    Internal,
}

impl SocketRole {
    pub fn socket_name(self) -> &'static str {
        match self {
            Self::Policy => "policy",
            Self::Admin => "admin",
            Self::Setup => "setup",
            Self::Internal => "internal",
        }
    }

    pub fn group_name(self) -> &'static str {
        match self {
            Self::Policy => "safeguard-child",
            Self::Admin => "safeguard-admin",
            Self::Setup => "safeguard-setup",
            Self::Internal => "safeguard-broker",
        }
    }
}
