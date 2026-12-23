import type { ReactNode } from "react";
import { Check, Copy } from "./icons";

// Both labels size the control. Only the current label contributes to its name.
export function FeedbackLabel({ active, idle, feedback }: {
  active: boolean;
  idle: ReactNode;
  feedback: ReactNode;
}) {
  return (
    <span className="zy-swap-label">
      <span aria-hidden={active}>{idle}</span>
      <span aria-hidden={!active}>{feedback}</span>
    </span>
  );
}

export function CopyLabel({ copied, label }: { copied: boolean; label: string }) {
  return <FeedbackLabel active={copied}
    idle={<><Copy aria-hidden size={16} />{label}</>}
    feedback={<><Check aria-hidden size={16} />Copied</>} />;
}

// Keep the status region mounted so an update can be announced once.
export function InlineNotice({ visible, children }: { visible: boolean; children: ReactNode }) {
  return (
    <p className="zy-notice" role="status" aria-hidden={!visible}>
      {children}
    </p>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return <span role="status" className="zy-loading">{children}</span>;
}

export function PaymentCheck({ size = 18 }: { size?: number }) {
  return (
    <svg aria-hidden="true" className="zy-payment-check" width={size} height={size}
      viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <path pathLength="1" d="m7.5 12 3 3 6-6" />
    </svg>
  );
}
