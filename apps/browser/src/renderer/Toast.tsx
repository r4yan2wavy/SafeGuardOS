import { Icon } from "@shared/ui";

export function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div className="toast" role="status" aria-live="polite">
      <span className="toast__icon" aria-hidden="true">
        <Icon name="info" size={16} />
      </span>
      <span className="toast__text">{message}</span>
      <button type="button" className="toast__close" aria-label="Dismiss notification" onClick={onClose}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}
