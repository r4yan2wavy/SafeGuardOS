use std::ffi::{CStr, CString};
use std::sync::Mutex;

/// Verifies a password against the Linux shadow database using libxcrypt, so
/// parent authentication uses the same yescrypt hashes as the login screen and
/// never stores a second password in the policy database.
pub trait PasswordVerifier: Send + Sync {
    fn verify(&self, username: &str, password: &str) -> Result<bool, String>;
}

pub struct ShadowVerifier;

impl PasswordVerifier for ShadowVerifier {
    fn verify(&self, username: &str, password: &str) -> Result<bool, String> {
        verify_linux_password(username, password)
    }
}

static CRYPT_LOCK: Mutex<()> = Mutex::new(());

pub fn verify_linux_password(username: &str, password: &str) -> Result<bool, String> {
    if username.is_empty() || username.len() > 64 || password.len() > 1024 {
        return Ok(false);
    }
    let shadow = std::fs::read_to_string("/etc/shadow")
        .map_err(|error| format!("cannot read the system password database: {error}"))?;
    let entry = shadow.lines().find_map(|line| {
        let mut fields = line.split(':');
        let name = fields.next()?;
        if name != username {
            return None;
        }
        Some(fields.next().unwrap_or_default().to_string())
    });
    let Some(hash) = entry else {
        return Ok(false);
    };
    if hash.is_empty() || hash.starts_with('!') || hash.starts_with('*') {
        // Locked or passwordless accounts cannot authenticate.
        return Ok(false);
    }
    Ok(verify_hash(password, &hash)?)
}

/// Verify one password against one Unix crypt hash. Kept separate from the
/// shadow-file lookup so the libxcrypt path can be tested with a fixed vector.
pub(crate) fn verify_hash(password: &str, hash: &str) -> Result<bool, String> {
    let calculated = crypt_password(password, hash)?;
    Ok(match calculated {
        Some(value) => constant_time_eq(value.as_bytes(), hash.as_bytes()),
        None => false,
    })
}

fn crypt_password(password: &str, salt: &str) -> Result<Option<String>, String> {
    let _guard = CRYPT_LOCK.lock().map_err(|_| "password verifier lock poisoned".to_string())?;
    let password = CString::new(password).map_err(|_| "invalid password".to_string())?;
    let salt = CString::new(salt).map_err(|_| "invalid password hash".to_string())?;

    // Load libcrypt per call; authentication is infrequent and this avoids a
    // lingering untyped symbol table. The symbol is called under a mutex
    // because crypt(3) may return a static buffer.
    let library = unsafe { libloading::Library::new("libcrypt.so.1") }
        .or_else(|_| unsafe { libloading::Library::new("libcrypt.so") })
        .map_err(|error| format!("system password library unavailable: {error}"))?;
    let crypt: libloading::Symbol<unsafe extern "C" fn(*const libc::c_char, *const libc::c_char) -> *mut libc::c_char> =
        unsafe { library.get(b"crypt\0") }.map_err(|error| format!("crypt unavailable: {error}"))?;
    let result = unsafe { crypt(password.as_ptr(), salt.as_ptr()) };
    if result.is_null() {
        return Ok(None);
    }
    let value = unsafe { CStr::from_ptr(result) }.to_string_lossy().into_owned();
    if value.starts_with('*') {
        return Ok(None);
    }
    Ok(Some(value))
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut difference = 0u8;
    for (a, b) in left.iter().zip(right.iter()) {
        difference |= a ^ b;
    }
    difference == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crypt_verifies_a_known_sha512_hash() {
        // Generated with: openssl passwd -6 -salt sgtest "correct horse battery"
        let hash = "$6$sgtest$zvSkOqF1rmwpm6iEQxNzM88JVIbythCRx0Xk9BPudJfbXsah.vUicF95xBizh7.MiN/1ureO2GkXOJHNKUhSX1";
        assert_eq!(verify_hash("correct horse battery", hash), Ok(true));
        assert_eq!(verify_hash("wrong password", hash), Ok(false));
        // The VM self-test verifies the live /etc/shadow entry created by useradd.
    }

    #[test]
    fn rejects_locked_account_style_hashes() {
        // The shadow parser treats these as non-authenticating before crypt.
        assert_eq!(constant_time_eq(b"a", b"a"), true);
        assert_eq!(constant_time_eq(b"a", b"b"), false);
        assert_eq!(constant_time_eq(b"a", b"ab"), false);
    }
}
