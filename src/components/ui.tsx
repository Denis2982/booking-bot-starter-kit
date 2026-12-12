"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ChangeEventHandler, type FocusEventHandler, type InputHTMLAttributes, type ReactNode } from "react";
import { create } from "zustand";
import { getWebApp, inTelegram } from "@/lib/telegram";
import { useT } from "@/lib/i18n";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost"; size?: "sm" | "md" };
export function Button({ variant = "primary", size = "md", className, ...p }: BtnProps) {
  const v = {
    primary: "bg-accent text-accent-fg",
    secondary: "bg-card text-fg border border-line",
    danger: "bg-danger text-white",
    ghost: "text-accent",
  }[variant];
  return (
    <button
      {...p}
      className={cx(
        "rounded-xl font-medium transition active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none",
        size === "sm" ? "px-3 py-1.5 text-sm" : "px-4 py-2.5 text-[15px]",
        v,
        className,
      )}
    />
  );
}

export function Card({ children, className, onClick }: { children: ReactNode; className?: string; onClick?: () => void }) {
  return (
    <div onClick={onClick} className={cx("rounded-2xl bg-card border border-line p-3.5", onClick && "cursor-pointer", className)}>
      {children}
    </div>
  );
}

const field = "w-full rounded-xl border border-line bg-card px-3 py-2.5 text-fg outline-none focus:border-accent min-w-0";
export function Field({ label, children, hint, labelClassName }: { label: string; children: ReactNode; hint?: string; labelClassName?: string }) {
  return (
    <label className="block min-w-0">
      <span className={cx("mb-1 block text-[13px] text-hint", labelClassName)}>{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-hint">{hint}</span>}
    </label>
  );
}
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(field, p.className)} />;
type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value"> & {
  value: number | string;
  onChange: ChangeEventHandler<HTMLInputElement>;
};
export function NumberInput({ value, onChange, onFocus, onBlur, ...props }: NumberInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const handleFocus: FocusEventHandler<HTMLInputElement> = (event) => {
    setDraft(String(value));
    setFocused(true);
    onFocus?.(event);
  };
  const handleBlur: FocusEventHandler<HTMLInputElement> = (event) => {
    setFocused(false);
    onBlur?.(event);
  };
  return (
    <input
      {...props}
      type="number"
      value={focused ? draft : String(value)}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onChange={(event) => {
        setDraft(event.target.value);
        onChange(event);
      }}
      className={cx(field, props.className)}
    />
  );
}
export const Textarea = (p: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={3} {...p} className={cx(field, p.className)} />;
export const Select = (p: React.SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(field, p.className)} />;

export function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-2.5 py-1 text-[15px]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" />
      {label}
    </label>
  );
}

const STATUS_COLOR: Record<string, string> = {
  pending: "bg-warn/15 text-warn",
  confirmed: "bg-ok/15 text-ok",
  completed: "bg-accent/15 text-accent",
  declined: "bg-danger/15 text-danger",
  cancelled: "bg-danger/15 text-danger",
  no_show: "bg-danger/15 text-danger",
};
export function StatusChip({ status }: { status: string }) {
  const { t } = useT();
  return <span className={cx("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_COLOR[status] ?? "bg-line")}>{t(`status.${status}` as "status.pending")}</span>;
}

export function Spinner() {
  return <div className="mx-auto my-6 h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useT();
  return (
    <div className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
      {message}
      {onRetry && (
        <button className="ml-2 underline" onClick={onRetry}>
          {t("app.retry")}
        </button>
      )}
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useT();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-bg p-4 pb-8 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-lg px-2 py-1 text-hint" aria-label={t("app.close")}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* toast */
interface ToastState {
  msg: string | null;
  kind: "ok" | "err";
  show: (msg: string, kind?: "ok" | "err") => void;
}
export const useToast = create<ToastState>((set) => ({
  msg: null,
  kind: "ok",
  show: (msg, kind = "ok") => {
    set({ msg, kind });
    setTimeout(() => set((s) => (s.msg === msg ? { msg: null } : s)), 3500);
  },
}));
export function Toaster() {
  const { msg, kind } = useToast();
  if (!msg) return null;
  return (
    <div className={cx("fixed left-1/2 top-3 z-60 max-w-[92vw] -translate-x-1/2 rounded-xl px-4 py-2 text-sm text-white shadow-lg", kind === "ok" ? "bg-ok" : "bg-danger")}>
      {msg}
    </div>
  );
}

/** Telegram MainButton with an HTML fallback for browsers (dev/demo). */
export function MainButton({ text, onClick, disabled, loading, visible = true }: { text: string; onClick: () => void; disabled?: boolean; loading?: boolean; visible?: boolean }) {
  const cb = useRef(onClick);
  useEffect(() => { cb.current = onClick; }, [onClick]);
  const [native] = useState(() => inTelegram());
  useEffect(() => {
    const tg = getWebApp();
    if (!tg?.initData) return;
    const handler = () => cb.current();
    tg.MainButton.onClick(handler);
    return () => {
      tg.MainButton.offClick(handler);
      tg.MainButton.hide();
    };
  }, []);
  useEffect(() => {
    const tg = getWebApp();
    if (!tg?.initData) return;
    const mb = tg.MainButton;
    mb.setText(text);
    if (disabled || loading) mb.disable();
    else mb.enable();
    if (loading) mb.showProgress(false);
    else mb.hideProgress();
    if (visible) mb.show();
    else mb.hide();
  }, [text, disabled, loading, visible]);

  if (native || !visible) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-card p-3">
      <Button className="w-full" disabled={disabled || loading} onClick={onClick}>
        {text}
      </Button>
    </div>
  );
}

/** Telegram BackButton; in a plain browser renders a text link. */
export function BackButton({ onClick, visible = true }: { onClick: () => void; visible?: boolean }) {
  const { t } = useT();
  const cb = useRef(onClick);
  useEffect(() => { cb.current = onClick; }, [onClick]);
  const [native] = useState(() => inTelegram());
  useEffect(() => {
    const tg = getWebApp();
    if (!tg?.initData) return;
    const handler = () => cb.current();
    tg.BackButton.onClick(handler);
    return () => {
      tg.BackButton.offClick(handler);
      tg.BackButton.hide();
    };
  }, []);
  useEffect(() => {
    const tg = getWebApp();
    if (!tg?.initData) return;
    if (visible) tg.BackButton.show();
    else tg.BackButton.hide();
  }, [visible]);
  if (native || !visible) return null;
  return (
    <button onClick={onClick} className="mb-2 text-sm text-accent">
      ← {t("app.back")}
    </button>
  );
}
