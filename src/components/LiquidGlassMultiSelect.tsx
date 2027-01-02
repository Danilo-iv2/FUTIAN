"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

export interface MultiSelectOption {
  value: string;
  label: string;
  badge?: string;
  group?: string;
}

interface LiquidGlassMultiSelectProps {
  label: string;
  placeholder: string;
  values: string[];
  options: MultiSelectOption[];
  disabled?: boolean;
  onChange: (values: string[]) => void;
}

export default function LiquidGlassMultiSelect({
  label,
  placeholder,
  values,
  options,
  disabled = false,
  onChange,
}: LiquidGlassMultiSelectProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggleValue = (val: string) => {
    if (values.includes(val)) {
      onChange(values.filter((v) => v !== val));
    } else {
      onChange([...values, val]);
    }
  };

  const selectedLabels = options
    .filter((o) => values.includes(o.value))
    .map((o) => o.badge || o.label);

  const summaryText =
    selectedLabels.length === 0
      ? placeholder
      : selectedLabels.length <= 3
        ? selectedLabels.join(", ")
        : `${selectedLabels.slice(0, 2).join(", ")} +${selectedLabels.length - 2} more`;

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen(true)}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2.5 text-left text-[13.5px] transition-colors hover:border-foreground/25 disabled:cursor-not-allowed disabled:opacity-45 ${
          selectedLabels.length > 0 ? "text-foreground" : "text-foreground/45"
        }`}
      >
        <span className="truncate">{summaryText}</span>
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="shrink-0 opacity-60"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter flex max-h-[82dvh] w-full max-w-[440px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle pb-3">
                <div>
                  <h3 className="text-[16px] font-bold tracking-tight">{label}</h3>
                  <p className="text-[12px] text-foreground/55">
                    Select one or more ({values.length} selected)
                  </p>
                </div>
                {values.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onChange([])}
                    className="cursor-pointer text-[12px] font-medium text-foreground/60 hover:text-foreground"
                  >
                    Clear all
                  </button>
                )}
              </div>

              <div className="composer-scroll mt-3 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-1">
                {options.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-foreground/50">
                    No options available
                  </p>
                ) : (
                  options.map((opt) => {
                    const checked = values.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleValue(opt.value)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-[14px] px-3 py-2.5 text-left text-[13.5px] transition-colors ${
                          checked
                            ? "bg-foreground/12 font-semibold text-foreground"
                            : "text-foreground/80 hover:bg-foreground/6"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-[6px] border transition-colors ${
                              checked
                                ? "border-foreground bg-foreground text-background"
                                : "border-foreground/30 bg-transparent"
                            }`}
                          >
                            {checked && (
                              <svg
                                width="11"
                                height="11"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="3"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M20 6 9 17l-5-5" />
                              </svg>
                            )}
                          </span>
                          <span className="truncate">
                            {opt.label}
                            {opt.group ? (
                              <span className="ml-1.5 text-[11.5px] font-normal text-foreground/45">
                                ({opt.group})
                              </span>
                            ) : null}
                          </span>
                        </span>
                        {opt.badge && (
                          <span className="shrink-0 rounded-full bg-foreground/8 px-2 py-0.5 font-mono text-[11px] font-semibold text-foreground/70">
                            {opt.badge}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="mt-3.5 shrink-0 border-t border-border-subtle pt-3">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98]"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
