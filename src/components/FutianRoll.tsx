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

const REELS = TARGET_WORD.split("").map((char, index) => {
  const steps = Z_CODE - char.charCodeAt(0);
  const letters = Array.from({ length: steps + 1 }, (_, i) =>
    String.fromCharCode(char.charCodeAt(0) + i)
  );
  return { char, index, steps, letters };
});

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

export default function FutianRoll() {
  const stripRefs = useRef<(HTMLDivElement | null)[]>([]);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyPositions = useCallback((elapsedSteps: number) => {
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

    return allDone;
  }, []);

  const startAnimation = useCallback(
    (delayMs: number) => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }

      // Reset all 6 reels to Z
      applyPositions(0);

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const startTime = performance.now();

        const tick = (now: number) => {
          const elapsedSec = (now - startTime) / 1000;
          const elapsedSteps = elapsedSec * STEPS_PER_SECOND;
          const done = applyPositions(elapsedSteps);

          if (!done) {
            rafRef.current = requestAnimationFrame(tick);
          } else {
            rafRef.current = null;
          }
        };

        rafRef.current = requestAnimationFrame(tick);
      }, delayMs);
    },
    [applyPositions]
  );

  useEffect(() => {
    startAnimation(INITIAL_DELAY_MS);

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [startAnimation]);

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
      className="flex min-h-dvh w-full select-none items-center justify-center overflow-hidden bg-background text-foreground outline-none touch-manipulation"
    >
      <div
        aria-hidden="true"
        className="flex items-center justify-center font-sans font-medium tracking-normal"
        style={{
          fontSize: "clamp(2.4rem, 12vw, 7.5rem)",
          lineHeight: 1,
        }}
      >
        {REELS.map((reel, i) => {
          const initialY = CENTER_OFFSET_EM - reel.steps * SLOT_HEIGHT_EM;
          return (
            <div
              key={reel.index}
              className="reel-mask relative overflow-hidden"
              style={{
                width: "1.05em",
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
