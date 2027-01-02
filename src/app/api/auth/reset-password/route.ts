import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const railwayUrl = process.env.RAILWAY_API_URL?.replace(/\/$/, "");
    if (railwayUrl) {
      try {
        const railwayRes = await fetch(`${railwayUrl}/api/auth/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: rawBody,
        });
        const railwayData = await railwayRes.json().catch(() => ({}));
        return NextResponse.json(railwayData, { status: railwayRes.status });
      } catch (e) {
        console.warn("Railway reset-password fallback:", e);
      }
    }

    const body = JSON.parse(rawBody || "{}") as {
      email?: string;
      code?: string;
      newPassword?: string;
    };
    const email = (body.email || "").trim().toLowerCase();
    const code = (body.code || "").replace(/\D/g, "");
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

    if (!email || code.length !== 6) {
      return NextResponse.json(
        { error: "Invalid verification code." },
        { status: 400 }
      );
    }
    if (newPassword.length < 6 || newPassword.trim().length === 0) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters." },
        { status: 400 }
      );
    }

    const sb = getSupabaseServerClient();
    const secret = process.env.FUTIAN_BACKEND_SECRET;
    if (!sb || !secret) {
      return NextResponse.json(
        { error: "Password reset service is not configured yet." },
        { status: 503 }
      );
    }

    const codeHash = crypto
      .createHash("sha256")
      .update(`${email}:${code}`)
      .digest("hex");

    const { data: rpcRes, error: rpcErr } = await sb.rpc(
      "futian_complete_password_reset",
      {
        p_email: email,
        p_code_hash: codeHash,
        p_new_password: newPassword,
        p_secret: secret,
      }
    );

    if (rpcErr || !rpcRes?.ok) {
      return NextResponse.json(
        {
          error:
            rpcRes?.error ||
            "Could not reset password. Please request a new code.",
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("reset-password error:", err);
    return NextResponse.json(
      { error: "Could not reset password. Please try again." },
      { status: 500 }
    );
  }
}
