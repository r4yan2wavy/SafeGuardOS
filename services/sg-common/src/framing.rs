use std::io;

use serde::Serialize;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::protocol::{MAX_REQUEST_BYTES, MAX_RESPONSE_BYTES};

/// Read one newline-terminated request line with a hard size limit.
///
/// Returns `Ok(None)` for a clean EOF before any bytes. A line that exceeds the
/// limit is an error and the caller must close the connection.
pub async fn read_line_limited<R: AsyncBufRead + Unpin>(
    reader: &mut R,
    max: usize,
) -> io::Result<Option<String>> {
    let mut buffer: Vec<u8> = Vec::new();
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            if buffer.is_empty() {
                return Ok(None);
            }
            return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "connection closed mid-request"));
        }
        if let Some(position) = available.iter().position(|byte| *byte == b'\n') {
            if buffer.len() + position > max {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "request too large"));
            }
            buffer.extend_from_slice(&available[..position]);
            reader.consume(position + 1);
            if buffer.ends_with(b"\r") {
                buffer.pop();
            }
            return String::from_utf8(buffer)
                .map(Some)
                .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "request is not UTF-8"));
        }
        if buffer.len() + available.len() > max {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "request too large"));
        }
        buffer.extend_from_slice(available);
        let consumed = available.len();
        reader.consume(consumed);
        // `available` must not be used after consume; the copy above is enough.
    }
}

pub async fn read_request_line<R: AsyncBufRead + Unpin>(reader: &mut R) -> io::Result<Option<String>> {
    read_line_limited(reader, MAX_REQUEST_BYTES).await
}

/// Serialise a response and append a newline. Refuses to emit oversized data.
pub async fn write_json_line<W: AsyncWrite + Unpin>(
    writer: &mut W,
    value: &impl Serialize,
) -> io::Result<()> {
    let mut bytes = serde_json::to_vec(value)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error.to_string()))?;
    if bytes.len() > MAX_RESPONSE_BYTES {
        bytes = serde_json::to_vec(&serde_json::json!({
            "id": "",
            "ok": false,
            "error": { "code": "response_too_large", "message": "Response exceeded the safety limit" }
        }))
        .unwrap();
    }
    bytes.push(b'\n');
    writer.write_all(&bytes).await?;
    writer.flush().await
}

/// Drain and discard an incoming line (used to avoid protocol desync on errors).
pub async fn drain_line<R: AsyncBufRead + Unpin>(reader: &mut R) -> io::Result<()> {
    let mut sink = Vec::new();
    let mut limited = reader.take(MAX_REQUEST_BYTES as u64);
    limited.read_to_end(&mut sink).await?;
    Ok(())
}
