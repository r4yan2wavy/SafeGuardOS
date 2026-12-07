import React, { useEffect, useMemo, useState } from "react";
import type { SiteValidation, WebsiteRule } from "@shared/types";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Icon,
  Modal,
  PageHeader,
  Select,
  TextInput,
  Toggle,
} from "@shared/ui";
import { formatDate } from "@shared/format";
import { api, friendlyError } from "../api";
import { useApi, useDebouncedValue } from "../hooks";
import type { PageId } from "../navigation";
import { HostCell } from "../components/HostCell";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ErrorPanel, LoadingPanel, NoChildProfile } from "../components/PageState";
import { useToast } from "../components/Toast";

const CATEGORIES = ["", "Learning", "Reference", "News", "Creativity", "Entertainment", "Other"];

function WebsiteDialog({
  open,
  childId,
  existing,
  presetHostname,
  onClose,
  onSaved,
}: {
  open: boolean;
  childId: number;
  existing: WebsiteRule | null;
  presetHostname?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { showToast } = useToast();
  const [input, setInput] = useState("");
  const [includeSubdomains, setIncludeSubdomains] = useState(false);
  const [label, setLabel] = useState("");
  const [category, setCategory] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [validation, setValidation] = useState<SiteValidation | null>(null);
  const [validating, setValidating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const debounced = useDebouncedValue(input, 350);

  useEffect(() => {
    if (!open) return;
    setInput(existing ? existing.displayHost : presetHostname ?? "");
    setIncludeSubdomains(existing?.includeSubdomains ?? false);
    setLabel(existing?.label ?? "");
    setCategory(existing?.category ?? "");
    setEnabled(existing?.enabled ?? true);
    setValidation(null);
    setFormError(null);
  }, [open, existing, presetHostname]);

  useEffect(() => {
    if (!open) return;
    const value = debounced.trim();
    if (!value) {
      setValidation(null);
      setValidating(false);
      return;
    }
    let active = true;
    setValidating(true);
    setValidation(null);
    setFormError(null);
    const handle = setTimeout(() => {
      api
        .request("admin.sites.validate", { input: value })
        .then((result) => {
          if (active) setValidation(result);
        })
        .catch((error: unknown) => {
          if (active) setFormError(friendlyError(error));
        })
        .finally(() => {
          if (active) setValidating(false);
        });
    }, 80);
    return () => {
      active = false;
      clearTimeout(handle);
    };
  }, [debounced, open]);

  const canSave = input.trim().length > 0 && validation?.valid === true && !validating && !saving;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setFormError(null);
    try {
      if (existing) {
        await api.request("admin.sites.update", {
          id: existing.id,
          hostname: input.trim(),
          includeSubdomains,
          label: label.trim() || null,
          category: category || null,
          enabled,
        });
        showToast(`${existing.displayHost} updated.`, "success");
      } else {
        await api.request("admin.sites.add", {
          childId,
          hostname: input.trim(),
          includeSubdomains,
          label: label.trim() || null,
          category: category || null,
          enabled,
        });
        showToast(`${validation?.displayHost ?? input.trim()} approved.`, "success");
      }
      onSaved();
      onClose();
    } catch (error) {
      setFormError(friendlyError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title={existing ? "Edit website approval" : "Approve a website"}
      description={
        existing
          ? "Changes apply immediately. Removing or narrowing an approval blocks the next visit."
          : "Only this destination becomes available. Links from this site to other websites are still checked separately."
      }
      onClose={onClose}
      dismissible={!saving}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="pd-site-form"
            variant="primary"
            loading={saving}
            disabled={!canSave}
          >
            {existing ? "Save changes" : "Approve website"}
          </Button>
        </>
      }
    >
      <form id="pd-site-form" className="pd-form" onSubmit={(event) => void save(event)}>
        {/* Associated submit target for keyboard users; the visible action lives in the dialog footer. */}
        <button type="submit" className="sg-sr-only" tabIndex={-1} disabled={!canSave}>
          Save website approval
        </button>
        {formError && <Alert tone="danger">{formError}</Alert>}
        <Field
          label="Website address"
          htmlFor="pd-site-host"
          hint="Enter a hostname or paste a full address. HTTPS is assumed; paths and query strings are not stored."
        >
          <TextInput
            id="pd-site-host"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setValidation(null);
              setFormError(null);
            }}
            placeholder="wikipedia.org"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            invalid={validation !== null && !validation.valid}
          />
        </Field>

        <div className="pd-validate-panel" aria-live="polite">
          {validating && (
            <span className="pd-validate__row sg-muted sg-small">
              <span className="sg-spinner" aria-hidden="true" /> Checking and normalising…
            </span>
          )}
          {!validating && validation && (
            <>
              <span className={`pd-validate__row ${validation.valid ? "is-valid" : "is-invalid"}`}>
                <Icon name={validation.valid ? "check" : "x"} size={16} />
                {validation.valid ? "Ready to approve" : "This address cannot be approved"}
              </span>
              {validation.hostname && (
                <div className="pd-validate__detail">
                  Stored hostname <code className="sg-code">{validation.hostname}</code>
                  {validation.displayHost && validation.displayHost !== validation.hostname && (
                    <span className="sg-muted"> · displayed as {validation.displayHost}</span>
                  )}
                </div>
              )}
              {validation.errors.map((message) => (
                <div className="pd-validate__error" key={message}>{message}</div>
              ))}
              {validation.warnings.map((message) => (
                <div className="pd-validate__warning" key={message}>{message}</div>
              ))}
            </>
          )}
        </div>

        <Toggle
          checked={includeSubdomains}
          onChange={setIncludeSubdomains}
          label="Also allow every subdomain"
          description={
            includeSubdomains
              ? "Every subdomain is approved, including future ones. Use this only when the whole site family is trusted."
              : "Only this exact hostname is approved. For example, news.example.org would stay blocked."
          }
        />

        <div className="pd-form-row">
          <Field label="Label (optional)" htmlFor="pd-site-label" hint="Shown on the child's homepage.">
            <TextInput
              id="pd-site-label"
              value={label}
              maxLength={60}
              placeholder="e.g. Encyclopaedia"
              onChange={(event) => setLabel(event.target.value)}
            />
          </Field>
          <Field label="Category (optional)" htmlFor="pd-site-category">
            <Select id="pd-site-category" value={category} onChange={(event) => setCategory(event.target.value)}>
              {category && !CATEGORIES.includes(category) && (
                <option value={category}>{category}</option>
              )}
              {CATEGORIES.map((option) => (
                <option key={option || "none"} value={option}>
                  {option || "No category"}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {existing && (
          <Toggle
            checked={enabled}
            onChange={setEnabled}
            label="Approval is active"
            description="Turn off to block the site without deleting its history."
          />
        )}

        {!validating && input.trim() && validation?.valid === false && (
          <p className="sg-small sg-muted">Fix the address above to enable approval.</p>
        )}
      </form>
    </Modal>
  );
}

export function WebsitesPage({
  childId,
  onNavigate,
  refreshKey,
  onDataChanged,
}: {
  childId: number | null;
  onNavigate: (page: PageId) => void;
  refreshKey: number;
  onDataChanged: () => void;
}) {
  const { showToast } = useToast();
  const [search, setSearch] = useState("");
  const [editorState, setEditorState] = useState<{ existing: WebsiteRule | null; preset?: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WebsiteRule | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const rules = useApi(
    () => (childId === null ? Promise.resolve<WebsiteRule[]>([]) : api.request("admin.sites.list", { childId })),
    [childId, refreshKey],
  );
  const blocked = useApi(
    () =>
      childId === null
        ? Promise.resolve({ events: [], total: 0 })
        : api.request("admin.activity.websites", { childId, result: "blocked", limit: 12 }),
    [childId, refreshKey],
  );

  const filtered = useMemo(() => {
    const list = rules.data ?? [];
    const query = search.trim().toLowerCase();
    if (!query) return list;
    return list.filter((rule) =>
      [rule.hostname, rule.displayHost, rule.label ?? "", rule.category ?? ""].some((value) =>
        value.toLowerCase().includes(query),
      ),
    );
  }, [rules.data, search]);

  const blockedHosts = useMemo(() => {
    const counts = new Map<string, { hostname: string; displayHost: string; count: number }>();
    for (const event of blocked.data?.events ?? []) {
      if (!event.hostname) continue;
      const existing = counts.get(event.hostname);
      if (existing) existing.count += 1;
      else counts.set(event.hostname, { hostname: event.hostname, displayHost: event.displayHost ?? event.hostname, count: 1 });
    }
    return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 5);
  }, [blocked.data]);

  async function toggleRule(rule: WebsiteRule, enabled: boolean) {
    setTogglingId(rule.id);
    try {
      await api.request("admin.sites.update", { id: rule.id, enabled });
      showToast(enabled ? `${rule.displayHost} enabled.` : `${rule.displayHost} disabled.`, "success");
      rules.reload();
      onDataChanged();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setTogglingId(null);
    }
  }

  async function removeRule() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.request("admin.sites.remove", { id: deleteTarget.id });
      showToast(`${deleteTarget.displayHost} removed from approved websites.`, "success");
      setDeleteTarget(null);
      rules.reload();
      onDataChanged();
    } catch (error) {
      showToast(friendlyError(error), "error");
    } finally {
      setDeleting(false);
    }
  }

  if (childId === null) {
    return (
      <div className="sg-stack" style={{ gap: 20 }}>
        <PageHeader title="Approved websites" description="Every destination is checked separately." />
        <Card>
          <NoChildProfile />
        </Card>
      </div>
    );
  }

  return (
    <div className="sg-stack" style={{ gap: 20 }}>
      <PageHeader
        eyebrow="Default deny"
        title="Approved websites"
        description="Only hostnames on this list can open. Approving a site never approves the websites it links to."
        actions={
          <Button variant="primary" icon="plus" onClick={() => setEditorState({ existing: null })}>
            Approve website
          </Button>
        }
      />

      {rules.error && <ErrorPanel error={rules.error} onRetry={rules.reload} />}

      <div className="pd-sites-layout">
        <Card flush>
          <div className="pd-toolbar">
            <div className="pd-search">
              <Icon name="search" size={16} />
              <input
                className="sg-input"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search approved websites"
                aria-label="Search approved websites"
                spellCheck={false}
              />
            </div>
            <span className="sg-small sg-muted">
              {rules.data?.length ?? 0} {rules.data?.length === 1 ? "approval" : "approvals"}
            </span>
          </div>

          {rules.loading && !rules.data ? (
            <LoadingPanel label="Loading website approvals…" />
          ) : rules.data !== null && rules.data.length === 0 ? (
            <EmptyState
              icon="globe"
              title="No websites approved yet"
              description="The child cannot open any website until you approve one. Everything else is blocked by default."
              action={
                <Button variant="primary" icon="plus" onClick={() => setEditorState({ existing: null })}>
                  Approve the first website
                </Button>
              }
            />
          ) : filtered.length === 0 ? (
            <EmptyState icon="search" title="No matching websites" description="Try a different search term." />
          ) : (
            <div className="sg-table-wrap">
              <table className="sg-table pd-sites-table">
                <thead>
                  <tr>
                    <th>Website</th>
                    <th>Subdomains</th>
                    <th>Status</th>
                    <th>Updated</th>
                    <th><span className="sg-sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((rule) => (
                    <tr key={rule.id}>
                      <td>
                        <HostCell
                          hostname={rule.hostname}
                          displayHost={rule.displayHost}
                          label={rule.label}
                          secondary={rule.category ? <Badge tone="info">{rule.category}</Badge> : undefined}
                        />
                      </td>
                      <td>
                        {rule.includeSubdomains ? (
                          <Badge tone="info">All subdomains</Badge>
                        ) : (
                          <span className="sg-small sg-muted">Exact hostname</span>
                        )}
                      </td>
                      <td>
                        <Toggle
                          checked={rule.enabled}
                          onChange={(next) => void toggleRule(rule, next)}
                          label={<span className="sg-sr-only">{rule.enabled ? `Disable ${rule.displayHost}` : `Enable ${rule.displayHost}`}</span>}
                          disabled={togglingId === rule.id}
                          id={`site-toggle-${rule.id}`}
                        />
                      </td>
                      <td>
                        <div className="sg-small">{formatDate(rule.updatedAt)}</div>
                        <div className="sg-small sg-muted">Added {formatDate(rule.createdAt)}</div>
                      </td>
                      <td>
                        <div className="pd-rowactions">
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="edit"
                            aria-label={`Edit ${rule.displayHost}`}
                            onClick={() => setEditorState({ existing: rule })}
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            icon="trash"
                            aria-label={`Remove ${rule.displayHost}`}
                            className="pd-danger-icon"
                            onClick={() => setDeleteTarget(rule)}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="sg-stack" style={{ gap: 16 }}>
          <Card
            title="Not approved"
            subtitle="Recent blocked hostnames"
            actions={
              <Button size="sm" variant="ghost" onClick={() => onNavigate("activity")}>
                Log
              </Button>
            }
            flush
          >
            {blocked.error ? (
              <div className="pd-pad">
                <ErrorPanel error={blocked.error} onRetry={blocked.reload} />
              </div>
            ) : blocked.loading && !blocked.data ? (
              <LoadingPanel label="Checking blocked attempts…" />
            ) : blockedHosts.length === 0 ? (
              <EmptyState
                icon="shield"
                title="No blocked attempts"
                description="Blocked destinations will appear here so you can decide whether to approve them."
              />
            ) : (
              <div className="pd-list">
                {blockedHosts.map((host) => (
                  <div key={host.hostname} className="pd-blocked-row">
                    <HostCell hostname={host.hostname} displayHost={host.displayHost} secondary={`${host.count} blocked ${host.count === 1 ? "attempt" : "attempts"}`} />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setEditorState({ existing: null, preset: host.hostname })}
                    >
                      Review
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Alert tone="info" title="Strict by design">
            A website can only load if its own hostname is approved. Subdomains are separate: enabling “all subdomains”
            is an explicit choice and is shown on every rule.
          </Alert>
        </div>
      </div>

      <WebsiteDialog
        open={editorState !== null}
        childId={childId}
        existing={editorState?.existing ?? null}
        presetHostname={editorState?.preset}
        onClose={() => setEditorState(null)}
        onSaved={() => {
          rules.reload();
          blocked.reload();
          onDataChanged();
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Remove this website approval?"
        description="The child will no longer be able to open this hostname. This takes effect immediately."
        confirmLabel="Remove approval"
        tone="danger"
        busy={deleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={removeRule}
      >
        {deleteTarget && (
          <div className="pd-confirm-target">
            <HostCell hostname={deleteTarget.hostname} displayHost={deleteTarget.displayHost} />
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
