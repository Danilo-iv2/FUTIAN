"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const TARGET = ["F", "U", "T", "I", "A", "N"] as const;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const STEP_MS = 120;
const SLOT_HEIGHT_EM = 1.25;

function buildStrip(target: string): string[] {
  const targetIndex = ALPHABET.indexOf(target);
  const strip: string[] = [];
  // Top-to-bottom: target ... W, X, Y, Z
  // Scrolling downward moves from Z (bottom) toward target (top)
  for (let i = targetIndex; i <= 25; i++) {
    strip.push(ALPHABET[i]);
  }
  return strip;
}

const STRIPS = TARGET.map((letter) => buildStrip(letter));

export default function Home() {
  const [rolling, setRolling] = useState(false);
  const [cycle, setCycle] = useState(0);
  const rafRef = useRef<number | null>(null);

  const startRoll = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setRolling(false);
    setCycle((c) => c + 1);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = requestAnimationFrame(() => {
        setRolling(true);
        rafRef.current = null;
      });
    });
  }, []);

  useEffect(() => {
    startRoll();
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [startRoll]);

  return (
    <main
      onClick={startRoll}
      className="flex min-h-dvh w-full cursor-pointer select-none items-center justify-center bg-background text-foreground"
      aria-label="FUTIAN"
    >
      <div
        key={cycle}
        className="flex items-center justify-center font-sans font-semibold leading-none tracking-[0.06em]"
        style={{ fontSize: "clamp(2.75rem, 15vw, 8rem)" }}
      >
        {STRIPS.map((strip, colIndex) => {
          const steps = strip.length - 1;
          const startOffsetEm = -steps * SLOT_HEIGHT_EM;
          const delayMs = colIndex * STEP_MS;
          const durationMs = steps * STEP_MS;

          return (
            <div
              key={colIndex}
              className="relative overflow-hidden"
              style={{
                height: `${SLOT_HEIGHT_EM * 1.4}em`,
                width: "0.92em",
              }}
            >
              <div
                className="flex flex-col items-center"
                style={{
                  paddingTop: `${SLOT_HEIGHT_EM * 0.2}em`,
                  paddingBottom: `${SLOT_HEIGHT_EM * 0.2}em`,
                  transform: rolling
                    ? "translateY(0)"
                    : `translateY(${startOffsetEm}em)`,
                  transition: rolling
                    ? `transform ${durationMs}ms linear ${delayMs}ms`
                    : "none",
                }}
              >
                {strip.map((letter) => (
                  <span
                    key={letter}
                    className="flex shrink-0 items-center justify-center text-foreground"
                    style={{
                      height: `${SLOT_HEIGHT_EM}em`,
                      lineHeight: 1,
                    }}
                  >
                    {letter}
                  </span>
                ))}
              </div>

              {/* Soft top & bottom fade edges (Safari/mobile safe) */}
              <div
                className="pointer-events-none absolute inset-x-0 top-0"
                style={{
                  height: "28%",
                  background:
                    "linear-gradient(to bottom, var(--background), transparent)",
                }}
              />
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0"
                style={{
                  height: "28%",
                  background:
                    "linear-gradient(to top, var(--background), transparent)",
                }}
              />
            </div>
          );
        })}
      </div>
    </main>
  );
}
