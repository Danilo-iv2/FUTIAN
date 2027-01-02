import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
    const backendSecret = process.env.FUTIAN_BACKEND_SECRET;

    if (!token || !supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json({ error: "Please log in first." }, { status: 401 });
    }
    if (!paystackSecret || !backendSecret) {
      return NextResponse.json(
        { error: "Paystack payment is not configured yet." },
        { status: 503 }
      );
    }

    const sb = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data: userRes, error: authErr } = await sb.auth.getUser(token);
    if (authErr || !userRes?.user) {
      return NextResponse.json({ error: "Session expired. Please log in again." }, { status: 401 });
    }

    const user = userRes.user;
    const { data: settingsRow } = await sb
      .from("platform_settings")
      .select("value")
      .eq("key", "pricing_and_limits")
      .maybeSingle();

    const settingsVal = (settingsRow?.value ?? {}) as {
      premiumFeeNgn?: number;
      premiumDays?: number;
    };
    const premiumFeeNgn = Math.max(100, Number(settingsVal.premiumFeeNgn ?? 5000));
    const premiumDays = Math.max(1, Number(settingsVal.premiumDays ?? 30));
    const amountKobo = Math.round(premiumFeeNgn * 100);

    const origin =
      req.headers.get("origin") ||
      `https://${req.headers.get("host") || "futian-redesign.vercel.app"}`;
    const reference = `FUTIAN-PREM-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

    const psRes = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${paystackSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: user.email,
        amount: amountKobo,
        currency: "NGN",
        reference,
        callback_url: `${origin}/?paystack_verify=1`,
        metadata: {
          user_id: user.id,
          purpose: "premium_subscription",
          premium_days: premiumDays,
        },
      }),
    });

    const psData = (await psRes.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: { authorization_url?: string; reference?: string };
    };

    if (!psRes.ok || !psData.status || !psData.data?.authorization_url) {
      return NextResponse.json(
        { error: psData.message || "Could not start Paystack checkout." },
        { status: 502 }
      );
    }

    await sb.rpc("futian_record_paystack_init", {
      p_user_id: user.id,
      p_email: user.email || "",
      p_purpose: "premium_subscription",
      p_reference: reference,
      p_amount_kobo: amountKobo,
      p_secret: backendSecret,
    });

    return NextResponse.json({
      authorizationUrl: psData.data.authorization_url,
      reference,
      amountNgn: premiumFeeNgn,
      premiumDays,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Payment initialization failed." },
      { status: 500 }
    );
  }
}
