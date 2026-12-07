//! End-to-end policy flows exercised through the same handlers the privileged
//! IPC server calls. The Linux account layer is replaced by a fake so the test
//! can run unprivileged, but every policy, setup, request, backup, lock and
//! schedule path goes through the real SQLite schema and handler code.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, Once};
use std::time::Instant;

use rusqlite::Connection;
use serde_json::{json, Value};
use sg_common::catalog::AppCatalog;
use sg_common::config::Paths;
use sg_common::peercred::PeerCred;
use safeguard_policyd::auth::AuthStore;
use safeguard_policyd::error::AppResult;
use safeguard_policyd::state::AppState;
use safeguard_policyd::system::SystemOps;
use safeguard_policyd::{
    db, handlers_admin, handlers_child, handlers_internal, handlers_setup, shadow,
};

const SETUP_UID: u32 = 4100;
const PARENT_UID: u32 = 1000;
const CHILD_UID: u32 = 1001;
const BROKER_UID: u32 = 4200;

struct FakeSystem {
    users: Mutex<HashMap<String, u32>>,
    passwords: Arc<Mutex<HashMap<String, String>>>,
    locked: Mutex<Vec<String>>,
    broker_restarts: Mutex<u32>,
    faillock_reset_fails: Mutex<bool>,
}

impl SystemOps for FakeSystem {
    fn create_user(
        &self,
        username: &str,
        _display_name: &str,
        password: &str,
        groups: &[&str],
        _skel: Option<&str>,
    ) -> Result<u32, String> {
        let mut users = self.users.lock().unwrap();
        if users.contains_key(username) {
            return Err("user already exists".into());
        }
        let uid = if groups.contains(&"safeguard-admin") { PARENT_UID } else { CHILD_UID };
        users.insert(username.to_string(), uid);
        self.passwords
            .lock()
            .unwrap()
            .insert(username.to_string(), password.to_string());
        Ok(uid)
    }

    fn change_password(&self, username: &str, password: &str) -> Result<(), String> {
        self.passwords
            .lock()
            .unwrap()
            .insert(username.to_string(), password.to_string());
        Ok(())
    }

    fn delete_user(&self, username: &str) -> Result<(), String> {
        self.users.lock().unwrap().remove(username);
        self.passwords.lock().unwrap().remove(username);
        Ok(())
    }

    fn lock_user(&self, username: &str, lock: bool) -> Result<(), String> {
        if lock {
            self.locked.lock().unwrap().push(username.to_string());
        }
        Ok(())
    }

    fn reset_faillock(&self, _username: &str) -> Result<(), String> {
        if *self.faillock_reset_fails.lock().unwrap() {
            return Err("simulated faillock reset failure".into());
        }
        Ok(())
    }

    fn terminate_user(&self, _username: &str) -> Result<(), String> {
        Ok(())
    }

    fn uid_of(&self, username: &str) -> Result<Option<u32>, String> {
        Ok(self.users.lock().unwrap().get(username).copied())
    }

    fn disable_setup_autologin(&self, path: &std::path::Path) -> Result<(), String> {
        std::fs::write(path, "[Seat:*]\nautologin-user=\n").map_err(|error| error.to_string())
    }

    fn restart_broker(&self) -> Result<(), String> {
        *self.broker_restarts.lock().unwrap() += 1;
        Ok(())
    }
}

struct FakeVerifier {
    passwords: Arc<Mutex<HashMap<String, String>>>,
}

impl shadow::PasswordVerifier for FakeVerifier {
    fn verify(&self, username: &str, password: &str) -> Result<bool, String> {
        Ok(self
            .passwords
            .lock()
            .unwrap()
            .get(username)
            .is_some_and(|stored| stored == password))
    }
}

struct Harness {
    state: Arc<AppState>,
    directory: PathBuf,
    system: Arc<FakeSystem>,
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}

fn allow_unprivileged_nft() {
    // The nftables netlink API needs CAP_NET_ADMIN. This test process has no
    // capabilities, so it exercises the policy layer and uses the same skip
    // switch as a developer run; a VM test must exercise real nft application.
    static ONCE: Once = Once::new();
    ONCE.call_once(|| std::env::set_var("SAFEGUARD_SKIP_NFT", "1"));
}

impl Harness {
    fn new(name: &str) -> Self {
        allow_unprivileged_nft();
        let directory = std::env::temp_dir().join(format!(
            "safeguard-test-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(directory.join("run")).unwrap();
        std::fs::create_dir_all(directory.join("state")).unwrap();
        std::fs::create_dir_all(directory.join("etc")).unwrap();

        let catalog_path = directory.join("catalog.json");
        std::fs::write(
            &catalog_path,
            serde_json::to_vec(&json!({
                "version": 1,
                "apps": [{
                    "id": "scratch",
                    "name": "Scratch",
                    "description": "Create stories, games and animations",
                    "category": "Creative",
                    "icon": "scratch",
                    "exec": "/usr/bin/safeguard-scratch"
                }]
            }))
            .unwrap(),
        )
        .unwrap();
        let catalog = AppCatalog::load(&catalog_path).unwrap();

        let paths = Paths {
            socket_dir: directory.join("run"),
            state_dir: directory.join("state"),
            db_path: directory.join("state/policy.db"),
            catalog_path,
            net_state_path: directory.join("run/net.json"),
            nft_path: directory.join("run/safeguard.nft"),
            child_users_path: directory.join("etc/child-users"),
            broker_health_path: directory.join("run/broker-health.json"),
            setup_user: "safeguard-setup".into(),
            timezone_file: directory.join("etc/timezone"),
            lightdm_dropin: directory.join("etc/lightdm-safeguard.conf"),
        };
        let connection = db::open(&paths.db_path).unwrap();
        let passwords = Arc::new(Mutex::new(HashMap::new()));
        let system = Arc::new(FakeSystem {
            users: Mutex::new(HashMap::new()),
            passwords: passwords.clone(),
            locked: Mutex::new(Vec::new()),
            broker_restarts: Mutex::new(0),
            faillock_reset_fails: Mutex::new(false),
        });
        let state = Arc::new(AppState {
            paths,
            db: Arc::new(Mutex::new(connection)),
            catalog,
            auth: AuthStore::new(),
            verifier: Arc::new(FakeVerifier { passwords: passwords.clone() }),
            system: system.clone(),
            setup_uid: Some(SETUP_UID),
            broker_uid: Some(BROKER_UID),
            started: Instant::now(),
        });
        Self { state, directory, system }
    }

    fn child_id(&self) -> i64 {
        let connection = self.state.db().unwrap();
        safeguard_policyd::store::children(&connection).unwrap()[0].id
    }

    fn setup(&self, method: &str, params: Value) -> AppResult<Value> {
        handlers_setup::handle(&self.state, peer(SETUP_UID), method, params)
    }

    fn admin(&self, method: &str, params: Value, token: Option<&str>, uid: u32) -> AppResult<Value> {
        handlers_admin::handle(&self.state, peer(uid), method, params, token)
    }

    fn child(&self, method: &str, params: Value) -> AppResult<Value> {
        handlers_child::handle(&self.state, peer(CHILD_UID), method, params)
    }

    fn internal(&self, method: &str, params: Value) -> AppResult<Value> {
        handlers_internal::handle(&self.state, peer(BROKER_UID), method, params)
    }

    fn login(&self) -> String {
        self.admin(
            "auth.login",
            json!({ "username": "parent", "password": "parent-password-123" }),
            None,
            PARENT_UID,
        )
        .expect("parent login should succeed")["token"]
            .as_str()
            .unwrap()
            .to_string()
    }
}

fn peer(uid: u32) -> PeerCred {
    PeerCred { uid, gid: 0, pid: 1200 }
}

fn error_code<T: std::fmt::Debug>(result: AppResult<T>) -> String {
    result.expect_err("expected an error").code
}

fn onboard(harness: &Harness) {
    let status = harness.setup("setup.status", json!({})).unwrap();
    assert_eq!(status["setupAllowed"], true);
    assert_eq!(status["complete"], false);

    harness
        .setup(
            "setup.parent.create",
            json!({ "username": "parent", "displayName": "Robin", "password": "parent-password-123" }),
        )
        .unwrap();
    let child = harness
        .setup(
            "setup.child.create",
            json!({ "username": "ava", "displayName": "Ava", "password": "child-password-1" }),
        )
        .unwrap();
    assert_eq!(child["username"], "ava");
    assert_eq!(child["uid"], CHILD_UID);
    // Enforcement is provisioned at account creation, not only at finish.
    assert!(std::fs::read_to_string(harness.state.paths.child_users_path.clone())
        .unwrap()
        .contains("ava"));
    let early = harness
        .internal("internal.sessionCheck", json!({ "username": "ava" }))
        .unwrap();
    assert_eq!(early["allowed"], false);
    assert_eq!(early["reason"], "setup_incomplete");

    harness
        .setup(
            "setup.configure",
            json!({
                "timezone": "Europe/London",
                "sites": [{
                    "hostname": "https://en.wikipedia.org/wiki/Computer?search=private",
                    "includeSubdomains": false,
                    "label": "Wikipedia"
                }],
                "approvedAppIds": ["scratch"],
                "schedule": null
            }),
        )
        .unwrap();

    let finished = harness.setup("setup.finish", json!({})).unwrap();
    assert_eq!(finished["complete"], true);
    assert_eq!(finished["recoveryCode"].as_str().unwrap().len(), 19);
    assert_eq!(*harness.system.broker_restarts.lock().unwrap(), 1);
    assert!(std::fs::read_to_string(harness.state.paths.child_users_path.clone())
        .unwrap()
        .contains("ava"));
    assert!(harness.state.paths.net_state_path.exists());
}

#[test]
fn onboarding_sets_up_real_policy_and_cannot_be_replayed() {
    let harness = Harness::new("onboarding");
    onboard(&harness);

    let status = harness.setup("setup.status", json!({})).unwrap();
    assert_eq!(status["complete"], true);
    assert_eq!(status["recoveryAllowed"], true);
    assert_eq!(error_code(harness.setup(
        "setup.parent.create",
        json!({ "username": "second", "displayName": "Second", "password": "second-password-123" })
    )), "forbidden");

    // Setup is restricted to the setup session, even after completion.
    let outsider = handlers_setup::handle(
        &harness.state,
        peer(PARENT_UID),
        "setup.status",
        json!({}),
    );
    assert_eq!(error_code(outsider), "forbidden");
}

#[test]
fn parent_authentication_is_bound_to_the_linux_peer_uid() {
    let harness = Harness::new("auth");
    onboard(&harness);

    assert_eq!(
        error_code(harness.admin(
            "admin.sites.list",
            json!({}),
            None,
            PARENT_UID
        )),
        "not_authenticated"
    );
    assert_eq!(
        error_code(harness.admin(
            "auth.login",
            json!({ "username": "parent", "password": "parent-password-123" }),
            None,
            CHILD_UID
        )),
        "invalid_credentials"
    );
    assert_eq!(
        error_code(harness.admin(
            "auth.login",
            json!({ "username": "parent", "password": "wrong password" }),
            None,
            PARENT_UID
        )),
        "invalid_credentials"
    );
    let token = harness.login();
    assert_eq!(token.len(), 64);

    // A token issued to the parent cannot be used from the child's UID.
    assert_eq!(
        error_code(harness.admin(
            "admin.sites.list",
            json!({}),
            Some(&token),
            CHILD_UID
        )),
        "not_authenticated"
    );
    harness.admin("auth.logout", json!({}), Some(&token), PARENT_UID).unwrap();
    assert_eq!(
        error_code(harness.admin(
            "admin.sites.list",
            json!({}),
            Some(&token),
            PARENT_UID
        )),
        "not_authenticated"
    );
}

#[test]
fn default_deny_and_exact_hostname_matching() {
    let harness = Harness::new("matching");
    onboard(&harness);
    let token = harness.login();

    let allowed = harness
        .child("child.decideWeb", json!({ "hostname": "en.wikipedia.org", "source": "browser" }))
        .unwrap();
    assert_eq!(allowed["allowed"], true);
    assert_eq!(allowed["reason"], "matched_rule");

    for blocked in [
        "de.wikipedia.org",
        "en.wikipedia.org.evil.example",
        "notwikipedia.org",
        "wikipedia.org",
        "127.0.0.1",
        "https://[::1]/",
        "javascript:alert(1)",
        "not a host?private=TOPSECRET",
    ] {
        let decision = harness
            .child("child.decideWeb", json!({ "hostname": blocked }))
            .unwrap();
        assert_eq!(decision["allowed"], false, "{blocked} must not be allowed");
    }

    // The rule covers exactly the approved host. Linked or subdomains are not
    // implied by an approval; enabling subdomains is explicit.
    let sites = harness
        .admin("admin.sites.list", json!({}), Some(&token), PARENT_UID)
        .unwrap();
    assert_eq!(sites.as_array().unwrap().len(), 1);
    let rule_id = sites[0]["id"].as_str().unwrap().to_string();
    harness
        .admin(
            "admin.sites.update",
            json!({ "id": rule_id, "includeSubdomains": true }),
            Some(&token),
            PARENT_UID,
        )
        .unwrap();
    let subdomain = harness
        .child("child.decideWeb", json!({ "hostname": "class.en.wikipedia.org" }))
        .unwrap();
    assert_eq!(subdomain["allowed"], true);
    assert_eq!(subdomain["reason"], "matched_subdomain");
    let sibling = harness
        .child("child.decideWeb", json!({ "hostname": "de.wikipedia.org" }))
        .unwrap();
    assert_eq!(sibling["allowed"], false);

    // Query strings and paths are never stored in activity events.
    let events = harness
        .admin(
            "admin.activity.websites",
            json!({ "limit": 50 }),
            Some(&token),
            PARENT_UID,
        )
        .unwrap();
    for event in events["events"].as_array().unwrap() {
        if let Some(host) = event["hostname"].as_str() {
            assert!(!host.contains('?'));
            assert!(!host.contains("private"));
        }
        if let Some(display) = event["displayHost"].as_str() {
            assert!(!display.contains("TOPSECRET"));
        }
    }
}

#[test]
fn access_requests_are_pending_until_a_parent_decides() {
    let harness = Harness::new("requests");
    onboard(&harness);
    let token = harness.login();

    let request = harness
        .child(
            "child.requestAccess",
            json!({ "hostname": "scratch.mit.edu", "note": "For my class project" }),
        )
        .unwrap();
    let request_id = request["requestId"].as_i64().unwrap();
    assert!(request_id > 0);
    assert_eq!(request["status"], "pending");

    // A duplicate request is coalesced rather than flooding the dashboard.
    let duplicate = harness
        .child("child.requestAccess", json!({ "hostname": "scratch.mit.edu" }))
        .unwrap();
    assert_eq!(duplicate["status"], "already_pending");

    let pending = harness
        .admin(
            "admin.requests.list",
            json!({ "status": "pending" }),
            Some(&token),
            PARENT_UID,
        )
        .unwrap();
    assert_eq!(pending.as_array().unwrap().len(), 1);
    assert_eq!(pending[0]["hostname"], "scratch.mit.edu");
    assert_eq!(pending[0]["note"], "For my class project");

    let denied = harness
        .child("child.decideWeb", json!({ "hostname": "scratch.mit.edu" }))
        .unwrap();
    assert_eq!(denied["allowed"], false);

    let decided = harness
        .admin(
            "admin.requests.decide",
            json!({ "id": request_id, "approve": true, "label": "Scratch" }),
            Some(&token),
            PARENT_UID,
        )
        .unwrap();
    assert_eq!(decided["request"]["status"], "approved");
    assert_eq!(decided["rule"]["hostname"], "scratch.mit.edu");

    let allowed = harness
        .child("child.decideWeb", json!({ "hostname": "scratch.mit.edu" }))
        .unwrap();
    assert_eq!(allowed["allowed"], true);

    // The same request cannot be decided twice.
    assert_eq!(
        error_code(harness.admin(
            "admin.requests.decide",
            json!({ "id": request_id, "approve": false }),
            Some(&token),
            PARENT_UID
        )),
        "conflict"
    );
}

#[test]
fn lock_schedule_and_internal_checks_deny_children() {
    let harness = Harness::new("access");
    onboard(&harness);
    let token = harness.login();
    let child_id = harness.child_id();

    harness
        .admin(
            "admin.schedules.set",
            json!({
                "childId": child_id,
                "enabled": true,
                "timezone": "UTC",
                "dailyLimitMinutes": 10,
                "windows": [{ "weekday": 1, "start": "00:00", "end": "23:59" }]
            }),
            Some(&token),
            PARENT_UID,
        )
        .unwrap();
    {
        let connection = harness.state.db().unwrap();
        connection
            .execute(
                "INSERT INTO usage_days(child_id, day, seconds) VALUES (?1, date('now'), 600)",
                rusqlite::params![child_id],
            )
            .unwrap();
    }
    let limited = harness
        .child("child.decideWeb", json!({ "hostname": "en.wikipedia.org" }))
        .unwrap();
    assert_eq!(limited["allowed"], false);
    assert_eq!(limited["reason"], "daily_limit");

    harness
        .admin(
            "admin.lock.set",
            json!({ "childId": child_id, "locked": true, "reason": "Dinner" }),
            Some(&token),
            PARENT_UID,
        )
        .unwrap();
    let locked = harness
        .child("child.decideWeb", json!({ "hostname": "en.wikipedia.org" }))
        .unwrap();
    assert_eq!(locked["reason"], "locked");

    let session = harness
        .internal("internal.sessionCheck", json!({ "username": "ava" }))
        .unwrap();
    assert_eq!(session["allowed"], false);
    let parent_session = harness
        .internal("internal.sessionCheck", json!({ "username": "parent" }))
        .unwrap();
    assert_eq!(parent_session["allowed"], true);

    let network = harness
        .internal("internal.netDecide", json!({ "uid": CHILD_UID, "hostname": "en.wikipedia.org" }))
        .unwrap();
    assert_eq!(network["allowed"], false);
    let unknown = harness
        .internal("internal.netDecide", json!({ "uid": 9999, "hostname": "en.wikipedia.org" }))
        .unwrap();
    assert_eq!(unknown["reason"], "unknown_account");

    // The internal socket rejects parent/child peers entirely.
    let wrong_peer = handlers_internal::handle(
        &harness.state,
        peer(CHILD_UID),
        "internal.netDecide",
        json!({ "uid": CHILD_UID, "hostname": "en.wikipedia.org" }),
    );
    assert_eq!(error_code(wrong_peer), "forbidden");
}

#[test]
fn policy_persists_and_backup_restore_rejects_tampering() {
    let harness = Harness::new("backup");
    onboard(&harness);
    let token = harness.login();

    let backup = harness
        .admin("admin.backup.export", json!({}), Some(&token), PARENT_UID)
        .unwrap();
    assert_eq!(backup["format"], "safeguard-policy-backup");
    let site_count = backup["data"]["sites"].as_array().unwrap().len();
    assert_eq!(site_count, 1);

    // Remove the only site, then restore the backup.
    let sites = harness
        .admin("admin.sites.list", json!({}), Some(&token), PARENT_UID)
        .unwrap();
    let rule_id = sites[0]["id"].as_str().unwrap().to_string();
    harness
        .admin("admin.sites.remove", json!({ "id": rule_id }), Some(&token), PARENT_UID)
        .unwrap();
    assert_eq!(
        harness
            .child("child.decideWeb", json!({ "hostname": "en.wikipedia.org" }))
            .unwrap()["allowed"],
        false
    );

    let restored = harness
        .admin(
            "admin.backup.restore",
            json!({ "bundle": backup }),
            Some(&token),
            PARENT_UID,
        )
        .unwrap();
    assert_eq!(restored["restored"], true);
    assert_eq!(restored["sites"], 1);
    assert_eq!(
        harness
            .child("child.decideWeb", json!({ "hostname": "en.wikipedia.org" }))
            .unwrap()["allowed"],
        true
    );

    // A modified backup must be refused by the checksum before any deletion.
    let mut tampered = backup.clone();
    tampered["data"]["sites"][0]["hostname"] = json!("evil.example");
    assert_eq!(
        error_code(harness.admin(
            "admin.backup.restore",
            json!({ "bundle": tampered }),
            Some(&token),
            PARENT_UID
        )),
        "bad_request"
    );
    assert_eq!(
        harness
            .child("child.decideWeb", json!({ "hostname": "en.wikipedia.org" }))
            .unwrap()["allowed"],
        true
    );

    // Policy survives a service restart (a fresh connection to the same file).
    let reopened = Connection::open(&harness.state.paths.db_path).unwrap();
    let count: i64 = reopened
        .query_row("SELECT COUNT(*) FROM website_rules", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 1);
    assert!(db::integrity_ok(&reopened));
}

#[test]
fn recovery_code_rotates_the_parent_password_once() {
    let harness = Harness::new("recovery");
    onboard(&harness);

    let recovery_code = {
        // Re-read the code by issuing a fresh one through the admin path is not
        // possible without the original; use the value returned by finish.
        // onboard() already consumed it, so generate a known recovery record.
        let code = "TEST-RECOVERY-CODE-1";
        let hash = safeguard_policyd::auth::hash_recovery_code(code).unwrap();
        let connection = harness.state.db().unwrap();
        connection
            .execute(
                "INSERT INTO recovery(id, code_hash, created_at) VALUES (1, ?1, '2026-01-01T00:00:00Z')
                 ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash",
                rusqlite::params![hash],
            )
            .unwrap();
        code
    };

    assert_eq!(
        error_code(harness.setup(
            "setup.recovery",
            json!({ "code": "WRONG-CODE", "newPassword": "new-parent-password-456" })
        )),
        "invalid_recovery"
    );
    harness
        .setup(
            "setup.recovery",
            json!({ "code": recovery_code, "newPassword": "new-parent-password-456" }),
        )
        .unwrap();

    // Old password no longer works; the new one does, through the real login path.
    assert_eq!(
        error_code(harness.admin(
            "auth.login",
            json!({ "username": "parent", "password": "parent-password-123" }),
            None,
            PARENT_UID
        )),
        "invalid_credentials"
    );
    let login = harness
        .admin(
            "auth.login",
            json!({ "username": "parent", "password": "new-parent-password-456" }),
            None,
            PARENT_UID,
        )
        .unwrap();
    assert!(login["token"].as_str().is_some());

    // Recovery codes are single use.
    assert_eq!(
        error_code(harness.setup(
            "setup.recovery",
            json!({ "code": recovery_code, "newPassword": "another-password-789" })
        )),
        "recovery_unavailable"
    );
}

#[test]
fn recovery_does_not_report_success_when_faillock_reset_fails() {
    let harness = Harness::new("recovery-faillock");
    onboard(&harness);

    let recovery_code = "TEST-RECOVERY-LOCKOUT-1";
    let hash = safeguard_policyd::auth::hash_recovery_code(recovery_code).unwrap();
    {
        let connection = harness.state.db().unwrap();
        connection
            .execute(
                "INSERT INTO recovery(id, code_hash, created_at) VALUES (1, ?1, '2026-01-01T00:00:00Z')
                 ON CONFLICT(id) DO UPDATE SET code_hash = excluded.code_hash",
                rusqlite::params![hash],
            )
            .unwrap();
    }
    *harness.system.faillock_reset_fails.lock().unwrap() = true;

    // The recovery call must fail visibly, not claim success while the parent
    // would still be locked out for the rest of the PAM lockout window.
    assert_eq!(
        error_code(harness.setup(
            "setup.recovery",
            json!({ "code": recovery_code, "newPassword": "new-parent-password-456" })
        )),
        "recovery_lockout_failed"
    );
    // Fail-closed ordering resets the lockout before changing the password, so
    // the old password still works and the recovery code remains usable.
    harness.login();
    assert_eq!(
        error_code(harness.admin(
            "auth.login",
            json!({ "username": "parent", "password": "new-parent-password-456" }),
            None,
            PARENT_UID
        )),
        "invalid_credentials"
    );

    *harness.system.faillock_reset_fails.lock().unwrap() = false;
    harness
        .setup(
            "setup.recovery",
            json!({ "code": recovery_code, "newPassword": "new-parent-password-456" }),
        )
        .unwrap();
}

#[test]
fn child_surface_requires_a_child_uid_and_reports_home_tiles() {
    let harness = Harness::new("child-surface");
    onboard(&harness);
    let token = harness.login();

    let parent_try = handlers_child::handle(
        &harness.state,
        peer(PARENT_UID),
        "child.home",
        json!({}),
    );
    assert_eq!(error_code(parent_try), "forbidden");

    let home = harness.child("child.home", json!({})).unwrap();
    assert_eq!(home["child"]["username"], "ava");
    assert_eq!(home["websites"].as_array().unwrap().len(), 1);
    assert_eq!(home["websites"][0]["hostname"], "en.wikipedia.org");

    let bootstrap = harness.child("child.bootstrap", json!({})).unwrap();
    assert_eq!(bootstrap["proxyPort"], 18_443);
    assert_eq!(bootstrap["websites"].as_array().unwrap().len(), 1);

    let status = harness.child("child.status", json!({})).unwrap();
    assert_eq!(status["child"]["username"], "ava");
    assert_eq!(status["locked"], false);

    // App approval is enforced by the policy service, not only the launcher UI.
    assert_eq!(
        error_code(harness.child(
            "child.launchApp",
            json!({ "appId": "not-in-catalog", "display": ":0" })
        )),
        "not_found"
    );
    let launched = harness.child("child.launchApp", json!({
        "appId": "scratch",
        "display": ":0",
        "xauthority": "/home/ava/.Xauthority"
    }));
    // The catalog executable does not exist in this sandbox; refusing to launch
    // is the correct fail-closed result, and the request must not be recorded.
    assert!(launched.is_err());

    let apps = harness
        .admin(
            "admin.apps.list",
            json!({ "childId": harness.child_id() }),
            Some(&token),
            PARENT_UID,
        )
        .unwrap();
    assert_eq!(apps[0]["approved"], true);
}
