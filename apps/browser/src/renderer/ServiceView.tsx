import { Alert, Button, Icon, LogoMark } from "@shared/ui";

export function ServiceView({
  error,
  onRetry,
  retrying,
}: {
  error: { code: string; message: string };
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <div className="service-screen">
      <section className="service-card" aria-labelledby="service-title">
        <div className="service-card__logo">
          <LogoMark size={56} />
        </div>
        <div className="service-card__badge">
          <Icon name="lock" size={13} />
          Browsing is paused for safety
        </div>
        <h1 className="service-card__title" id="service-title">
          SafeguardOS can't check websites right now.
        </h1>
        <p className="service-card__text">
          The local policy service isn't answering, so Safeguard Browser stays closed to every website. This is the
          safe default: a check that can't happen never becomes permission.
        </p>

        <Alert tone="danger" title="Policy service unavailable">
          {error.message} <span className="sg-mono">({error.code})</span>
        </Alert>

        <div className="service-card__actions">
          <Button variant="primary" size="lg" icon="refresh" onClick={onRetry} loading={retrying}>
            Try again
          </Button>
        </div>

        <div className="service-card__hint">
          <Icon name="info" size={15} />
          <span>
            Ask a parent to check that SafeguardOS is running. If this keeps happening, Parent Mode → Security → System
            health shows what is wrong.
          </span>
        </div>
      </section>
    </div>
  );
}
