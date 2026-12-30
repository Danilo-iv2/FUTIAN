export interface LiquidGlassMaps {
  displacementUrl: string;
  specularUrl: string;
  scale: number;
}

const IOR = 1.5;

// Apple Convex Squircle bezel profile: y = (1 - (1 - t)^4)^(1/4)
function convexSquircle(t: number): number {
  const u = Math.max(0, Math.min(1, 1 - t));
  return Math.pow(Math.max(0, 1 - Math.pow(u, 4)), 0.25);
}

/**
 * Generates Snell's-law refraction displacement map + rim specular highlight map
 * for a circular Liquid Glass orb using the Convex Squircle bezel profile.
 */
export function generateLiquidGlassMaps({
  size = 48,
  bezelWidth = 10,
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
  const radius = size / 2;
  const samples = 128;
  const magnitudes = new Float32Array(samples);
  let maxMag = 0;

  // Precompute 1D radial Snell's-law displacement across the bezel (t in [0, 1])
  for (let i = 0; i < samples; i++) {
    const t = (i + 0.5) / samples;
    const eps = 0.002;
    const y0 = convexSquircle(Math.max(0.001, t - eps));
    const y1 = convexSquircle(Math.min(1, t + eps));
    const y = convexSquircle(t);
    const slope = Math.min(6, (y1 - y0) / (2 * eps));

    const incident = Math.atan(slope);
    const sinRefracted = Math.sin(incident) / IOR;
    const refracted = Math.asin(Math.max(-1, Math.min(1, sinRefracted)));
    const deflection = Math.tan(incident - refracted);
    const mag = (y * bezelWidth + glassThickness) * deflection;

    magnitudes[i] = mag;
    if (mag > maxMag) maxMag = mag;
  }

  const safeMax = maxMag > 0.0001 ? maxMag : 1;

  // 1. Displacement map canvas (R = dX, G = dY, neutral = 128)
  const dispCanvas = document.createElement("canvas");
  dispCanvas.width = size;
  dispCanvas.height = size;
  const dispCtx = dispCanvas.getContext("2d")!;
  const dispImg = dispCtx.createImageData(size, size);
  const dData = dispImg.data;

  // 2. Specular rim highlight canvas
  const specCanvas = document.createElement("canvas");
  specCanvas.width = size;
  specCanvas.height = size;
  const specCtx = specCanvas.getContext("2d")!;
  const specImg = specCtx.createImageData(size, size);
  const sData = specImg.data;

  // Light direction (top-left) + subtle opposite rim bounce (bottom-right)
  const lx = -0.7071;
  const ly = -0.7071;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const idx = (py * size + px) * 4;
      const dx = px + 0.5 - radius;
      const dy = py + 0.5 - radius;
      const r = Math.hypot(dx, dy);
      const distFromEdge = radius - r;

      let rVal = 128;
      let gVal = 128;
      let specAlpha = 0;

      if (distFromEdge >= 0 && distFromEdge < bezelWidth && r > 0.0001) {
        const t = distFromEdge / bezelWidth;
        const sIdx = Math.min(samples - 1, Math.floor(t * samples));
        const normMag = magnitudes[sIdx] / safeMax;

        // Outward unit normal
        const nx = dx / r;
        const ny = dy / r;

        // Convex lens bends rays inward toward center
        rVal = Math.round(128 - nx * normMag * 127);
        gVal = Math.round(128 - ny * normMag * 127);

        // Crisp specular rim concentrated near the outer bezel edge
        const edgeBand = Math.pow(1 - t, 2.2);
        const dotMain = Math.max(0, nx * lx + ny * ly);
        const dotBounce = Math.max(0, -(nx * lx + ny * ly));
        const rimGlow = 0.22 + 0.78 * Math.pow(dotMain, 1.8) + 0.38 * Math.pow(dotBounce, 2.6);
        specAlpha = Math.min(1, edgeBand * rimGlow * specularOpacity);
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

  // Scale displacement cleanly for the 48px orb while honoring refractionScale = 1.50
  const effectiveScale = Math.min(42, (safeMax / 4) * refractionScale);

  return {
    displacementUrl: dispCanvas.toDataURL("image/png"),
    specularUrl: specCanvas.toDataURL("image/png"),
    scale: Number(effectiveScale.toFixed(2)),
  };
}
