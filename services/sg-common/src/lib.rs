//! Shared primitives for SafeguardOS privileged services.

pub mod catalog;
pub mod config;
pub mod framing;
pub mod matching;
pub mod netstate;
pub mod normalize;
pub mod peercred;
pub mod protocol;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
