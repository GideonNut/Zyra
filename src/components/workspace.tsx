"use client";

import type { ReactElement, ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { X } from "@/design-system/icons";
import { Orb } from "@/design-system";
import { ThemeToggle } from "./theme-toggle";
import Link from "next/link";

export function Profile({ name }: { name: string }) {
  const hue = Array.from(name).reduce(
    (sum, c) => (sum * 31 + c.charCodeAt(0)) % 360,
    0,
  );
  return <Orb hue={hue} />;
}

export function BrandLine({ label }: { label: string }) {
  return (
    <div className="work-brand">
      <Link href="/" aria-label="Zyra home" className="work-logo" />
      <span>{label}</span>
      <ThemeToggle />
    </div>
  );
}

export function Panel({
  title,
  hint,
  children,
  trigger,
  keepMounted,
  open,
  onOpenChange,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  trigger?: ReactElement;
  keepMounted?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <Dialog.Trigger render={trigger} />}
      <Dialog.Portal keepMounted={keepMounted}>
        <Dialog.Backdrop className="work-shade" />
        <Dialog.Popup className="work work-panel">
          <header>
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close aria-label="Close">
              <X size={19} />
            </Dialog.Close>
          </header>
          {hint && <Dialog.Description>{hint}</Dialog.Description>}
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
