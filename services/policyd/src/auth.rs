use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use argon2::password_hash::SaltString;
use argon2::{Argon2, PasswordHash, PasswordHasher};
use argon2::PasswordVerifier as ArgonPasswordVerifier;
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use rand::RngCore;

const TOKEN_TTL_MINUTES: i64 = 15;
const TOKEN_ABSOLUTE_MINUTES: i64 = 60;
const FRESH_WINDOW_SECONDS: i64 = 120;

#[derive(Debug, Clone)]
pub struct AuthInfo {
    pub username: String,
    pub uid: u32,
    pub issued_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub fresh: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthError {
    Missing,
    Invalid,
    FreshRequired,
}

#[derive(Debug, Clone)]
struct Token {
    username: String,
    uid: u32,
    issued_at: DateTime<Utc>,
    expires_at: DateTime<Utc>,
    absolute_expiry: DateTime<Utc>,
}

#[derive(Debug, Default)]
struct FailureState {
    count: u32,
    locked_until: Option<Instant>,
}

#[derive(Debug, Default)]
pub struct AuthStore {
    tokens: Mutex<HashMap<String, Token>>,
    failures: Mutex<HashMap<String, FailureState>>,
}

impl AuthStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// How long the caller must wait before another attempt, if rate-limited.
    pub fn retry_after(&self, key: &str) -> Option<u64> {
        let failures = self.failures.lock().ok()?;
        let state = failures.get(key)?;
        let until = state.locked_until?;
        let now = Instant::now();
        if until > now {
            Some((until - now).as_secs().max(1))
        } else {
            None
        }
    }

    pub fn record_failure(&self, key: &str) -> u32 {
        let mut failures = match self.failures.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        let state = failures.entry(key.to_string()).or_default();
        state.count = state.count.saturating_add(1);
        let lock_for = match state.count {
            0..=4 => None,
            5..=9 => Some(30),
            10..=14 => Some(300),
            _ => Some(900),
        };
        if let Some(seconds) = lock_for {
            state.locked_until = Some(Instant::now() + Duration::from_secs(seconds));
        }
        state.count
    }

    pub fn clear_failures(&self, key: &str) {
        if let Ok(mut failures) = self.failures.lock() {
            failures.remove(key);
        }
    }

    pub fn issue(&self, username: &str, uid: u32) -> (String, DateTime<Utc>) {
        self.issue_at(username, uid, Utc::now())
    }

    fn issue_at(&self, username: &str, uid: u32, issued_at: DateTime<Utc>) -> (String, DateTime<Utc>) {
        let mut random = [0u8; 32];
        rand::rngs::OsRng.fill_bytes(&mut random);
        let token = hex::encode(random);
        let expires_at = issued_at + ChronoDuration::minutes(TOKEN_TTL_MINUTES);
        let absolute_expiry = issued_at + ChronoDuration::minutes(TOKEN_ABSOLUTE_MINUTES);
        if let Ok(mut tokens) = self.tokens.lock() {
            tokens.retain(|_, value| value.expires_at > Utc::now());
            tokens.insert(
                token.clone(),
                Token {
                    username: username.to_string(),
                    uid,
                    issued_at,
                    expires_at,
                    absolute_expiry,
                },
            );
        }
        (token, expires_at)
    }

    pub fn authorize(&self, token: Option<&str>, peer_uid: u32) -> Result<AuthInfo, AuthError> {
        let token = token.filter(|value| !value.is_empty()).ok_or(AuthError::Missing)?;
        let mut tokens = match self.tokens.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        let now = Utc::now();
        let Some(entry) = tokens.get_mut(token) else {
            return Err(AuthError::Invalid);
        };
        if entry.expires_at <= now || entry.absolute_expiry <= now || entry.uid != peer_uid {
            tokens.remove(token);
            return Err(AuthError::Invalid);
        }
        let fresh = now - entry.issued_at <= ChronoDuration::seconds(FRESH_WINDOW_SECONDS);
        let renewed = std::cmp::min(now + ChronoDuration::minutes(TOKEN_TTL_MINUTES), entry.absolute_expiry);
        entry.expires_at = renewed;
        Ok(AuthInfo {
            username: entry.username.clone(),
            uid: entry.uid,
            issued_at: entry.issued_at,
            expires_at: entry.expires_at,
            fresh,
        })
    }

    pub fn status(&self, token: Option<&str>, peer_uid: u32) -> Option<AuthInfo> {
        self.authorize(token, peer_uid).ok()
    }

    pub fn revoke(&self, token: &str) {
        if let Ok(mut tokens) = self.tokens.lock() {
            tokens.remove(token);
        }
    }

    pub fn revoke_uid(&self, uid: u32) {
        if let Ok(mut tokens) = self.tokens.lock() {
            tokens.retain(|_, value| value.uid != uid);
        }
    }
}

pub fn hash_recovery_code(code: &str) -> Result<String, String> {
    let mut random = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut random);
    let salt = SaltString::encode_b64(&random).map_err(|error| error.to_string())?;
    Argon2::default()
        .hash_password(code.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|error| error.to_string())
}

pub fn verify_recovery_code(code: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default().verify_password(code.as_bytes(), &parsed).is_ok()
}

pub fn generate_recovery_code() -> String {
    // Human-transcribable: 16 symbols from a Crockford-style alphabet, grouped.
    const ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTVWXYZ";
    let mut random = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut random);
    let mut code = String::new();
    for (index, byte) in random.iter().enumerate() {
        if index > 0 && index % 4 == 0 {
            code.push('-');
        }
        code.push(ALPHABET[*byte as usize % ALPHABET.len()] as char);
    }
    code
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_bound_to_uid_and_can_be_revoked() {
        let store = AuthStore::new();
        let (token, _) = store.issue("parent", 1000);
        assert!(store.authorize(Some(&token), 1000).is_ok());
        assert_eq!(store.authorize(Some(&token), 1001).unwrap_err(), AuthError::Invalid);
        store.revoke(&token);
        assert_eq!(store.authorize(Some(&token), 1000).unwrap_err(), AuthError::Invalid);
    }

    #[test]
    fn missing_token_is_distinct_from_invalid_token() {
        let store = AuthStore::new();
        assert_eq!(store.authorize(None, 1000).unwrap_err(), AuthError::Missing);
        assert_eq!(store.authorize(Some("nope"), 1000).unwrap_err(), AuthError::Invalid);
    }

    #[test]
    fn fresh_window_is_short() {
        let store = AuthStore::new();
        let (token, _) = store.issue_at("parent", 1000, Utc::now() - ChronoDuration::seconds(200));
        let info = store.authorize(Some(&token), 1000).unwrap();
        assert!(!info.fresh);
    }

    #[test]
    fn repeated_failures_lock_and_then_reset() {
        let store = AuthStore::new();
        for _ in 0..4 {
            store.record_failure("parent");
        }
        assert!(store.retry_after("parent").is_none());
        store.record_failure("parent");
        assert!(store.retry_after("parent").is_some());
        store.clear_failures("parent");
        assert!(store.retry_after("parent").is_none());
    }

    #[test]
    fn recovery_codes_are_hashed_and_verifiable() {
        let code = generate_recovery_code();
        let hash = hash_recovery_code(&code).unwrap();
        assert!(hash.starts_with("$argon2"));
        assert!(verify_recovery_code(&code, &hash));
        assert!(!verify_recovery_code("WRONG-CODE", &hash));
    }

    #[test]
    fn recovery_code_shape_is_stable() {
        let code = generate_recovery_code();
        assert_eq!(code.len(), 19);
        assert_eq!(code.matches('-').count(), 3);
    }
}
