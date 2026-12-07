use sg_common::normalize::{normalize_hostname, NormalizedHost};

#[derive(Debug, PartialEq, Eq)]
pub enum ConnectError {
    BadRequest(&'static str),
    Forbidden(&'static str),
}

/// Parse a proxy request line. Only `CONNECT host:443 HTTP/1.x` is accepted;
/// everything else (plain HTTP, websockets, other ports, IP literals and
/// malformed requests) is rejected before any policy lookup or DNS query.
pub fn parse_connect_request(line: &str) -> Result<NormalizedHost, ConnectError> {
    let fields: Vec<&str> = line.split_whitespace().collect();
    if fields.len() != 3 || (fields[2] != "HTTP/1.1" && fields[2] != "HTTP/1.0") {
        return Err(ConnectError::BadRequest("Malformed proxy request."));
    }
    if fields[0] != "CONNECT" {
        return Err(ConnectError::Forbidden(
            "SafeguardOS only allows secure HTTPS destinations through the managed network path.",
        ));
    }
    let Some((host, port)) = fields[1].rsplit_once(':') else {
        return Err(ConnectError::BadRequest("CONNECT target is missing a port."));
    };
    if port != "443" {
        return Err(ConnectError::Forbidden("Only HTTPS port 443 is allowed."));
    }
    if host.is_empty()
        || host.contains("://")
        || host.contains(['/', '?', '#', '@', ' '])
    {
        return Err(ConnectError::Forbidden("That destination is not a valid website."));
    }
    normalize_hostname(host).map_err(|_| ConnectError::Forbidden("That destination is not a valid website."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_a_valid_connect_target() {
        let host = parse_connect_request("CONNECT en.wikipedia.org:443 HTTP/1.1").unwrap();
        assert_eq!(host.ascii, "en.wikipedia.org");
        assert!(parse_connect_request("CONNECT example.com:443 HTTP/1.0").is_ok());
    }

    #[test]
    fn rejects_plain_http_and_other_methods() {
        assert_eq!(
            parse_connect_request("GET https://example.com/ HTTP/1.1"),
            Err(ConnectError::Forbidden(
                "SafeguardOS only allows secure HTTPS destinations through the managed network path."
            ))
        );
        assert!(matches!(
            parse_connect_request("POST example.com:443 HTTP/1.1"),
            Err(ConnectError::Forbidden(_))
        ));
    }

    #[test]
    fn rejects_non_443_ports_and_ip_literals() {
        assert_eq!(
            parse_connect_request("CONNECT example.com:8443 HTTP/1.1"),
            Err(ConnectError::Forbidden("Only HTTPS port 443 is allowed."))
        );
        for target in [
            "CONNECT 127.0.0.1:443 HTTP/1.1",
            "CONNECT [::1]:443 HTTP/1.1",
            "CONNECT 169.254.169.254:443 HTTP/1.1",
        ] {
            assert!(matches!(parse_connect_request(target), Err(ConnectError::Forbidden(_))));
        }
    }

    #[test]
    fn rejects_malformed_requests() {
        for target in [
            "CONNECT example.com HTTP/1.1",
            "CONNECT example.com:443",
            "",
        ] {
            assert!(matches!(parse_connect_request(target), Err(ConnectError::BadRequest(_))));
        }
        assert!(matches!(
            parse_connect_request("CONNECT: example.com:443 HTTP/1.1"),
            Err(ConnectError::Forbidden(_))
        ));
    }

    #[test]
    fn rejects_unsupported_schemes_and_credentials() {
        for target in [
            "CONNECT https://example.com:443 HTTP/1.1",
            "CONNECT user:pass@example.com:443 HTTP/1.1",
            "CONNECT example.com/path:443 HTTP/1.1",
        ] {
            assert!(matches!(parse_connect_request(target), Err(ConnectError::Forbidden(_))));
        }
    }
}
