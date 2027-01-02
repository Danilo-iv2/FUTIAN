import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(145deg, #16161a 0%, #09090b 100%)",
          color: "#ffffff",
          fontSize: "60px",
          fontWeight: 900,
          letterSpacing: "0.06em",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        FUT
      </div>
    ),
    { ...size }
  );
}
