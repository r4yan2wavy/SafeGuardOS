import { Button, Icon } from "@shared/ui";

export function ErrorView({ message, onRetry, onHome }: { message: string; onRetry: () => void; onHome: () => void }) {
  return (
    <div className="state-wrap">
      <section className="error-card" aria-labelledby="error-title">
        <span className="error-card__icon" aria-hidden="true">
          <Icon name="alert" size={26} />
        </span>
        <h1 className="error-card__title" id="error-title">
          We couldn't open that page.
        </h1>
        <p className="error-card__text">
          The website might be offline, or SafeguardOS couldn't reach it through the protected network path.
        </p>
        <div className="error-card__detail">
          <span className="sg-small sg-muted">Technical detail</span>
          <code>{message}</code>
        </div>
        <div className="error-card__actions">
          <Button variant="primary" icon="refresh" onClick={onRetry}>
            Try again
          </Button>
          <Button variant="secondary" icon="home" onClick={onHome}>
            Approved websites
          </Button>
        </div>
      </section>
    </div>
  );
}
