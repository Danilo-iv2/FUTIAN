"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function AdCenterPage() {
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("futian-theme");
      if (saved === "light" || saved === "dark") {
        document.documentElement.setAttribute("data-theme", saved);
      } else {
        document.documentElement.removeAttribute("data-theme");
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  return (
    <main className="relative flex min-h-dvh w-full flex-col bg-background text-foreground">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between px-4 py-4 sm:px-6">
        <Link
          href="/"
          className="liquid-glass inline-flex items-center gap-2 rounded-full px-4 py-2 text-[14px] font-medium text-foreground transition-transform active:scale-95"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span>Back to FUTIAN</span>
        </Link>

        <span className="text-[14px] font-bold tracking-[0.14em] text-foreground">
          FUTIAN AD CENTER
        </span>

        <span className="w-[120px] shrink-0 sm:w-[140px]" aria-hidden="true" />
      </header>

      {/* Clean Empty Canvas */}
      <section className="mx-auto flex w-full max-w-[680px] flex-1 flex-col items-center justify-center px-5 pb-16 text-center">
        <div className="liquid-glass-strong flex w-full flex-col items-center rounded-[28px] px-7 py-12">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-foreground/8 text-foreground/80">
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m3 11 18-5v12L3 14v-3z" />
              <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
            </svg>
          </div>
          <h1 className="mt-5 text-[22px] font-bold tracking-tight text-foreground">
            FUTIAN Ad Center
          </h1>
          <p className="mt-2 max-w-[400px] text-[14px] leading-relaxed text-foreground/62">
            Dedicated advertiser portal for campaigns, placements, and ad reviews.
          </p>
        </div>
      </section>
    </main>
  );
}
