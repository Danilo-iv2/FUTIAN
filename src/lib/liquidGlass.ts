export interface LiquidGlassMaps {
  displacementUrl: string;
  rimUrl: string;
  scale: number;
  size: number;
}

const IOR = 1.5;

// Apple "convex squircle" dome profile: h(t) = (1 - (1 - t)^4)^(1/4), t = 0 at rim, 1 at flat top
function squircle(t: number): number {
  const u = Math.max(0, Math.min(1, 1 - t));
  return Math.pow(Math.max(0, 1 - Math.pow(u, 4)), 0.25);
}

/**
 * Physically based glass maps for a circular orb:
 *  - displacement map: Snell's-law refraction through a convex squircle bezel
 *    (centre of the glass stays perfectly clear, only the bezel bends the backdrop)
 *  - rim map: crisp 1px specular edge light (top-left) + thin counter shade (bottom-right)
 */
export function generateLiquidGlassMaps(size = 48, bezel = 13, scale = 26): LiquidGlassMaps {
  const radius = size / 2;
  const samples = 160;
  const mags = new Float32Array(samples);
  let maxMag = 0;

  for (let i = 0; i < samples; i++) {
    const t = (i + 0.5) / samples;
    const e = 0.004;
    const slope = Math.min(8, (squircle(Math.min(1, t + e)) - squircle(Math.max(0, t - e))) / (2 * e));
    const incident = Math.atan(slope * 0.95);
    const refracted = Math.asin(Math.min(1, Math.sin(incident) / IOR));
    const mag = Math.tan(incident - refracted) * (1 - 0.35 * squircle(t));
    mags[i] = mag;
    if (mag > maxMag) maxMag = mag;
  }
  const norm = maxMag > 1e-6 ? maxMag : 1;

  const mk = () => {
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    return c;
  };
  const dCanvas = mk();
  const rCanvas = mk();
  const dCtx = dCanvas.getContext("2d")!;
  const rCtx = rCanvas.getContext("2d")!;
  const dImg = dCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const lx = -0.7071;
  const ly = -0.7071;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const i = (py * size + px) * 4;
      const dx = px + 0.5 - radius;
      const dy = py + 0.5 - radius;
      const r = Math.hypot(dx, dy);
      const edge = radius - r; // distance inward from the rim

      let rv = 128;
      let gv = 128;
      let hi = 0;
      let sh = 0;

      if (edge >= 0 && r > 1e-4) {
        const nx = dx / r;
        const ny = dy / r;
        const facing = nx * lx + ny * ly; // +1 toward light

        if (edge < bezel) {
          const t = edge / bezel;
          const m = mags[Math.min(samples - 1, Math.floor(t * samples))] / norm;
          // convex lens: rim samples the backdrop from further inside
          rv = Math.round(128 - nx * m * 127);
          gv = Math.round(128 - ny * m * 127);
        }

        // 1px crisp rim light (sharp falloff) and soft inner bounce
        const rim = Math.max(0, 1 - edge / 1.15);
        const inner = Math.max(0, 1 - edge / 3.2);
        hi = Math.min(1, rim * (0.25 + 0.75 * Math.pow(Math.max(0, facing), 1.4)) + inner * 0.18 * Math.pow(Math.max(0, -facing), 2));
        sh = Math.min(1, rim * 0.5 * Math.pow(Math.max(0, -facing), 1.2));
      }

      dImg.data[i] = rv;
      dImg.data[i + 1] = gv;
      dImg.data[i + 2] = 128;
      dImg.data[i + 3] = 255;

      const useHi = hi >= sh;
      const c = useHi ? 255 : 0;
      rImg.data[i] = c;
      rImg.data[i + 1] = c;
      rImg.data[i + 2] = c;
      rImg.data[i + 3] = Math.round((useHi ? hi : sh * 0.35) * 255);
    }
  }

  dCtx.putImageData(dImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    displacementUrl: dCanvas.toDataURL("image/png"),
    rimUrl: rCanvas.toDataURL("image/png"),
    scale,
    size,
  };
}
