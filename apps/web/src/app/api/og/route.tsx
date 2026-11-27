import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";

export const runtime = "edge";

/** A single product card; removed ecosystem products have no separate cards. */
export async function GET(req: NextRequest) {
  const page = new URL(req.url).searchParams.get("page");
  const subtitle = page === "about" ? "About the messenger" : "Communication platform";
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: "80px", backgroundColor: "#10131c", color: "#f5f7ff" }}>
      <div style={{ display: "flex", fontSize: 28, fontWeight: 700, color: "#38c7e1", letterSpacing: 5 }}>TZ.CONNECT</div>
      <div style={{ display: "flex", fontSize: 88, fontWeight: 800, marginTop: 30 }}>TZ Connect</div>
      <div style={{ display: "flex", width: 140, height: 4, backgroundColor: "#38c7e1", marginTop: 28, marginBottom: 28 }} />
      <div style={{ display: "flex", fontSize: 30, color: "#c7d0e4" }}>{subtitle}</div>
    </div>,
    { width: 1200, height: 630 },
  );
}
