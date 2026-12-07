# ADR 0005 — SQLite owned by the policy service

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

SafeguardOS needs durable storage for website rules, app approvals, schedules,
usage, access requests, locks, settings and audit events. It must work offline,
be easy to back up, survive restarts, and be protected from the child. Multiple
UI processes must not write it directly. The expected data volume is tiny (a
family computer, thousands of events per month), and concurrent writers are few.

## Decision

Use **SQLite** (WAL mode, foreign keys, busy timeout, integrity check at startup)
inside `sg-policyd`, the root-owned Rust service. All reads and writes go through
IPC; the database is mode 0600 root and never opened by UI code. Schema changes
are versioned migrations; unknown or newer versions refuse to start. Backups are
logical JSON exports with a schema version and SHA-256 checksum, validated on
restore. Credentials are not stored in the database.

## Alternatives considered

- **PostgreSQL/MariaDB:** an extra daemon, more memory, more attack surface and
  operational burden with no benefit at this scale.
- **JSON/TOML files edited by clients:** race conditions, no transactions, hard to
  audit, easy to corrupt; rejected.
- **A key-value store (LMDB, sled):** viable, but SQLite gives schema, queries,
  reporting and mature tooling in one file.
- **Embedded DB owned by the dashboard:** violates the trust model; the parent UI
  would become the security boundary.
- **Cloud database:** violates local-first requirements.

## Consequences

- One dependency (`rusqlite` with bundled SQLite) and one writer process.
- Policy changes are transactional and immediately visible; decisions read the
  current database (small indexed queries).
- The database is a single backup unit; corruption is handled by integrity checks
  and validated restore, otherwise the service refuses to grant access.
- Reports are SQL aggregates; there is no analytics service.
- Concurrent admin writes are serialized; the UI may need to retry on `busy`.
- A future multi-device sync feature would require a new ADR; local-only is the
  default.
