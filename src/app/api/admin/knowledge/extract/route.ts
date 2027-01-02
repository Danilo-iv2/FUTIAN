import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { extractText } from "unpdf";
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
      .select("role, suspended")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (!profile || profile.role !== "admin" || profile.suspended) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const form = await req.formData();
    const mode = String(form.get("mode") || "text") as "qa" | "text" | "pdf" | "image";
    const title = String(form.get("title") || "").trim();
    const question = String(form.get("question") || "").trim();
    const answer = String(form.get("answer") || "").trim();
    const rawText = String(form.get("rawText") || "").trim();
    const existingContent = String(form.get("existingContent") || "").trim();
    const file = form.get("file");

    const baseInstruction = existingContent
      ? `You are the FUTIAN Knowledge Curator. You are UPDATING an existing AI Knowledge entry titled "${title || "Untitled"}".
Existing training data:
"""
${existingContent}
"""

Merge the NEW information below into the existing training data. Keep accurate existing facts, update any outdated facts with the new information, remove duplicates, and output clean, well-structured, concise plain-text training facts (bullet points and/or Q&A pairs) that an AI assistant can reliably quote when answering FUTIA students. Output ONLY the final structured training data — no intro or closing remarks.`
      : `You are the FUTIAN Knowledge Curator. Convert the provided campus/academic information titled "${title || "Untitled"}" into clean, well-structured, factual plain-text training data (clear bullet points and/or Q&A pairs) so the FUTIAN AI assistant can answer student questions accurately. Preserve every exact date, name, code, fee, venue, rule, and detail without inventing anything. Output ONLY the structured training data — no intro or closing remarks.`;

    let userMessagesContent:
      | string
      | Array<
          | { type: "text"; text: string }
          | { type: "image_url"; image_url: { url: string; detail: "high" } }
        >;

    if (mode === "qa") {
      if (!question || !answer) {
        return NextResponse.json(
          { error: "Please enter both a Question and an Answer." },
          { status: 400 }
        );
      }
      userMessagesContent = `New Q&A Entry:\nQuestion: ${question}\nAnswer: ${answer}`;
    } else if (mode === "text") {
      if (!rawText) {
        return NextResponse.json(
          { error: "Please enter the information text." },
          { status: 400 }
        );
      }
      userMessagesContent = `New Information:\n${rawText}`;
    } else if (mode === "pdf") {
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "Please attach a PDF file." },
          { status: 400 }
        );
      }
      if (
        !file.name.toLowerCase().endsWith(".pdf") &&
        file.type !== "application/pdf"
      ) {
        return NextResponse.json(
          { error: "Only PDF files are accepted in PDF mode." },
          { status: 400 }
        );
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const extracted = await extractText(bytes, { mergePages: true });
      const pdfText = String(extracted.text ?? "").trim();

      if (!pdfText) {
        return NextResponse.json(
          {
            error:
              "Could not extract text from this PDF (it may be a scanned image PDF). Try uploading a screenshot/image of the page in Image mode.",
          },
          { status: 400 }
        );
      }
      userMessagesContent = `Extracted PDF Text (${file.name}):\n${pdfText.slice(0, 45000)}`;
    } else if (mode === "image") {
      if (!(file instanceof File) || !file.type.startsWith("image/")) {
        return NextResponse.json(
          { error: "Please attach an image file (original, uncompressed)." },
          { status: 400 }
        );
      }
      // Keep original uncompressed image bytes so Grok Vision reads every tiny detail sharply
      const buf = Buffer.from(await file.arrayBuffer());
      const dataUrl = `data:${file.type};base64,${buf.toString("base64")}`;
      userMessagesContent = [
        {
          type: "text",
          text: "Read every word, date, number, table, heading, and detail in this original image carefully and convert it into clean, structured training data.",
        },
        {
          type: "image_url",
          image_url: { url: dataUrl, detail: "high" },
        },
      ];
    } else {
      return NextResponse.json({ error: "Invalid mode." }, { status: 400 });
    }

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
          { role: "system", content: baseInstruction },
          { role: "user", content: userMessagesContent },
        ],
        temperature: 0.2,
        stream: false,
      }),
    });

    if (!upstream.ok) {
      const errBody = await upstream.text().catch(() => "");
      console.error("xAI knowledge extract error:", upstream.status, errBody);
      return NextResponse.json(
        { error: "Grok AI could not process this input right now. Please try again." },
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

    return NextResponse.json({ structuredContent });
  } catch (err) {
    console.error("knowledge/extract error:", err);
    return NextResponse.json(
      { error: "Failed to process training data." },
      { status: 500 }
    );
  }
}
