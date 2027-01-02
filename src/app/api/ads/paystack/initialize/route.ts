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

    const body = (await req.json().catch(() => null)) as { adId?: string } | null;
    const adId = (body?.adId || "").trim();
    if (!adId) {
      return NextResponse.json({ error: "Missing campaign ID." }, { status: 400 });
    }

    const sb = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userRes, error: authErr } = await sb.auth.getUser(token);
    if (authErr || !userRes?.user) {
      return NextResponse.json(
        { error: "Session expired. Please log in again." },
        { status: 401 }
      );
    }
    const user = userRes.user;

    const { data: adRow, error: adErr } = await sb
      .from("ads")
      .select("id, advertiser_id, placement, duration_days, status, title, sponsor_name")
      .eq("id", adId)
      .eq("advertiser_id", user.id)
      .maybeSingle();

    if (adErr || !adRow) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }
    if (adRow.status !== "pending_payment") {
      return NextResponse.json(
        { error: "This campaign has already been paid for." },
        { status: 400 }
      );
    }

    const { data: settingsRow } = await sb
      .from("platform_settings")
      .select("value")
      .eq("key", "pricing_and_limits")
      .maybeSingle();

    const settingsVal = (settingsRow?.value ?? {}) as {
      sidebarAdRateNgn?: number;
      welcomeModalAdRateNgn?: number;
      bothSlotsDiscountPct?: number;
    };

    const sidebarPerDay = Math.max(100, Number(settingsVal.sidebarAdRateNgn ?? 3000));
    const modalPerDay = Math.max(100, Number(settingsVal.welcomeModalAdRateNgn ?? 5000));
    const bundleDiscountPct = Math.min(
      50,
      Math.max(0, Number(settingsVal.bothSlotsDiscountPct ?? 10))
    );
    const durationDays = Math.min(90, Math.max(1, Number(adRow.duration_days ?? 7)));

    const dailyRate =
      adRow.placement === "welcome-modal"
        ? modalPerDay
        : adRow.placement === "both"
          ? Math.round((sidebarPerDay + modalPerDay) * (1 - bundleDiscountPct / 100))
          : sidebarPerDay;

    const totalNgn = dailyRate * durationDays;
    const amountKobo = Math.round(totalNgn * 100);

    const origin =
      req.headers.get("origin") ||
      `https://${req.headers.get("host") || "futian-redesign.vercel.app"}`;
    const reference = `FUTIAN-AD-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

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
        callback_url: `${origin}/ad-center?paystack_ad_verify=1`,
        metadata: {
          user_id: user.id,
          purpose: "ad_campaign",
          ad_id: adRow.id,
          placement: adRow.placement,
          duration_days: durationDays,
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

    // Bind reference & exact server-computed amount onto the pending ad row
    const { error: updErr } = await sb
      .from("ads")
      .update({
        paystack_reference: reference,
        amount_kobo: amountKobo,
      })
      .eq("id", adRow.id)
      .eq("advertiser_id", user.id);

    if (updErr) {
      return NextResponse.json(
        { error: updErr.message || "Could not link payment reference to campaign." },
        { status: 500 }
      );
    }

    await sb.rpc("futian_record_paystack_init", {
      p_user_id: user.id,
      p_email: user.email || "",
      p_purpose: "ad_campaign",
      p_reference: reference,
      p_amount_kobo: amountKobo,
      p_secret: backendSecret,
    });

    return NextResponse.json({
      authorizationUrl: psData.data.authorization_url,
      reference,
      amountNgn: totalNgn,
      durationDays,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Ad payment initialization failed." },
      { status: 500 }
    );
  }
}
