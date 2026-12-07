use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use rusqlite::Connection;
use sg_common::catalog::AppCatalog;
use sg_common::config::Paths;

use crate::auth::AuthStore;
use crate::error::{AppError, AppResult};
use crate::shadow::PasswordVerifier;
use crate::system::SystemOps;

pub struct AppState {
    pub paths: Paths,
    pub db: Arc<Mutex<Connection>>,
    pub catalog: AppCatalog,
    pub auth: AuthStore,
    pub verifier: Arc<dyn PasswordVerifier>,
    pub system: Arc<dyn SystemOps>,
    pub setup_uid: Option<u32>,
    pub broker_uid: Option<u32>,
    pub started: Instant,
}

impl AppState {
    pub fn db(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.db.lock().map_err(|_| AppError::unavailable("The policy database is unavailable"))
    }

    pub fn is_setup_peer(&self, uid: u32) -> bool {
        self.setup_uid == Some(uid)
    }

    pub fn is_broker_peer(&self, uid: u32) -> bool {
        uid == 0 || self.broker_uid == Some(uid)
    }
}
