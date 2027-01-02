import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sendBrevoEmail } from "@/lib/brevo";
import { getSupabaseServerClient } from "@/lib/supabase";

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anonKey) {
      return NextResponse.json({ error: "Not configured" }, { status: 503 });
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData } = await userClient.auth.getUser(token);
    if (!userData?.user) {
      return NextResponse.json({ error: "Invalid session" }, { status: 401 });
    }

    const { data: profile } = await userClient
      .from("profiles")
      .select("role, suspended")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (!profile || profile.role !== "admin" || profile.suspended) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = (await req.json()) as {
      toEmail?: string;
      toName?: string;
      subject?: string;
      message?: string;
    };

    if (!body.toEmail || !body.subject || !body.message) {
      return NextResponse.json(
        { error: "Missing email fields." },
        { status: 400 }
      );
    }

    await sendBrevoEmail({
      toEmail: body.toEmail,
      toName: body.toName,
      subject: body.subject,
      htmlContent: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px 24px; background: #f5f5f7; border-radius: 20px; color: #111114;">
          <div style="font-weight: 800; letter-spacing: 0.14em; font-size: 16px; margin-bottom: 16px;">FUTIAN</div>
          <h2 style="margin: 0 0 12px; font-size: 19px; font-weight: 700;">${body.subject}</h2>
          <p style="margin: 0; font-size: 14px; line-height: 1.6; color: #333; white-space: pre-line;">${body.message}</p>
          <hr style="border: none; border-top: 1px solid #e2e2e7; margin: 22px 0 12px;" />
          <p style="margin: 0; font-size: 11px; color: #888;">
            FUTIAN — Federal University of Technology Intelligent Assistant Network (Independent student-built platform).
          </p>
        </div>
      `,
      textContent: body.message,
    });

    const sb = getSupabaseServerClient();
    const backendSecret = process.env.FUTIAN_BACKEND_SECRET;
    if (sb && backendSecret) {
      await sb.rpc("futian_log_usage", {
        p_service: "brevo_email",
        p_user_id: userData.user.id,
        p_client_key: "admin-notify",
        p_model: "brevo-smtp",
        p_prompt_tokens: 0,
        p_completion_tokens: 0,
        p_estimated_cost_usd: 0,
        p_secret: backendSecret,
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("admin/notify error:", err);
    return NextResponse.json(
      { error: "Failed to send email notification." },
      { status: 500 }
    );
  }
}
