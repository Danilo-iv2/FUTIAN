"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

export interface SelectOption {
  value: string;
  label: string;
  badge?: string;
}

interface LiquidGlassSelectProps {
  id?: string;
  label: string;
  placeholder: string;
  value: string;
  options: SelectOption[];
  disabled?: boolean;
  onChange: (value: string) => void;
}

export default function LiquidGlassSelect({
  id,
  label,
  placeholder,
  value,
  options,
  disabled = false,
  onChange,
}: LiquidGlassSelectProps) {
  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const t = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 200);
    return () => window.clearTimeout(t);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value) ?? null;

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen(true);
        }}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[16px] border border-border-subtle bg-background/60 px-3.5 py-2.5 text-left text-[15px] text-foreground outline-none transition-colors hover:border-foreground/25 focus:border-foreground/35 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span
          className={`min-w-0 flex-1 truncate ${
            selected ? "text-foreground" : "text-foreground/45"
          }`}
        >
          {selected
            ? selected.badge
              ? `${selected.label} (${selected.badge})`
              : selected.label
            : placeholder}
        </span>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`shrink-0 text-foreground/55 transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {rendered &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onClick={() => setOpen(false)}
            className={`${
              closing ? "modal-backdrop-exit" : "modal-backdrop-enter"
            } fixed inset-x-0 z-[200] flex items-center justify-center bg-black/32 px-4 py-4 backdrop-blur-[6px]`}
            style={{
              top: "var(--vvt, 0px)",
              height: "var(--vvh, 100dvh)",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`liquid-glass-strong ${
                closing ? "edit-modal-exit" : "edit-modal-enter"
              } flex max-h-[min(74%,460px)] w-full max-w-[400px] flex-col overflow-hidden rounded-[26px] text-foreground`}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-border-subtle px-4 py-3.5">
                <span className="text-[15.5px] font-semibold tracking-tight text-foreground">
                  {label}
                </span>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="cursor-pointer rounded-full px-2.5 py-1 text-[13.5px] font-medium text-foreground/65 transition-colors hover:bg-foreground/8 hover:text-foreground active:scale-95"
                >
                  Close
                </button>
              </div>

              <div
                role="listbox"
                aria-label={label}
                className="composer-scroll flex-1 overflow-y-auto p-2"
              >
                <div className="flex flex-col gap-0.5">
                  {options.map((opt) => {
                    const isSelected = opt.value === value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          onChange(opt.value);
                          setOpen(false);
                        }}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[14px] transition-colors duration-150 active:scale-[0.99] ${
                          isSelected
                            ? "bg-foreground/10 font-semibold text-foreground"
                            : "font-medium text-foreground/85 hover:bg-foreground/6 hover:text-foreground"
                        }`}
                      >
                        <span className="min-w-0 flex-1 leading-snug">
                          {opt.label}
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {opt.badge && (
                            <span className="liquid-glass-chip rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground/75">
                              {opt.badge}
                            </span>
                          )}
                          {isSelected && (
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="text-foreground"
                              aria-hidden="true"
                            >
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
