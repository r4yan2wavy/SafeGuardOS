import React from "react";
import { Alert, Button, EmptyState, Loading } from "@shared/ui";
import type { ApiError } from "../api";
import { friendlyError } from "../api";

export function LoadingPanel({ label = "Loading…" }: { label?: string }) {
  return <Loading label={label} />;
}

export function ErrorPanel({ error, onRetry }: { error: ApiError; onRetry?: () => void }) {
  return (
    <Alert
      tone="danger"
      title="Couldn't load this page"
      action={
        onRetry ? (
          <Button size="sm" variant="secondary" icon="refresh" onClick={onRetry}>
            Retry
          </Button>
        ) : undefined
      }
    >
      {friendlyError(error)}
    </Alert>
  );
}

export function NoChildProfile({ onNavigateSetup }: { onNavigateSetup?: () => void }) {
  return (
    <EmptyState
      icon="users"
      title="No child profile yet"
      description="SafeguardOS needs a child account before website, application and schedule controls can be managed."
      action={
        onNavigateSetup ? (
          <Button variant="secondary" onClick={onNavigateSetup}>
            Open set-up instructions
          </Button>
        ) : undefined
      }
    />
  );
}
