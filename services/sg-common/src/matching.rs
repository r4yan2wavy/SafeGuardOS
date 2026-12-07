/// Exact or explicitly-enabled dot-boundary subdomain matching.
///
/// Both inputs are expected to be normalised ASCII hostnames. This function
/// deliberately does not normalise: policy rows are validated on write and
/// destinations are validated before matching, so a failure to normalise must
/// never accidentally match.
pub fn rule_matches(host: &str, rule_host: &str, include_subdomains: bool) -> bool {
    if host.is_empty() || rule_host.is_empty() || host.len() > 253 || rule_host.len() > 253 {
        return false;
    }
    if host == rule_host {
        return true;
    }
    if !include_subdomains {
        return false;
    }
    if host.len() <= rule_host.len() + 1 {
        return false;
    }
    let bytes = host.as_bytes();
    let suffix = rule_host.as_bytes();
    if !bytes.ends_with(suffix) {
        return false;
    }
    bytes[bytes.len() - suffix.len() - 1] == b'.'
}

#[cfg(test)]
mod tests {
    use super::rule_matches;

    #[test]
    fn exact_match_only_by_default() {
        assert!(rule_matches("wikipedia.org", "wikipedia.org", false));
        assert!(!rule_matches("en.wikipedia.org", "wikipedia.org", false));
        assert!(!rule_matches("notwikipedia.org", "wikipedia.org", false));
        assert!(!rule_matches("wikipedia.org.evil.com", "wikipedia.org", false));
        assert!(!rule_matches("wikipedia.or", "wikipedia.org", false));
    }

    #[test]
    fn subdomains_require_the_flag_and_a_dot_boundary() {
        assert!(rule_matches("en.wikipedia.org", "wikipedia.org", true));
        assert!(rule_matches("a.b.wikipedia.org", "wikipedia.org", true));
        assert!(!rule_matches("notwikipedia.org", "wikipedia.org", true));
        assert!(!rule_matches("wikipedia.org.evil.com", "wikipedia.org", true));
        assert!(!rule_matches("wikipedia.org", "wikipedia.org.evil.com", true));
    }

    #[test]
    fn case_is_not_matched_implicitly() {
        assert!(!rule_matches("WIKIPEDIA.ORG", "wikipedia.org", true));
    }

    #[test]
    fn empty_inputs_never_match() {
        assert!(!rule_matches("", "", true));
        assert!(!rule_matches("wikipedia.org", "", true));
    }
}
