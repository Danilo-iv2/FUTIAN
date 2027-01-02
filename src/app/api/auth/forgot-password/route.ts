import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { sendBrevoEmail } from "@/lib/brevo";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { getSupabaseServerClient } from "@/lib/supabase";

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`otp:${ip}`, 5, 15 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many reset code requests. Please wait a few minutes and try again." },
        { status: 429 }
      );
    }

    const rawBody = await req.text();
    const railwayUrl = process.env.RAILWAY_API_URL?.replace(/\/$/, "");
    if (railwayUrl) {
      try {
        const railwayRes = await fetch(`${railwayUrl}/api/auth/forgot-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: rawBody,
        });
        const railwayData = await railwayRes.json().catch(() => ({}));
        return NextResponse.json(railwayData, { status: railwayRes.status });
      } catch (e) {
        console.warn("Railway forgot-password fallback:", e);
      }
    }

    const body = JSON.parse(rawBody || "{}") as { email?: string };
    const email = (body.email || "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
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

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = crypto
      .createHash("sha256")
      .update(`${email}:${code}`)
      .digest("hex");

    const { data: rpcRes, error: rpcErr } = await sb.rpc(
      "futian_create_reset_otp",
      {
        p_email: email,
        p_code_hash: codeHash,
        p_secret: secret,
      }
    );

    if (rpcErr) {
      console.error("futian_create_reset_otp error:", rpcErr);
      return NextResponse.json(
        { error: "Could not start password reset. Please try again." },
        { status: 500 }
      );
    }

    if (!rpcRes?.ok) {
      return NextResponse.json(
        {
          error:
            rpcRes?.error ||
            "No FUTIAN account found with that email address.",
        },
        { status: 404 }
      );
    }

    const firstName =
      typeof rpcRes.firstName === "string" && rpcRes.firstName
        ? rpcRes.firstName
        : "Student";

    await sendBrevoEmail({
      toEmail: email,
      toName: firstName,
      subject: `${code} is your FUTIAN password reset code`,
      htmlContent: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 28px 24px; background: #f5f5f7; border-radius: 20px; color: #111114;">
          <div style="font-weight: 800; letter-spacing: 0.14em; font-size: 16px; margin-bottom: 18px;">FUTIAN</div>
          <h2 style="margin: 0 0 10px; font-size: 20px; font-weight: 700;">Password Reset Code</h2>
          <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.55; color: #444;">
            Hi ${firstName}, use the 6-digit verification code below to reset your FUTIAN password. This code expires in 15 minutes.
          </p>
          <div style="background: #ffffff; border: 1px solid #e2e2e7; border-radius: 14px; padding: 18px; text-align: center; font-family: monospace; font-size: 30px; font-weight: 800; letter-spacing: 0.28em; color: #111114;">
            ${code}
          </div>
          <p style="margin: 20px 0 0; font-size: 12px; line-height: 1.5; color: #666;">
            If you did not request a password reset, you can safely ignore this email.
          </p>
          <hr style="border: none; border-top: 1px solid #e2e2e7; margin: 20px 0 12px;" />
          <p style="margin: 0; font-size: 11px; color: #888;">
            FUTIAN — Federal University of Technology Intelligent Assistant Network (Independent student-built platform).
          </p>
        </div>
      `,
      textContent: `Hi ${firstName}, your FUTIAN password reset code is ${code}. It expires in 15 minutes.`,
    });

    await sb.rpc("futian_log_usage", {
      p_service: "brevo_email",
      p_user_id: null,
      p_client_key: email,
      p_model: "brevo-otp",
      p_prompt_tokens: 0,
      p_completion_tokens: 0,
      p_estimated_cost_usd: 0,
      p_secret: secret,
    });

    return NextResponse.json({
      ok: true,
      message: `A 6-digit verification code has been sent to ${email}. Check your inbox (and spam folder).`,
    });
  } catch (err) {
    console.error("forgot-password error:", err);
    return NextResponse.json(
      { error: "Failed to send reset code. Please try again." },
      { status: 500 }
    );
  }
}
