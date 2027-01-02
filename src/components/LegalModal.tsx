"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import {
  FUTIAN_LEGAL_DOCS,
  type LegalDocType,
} from "@/lib/futianLegal";

interface LegalModalProps {
  docType: LegalDocType | null;
  onChangeDoc: (next: LegalDocType) => void;
  onClose: () => void;
}

export default function LegalModal({
  docType,
  onChangeDoc,
  onClose,
}: LegalModalProps) {
  useEffect(() => {
    if (!docType) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [docType, onClose]);

  if (!docType || typeof document === "undefined") return null;

  const doc = FUTIAN_LEGAL_DOCS[docType];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={doc.title}
      onClick={onClose}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="liquid-glass-strong edit-modal-enter flex max-h-[84dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
      >
        {/* Header + switcher */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle pb-3.5">
          <div className="flex items-center gap-1.5">
            {(["terms", "privacy"] as const).map((t) => {
              const active = docType === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => onChangeDoc(t)}
                  className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-all active:scale-95 ${
                    active
                      ? "bg-foreground text-background"
                      : "liquid-glass-chip text-foreground/75 hover:text-foreground"
                  }`}
                >
                  {t === "terms" ? "Terms of Use" : "Privacy Policy"}
                </button>
              );
            })}
          </div>
          <span className="text-[11.5px] text-foreground/50">
            Updated {doc.lastUpdated}
          </span>
        </div>

        {/* Scrollable body */}
        <div className="composer-scroll mt-3.5 min-h-0 flex-1 overflow-y-auto pr-1">
          <h2 className="text-[19px] font-bold tracking-tight text-foreground">
            {doc.title}
          </h2>
          <p className="mt-0.5 text-[12.5px] text-foreground/55">
            {doc.subtitle}
          </p>

          <div className="mt-4 flex flex-col gap-3.5 pb-2">
            {doc.sections.map((sec) => (
              <div
                key={sec.heading}
                className="rounded-[16px] border border-border-subtle bg-foreground/[0.03] p-3.5"
              >
                <h3 className="text-[13.5px] font-semibold text-foreground">
                  {sec.heading}
                </h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-foreground/70">
                  {sec.body}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Close button */}
        <div className="mt-3 shrink-0 border-t border-border-subtle pt-3">
          <button
            type="button"
            onClick={onClose}
            className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background transition-transform active:scale-[0.98]"
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
