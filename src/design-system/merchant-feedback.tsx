"use client";

import { createContext, useContext, useEffect, useState, type ReactNode, type ReactElement } from "react";
import { useTheme } from "@/contexts/theme-context";
import { Button, Notice, Overlay, Surface } from "./index";

const Notify = createContext<((message: string) => void) | null>(null);

export function useNotice() {
  const notify = useContext(Notify);
  if (!notify) throw new Error("Missing NoticeProvider");
  return notify;
}

export function NoticeProvider({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 8000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <Notify.Provider value={setMessage}>
      {children}
      <div className="zy app-notices" data-theme={theme}>
        <Notice message={message} onDismiss={() => setMessage("")} />
      </div>
    </Notify.Provider>
  );
}

export function ConfirmAction({ trigger, title, description, action, onConfirm, danger }: {
  trigger: ReactElement;
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  danger?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Surface theme={theme}>
      <Overlay trigger={trigger} title={title} description={description}>
        {close => (
          <div className="zy-row">
            <Button onClick={close}>Cancel</Button>
            <Button variant={danger ? "danger" : "primary"} onClick={() => {
              close();
              onConfirm();
            }}>{action}</Button>
          </div>
        )}
      </Overlay>
    </Surface>
  );
}
