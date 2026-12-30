export interface LiquidGlassMaps {
  displacementUrl: string;
  specularUrl: string;
  scale: number;
  size: number;
}

const IOR = 1.5;

// Apple Convex Squircle bezel profile: y = (1 - (1 - t)^4)^(1/4)
function convexSquircle(t: number): number {
  const u = Math.max(0, Math.min(1, 1 - t));
  return Math.pow(Math.max(0, 1 - Math.pow(u, 4)), 0.25);
}

/**
 * Generates a high-precision Snell's-law convex lens + squircle bezel displacement map
 * and a razor-sharp rim specular map for a circular Apple Liquid Glass orb.
 */
export function generateLiquidGlassMaps({
  size = 48,
  bezelWidth = 11,
  glassThickness = 200,
  refractionScale = 1.5,
  specularOpacity = 1,
}: {
  size?: number;
  bezelWidth?: number;
  glassThickness?: number;
  refractionScale?: number;
  specularOpacity?: number;
} = {}): LiquidGlassMaps {
  // Render at 2x resolution for ultra-sharp anti-aliased rims on retina displays
  const res = size * 2;
  const radius = res / 2;
  const bezelPx = bezelWidth * 2;
  const samples = 256;
  const magnitudes = new Float32Array(samples);
  let maxMag = 0;

  for (let i = 0; i < samples; i++) {
    const t = (i + 0.5) / samples;
    const eps = 0.002;
    const y0 = convexSquircle(Math.max(0.001, t - eps));
    const y1 = convexSquircle(Math.min(1, t + eps));
    const y = convexSquircle(t);
    const slope = Math.min(5.5, (y1 - y0) / (2 * eps));

    const incident = Math.atan(slope);
    const sinRefracted = Math.sin(incident) / IOR;
    const refracted = Math.asin(Math.max(-1, Math.min(1, sinRefracted)));
    const deflection = Math.tan(incident - refracted);
    const mag = (y * bezelWidth + glassThickness) * deflection;

    magnitudes[i] = mag;
    if (mag > maxMag) maxMag = mag;
  }

  const safeMax = maxMag > 0.0001 ? maxMag : 1;

  const dispCanvas = document.createElement("canvas");
  dispCanvas.width = res;
  dispCanvas.height = res;
  const dispCtx = dispCanvas.getContext("2d")!;
  const dispImg = dispCtx.createImageData(res, res);
  const dData = dispImg.data;

  const specCanvas = document.createElement("canvas");
  specCanvas.width = res;
  specCanvas.height = res;
  const specCtx = specCanvas.getContext("2d")!;
  const specImg = specCtx.createImageData(res, res);
  const sData = specImg.data;

  // Directional studio light from top-left (-45deg) + crisp opposite internal bounce
  const lx = -0.7071;
  const ly = -0.7071;

  for (let py = 0; py < res; py++) {
    for (let px = 0; px < res; px++) {
      const idx = (py * res + px) * 4;
      const dx = px + 0.5 - radius;
      const dy = py + 0.5 - radius;
      const r = Math.hypot(dx, dy);
      const distFromEdge = radius - r;

      let rVal = 128;
      let gVal = 128;
      let specAlpha = 0;

      if (distFromEdge >= 0 && r > 0.0001) {
        const nx = dx / r;
        const ny = dy / r;
        const normR = r / radius; // 0 at center -> 1 at outer rim

        // Clear convex optical dome magnification + sharp Snell's-law squircle bezel bending
        let normMag = 0.24 * Math.pow(normR, 1.35);

        if (distFromEdge < bezelPx) {
          const t = distFromEdge / bezelPx;
          const sIdx = Math.min(samples - 1, Math.floor(t * samples));
          const bezelMag = magnitudes[sIdx] / safeMax;
          normMag = Math.min(1, 0.24 * Math.pow(normR, 1.35) + 0.76 * bezelMag);

          // Ultra-sharp 1.5px optical crystal rim specular (zero milky halo)
          const rimSharpness = Math.pow(1 - t, 9.5);
          const dotMain = Math.max(0, nx * lx + ny * ly);
          const dotBounce = Math.max(0, -(nx * lx + ny * ly));
          const directional =
            0.06 +
            0.94 * Math.pow(dotMain, 2.8) +
            0.52 * Math.pow(dotBounce, 3.6);
          specAlpha = Math.min(1, rimSharpness * directional * specularOpacity);
        }

        // Convex lens pulls sampled rays inward toward center -> visibly bends watermark around rim
        rVal = Math.round(128 - nx * normMag * 127);
        gVal = Math.round(128 - ny * normMag * 127);
      }

      dData[idx] = rVal;
      dData[idx + 1] = gVal;
      dData[idx + 2] = 128;
      dData[idx + 3] = 255;

      sData[idx] = 255;
      sData[idx + 1] = 255;
      sData[idx + 2] = 255;
      sData[idx + 3] = Math.round(specAlpha * 255);
    }
  }

  dispCtx.putImageData(dispImg, 0, 0);
  specCtx.putImageData(specImg, 0, 0);

  // Strong, crisp optical refraction displacement for unmistakable glass bending
  const effectiveScale = Math.round(22 * refractionScale); // 33px radial bend at scale=1.50

  return {
    displacementUrl: dispCanvas.toDataURL("image/png"),
    specularUrl: specCanvas.toDataURL("image/png"),
    scale: effectiveScale,
    size,
  };
}
