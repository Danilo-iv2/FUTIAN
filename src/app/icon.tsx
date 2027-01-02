import { ImageResponse } from "next/og";

export const size = { width: 192, height: 192 };
export const contentType = "image/png";

export default function Icon() {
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
          borderRadius: "42px",
          color: "#ffffff",
          fontSize: "64px",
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
