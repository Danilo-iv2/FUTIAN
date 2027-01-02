import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sendBrevoEmail } from "@/lib/brevo";

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!token || !supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const sb = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userRes, error: authErr } = await sb.auth.getUser(token);
    if (authErr || !userRes?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => null)) as {
      title?: string;
      sponsorName?: string;
      placement?: string;
    } | null;

    const title = (body?.title || "Updated Ad Campaign").slice(0, 140);
    const sponsorName = (body?.sponsorName || userRes.user.email || "Advertiser").slice(0, 100);
    const placementLabel =
      body?.placement === "both"
        ? "Both Slots (Sidebar + Post-Welcome Modal)"
        : body?.placement === "welcome-modal"
          ? "Post-Welcome Modal"
          : "Sidebar Card";

    void sendBrevoEmail({
      toEmail: "hellofutian@gmail.com",
      toName: "FUTIAN Admin",
      subject: `Resubmitted Ad Ready for Review: ${title}`,
      htmlContent: `<p>An advertiser has edited and resubmitted a previously rejected paid ad campaign on <strong>FUTIAN Ad Center</strong>.</p>
<ul>
  <li><strong>Sponsor:</strong> ${sponsorName}</li>
  <li><strong>Email:</strong> ${userRes.user.email}</li>
  <li><strong>Headline:</strong> ${title}</li>
  <li><strong>Placement:</strong> ${placementLabel}</li>
</ul>
<p>Open your Admin Console → <strong>Ads</strong> tab to review and approve.</p>`,
      textContent: `Resubmitted Ad Ready for Review\nSponsor: ${sponsorName}\nEmail: ${userRes.user.email}\nHeadline: ${title}\nPlacement: ${placementLabel}\n\nOpen your Admin Console -> Ads tab to review and approve.`,
    }).catch(() => {});

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
