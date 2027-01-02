import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { extractText } from "unpdf";
import mammoth from "mammoth";
import { getSupabaseServerClient } from "@/lib/supabase";
import { checkRateLimit } from "@/lib/rateLimit";

const MAX_FILES = 10;
const CONTRIBUTOR_DAILY_EXTRACT_LIMIT = 15;

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const xaiKey = process.env.XAI_API_KEY;
    if (!url || !anonKey || !xaiKey) {
      return NextResponse.json({ error: "Service not configured." }, { status: 503 });
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData } = await userClient.auth.getUser(token);
    if (!userData?.user) {
      return NextResponse.json({ error: "Invalid session." }, { status: 401 });
    }

    const { data: profile } = await userClient
      .from("profiles")
      .select("role, contributor_status, suspended")
      .eq("id", userData.user.id)
      .maybeSingle();

    const isAdmin = Boolean(profile && profile.role === "admin" && !profile.suspended);
    const isApprovedContributor = Boolean(
      profile &&
        profile.role === "contributor" &&
        profile.contributor_status === "approved" &&
        !profile.suspended
    );

    if (!isAdmin && !isApprovedContributor) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    // Daily limit (15 generations/day) for Contributors to protect xAI credits
    if (!isAdmin) {
      const rl = checkRateLimit(
        `contrib-extract:${userData.user.id}`,
        CONTRIBUTOR_DAILY_EXTRACT_LIMIT,
        24 * 60 * 60_000
      );
      if (!rl.allowed) {
        return NextResponse.json(
          {
            error: `Daily AI Knowledge limit reached (${CONTRIBUTOR_DAILY_EXTRACT_LIMIT}/day for contributors). Please try again tomorrow.`,
          },
          { status: 429 }
        );
      }
    }

    const form = await req.formData();
    const title = String(form.get("title") || "").trim();
    const textInput = String(form.get("text") || "").trim();
    const existingContent = String(form.get("existingContent") || "").trim();

    const uploadedFiles = form
      .getAll("files")
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);

    if (uploadedFiles.length > MAX_FILES) {
      return NextResponse.json(
        { error: `You can attach a maximum of ${MAX_FILES} files at once.` },
        { status: 400 }
      );
    }

    if (!textInput && uploadedFiles.length === 0) {
      return NextResponse.json(
        { error: "Type some information or attach at least one PDF, document, or image." },
        { status: 400 }
      );
    }

    const contentParts: Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string; detail: "high" } }
    > = [];

    if (textInput) {
      contentParts.push({
        type: "text",
        text: `Admin Text / Notes:\n${textInput}`,
      });
    }

    let hasPdfOrDoc = false;
    let hasImage = false;

    for (const file of uploadedFiles) {
      const lowerName = file.name.toLowerCase();
      const mime = (file.type || "").toLowerCase();

      if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|heic)$/.test(lowerName)) {
        // Send original UNCOMPRESSED image directly to Grok Vision
        hasImage = true;
        const buf = Buffer.from(await file.arrayBuffer());
        const safeMime = mime.startsWith("image/") ? mime : "image/jpeg";
        const dataUrl = `data:${safeMime};base64,${buf.toString("base64")}`;
        contentParts.push({
          type: "text",
          text: `Attached original image (${file.name}) — read every word, date, figure, table, and detail accurately:`,
        });
        contentParts.push({
          type: "image_url",
          image_url: { url: dataUrl, detail: "high" },
        });
      } else if (lowerName.endsWith(".pdf") || mime === "application/pdf") {
        hasPdfOrDoc = true;
        const bytes = new Uint8Array(await file.arrayBuffer());
        const extracted = await extractText(bytes, { mergePages: true });
        const pdfText = String(extracted.text ?? "").trim();
        if (pdfText) {
          contentParts.push({
            type: "text",
            text: `Extracted PDF (${file.name}):\n${pdfText.slice(0, 35000)}`,
          });
        } else {
          contentParts.push({
            type: "text",
            text: `Note: PDF "${file.name}" contained no selectable text (likely scanned images).`,
          });
        }
      } else if (
        lowerName.endsWith(".docx") ||
        mime ===
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      ) {
        hasPdfOrDoc = true;
        const buf = Buffer.from(await file.arrayBuffer());
        const res = await mammoth.extractRawText({ buffer: buf });
        const docText = (res.value || "").trim();
        if (docText) {
          contentParts.push({
            type: "text",
            text: `Extracted Document (${file.name}):\n${docText.slice(0, 35000)}`,
          });
        }
      } else if (
        lowerName.endsWith(".txt") ||
        lowerName.endsWith(".md") ||
        lowerName.endsWith(".csv") ||
        mime.startsWith("text/")
      ) {
        hasPdfOrDoc = true;
        const raw = (await file.text()).trim();
        if (raw) {
          contentParts.push({
            type: "text",
            text: `Attached Text File (${file.name}):\n${raw.slice(0, 35000)}`,
          });
        }
      } else {
        return NextResponse.json(
          {
            error: `Unsupported file "${file.name}". Only PDF, DOCX/TXT documents, and Images are allowed (no video or audio).`,
          },
          { status: 400 }
        );
      }
    }

    const detectedSourceType: "qa" | "text" | "pdf" | "image" = hasPdfOrDoc
      ? "pdf"
      : hasImage
        ? "image"
        : textInput.includes("?")
          ? "qa"
          : "text";

    const systemInstruction = existingContent
      ? `You are the FUTIAN Knowledge Curator. You are UPDATING an existing AI Knowledge entry titled "${title || "Untitled"}".
Existing training data:
"""
${existingContent}
"""

Merge ALL the new text, PDF/document extracts, and image details below into the existing training data. Keep accurate existing facts, update outdated facts with the new info, remove duplicates, and output clean, well-structured plain-text training facts (clear bullet points and/or Q&A pairs) that FUTIAN AI can reliably use to answer student questions. Preserve every exact date, name, fee, venue, code, rule, email, phone number, and FULL URL/WhatsApp group link verbatim. Output ONLY the final structured training data — no intro or closing remarks.`
      : `You are the FUTIAN Knowledge Curator. Read ALL provided text, PDF/document extracts, and original images for the entry titled "${title || "Untitled"}" and produce clean, well-structured, factual plain-text training data (clear bullet points and/or Q&A pairs) so FUTIAN AI can accurately understand and draft natural answers for FUTIA students. Preserve every exact date, name, fee, venue, code, rule, email, phone number, and FULL URL/WhatsApp group link verbatim without inventing anything. Output ONLY the structured training data — no intro or closing remarks.`;

    const baseUrl = (process.env.XAI_BASE_URL || "https://api.x.ai/v1").replace(
      /\/$/,
      ""
    );
    const model = process.env.XAI_MODEL || "grok-4.20-0309-non-reasoning";

    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${xaiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemInstruction },
          { role: "user", content: contentParts },
        ],
        temperature: 0.2,
        stream: false,
      }),
    });

    if (!upstream.ok) {
      const errBody = await upstream.text().catch(() => "");
      console.error("xAI knowledge extract error:", upstream.status, errBody);
      return NextResponse.json(
        { error: "Grok AI could not process these inputs right now. Please try again." },
        { status: 502 }
      );
    }

    const data = (await upstream.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const structuredContent = data?.choices?.[0]?.message?.content?.trim();
    if (!structuredContent) {
      return NextResponse.json(
        { error: "AI returned empty training data. Please try again." },
        { status: 502 }
      );
    }

    // Log token usage for Admin Usage Monitor
    const sb = getSupabaseServerClient();
    const backendSecret = process.env.FUTIAN_BACKEND_SECRET;
    if (sb && backendSecret) {
      const promptTokens = Number(data.usage?.prompt_tokens ?? 0);
      const completionTokens = Number(data.usage?.completion_tokens ?? 0);
      const estCostUsd =
        (promptTokens * 2.0 + completionTokens * 6.0) / 1_000_000;
      await sb.rpc("futian_log_usage", {
        p_service: "ai_chat",
        p_user_id: userData.user.id,
        p_client_key: "admin-knowledge-extract",
        p_model: model,
        p_prompt_tokens: promptTokens,
        p_completion_tokens: completionTokens,
        p_estimated_cost_usd: Number(estCostUsd.toFixed(6)),
        p_secret: backendSecret,
      });
    }

    return NextResponse.json({
      structuredContent,
      sourceType: detectedSourceType,
    });
  } catch (err) {
    console.error("knowledge/extract error:", err);
    return NextResponse.json(
      { error: "Failed to process training data." },
      { status: 500 }
    );
  }
}
