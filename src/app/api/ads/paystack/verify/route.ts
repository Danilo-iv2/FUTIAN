import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sendBrevoEmail } from "@/lib/brevo";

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
      auth: { persistSession: false, autoRefreshToken: false },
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
      };
    };

    if (!psRes.ok || !psData.status || psData.data?.status !== "success") {
      return NextResponse.json(
        { error: psData.message || "Payment was not completed." },
        { status: 402 }
      );
    }

    const { data: rpcRes, error: rpcErr } = await sb.rpc("futian_complete_paystack_ad", {
      p_reference: reference,
      p_amount_kobo: Number(psData.data.amount ?? 0),
      p_raw_payload: psData.data,
      p_secret: backendSecret,
    });

    if (rpcErr || !rpcRes?.ok) {
      return NextResponse.json(
        { error: rpcErr?.message || rpcRes?.error || "Could not submit campaign for review." },
        { status: 500 }
      );
    }

    // Notify Admin via Brevo that a new paid ad campaign is waiting for review
    const amountNgn = Math.round(Number(rpcRes.amountKobo ?? 0) / 100);
    const placementLabel =
      rpcRes.placement === "both"
        ? "Both Slots (Sidebar + Post-Welcome Modal)"
        : rpcRes.placement === "welcome-modal"
          ? "Post-Welcome Modal"
          : "Sidebar Card";

    void sendBrevoEmail({
      toEmail: "hellofutian@gmail.com",
      toName: "FUTIAN Admin",
      subject: `New Paid Ad Campaign Pending Review: ${rpcRes.title || "Untitled"}`,
      htmlContent: `<p>A new paid ad campaign has been submitted on <strong>FUTIAN Ad Center</strong> and is waiting for your approval.</p>
<ul>
  <li><strong>Sponsor:</strong> ${String(rpcRes.sponsorName || "")}</li>
  <li><strong>Email:</strong> ${String(rpcRes.advertiserEmail || "")}</li>
  <li><strong>Headline:</strong> ${String(rpcRes.title || "")}</li>
  <li><strong>Placement:</strong> ${placementLabel}</li>
  <li><strong>Duration:</strong> ${Number(rpcRes.durationDays ?? 7)} day(s)</li>
  <li><strong>Amount Paid:</strong> ₦${amountNgn.toLocaleString()}</li>
</ul>
<p>Open your Admin Console → <strong>Ads</strong> tab to preview and approve it.</p>`,
      textContent: `New Paid Ad Campaign Pending Review\nSponsor: ${rpcRes.sponsorName}\nEmail: ${rpcRes.advertiserEmail}\nHeadline: ${rpcRes.title}\nPlacement: ${placementLabel}\nDuration: ${rpcRes.durationDays} days\nPaid: NGN ${amountNgn.toLocaleString()}\n\nOpen your Admin Console -> Ads tab to preview and approve.`,
    }).catch(() => {});

    return NextResponse.json({
      ok: true,
      adId: rpcRes.adId,
      title: rpcRes.title,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Verification failed." },
      { status: 500 }
    );
  }
}
