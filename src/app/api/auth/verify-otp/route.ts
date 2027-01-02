import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const railwayUrl = process.env.RAILWAY_API_URL?.replace(/\/$/, "");
    if (railwayUrl) {
      try {
        const railwayRes = await fetch(`${railwayUrl}/api/auth/verify-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: rawBody,
        });
        const railwayData = await railwayRes.json().catch(() => ({}));
        return NextResponse.json(railwayData, { status: railwayRes.status });
      } catch (e) {
        console.warn("Railway verify-otp fallback:", e);
      }
    }

    const body = JSON.parse(rawBody || "{}") as { email?: string; code?: string };
    const email = (body.email || "").trim().toLowerCase();
    const code = (body.code || "").replace(/\D/g, "");
    if (!email || code.length !== 6) {
      return NextResponse.json(
        { error: "Enter the 6-digit verification code." },
        { status: 400 }
      );
    }

    const sb = getSupabaseServerClient();
    const secret = process.env.FUTIAN_BACKEND_SECRET;
    if (!sb || !secret) {
      return NextResponse.json(
        { error: "Verification service is not configured yet." },
        { status: 503 }
      );
    }

    const codeHash = crypto
      .createHash("sha256")
      .update(`${email}:${code}`)
      .digest("hex");

    const { data: rpcRes, error: rpcErr } = await sb.rpc(
      "futian_verify_reset_otp",
      {
        p_email: email,
        p_code_hash: codeHash,
        p_secret: secret,
      }
    );

    if (rpcErr || !rpcRes?.ok) {
      return NextResponse.json(
        { error: rpcRes?.error || "Invalid or expired 6-digit code." },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("verify-otp error:", err);
    return NextResponse.json(
      { error: "Could not verify code. Please try again." },
      { status: 500 }
    );
  }
}
