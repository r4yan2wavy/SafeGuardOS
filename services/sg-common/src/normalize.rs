use std::net::IpAddr;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use url::Url;

/// A hostname that passed strict normalisation and is safe to store and match.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NormalizedHost {
    /// ASCII / punycode form, lowercased, no trailing dot. This is the value
    /// used for all policy matching.
    pub ascii: String,
    /// Human-readable Unicode form for display only. Never match on this.
    pub unicode: String,
}

impl std::fmt::Display for NormalizedHost {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.unicode)
    }
}

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum HostError {
    #[error("enter a website address")]
    Empty,
    #[error("that address is too long")]
    TooLong,
    #[error("spaces and control characters are not allowed")]
    InvalidCharacters,
    #[error("that doesn't look like a website address")]
    InvalidUrl,
    #[error("only http and https addresses are supported")]
    UnsupportedScheme,
    #[error("addresses containing sign-in details are not allowed")]
    Credentials,
    #[error("that address has no website name")]
    MissingHost,
    #[error("direct IP addresses cannot be approved")]
    IpAddress,
    #[error("that is a public suffix, not a website")]
    PublicSuffix,
    #[error("that hostname is not valid")]
    InvalidHost,
    #[error("explicit ports are not allowed")]
    UnsupportedPort,
    #[error("wildcards are not allowed; enable subdomains instead")]
    Wildcard,
}

/// Normalise a parent-supplied website entry.
///
/// Accepts a bare hostname or a pasted http(s) URL. Rejects credentials,
/// explicit non-default ports, IP literals, wildcards, malformed labels and
/// public suffixes. Never performs substring or naive suffix decisions.
pub fn normalize_hostname(input: &str) -> Result<NormalizedHost, HostError> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(HostError::Empty);
    }
    if trimmed.len() > 2048 {
        return Err(HostError::TooLong);
    }
    if trimmed.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(HostError::InvalidCharacters);
    }
    if trimmed.contains('*') {
        return Err(HostError::Wildcard);
    }

    let with_scheme = if trimmed.contains("://") {
        trimmed.to_string()
    } else if trimmed.starts_with("//") {
        format!("https:{trimmed}")
    } else {
        format!("https://{trimmed}")
    };

    let url = Url::parse(&with_scheme).map_err(|_| HostError::InvalidUrl)?;
    match url.scheme() {
        "http" | "https" => {}
        _ => return Err(HostError::UnsupportedScheme),
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(HostError::Credentials);
    }
    if url.port().is_some() {
        // url normalises :80/:443 away, so any remaining explicit port is
        // non-default and must not be part of an allow rule.
        return Err(HostError::UnsupportedPort);
    }

    let host = url.host_str().ok_or(HostError::MissingHost)?;
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() {
        return Err(HostError::MissingHost);
    }
    if host.parse::<IpAddr>().is_ok() {
        return Err(HostError::IpAddress);
    }
    if host.starts_with('[') || host.starts_with("0x") {
        return Err(HostError::IpAddress);
    }

    let ascii = idna::domain_to_ascii(&host).map_err(|_| HostError::InvalidHost)?.to_ascii_lowercase();
    if ascii.is_empty() {
        return Err(HostError::MissingHost);
    }
    if ascii.len() > 253 {
        return Err(HostError::TooLong);
    }
    if ascii.parse::<IpAddr>().is_ok() {
        return Err(HostError::IpAddress);
    }

    let labels: Vec<&str> = ascii.split('.').collect();
    if labels.len() < 2 {
        return Err(HostError::InvalidHost);
    }
    for label in &labels {
        if label.is_empty() || label.len() > 63 {
            return Err(HostError::InvalidHost);
        }
        if label.starts_with('-') || label.ends_with('-') {
            return Err(HostError::InvalidHost);
        }
        if !label.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-') {
            return Err(HostError::InvalidHost);
        }
    }

    // Reject entries that are themselves a public suffix (for example
    // "co.uk" or "com"). A rule must be a concrete registrable domain or a
    // deeper hostname; otherwise it would approve unrelated sites.
    if let Some(suffix) = psl::suffix_str(&ascii) {
        if suffix.len() == ascii.len() {
            return Err(HostError::PublicSuffix);
        }
    }

    let unicode = idna::domain_to_unicode(&ascii).0;
    Ok(NormalizedHost { ascii, unicode })
}

/// Convert a stored ASCII hostname to its display form. Stored values are
/// already validated, so this is display-only and cannot fail the caller.
pub fn display_host(ascii: &str) -> String {
    idna::domain_to_unicode(ascii).0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(input: &str) -> NormalizedHost {
        normalize_hostname(input).unwrap_or_else(|error| panic!("{input}: {error}"))
    }

    fn err(input: &str) -> HostError {
        normalize_hostname(input).unwrap_err()
    }

    #[test]
    fn accepts_plain_host_and_lowercases() {
        let host = ok("Wikipedia.ORG");
        assert_eq!(host.ascii, "wikipedia.org");
        assert_eq!(host.unicode, "wikipedia.org");
    }

    #[test]
    fn accepts_pasted_url_and_strips_path() {
        let host = ok("https://en.wikipedia.org/wiki/Computer?x=1#top");
        assert_eq!(host.ascii, "en.wikipedia.org");
    }

    #[test]
    fn accepts_trailing_dot_and_http_scheme() {
        assert_eq!(ok("http://example.com.").ascii, "example.com");
    }

    #[test]
    fn converts_international_domains_to_punycode() {
        let host = ok("münchen.de");
        assert_eq!(host.ascii, "xn--mnchen-3ya.de");
        assert_eq!(host.unicode, "münchen.de");
    }

    #[test]
    fn rejects_ipv4_literals() {
        assert_eq!(err("127.0.0.1"), HostError::IpAddress);
        assert_eq!(err("https://192.168.1.5/admin"), HostError::IpAddress);
    }

    #[test]
    fn rejects_ipv6_literals() {
        assert_eq!(err("[::1]"), HostError::IpAddress);
        assert_eq!(err("https://[2001:db8::1]/"), HostError::IpAddress);
    }

    #[test]
    fn rejects_public_suffixes() {
        assert_eq!(err("co.uk"), HostError::PublicSuffix);
        assert_eq!(err("com"), HostError::InvalidHost);
    }

    #[test]
    fn accepts_registrable_domain_and_deep_host() {
        assert_eq!(ok("https://www.bbc.co.uk/news").ascii, "www.bbc.co.uk");
        assert_eq!(ok("bbc.co.uk").ascii, "bbc.co.uk");
    }

    #[test]
    fn rejects_single_label_hosts() {
        assert_eq!(err("localhost"), HostError::InvalidHost);
    }

    #[test]
    fn rejects_credentials() {
        assert_eq!(err("https://user:pass@example.com"), HostError::Credentials);
    }

    #[test]
    fn rejects_non_web_schemes() {
        assert_eq!(err("file:///etc/passwd"), HostError::UnsupportedScheme);
        assert_eq!(err("ssh://example.com"), HostError::UnsupportedScheme);
    }

    #[test]
    fn rejects_ports_and_wildcards() {
        assert_eq!(err("https://example.com:8443"), HostError::UnsupportedPort);
        assert_eq!(err("*.example.com"), HostError::Wildcard);
    }

    #[test]
    fn rejects_spaces_and_empty() {
        assert_eq!(err(""), HostError::Empty);
        assert_eq!(err("example .com"), HostError::InvalidCharacters);
    }

    #[test]
    fn rejects_hyphen_edges_and_double_dots() {
        assert!(matches!(err("-example.com"), HostError::InvalidUrl | HostError::InvalidHost));
        assert_eq!(err("example-.com"), HostError::InvalidHost);
        assert!(matches!(err("example..com"), HostError::InvalidUrl | HostError::InvalidHost));
    }

    #[test]
    fn rejects_javascript_and_relative_inputs() {
        assert!(matches!(err("javascript:alert(1)"), HostError::InvalidUrl | HostError::Credentials));
    }

    #[test]
    fn similar_looking_domains_are_distinct() {
        assert_ne!(ok("wikipedia.org").ascii, ok("notwikipedia.org").ascii);
    }
}
