//! SafeguardOS authoritative policy service.
//!
//! The daemon owns the policy database, makes every website and application
//! decision, creates Linux accounts during first-time setup, and enforces
//! schedules. UIs are clients over Unix sockets; they never touch the database.

pub mod api;
pub mod auth;
pub mod backup;
pub mod db;
pub mod error;
pub mod handlers_admin;
pub mod handlers_child;
pub mod handlers_internal;
pub mod handlers_setup;
pub mod launch;
pub mod maintenance;
pub mod model;
pub mod nft;
pub mod policy;
pub mod schedule;
pub mod server;
pub mod shadow;
pub mod state;
pub mod store;
pub mod system;

pub use sg_common::{catalog, config};
