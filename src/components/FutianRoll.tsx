"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { generateLiquidGlassMaps, type LiquidGlassMaps } from "@/lib/liquidGlass";

const TARGET_WORD = "FUTIAN";
const A_CODE = "A".charCodeAt(0);
const Z_CODE = "Z".charCodeAt(0);

const SLOT_HEIGHT_EM = 1.45;
const VIEWPORT_HEIGHT_EM = 2.2;
const CENTER_OFFSET_EM = (VIEWPORT_HEIGHT_EM - SLOT_HEIGHT_EM) / 2;

// Pure-GPU horizontal kerning offsets (in em) applied via translate3d during zoom-out
// (no layout reflow; optically tightens F U T I A N symmetrically around center)
const SLOT_KERN_SHIFT_EM = [0.48, 0.34, 0.2, -0.06, -0.34, -0.48];

const STEPS_PER_SECOND = 11;
const EASE_OUT_STEPS = 1.8;

// Pre-spin lead-in so all 6 reels are already rolling at full speed on frame 0
const EXTRA_LEAD_STEPS = 5;
const START_OFFSET_STEPS = 5.5;
const FADE_IN_STEPS = 2.0; // ~180ms smooth materialize while already spinning

const REELS = TARGET_WORD.split("").map((char, index) => {
  const targetAlpha = char.charCodeAt(0) - A_CODE;
  const steps = Z_CODE - char.charCodeAt(0) + EXTRA_LEAD_STEPS;
  const letters = Array.from({ length: steps + 1 }, (_, i) =>
    String.fromCharCode(A_CODE + ((targetAlpha + i) % 26))
  );
  const d = Math.min(EASE_OUT_STEPS, steps);
  const endStep = index + steps + 2 * d;
  return { char, index, steps, letters, endStep };
});

const TOTAL_ANIM_STEPS = Math.max(...REELS.map((r) => r.endStep));
// Begin zooming out just before the second-to-last letters (F & I) settle,
// gliding continuously until the last letter (A) lands.
const SECOND_TO_LAST_END_STEP = Math.max(
  ...REELS.filter((r) => r.endStep < TOTAL_ANIM_STEPS - 0.01).map((r) => r.endStep)
);
const ZOOM_START_STEPS = Math.max(START_OFFSET_STEPS, SECOND_TO_LAST_END_STEP - 2.4);
const ZOOM_OVERLAP_STEPS = Math.max(1, TOTAL_ANIM_STEPS - ZOOM_START_STEPS);

function computeReelProgress(localSteps: number, totalSteps: number): number {
  if (localSteps <= 0) return 0;

  const d = Math.min(EASE_OUT_STEPS, totalSteps);
  const pCruiseEnd = totalSteps - d;
  const decelDuration = 3 * d;
  const sTotal = pCruiseEnd + decelDuration;

  if (localSteps >= sTotal) return totalSteps;
  if (localSteps <= pCruiseEnd) return localSteps;

  const u = (localSteps - pCruiseEnd) / decelDuration;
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
  const uiLayerRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [glassMaps, setGlassMaps] = useState<LiquidGlassMaps | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  useEffect(() => {
    setGlassMaps(
      generateLiquidGlassMaps({
        size: 48,
        bezelWidth: 12,
        glassThickness: 200,
        refractionScale: 1.5,
        specularOpacity: 0.72,
      })
    );
  }, []);

  const clearScheduled = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const applyFrame = useCallback((elapsedSteps: number) => {
    let allDone = true;

    // Frame-locked zoom-out, spacing tightening, and watermark reveal (GPU transform + opacity only)
    const rawZoom = Math.min(
      1,
      Math.max(0, (elapsedSteps - ZOOM_START_STEPS) / ZOOM_OVERLAP_STEPS)
    );
    const easedZoom = easeInOutCubic(rawZoom);

    for (let i = 0; i < REELS.length; i++) {
      const reel = REELS[i];
      const stripEl = stripRefs.current[i];
      if (stripEl) {
        const localSteps = elapsedSteps - i;
        const progress = computeReelProgress(localSteps, reel.steps);
        if (progress < reel.steps) {
          allDone = false;
        }

        const currentIndex = reel.steps - progress;
        const yEm = CENTER_OFFSET_EM - currentIndex * SLOT_HEIGHT_EM;
        stripEl.style.transform = `translate3d(0, ${yEm}em, 0)`;
      }

      const slotEl = slotRefs.current[i];
      if (slotEl) {
        const xEm = SLOT_KERN_SHIFT_EM[i] * easedZoom;
        slotEl.style.transform = `translate3d(${xEm.toFixed(4)}em, 0, 0)`;
      }
    }

    // Quick soft fade-in while already spinning
    const fadeT = Math.min(
      1,
      Math.max(0, (elapsedSteps - START_OFFSET_STEPS) / FADE_IN_STEPS)
    );

    if (wordRef.current) {
      const wordScale = 1 - 0.2 * easedZoom; // 1 -> 0.80
      wordRef.current.style.opacity = fadeT.toFixed(4);
      wordRef.current.style.transform = `scale3d(${wordScale.toFixed(5)}, ${wordScale.toFixed(5)}, 1)`;
    }

    const wmScale = 1.16 - 0.16 * easedZoom; // 1.16 -> 1.0 (pure GPU, no blur)
    const planeScale = `scale3d(${wmScale.toFixed(5)}, ${wmScale.toFixed(5)}, 1)`;
    const planeOpacity = easedZoom.toFixed(4);

    if (watermarkRef.current) {
      watermarkRef.current.style.opacity = planeOpacity;
      watermarkRef.current.style.transform = planeScale;
    }

    if (uiLayerRef.current) {
      uiLayerRef.current.style.opacity = planeOpacity;
      uiLayerRef.current.style.transform = rawZoom >= 1 ? "" : planeScale;
    }

    if (menuButtonRef.current) {
      menuButtonRef.current.style.pointerEvents = rawZoom >= 1 ? "auto" : "none";
    }

    return allDone && rawZoom >= 1;
  }, []);

  const startAnimation = useCallback(() => {
    clearScheduled();

    // Start immediately already mid-spin
    applyFrame(START_OFFSET_STEPS);
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsedSec = (now - startTime) / 1000;
      const elapsedSteps = START_OFFSET_STEPS + elapsedSec * STEPS_PER_SECOND;
      const done = applyFrame(elapsedSteps);

      if (!done) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [applyFrame, clearScheduled]);

  useEffect(() => {
    startAnimation();
    return clearScheduled;
  }, [startAnimation, clearScheduled]);

  return (
    <div className="menu-stage select-none text-foreground">
      {/* Optical Liquid Glass SVG filter: 1.0px blur, Convex Squircle lens bending, subtle chromatic dispersion, razor-sharp specular rim */}
      <svg
        aria-hidden="true"
        width="48"
        height="48"
        className="pointer-events-none fixed -left-[9999px] -top-[9999px] opacity-0"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <filter
            id="liquid-glass-refract"
            filterUnits="userSpaceOnUse"
            primitiveUnits="userSpaceOnUse"
            x="0"
            y="0"
            width="48"
            height="48"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur in="SourceGraphic" stdDeviation="0.45" result="blurred" />
            {glassMaps && (
              <>
                <feImage
                  href={glassMaps.displacementUrl}
                  x="0"
                  y="0"
                  width="48"
                  height="48"
                  preserveAspectRatio="none"
                  result="dispMap"
                />
                {/* Crisp RGB chromatic dispersion like real thick crystal glass */}
                <feDisplacementMap
                  in="blurred"
                  in2="dispMap"
                  scale={glassMaps.scale * 0.9}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispR"
                />
                <feColorMatrix
                  in="dispR"
                  type="matrix"
                  values="1.15 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
                  result="chanR"
                />
                <feDisplacementMap
                  in="blurred"
                  in2="dispMap"
                  scale={glassMaps.scale}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispG"
                />
                <feColorMatrix
                  in="dispG"
                  type="matrix"
                  values="0 0 0 0 0  0 1.15 0 0 0  0 0 0 0 0  0 0 0 1 0"
                  result="chanG"
                />
                <feDisplacementMap
                  in="blurred"
                  in2="dispMap"
                  scale={glassMaps.scale * 1.12}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispB"
                />
                <feColorMatrix
                  in="dispB"
                  type="matrix"
                  values="0 0 0 0 0  0 0 0 0 0  0 0 1.15 0 0  0 0 0 1 0"
                  result="chanB"
                />
                <feBlend in="chanR" in2="chanG" mode="screen" result="rg" />
                <feBlend in="rg" in2="chanB" mode="screen" result="chromatic" />
                <feImage
                  href={glassMaps.specularUrl}
                  x="0"
                  y="0"
                  width="48"
                  height="48"
                  preserveAspectRatio="none"
                  result="specMap"
                />
                <feBlend in="specMap" in2="chromatic" mode="screen" />
              </>
            )}
          </filter>
        </defs>
      </svg>

      {/* Menu layer behind the main page container */}
      <aside
        aria-label="Menu"
        aria-hidden={!menuOpen}
        className="absolute inset-0 z-0"
      />

      {/* Main page container sitting on top; slides right & tilts in 3D when open */}
      <main
        aria-label="FUTIAN"
        onClick={() => {
          if (menuOpen) setMenuOpen(false);
        }}
        className={`page-sheet${menuOpen ? " is-open" : ""}`}
      >
        {/* Inner content ignores clicks while pushed over */}
        <div className="page-sheet-inner relative flex h-full w-full items-center justify-center overflow-hidden">
          {/* Full-page UI plane locked to the exact same zoom-out & fade as the watermark */}
          <div
            ref={uiLayerRef}
            className="pointer-events-none absolute inset-0 z-20"
            style={{
              opacity: 0,
              transform: "scale3d(1.16, 1.16, 1)",
              willChange: "transform, opacity",
            }}
          >
            <button
              ref={menuButtonRef}
              type="button"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((prev) => !prev);
              }}
              className="liquid-glass-orb flex h-12 w-12 cursor-pointer items-center justify-center rounded-full text-foreground transition-transform duration-150 active:scale-95"
              style={{
                position: "absolute",
                top: "max(1rem, env(safe-area-inset-top))",
                left: "max(1rem, env(safe-area-inset-left))",
                pointerEvents: "none",
              }}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <line
                  x1="3.5"
                  y1="7.25"
                  x2="16.5"
                  y2="7.25"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
                <line
                  x1="3.5"
                  y1="12.75"
                  x2="11.25"
                  y2="12.75"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>

          {/* Single-element repeating SVG 45-degree watermark (GPU transform + opacity only) */}
          <div
            aria-hidden="true"
            className="watermark-mask pointer-events-none absolute inset-0 z-0 overflow-hidden"
          >
            <div
              ref={watermarkRef}
              className="absolute inset-[-18%]"
              style={{
                opacity: 0,
                transform: "scale3d(1.16, 1.16, 1)",
                willChange: "transform, opacity",
              }}
            >
              <svg
                className="watermark-breathe h-full w-full text-foreground"
                xmlns="http://www.w3.org/2000/svg"
              >
                <defs>
                  <pattern
                    id="futian-watermark-pattern"
                    width="104"
                    height="28"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(-45)"
                  >
                    <text
                      x="0"
                      y="20"
                      fill="currentColor"
                      fontFamily="var(--font-sans), Arial, Helvetica, sans-serif"
                      fontWeight="700"
                      fontSize="18"
                      letterSpacing="0.16em"
                    >
                      FUTIAN
                    </text>
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#futian-watermark-pattern)" />
              </svg>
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
              opacity: 0,
              transform: "scale3d(1, 1, 1)",
              willChange: "transform, opacity",
            }}
          >
            {REELS.map((reel, i) => {
              const startProgress = computeReelProgress(START_OFFSET_STEPS - i, reel.steps);
              const initialY = CENTER_OFFSET_EM - (reel.steps - startProgress) * SLOT_HEIGHT_EM;
              return (
                <div
                  key={reel.index}
                  ref={(el) => {
                    slotRefs.current[i] = el;
                  }}
                  className="reel-mask relative overflow-hidden will-change-transform"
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
                    {reel.letters.map((letter, idx) => (
                      <span
                        key={idx}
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
        </div>
      </main>
    </div>
  );
}
