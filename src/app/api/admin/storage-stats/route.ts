import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getR2BucketUsageStats } from "@/lib/r2";

export async function GET(req: NextRequest) {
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
    });

    const { data: userRes, error: authErr } = await sb.auth.getUser(token);
    if (authErr || !userRes?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: prof } = await sb
      .from("profiles")
      .select("role, suspended")
      .eq("id", userRes.user.id)
      .maybeSingle();

    if (!prof || prof.role !== "admin" || prof.suspended) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const startOfTodayIso = new Date(
      new Date().setUTCHours(0, 0, 0, 0)
    ).toISOString();

    const [
      r2Stats,
      dbSizeRes,
      brevoTodayCount,
      profilesCount,
      chatSessionsCount,
      chatMessagesCount,
      libraryCount,
      updatesCount,
      knowledgeCount,
      adsCount,
      paymentsCount,
      usageCount,
    ] = await Promise.all([
      getR2BucketUsageStats(),
      sb.rpc("futian_get_db_size_bytes"),
      sb
        .from("usage_logs")
        .select("*", { count: "exact", head: true })
        .eq("service", "brevo_email")
        .gte("created_at", startOfTodayIso),
      sb.from("profiles").select("*", { count: "exact", head: true }).neq("role", "admin"),
      sb.from("chat_sessions").select("*", { count: "exact", head: true }),
      sb.from("chat_messages").select("*", { count: "exact", head: true }),
      sb.from("library_items").select("*", { count: "exact", head: true }),
      sb.from("updates").select("*", { count: "exact", head: true }),
      sb.from("ai_knowledge").select("*", { count: "exact", head: true }),
      sb.from("ads").select("*", { count: "exact", head: true }),
      sb.from("payments").select("*", { count: "exact", head: true }),
      sb.from("usage_logs").select("*", { count: "exact", head: true }),
    ]);

    return NextResponse.json({
      r2: r2Stats,
      supabase: {
        dbSizeBytes: Number(dbSizeRes.data ?? 0),
        dbFreeTierBytes: 500 * 1024 * 1024, // 500 MB Supabase Free Tier
        authFreeTierUsers: 50000, // 50,000 MAU Free Tier
        profiles: profilesCount.count ?? 0,
        chatSessions: chatSessionsCount.count ?? 0,
        chatMessages: chatMessagesCount.count ?? 0,
        libraryItems: libraryCount.count ?? 0,
        updates: updatesCount.count ?? 0,
        aiKnowledge: knowledgeCount.count ?? 0,
        ads: adsCount.count ?? 0,
        payments: paymentsCount.count ?? 0,
        usageLogs: usageCount.count ?? 0,
      },
      brevo: {
        todaySent: brevoTodayCount.count ?? 0,
        dailyFreeLimit: 300, // 300 emails/day Brevo Free Tier
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load storage stats." },
      { status: 500 }
    );
  }
}
