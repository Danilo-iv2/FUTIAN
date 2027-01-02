import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createR2PresignedPutUrl } from "@/lib/r2";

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
      return NextResponse.json({ error: "Database not configured" }, { status: 503 });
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
      .select("role, contributor_status, suspended")
      .eq("id", userData.user.id)
      .maybeSingle();

    const isAllowed =
      profile &&
      !profile.suspended &&
      (profile.role === "admin" ||
        (profile.role === "contributor" &&
          profile.contributor_status === "approved"));

    if (!isAllowed) {
      return NextResponse.json(
        { error: "Only Admins and Approved Contributors can upload Library files." },
        { status: 403 }
      );
    }

    const body = (await req.json()) as {
      fileName?: string;
      contentType?: string;
      folder?: string;
    };

    const rawName = (body.fileName || "file").replace(/[^a-zA-Z0-9._-]/g, "_");
    const folder = (body.folder || "library").replace(/[^a-zA-Z0-9_-]/g, "");
    const contentType = body.contentType || "application/octet-stream";
    const objectKey = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${rawName}`;

    const { uploadUrl, publicUrl } = createR2PresignedPutUrl({
      objectKey,
      contentType,
      expiresInSeconds: 300,
    });

    return NextResponse.json({
      uploadUrl,
      publicUrl,
      objectKey,
      contentType,
    });
  } catch (err) {
    console.error("r2-presign error:", err);
    return NextResponse.json(
      { error: "Could not prepare Cloudflare R2 upload." },
      { status: 500 }
    );
  }
}
