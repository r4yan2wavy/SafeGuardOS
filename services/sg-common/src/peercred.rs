use std::io;
use std::os::fd::AsRawFd;

use serde::Serialize;

/// Kernel-attested identity of the process on the other end of a Unix socket.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct PeerCred {
    pub uid: u32,
    pub gid: u32,
    pub pid: i32,
}

/// Read SO_PEERCRED. Must be called before the stream is wrapped or moved.
pub fn peer_cred<T: AsRawFd>(stream: &T) -> io::Result<PeerCred> {
    let mut cred: libc::ucred = unsafe { std::mem::zeroed() };
    let mut length = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    let result = unsafe {
        libc::getsockopt(
            stream.as_raw_fd(),
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut cred as *mut libc::ucred).cast::<libc::c_void>(),
            &mut length,
        )
    };
    if result != 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(PeerCred { uid: cred.uid, gid: cred.gid, pid: cred.pid })
}
