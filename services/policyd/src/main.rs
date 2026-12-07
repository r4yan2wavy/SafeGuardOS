use std::os::unix::fs::PermissionsExt;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};

use safeguard_policyd::auth::AuthStore;
use safeguard_policyd::catalog::AppCatalog;
use safeguard_policyd::config::Paths;
use safeguard_policyd::error::AppError;
use safeguard_policyd::shadow::ShadowVerifier;
use safeguard_policyd::state::AppState;
use safeguard_policyd::system::{uid_named, HostSystem};
use safeguard_policyd::{db, nft, server};
use std::time::Instant;

#[tokio::main]
async fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let command = arguments.first().map(String::as_str).unwrap_or("serve");

    match command {
        "--version" | "-V" | "version" => {
            println!("SafeguardOS policy service {}", sg_common::VERSION);
            return ExitCode::SUCCESS;
        }
        "--help" | "-h" | "help" => {
            println!(
                "sg-policyd {}\n\nUsage: sg-policyd [serve|migrate|--version]\n\nThe daemon reads SAFEGUARD_* environment variables for paths (development only).",
                sg_common::VERSION
            );
            return ExitCode::SUCCESS;
        }
        "migrate" => {
            let paths = Paths::from_env();
            prepare_directories(&paths);
            return match db::open(&paths.db_path) {
                Ok(_) => {
                    println!("Policy database at {} is up to date.", paths.db_path.display());
                    ExitCode::SUCCESS
                }
                Err(error) => {
                    eprintln!("sg-policyd: migration failed: {error}");
                    ExitCode::FAILURE
                }
            };
        }
        "serve" => {}
        other => {
            eprintln!("sg-policyd: unknown command '{other}' (try --help)");
            return ExitCode::FAILURE;
        }
    }

    match run_service().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("sg-policyd: {error:#}");
            ExitCode::FAILURE
        }
    }
}

async fn run_service() -> anyhow::Result<()> {
    let paths = Paths::from_env();
    prepare_directories(&paths);
    let connection = db::open(&paths.db_path)?;
    let catalog = match AppCatalog::load(&paths.catalog_path) {
        Ok(catalog) => catalog,
        Err(error) => {
            eprintln!("safeguard-policyd: application catalog unavailable: {error}");
            eprintln!("safeguard-policyd: app launches and app lists will be empty until the catalog is installed");
            AppCatalog::empty()
        }
    };
    let setup_uid = uid_named(&paths.setup_user);
    let broker_uid = uid_named("safeguard-broker");
    if setup_uid.is_none() {
        eprintln!("safeguard-policyd: setup account '{}' not found; first-time setup is disabled", paths.setup_user);
    }
    if broker_uid.is_none() {
        eprintln!("safeguard-policyd: broker account 'safeguard-broker' not found; internal calls will require root");
    }

    let state = Arc::new(AppState {
        paths: paths.clone(),
        db: Arc::new(Mutex::new(connection)),
        catalog,
        auth: AuthStore::new(),
        verifier: Arc::new(ShadowVerifier),
        system: Arc::new(HostSystem),
        setup_uid,
        broker_uid,
        started: Instant::now(),
    });

    {
        let connection = state.db.lock().map_err(|_| anyhow::anyhow!("database lock poisoned"))?;
        if let Err(error) = nft::refresh_network_state(&connection, &paths) {
            eprintln!("safeguard-policyd: initial network policy could not be applied: {error}");
        }
        if let Err(error) = db::prune(&connection) {
            eprintln!("safeguard-policyd: retention pruning failed: {error}");
        }
    }

    if let Err(error) = server::run(state.clone()).await {
        return Err(error);
    }
    let _ = AppError::new("shutdown", "policy service stopped");
    Ok(())
}

fn prepare_directories(paths: &Paths) {
    if let Err(error) = std::fs::create_dir_all(&paths.state_dir) {
        eprintln!("sg-policyd: cannot create {}: {error}", paths.state_dir.display());
        std::process::exit(1);
    }
    if let Ok(mut permissions) = std::fs::metadata(&paths.state_dir).map(|metadata| metadata.permissions()) {
        permissions.set_mode(0o700);
        let _ = std::fs::set_permissions(&paths.state_dir, permissions);
    }
    if let Err(error) = std::fs::create_dir_all(&paths.socket_dir) {
        eprintln!("sg-policyd: cannot create {}: {error}", paths.socket_dir.display());
        std::process::exit(1);
    }
    if let Ok(mut permissions) = std::fs::metadata(&paths.socket_dir).map(|metadata| metadata.permissions()) {
        permissions.set_mode(0o755);
        let _ = std::fs::set_permissions(&paths.socket_dir, permissions);
    }
}
