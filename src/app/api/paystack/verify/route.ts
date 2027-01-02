import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const paystackSecret = process.env.PAYSTACK_SECRET_KEY;
    const backendSecret = process.env.FUTIAN_BACKEND_SECRET;

    if (!token || !supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!paystackSecret || !backendSecret) {
      return NextResponse.json(
        { error: "Paystack verification is not configured." },
        { status: 503 }
      );
    }

    const body = (await req.json().catch(() => null)) as { reference?: string } | null;
    const reference = (body?.reference || "").trim();
    if (!reference) {
      return NextResponse.json({ error: "Missing payment reference." }, { status: 400 });
    }

    const sb = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data: userRes, error: authErr } = await sb.auth.getUser(token);
    if (authErr || !userRes?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const psRes = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: {
          Authorization: `Bearer ${paystackSecret}`,
        },
      }
    );

    const psData = (await psRes.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: {
        status?: string;
        amount?: number;
        reference?: string;
        metadata?: { user_id?: string };
      };
    };

    if (!psRes.ok || !psData.status || psData.data?.status !== "success") {
      return NextResponse.json(
        { error: psData.message || "Payment was not completed." },
        { status: 402 }
      );
    }

    const { data: rpcRes, error: rpcErr } = await sb.rpc(
      "futian_complete_paystack_premium",
      {
        p_reference: reference,
        p_amount_kobo: Number(psData.data.amount ?? 0),
        p_raw_payload: psData.data,
        p_secret: backendSecret,
      }
    );

    if (rpcErr || !rpcRes?.ok) {
      return NextResponse.json(
        { error: rpcErr?.message || rpcRes?.error || "Could not activate Premium." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      days: Number(rpcRes.days ?? 30),
      expiresAt: rpcRes.expiresAt ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Verification failed." },
      { status: 500 }
    );
  }
}
