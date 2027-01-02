"use client";

/**
 * Generates a lightweight, deterministic device fingerprint hash that stays consistent
 * across Incognito / Private windows and cleared browser storage.
 * Used solely to prevent guest daily-limit abuse across browsers/incognito.
 */
function fnv1aHash(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

let cachedFp: string | null = null;

export function getGuestDeviceFingerprint(): string {
  if (cachedFp) return cachedFp;
  if (typeof window === "undefined") return "";

  try {
    const scr = window.screen;
    const nav = window.navigator;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";

    let gpu = "";
    try {
      const canvas = document.createElement("canvas");
      const gl =
        canvas.getContext("webgl") ||
        (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
      if (gl) {
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        if (ext) {
          gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "");
        }
      }
    } catch {
      // ignore WebGL restrictions
    }

    const raw = [
      `${scr?.width || 0}x${scr?.height || 0}x${scr?.colorDepth || 0}`,
      String(Math.round((window.devicePixelRatio || 1) * 100)),
      tz,
      nav.language || "",
      String(nav.hardwareConcurrency || 0),
      String(nav.maxTouchPoints || 0),
      nav.platform || "",
      gpu.slice(0, 80),
    ].join("|");

    cachedFp = `fp_${fnv1aHash(raw)}_${fnv1aHash(raw.split("").reverse().join(""))}`;
    return cachedFp;
  } catch {
    return "";
  }
}
