use sg_common::normalize::normalize_hostname;
use tokio::io::{AsyncRead, AsyncReadExt};

pub const MAX_RECORD: usize = 18_432;
pub const MAX_HELLO_BYTES: usize = 65_536;

/// The destination is the approved CONNECT host. When the client sends SNI it
/// must match that host exactly; an invalid SNI is never forwarded.
pub fn server_name_matches(connect_host: &str, server_name: Option<&str>) -> bool {
    let Some(server_name) = server_name else {
        return true;
    };
    match normalize_hostname(server_name) {
        Ok(host) => host.ascii == connect_host,
        Err(_) => false,
    }
}

pub struct ClientHello {
    /// Exact TLS records read from the client, to be forwarded upstream.
    pub raw: Vec<u8>,
    /// SNI hostname, if the ClientHello carried one.
    pub server_name: Option<String>,
}

/// Read the first TLS ClientHello from an accepted CONNECT tunnel. The bytes are
/// returned untouched so they can be spliced to the upstream server.
pub async fn read_client_hello<S: AsyncRead + Unpin>(stream: &mut S) -> Result<ClientHello, String> {
    let mut records: Vec<u8> = Vec::new();
    let mut handshake: Vec<u8> = Vec::new();
    for _ in 0..4 {
        let mut header = [0u8; 5];
        stream.read_exact(&mut header).await.map_err(|error| format!("TLS handshake read failed: {error}"))?;
        if header[0] != 22 {
            return Err("the client did not start with a TLS handshake".into());
        }
        let length = u16::from_be_bytes([header[3], header[4]]) as usize;
        if length == 0 || length > MAX_RECORD {
            return Err("invalid TLS record length".into());
        }
        let mut body = vec![0u8; length];
        stream.read_exact(&mut body).await.map_err(|error| format!("TLS record read failed: {error}"))?;
        records.extend_from_slice(&header);
        records.extend_from_slice(&body);
        if records.len() > MAX_HELLO_BYTES {
            return Err("TLS ClientHello is too large".into());
        }
        handshake.extend_from_slice(&body);
        if handshake.len() < 4 {
            continue;
        }
        if handshake[0] != 1 {
            return Err("the first handshake message is not ClientHello".into());
        }
        let hello_length = ((handshake[1] as usize) << 16) | ((handshake[2] as usize) << 8) | handshake[3] as usize;
        if hello_length > MAX_HELLO_BYTES {
            return Err("TLS ClientHello is too large".into());
        }
        if handshake.len() < 4 + hello_length {
            continue;
        }
        let server_name = parse_client_hello(&handshake[4..4 + hello_length])?;
        return Ok(ClientHello { raw: records, server_name });
    }
    Err("TLS ClientHello was incomplete".into())
}

/// Parse a ClientHello body (without the 4-byte handshake header) and extract
/// the server_name extension. Bounds-checked; any malformed input is an error.
pub fn parse_client_hello(body: &[u8]) -> Result<Option<String>, String> {
    let mut position = 0usize;
    take(body, &mut position, 2)?; // legacy_version
    take(body, &mut position, 32)?; // random
    let session_id_len = take(body, &mut position, 1)?[0] as usize;
    if session_id_len > 32 {
        return Err("invalid session id length".into());
    }
    take(body, &mut position, session_id_len)?;
    let cipher_len = u16::from_be_bytes(
        take(body, &mut position, 2)?
            .try_into()
            .map_err(|_| "truncated cipher suites")?,
    ) as usize;
    if cipher_len < 2 || cipher_len % 2 != 0 {
        return Err("invalid cipher suite length".into());
    }
    take(body, &mut position, cipher_len)?;
    let compression_len = take(body, &mut position, 1)?[0] as usize;
    if compression_len == 0 {
        return Err("invalid compression methods".into());
    }
    take(body, &mut position, compression_len)?;
    if position == body.len() {
        return Ok(None);
    }
    let extensions_len = u16::from_be_bytes(
        take(body, &mut position, 2)?
            .try_into()
            .map_err(|_| "truncated extensions")?,
    ) as usize;
    if position + extensions_len > body.len() {
        return Err("extensions exceed the ClientHello".into());
    }
    let extension_end = position + extensions_len;
    while position + 4 <= extension_end {
        let extension_type = u16::from_be_bytes(
            take(body, &mut position, 2)?
                .try_into()
                .map_err(|_| "truncated extension type")?,
        );
        let extension_len = u16::from_be_bytes(
            take(body, &mut position, 2)?
                .try_into()
                .map_err(|_| "truncated extension length")?,
        ) as usize;
        if position + extension_len > extension_end {
            return Err("extension exceeds the ClientHello".into());
        }
        if extension_type == 0 {
            let data = &body[position..position + extension_len];
            let name = parse_server_name(data)?;
            return Ok(name);
        }
        position += extension_len;
    }
    Ok(None)
}

fn parse_server_name(data: &[u8]) -> Result<Option<String>, String> {
    let mut position = 0usize;
    let list_len = u16::from_be_bytes(
        take(data, &mut position, 2)?
            .try_into()
            .map_err(|_| "truncated server name list")?,
    ) as usize;
    if position + list_len > data.len() {
        return Err("server name list exceeds extension".into());
    }
    let end = position + list_len;
    while position + 3 <= end {
        let name_type = take(data, &mut position, 1)?[0];
        let name_len = u16::from_be_bytes(
            take(data, &mut position, 2)?
                .try_into()
                .map_err(|_| "truncated server name")?,
        ) as usize;
        if position + name_len > end {
            return Err("server name exceeds list".into());
        }
        if name_type == 0 {
            let bytes = &data[position..position + name_len];
            let name = std::str::from_utf8(bytes).map_err(|_| "server name is not UTF-8")?;
            return Ok(Some(name.trim_end_matches('.').to_ascii_lowercase()));
        }
        position += name_len;
    }
    Ok(None)
}

fn take<'a>(data: &'a [u8], position: &mut usize, length: usize) -> Result<&'a [u8], String> {
    if *position + length > data.len() {
        return Err("truncated ClientHello".into());
    }
    let slice = &data[*position..*position + length];
    *position += length;
    Ok(slice)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_client_hello(server_name: Option<&str>) -> Vec<u8> {
        let mut extensions = Vec::new();
        if let Some(name) = server_name {
            let name_bytes = name.as_bytes();
            let mut entry = vec![0u8]; // host_name
            entry.extend_from_slice(&(name_bytes.len() as u16).to_be_bytes());
            entry.extend_from_slice(name_bytes);
            let mut list = Vec::new();
            list.extend_from_slice(&(entry.len() as u16).to_be_bytes());
            list.extend_from_slice(&entry);
            extensions.extend_from_slice(&0u16.to_be_bytes());
            extensions.extend_from_slice(&(list.len() as u16).to_be_bytes());
            extensions.extend_from_slice(&list);
        }
        let mut body = Vec::new();
        body.extend_from_slice(&[0x03, 0x03]);
        body.extend_from_slice(&[7u8; 32]);
        body.push(0);
        body.extend_from_slice(&2u16.to_be_bytes());
        body.extend_from_slice(&[0x13, 0x01]);
        body.push(1);
        body.push(0);
        body.extend_from_slice(&(extensions.len() as u16).to_be_bytes());
        body.extend_from_slice(&extensions);

        let mut handshake = Vec::new();
        handshake.push(1);
        handshake.extend_from_slice(&(body.len() as u32).to_be_bytes()[1..]);
        handshake.extend_from_slice(&body);

        let mut record = Vec::new();
        record.push(22);
        record.extend_from_slice(&[0x03, 0x01]);
        record.extend_from_slice(&(handshake.len() as u16).to_be_bytes());
        record.extend_from_slice(&handshake);
        record
    }

    #[test]
    fn extracts_sni_from_a_client_hello() {
        let record = build_client_hello(Some("en.wikipedia.org"));
        let body = &record[9..];
        assert_eq!(parse_client_hello(body).unwrap(), Some("en.wikipedia.org".into()));
    }

    #[test]
    fn returns_none_without_server_name_extension() {
        let record = build_client_hello(None);
        assert_eq!(parse_client_hello(&record[9..]).unwrap(), None);
    }

    #[test]
    fn rejects_truncated_or_malformed_hellos() {
        let record = build_client_hello(Some("example.com"));
        assert!(parse_client_hello(&record[9..record.len() - 3]).is_err());
        assert!(parse_client_hello(&[0u8; 8]).is_err());
    }

    #[test]
    fn sni_must_match_the_connect_host_when_present() {
        assert!(server_name_matches("en.wikipedia.org", Some("en.wikipedia.org")));
        assert!(server_name_matches("en.wikipedia.org", Some("EN.WIKIPEDIA.ORG.")));
        assert!(server_name_matches("en.wikipedia.org", None));
        assert!(!server_name_matches("en.wikipedia.org", Some("wikipedia.org")));
        assert!(!server_name_matches("en.wikipedia.org", Some("evil.example")));
        assert!(!server_name_matches("en.wikipedia.org", Some("not a host")));
    }

    #[tokio::test]
    async fn reads_a_full_tls_record_and_preserves_bytes() {
        let record = build_client_hello(Some("scratch.mit.edu"));
        let mut cursor = std::io::Cursor::new(record.clone());
        let hello = read_client_hello(&mut cursor).await.unwrap();
        assert_eq!(hello.server_name.as_deref(), Some("scratch.mit.edu"));
        assert_eq!(hello.raw, record);
    }
}
