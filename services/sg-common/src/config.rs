use std::path::PathBuf;

/// Filesystem locations used by the policy service, broker and gate.
///
/// Every path can be overridden for development and tests through environment
/// variables. The shipped systemd units use the defaults and never set these
/// variables.
#[derive(Debug, Clone)]
pub struct Paths {
    pub socket_dir: PathBuf,
    pub state_dir: PathBuf,
    pub db_path: PathBuf,
    pub catalog_path: PathBuf,
    pub net_state_path: PathBuf,
    pub nft_path: PathBuf,
    pub child_users_path: PathBuf,
    pub broker_health_path: PathBuf,
    pub setup_user: String,
    pub timezone_file: PathBuf,
    pub lightdm_dropin: PathBuf,
}

impl Default for Paths {
    fn default() -> Self {
        Self::from_env()
    }
}

impl Paths {
    pub fn from_env() -> Self {
        let socket_dir = env_path("SAFEGUARD_SOCKET_DIR", "/run/safeguard");
        let state_dir = env_path("SAFEGUARD_STATE_DIR", "/var/lib/safeguard");
        let db_path = env_path("SAFEGUARD_DB", &format!("{}/policy.db", state_dir.display()));
        let catalog_path = env_path("SAFEGUARD_CATALOG", "/usr/share/safeguard/catalog.json");
        let net_state_path = env_path("SAFEGUARD_NET_STATE", &format!("{}/net.json", socket_dir.display()));
        let nft_path = env_path("SAFEGUARD_NFT", &format!("{}/safeguard.nft", socket_dir.display()));
        let child_users_path = env_path("SAFEGUARD_CHILD_USERS", "/etc/safeguard/child-users");
        let broker_health_path = env_path(
            "SAFEGUARD_BROKER_HEALTH",
            "/run/safeguard-broker/health.json",
        );
        let timezone_file = env_path("SAFEGUARD_TIMEZONE_FILE", "/etc/timezone");
        let lightdm_dropin = env_path(
            "SAFEGUARD_LIGHTDM_DROPIN",
            "/etc/lightdm/lightdm.conf.d/90-safeguard-configured.conf",
        );
        Self {
            socket_dir,
            state_dir,
            db_path,
            catalog_path,
            net_state_path,
            nft_path,
            child_users_path,
            broker_health_path,
            setup_user: std::env::var("SAFEGUARD_SETUP_USER").unwrap_or_else(|_| "safeguard-setup".to_string()),
            timezone_file,
            lightdm_dropin,
        }
    }

    pub fn socket(&self, name: &str) -> PathBuf {
        self.socket_dir.join(format!("{name}.sock"))
    }
}

fn env_path(key: &str, default: &str) -> PathBuf {
    match std::env::var(key) {
        Ok(value) if !value.trim().is_empty() => PathBuf::from(value),
        _ => PathBuf::from(default),
    }
}
