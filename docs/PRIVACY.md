# Privacy

SafeguardOS is parental-control software, not surveillance software. It records
the minimum needed to show a parent which destinations were allowed or blocked
and to enforce schedules. Everything stays on the computer.

## What is stored

| Data | Where | Why | Retention |
|---|---|---|---|
| Website decision events: normalized hostname, allowed/blocked, reason, child, source app, timestamp | `policy.db` (`events`) | transparency, access requests, reports | 90 days by default; pruned automatically |
| Access requests: hostname, child's optional note (≤200 chars), status, decision | `policy.db` (`access_requests`) | parent review and explicit approval | pending until decided; decided requests are pruned after 180 days |
| Approved website rules, labels/categories, creator, timestamps | `policy.db` | enforcement and audit | until removed by parent |
| Schedule, daily limit, temporary extensions, lock state | `policy.db` | enforcement | current policy; expired temporary exceptions are pruned |
| Daily usage seconds | `policy.db` | daily limit and reports | 90 days |
| Application launches through the launcher | `policy.db` (`events`) | usage reports and audit | 90 days |
| Security events: failed parent logins, policy changes, backups, recovery issue, lock changes | `policy.db` | parent security review | 365 days |
| Parent password | `/etc/shadow` (yescrypt) | authentication | managed by the OS |
| Recovery code | Argon2id hash in `policy.db` | offline recovery | until regenerated |
| Child preferences (theme, wallpaper, volume) | child's home directory | usability | until changed |
| Browser bookmarks and tabs | child's browser profile | usability | until cleared |

**Not stored, deliberately:** full URLs, query strings, page contents, search
terms, keystrokes, screenshots, clipboard contents, camera or microphone data,
passwords of any account, private messages, contact lists, location history,
installed-application file contents, or any network capture. No telemetry, no
analytics, no crash upload, no remote logging, no account.

The browser shows the child a blocked page that states a parent must approve
the destination. The child can see that controls and reports exist; there is no
hidden monitoring to disclose.

## Data flow

- All writes go through `sg-policyd` on the local machine.
- The parent dashboard reads aggregates over a Unix socket; no HTTP listener and
  no remote dashboard.
- The broker sends only `{child UID, hostname}` to the policy service for a
  decision. It does not log URLs or request bodies.
- Nothing is sent to SafeguardOS developers or third parties. Internet access is
  used only for approved browsing and, if the parent installs them, Debian
  security updates.

## Parent access and export

The parent can view destination events, reports and security events in Parent
Mode and can export a **policy backup** (rules, schedules, approvals, locks and
settings) as a JSON file with a checksum. Activity events are not included in the
policy backup by default; a separate, explicit activity export can be added in a
future release. Exports are written to a location the parent chooses and are the
parent's responsibility afterwards.

## Retention and deletion

- Destination/application events and daily usage are pruned after 90 days;
  decided access requests after 180 days; security events after 365 days. The
  maintenance pass runs periodically and at startup. Retention windows are
  fixed in 0.1, not a parent-editable setting.
- Removing a website rule deletes the rule; historical events remain until their
  retention expires unless the parent clears activity.
- The parent can clear activity in the database (`DELETE FROM events`) via a
  future dashboard control; 0.1 documents the SQL and does not yet expose a
  one-click “erase all activity” button.
- Uninstalling/deleting the system deletes the local database with the disk.

## Children's privacy

The child's browsing history is visible to the parent at hostname granularity by
design, which the child is told. SafeguardOS does not collect what the child
types, reads or says, and does not capture screen or camera. Reports are
proportionate: counts and durations, not narrative surveillance.

## Security of private data

- Policy database: root-owned, mode 0600, WAL; only the root policy service
  reads it. The child has no read path.
- Parent dashboard token: memory only, never in renderer, localStorage or logs.
- Logs: systemd journal, technical only (no page content, no passwords); the
  parent is the administrator.
- Backups: checksum-validated; they never include credentials or activity by
  default. Treat backups as sensitive because they contain family policy data.

## Questions

Privacy decisions and their rationale are recorded in
[decisions/0006-local-first-no-cloud.md](decisions/0006-local-first-no-cloud.md).
