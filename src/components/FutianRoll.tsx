"use client";

import { useCallback, useEffect, useRef } from "react";

const TARGET_WORD = "FUTIAN";
const Z_CODE = "Z".charCodeAt(0);

const SLOT_HEIGHT_EM = 1.45;
const VIEWPORT_HEIGHT_EM = 2.2;
const CENTER_OFFSET_EM = (VIEWPORT_HEIGHT_EM - SLOT_HEIGHT_EM) / 2;

const STEPS_PER_SECOND = 11;
const EASE_IN_STEPS = 0.35;
const EASE_OUT_STEPS = 1.8;
const INITIAL_DELAY_MS = 280;
const REPLAY_DELAY_MS = 140;

const WATERMARK_ROWS = Array.from({ length: 34 }, (_, r) => r);
const WATERMARK_COLS = Array.from({ length: 18 }, (_, c) => c);

const REELS = TARGET_WORD.split("").map((char, index) => {
  const steps = Z_CODE - char.charCodeAt(0);
  const letters = Array.from({ length: steps + 1 }, (_, i) =>
    String.fromCharCode(char.charCodeAt(0) + i)
  );
  const d = Math.min(EASE_OUT_STEPS, steps - EASE_IN_STEPS);
  const endStep = index + (steps - d + EASE_IN_STEPS) + 3 * d;
  return { char, index, steps, letters, endStep };
});

const TOTAL_ANIM_STEPS = Math.max(...REELS.map((r) => r.endStep));
// Find the second-to-last distinct finish time (F & I at ~23.95 steps) and begin
// zooming out just before they land (~2.4 steps prior), gliding smoothly all the
// way until the last letter (A) settles.
const SECOND_TO_LAST_END_STEP = Math.max(
  ...REELS.filter((r) => r.endStep < TOTAL_ANIM_STEPS - 0.01).map((r) => r.endStep)
);
const ZOOM_START_STEPS = Math.max(0, SECOND_TO_LAST_END_STEP - 2.4);
const ZOOM_OVERLAP_STEPS = Math.max(1, TOTAL_ANIM_STEPS - ZOOM_START_STEPS);

function computeReelProgress(localSteps: number, totalSteps: number): number {
  if (localSteps <= 0) return 0;

  const a = EASE_IN_STEPS;
  const d = Math.min(EASE_OUT_STEPS, totalSteps - a);
  const sAccelEnd = 2 * a;
  const pCruiseEnd = totalSteps - d;
  const sCruiseEnd = totalSteps - d + a;
  const decelDuration = 3 * d;
  const sTotal = sCruiseEnd + decelDuration;

  if (localSteps >= sTotal) return totalSteps;

  if (localSteps <= sAccelEnd) {
    return (localSteps * localSteps) / (4 * a);
  }

  if (localSteps <= sCruiseEnd) {
    return localSteps - a;
  }

  const u = (localSteps - sCruiseEnd) / decelDuration;
  return pCruiseEnd + d * (1 - Math.pow(1 - u, 3));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export default function FutianRoll() {
  const stripRefs = useRef<(HTMLDivElement | null)[]>([]);
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const wordRef = useRef<HTMLDivElement | null>(null);
  const watermarkRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearScheduled = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const applyFrame = useCallback((elapsedSteps: number) => {
    let allDone = true;

    for (let i = 0; i < REELS.length; i++) {
      const reel = REELS[i];
      const el = stripRefs.current[i];
      if (!el) continue;

      const localSteps = elapsedSteps - i;
      const progress = computeReelProgress(localSteps, reel.steps);
      if (progress < reel.steps) {
        allDone = false;
      }

      const currentIndex = reel.steps - progress;
      const yEm = CENTER_OFFSET_EM - currentIndex * SLOT_HEIGHT_EM;
      el.style.transform = `translate3d(0, ${yEm}em, 0)`;
    }

    // Frame-locked zoom-out and watermark reveal synced with the final letter's glide
    const rawZoom = Math.min(
      1,
      Math.max(0, (elapsedSteps - ZOOM_START_STEPS) / ZOOM_OVERLAP_STEPS)
    );
    const easedZoom = easeInOutCubic(rawZoom);

    if (wordRef.current) {
      const wordScale = 1 - 0.32 * easedZoom; // 1 -> 0.68
      const letterGapEm = -0.16 * easedZoom; // tighten character spacing as it zooms out
      wordRef.current.style.transform = `scale(${wordScale.toFixed(5)})`;
      wordRef.current.style.gap = `${letterGapEm.toFixed(4)}em`;
    }

    // Optically tighten the narrow "I" slot (index 3) as FUTIAN zooms out
    const iSlot = slotRefs.current[3];
    if (iSlot) {
      const iWidthEm = 0.98 - 0.4 * easedZoom; // 0.98em -> 0.58em
      iSlot.style.width = `${iWidthEm.toFixed(4)}em`;
    }

    if (watermarkRef.current) {
      const wmScale = 1.22 - 0.22 * easedZoom; // 1.22 -> 1.0
      const wmBlur = 6 * (1 - easedZoom); // 6px -> 0px
      watermarkRef.current.style.opacity = easedZoom.toFixed(4);
      watermarkRef.current.style.transform = `rotate(-45deg) scale(${wmScale.toFixed(5)})`;
      watermarkRef.current.style.filter =
        wmBlur > 0.05 ? `blur(${wmBlur.toFixed(2)}px)` : "none";
    }

    return allDone && rawZoom >= 1;
  }, []);

  const startAnimation = useCallback(
    (delayMs: number) => {
      clearScheduled();

      // Reset reels to Z, word to scale(1), watermark to hidden
      applyFrame(0);

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const startTime = performance.now();

        const tick = (now: number) => {
          const elapsedSec = (now - startTime) / 1000;
          const elapsedSteps = elapsedSec * STEPS_PER_SECOND;
          const done = applyFrame(elapsedSteps);

          if (!done) {
            rafRef.current = requestAnimationFrame(tick);
          } else {
            rafRef.current = null;
          }
        };

        rafRef.current = requestAnimationFrame(tick);
      }, delayMs);
    },
    [applyFrame, clearScheduled]
  );

  useEffect(() => {
    startAnimation(INITIAL_DELAY_MS);
    return clearScheduled;
  }, [startAnimation, clearScheduled]);

  const handleReplay = () => {
    startAnimation(REPLAY_DELAY_MS);
  };

  return (
    <main
      onClick={handleReplay}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleReplay();
        }
      }}
      role="button"
      tabIndex={0}
      aria-label="FUTIAN — tap anywhere to replay animation"
      className="relative flex min-h-dvh w-full select-none items-center justify-center overflow-hidden bg-background text-foreground outline-none touch-manipulation"
    >
      {/* 45-degree slanted dense watermark frame-locked to the zoom-out */}
      <div
        aria-hidden="true"
        className="watermark-mask pointer-events-none fixed inset-0 z-0 flex items-center justify-center overflow-hidden"
      >
        <div
          ref={watermarkRef}
          style={{
            opacity: 0,
            transform: "rotate(-45deg) scale(1.22)",
            filter: "blur(6px)",
            willChange: "transform, opacity, filter",
          }}
        >
          <div className="watermark-breathe flex flex-col gap-3 sm:gap-4">
            {WATERMARK_ROWS.map((row) => (
              <div
                key={row}
                className="flex shrink-0 items-center justify-center gap-4 whitespace-nowrap sm:gap-6"
                style={{
                  transform: row % 2 === 1 ? "translateX(2.2rem)" : undefined,
                }}
              >
                {WATERMARK_COLS.map((col) => (
                  <span
                    key={col}
                    className="font-sans font-bold tracking-[0.2em] text-foreground"
                    style={{
                      fontSize: "clamp(0.85rem, 2.8vw, 1.45rem)",
                    }}
                  >
                    {TARGET_WORD}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Foreground thick bold FUTIAN rolling text */}
      <div
        ref={wordRef}
        aria-hidden="true"
        className="relative z-10 flex items-center justify-center font-sans font-black tracking-tight"
        style={{
          fontSize: "clamp(2.4rem, 12vw, 7.5rem)",
          fontWeight: 900,
          lineHeight: 1,
          transform: "scale(1)",
          willChange: "transform",
        }}
      >
        {REELS.map((reel, i) => {
          const initialY = CENTER_OFFSET_EM - reel.steps * SLOT_HEIGHT_EM;
          return (
            <div
              key={reel.index}
              ref={(el) => {
                slotRefs.current[i] = el;
              }}
              className="reel-mask relative overflow-hidden"
              style={{
                width: "0.98em",
                height: `${VIEWPORT_HEIGHT_EM}em`,
              }}
            >
              <div
                ref={(el) => {
                  stripRefs.current[i] = el;
                }}
                className="absolute inset-x-0 top-0 flex flex-col items-center will-change-transform"
                style={{
                  transform: `translate3d(0, ${initialY}em, 0)`,
                }}
              >
                {reel.letters.map((letter) => (
                  <span
                    key={letter}
                    className="flex w-full items-center justify-center"
                    style={{
                      height: `${SLOT_HEIGHT_EM}em`,
                    }}
                  >
                    {letter}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}
