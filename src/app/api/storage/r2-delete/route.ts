import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { deleteR2ObjectsByUrls } from "@/lib/r2";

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
    });

    const { data: userRes, error: authErr } = await sb.auth.getUser(token);
    if (authErr || !userRes?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { data: prof } = await sb
      .from("profiles")
      .select("role, contributor_status, suspended")
      .eq("id", userRes.user.id)
      .maybeSingle();

    const allowed =
      prof &&
      !prof.suspended &&
      (prof.role === "admin" ||
        (prof.role === "contributor" && prof.contributor_status === "approved"));

    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = (await req.json().catch(() => null)) as { urls?: unknown } | null;
    const urls = Array.isArray(body?.urls)
      ? body.urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0).slice(0, 30)
      : [];

    if (urls.length === 0) {
      return NextResponse.json({ deleted: 0 });
    }

    const deleted = await deleteR2ObjectsByUrls(urls);
    return NextResponse.json({ deleted });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete R2 objects." },
      { status: 500 }
    );
  }
}
