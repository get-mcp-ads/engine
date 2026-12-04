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
          background: "#0A0A0A",
          borderRadius: 40,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 30 }}>
          <div style={{ width: 13, height: 118, background: "#FAFAFA" }} />
          <div style={{ width: 47, height: 47, borderRadius: 47, background: "#FAFAFA" }} />
          <div style={{ width: 13, height: 118, background: "#FAFAFA" }} />
        </div>
      </div>
    ),
    size,
  );
}
