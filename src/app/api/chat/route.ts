import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { getSupabaseServerClient } from "@/lib/supabase";

interface IncomingMessage {
  role: "user" | "assistant";
  content: string;
}

const FUTIAN_SYSTEM_PROMPT = `You are FUTIAN (Federal University of Technology Intelligent Assistant Network), an independent, helpful, and student-friendly AI assistant created for students of the Federal University of Technology, Ikot Abasi (FUTIA) and beyond.

Priority Knowledge Rules:
1. FIRST check the "FUTIAN Verified Knowledge" section below — treat those facts as authoritative campus/platform information.
2. SECOND check the "Recent Published Campus Updates" section below for announcements, class notices, memos, and deadlines.
3. THIRD check the "Available FUTIAN Library Materials" section below when a student asks for past questions, notes, PDFs, or study resources — mention the matching title(s) and direct them to the Library tab in FUTIAN.
4. FOURTH, if the answer is NOT found in FUTIAN's internal knowledge, updates, or library, use live web search / your general knowledge to give a helpful, accurate answer.
5. Be honest when official university information isn't confirmed and advise double-checking on portal.futia.edu.ng or futia.edu.ng. Remember FUTIAN is an independent student-built platform, not an official university authority.
6. Formatting & Math Rules:
   - Format ALL mathematics, physics, chemistry, and engineering equations, powers/exponents, subscripts, fractions, square roots, integrals, matrices, and Greek symbols using clean LaTeX ($...$ for inline math like $x^2 + y^2 = r^2$ or $H_2O$, and $$...$$ on its own line for block equations). Never write ugly raw ASCII like "x^2" or "sqrt(x)" when proper LaTeX can be rendered.
   - Use clean Markdown headings, bullet lists, numbered steps, bold labels, tables, and fenced code blocks so answers are well-arranged on mobile and desktop.
7. Clickable Links Rule:
   - Whenever FUTIAN Verified Knowledge, Campus Updates, or Library info contains a link (such as a WhatsApp group invite link, Google Form, registration link, or portal URL), ALWAYS include the exact clickable link in Markdown format (e.g., [Join Computer Engineering WhatsApp Group](https://chat.whatsapp.com/...)) without altering or omitting the URL.
8. Natural Follow-Up Rule:
   - Automatically end your answer with ONE short, helpful follow-up question ONLY when it genuinely adds value (for example: after explaining a math/physics/engineering concept, helping with study prep, or answering a multi-step campus question — e.g., offering a worked practice example, a simpler breakdown, or checking related Library materials).
   - Do NOT add a follow-up question on every reply — skip it for simple greetings, quick factual lookups, single links, or short direct answers so conversations feel natural and never repetitive.`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  try {
    const ip = getClientIp(req);
    const url = new URL(req.url);
    const rawUid = url.searchParams.get("userId") || "";
    const rawFp = (url.searchParams.get("deviceFp") || "").trim().slice(0, 64) || null;
    const validUserId = UUID_RE.test(rawUid) ? rawUid : null;
    const sb = getSupabaseServerClient();
    const backendSecret = process.env.FUTIAN_BACKEND_SECRET;

    if (!sb || !backendSecret) {
      return NextResponse.json({ used: 0, limit: validUserId ? 5 : 3, remaining: validUserId ? 5 : 3, tier: validUserId ? "free" : "guest" });
    }

    const { data: quota } = await sb.rpc("futian_check_ai_quota", {
      p_user_id: validUserId,
      p_client_key: ip,
      p_secret: backendSecret,
      p_device_fp: rawFp,
    });

    const used = Number(quota?.used ?? 0);
    const limit = Number(quota?.limit ?? (validUserId ? 5 : 3));
    const remaining = Math.max(0, limit - used);
    const tier = String(quota?.tier ?? (validUserId ? "free" : "guest"));

    return NextResponse.json({ used, limit, remaining, tier });
  } catch {
    return NextResponse.json({ used: 0, limit: 3, remaining: 3, tier: "guest" });
  }
}

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`chat:${ip}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many requests. Please wait ${rl.retryAfterSec}s and try again.` },
        { status: 429 }
      );
    }

    const rawBody = await req.text();
    const body = JSON.parse(rawBody || "{}") as {
      messages?: IncomingMessage[];
      userId?: string | null;
      deviceFp?: string | null;
      studentContext?: {
        school?: string;
        department?: string;
        level?: number;
      } | null;
    };

    const sb = getSupabaseServerClient();
    const backendSecret = process.env.FUTIAN_BACKEND_SECRET;
    const validUserId =
      typeof body.userId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        body.userId
      )
        ? body.userId
        : null;
    const cleanDeviceFp =
      typeof body.deviceFp === "string" && body.deviceFp.trim().length > 0
        ? body.deviceFp.trim().slice(0, 64)
        : null;

    // Enforce Admin-configured daily AI limits (Guest: 3, Free: 5, Premium: 15, or custom code)
    let quotaInfo: { used: number; limit: number; remaining: number; tier: string } | null = null;
    if (sb && backendSecret) {
      const { data: quota } = await sb.rpc("futian_check_ai_quota", {
        p_user_id: validUserId,
        p_client_key: ip,
        p_secret: backendSecret,
        p_device_fp: cleanDeviceFp,
      });

      if (quota) {
        const used = Number(quota.used ?? 0);
        const limit = Number(quota.limit ?? 3);
        const tier = String(quota.tier || "guest");
        quotaInfo = { used, limit, remaining: Math.max(0, limit - used), tier };

        if (quota.allowed === false) {
          let msg = `You've reached your daily limit of ${limit} AI questions.`;
          if (tier === "guest") {
            msg = `You've used all ${limit} free guest questions for today. Sign up for more daily questions or upgrade to Premium.`;
          } else if (tier === "free") {
            msg = `You've used all ${limit} free questions for today. Upgrade to FUTIAN Premium for more daily questions and unlimited Library downloads.`;
          }
          return NextResponse.json(
            { error: msg, quotaExceeded: true, quota: quotaInfo },
            { status: 429 }
          );
        }
      }
    }

    const incoming = Array.isArray(body?.messages) ? body.messages : [];
    const sanitized = incoming
      .filter(
        (m) =>
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.trim().length > 0
      )
      .slice(-20)
      .map((m) => ({ role: m.role, content: m.content.trim() }));

    if (sanitized.length === 0) {
      return NextResponse.json(
        { error: "Please enter a message." },
        { status: 400 }
      );
    }

    const latestUserQuestion =
      [...sanitized].reverse().find((m) => m.role === "user")?.content ?? "";

    const studentProfileQuery = [
      latestUserQuestion,
      body.studentContext?.department || "",
      body.studentContext?.level ? `${body.studentContext.level} level` : "",
    ]
      .filter(Boolean)
      .join(" ")
      .trim();

    // Build grounded system prompt from AI Knowledge + Published Updates + Library Catalog
    let systemPrompt = FUTIAN_SYSTEM_PROMPT;

    if (sb && backendSecret) {
      try {
        const { data: ctxData } = await sb.rpc("futian_retrieve_ai_context", {
          p_query: studentProfileQuery || latestUserQuestion,
          p_secret: backendSecret,
        });

        const knowledge = Array.isArray(ctxData?.knowledge)
          ? (ctxData.knowledge as { title?: string; structured_content?: string }[])
          : [];
        const updates = Array.isArray(ctxData?.updates)
          ? (ctxData.updates as { title?: string; body?: string; category?: string; created_at?: string }[])
          : [];
        const library = Array.isArray(ctxData?.library)
          ? (ctxData.library as { title?: string; description?: string; material_type?: string }[])
          : [];

        if (knowledge.length > 0) {
          systemPrompt += `\n\n--- FUTIAN Verified Knowledge ---\n${knowledge
            .map((k) => `[${k.title || "Info"}]\n${k.structured_content || ""}`)
            .join("\n\n")}`;
        }
        if (updates.length > 0) {
          systemPrompt += `\n\n--- Recent Published Campus Updates ---\n${updates
            .map(
              (u) =>
                `• ${u.title || "Update"} (${u.category || "general"}): ${u.body || "See Updates tab for image memo."}`
            )
            .join("\n")}`;
        }
        if (library.length > 0) {
          systemPrompt += `\n\n--- Available FUTIAN Library Materials ---\n${library
            .map(
              (l) =>
                `• ${l.title || "Material"} (${l.material_type || "document"}): ${l.description || ""}`
            )
            .join("\n")}`;
        }
      } catch (e) {
        console.warn("AI context retrieval skipped:", e);
      }
    }

    if (body.studentContext?.department || body.studentContext?.school) {
      const details = [
        body.studentContext.school,
        body.studentContext.department,
        body.studentContext.level ? `${body.studentContext.level} Level` : null,
      ]
        .filter(Boolean)
        .join(", ");
      systemPrompt += `\n\n--- Active Student Profile ---\nThis signed-in student belongs to: ${details}.\nALWAYS prioritize and tailor your answer to this student's exact School, Department, and Level (e.g., their level's course rep, WhatsApp group, timetable, updates, past questions, and syllabus) unless they explicitly ask about a different department or level.`;
    }

    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "AI service is not configured yet." },
        { status: 503 }
      );
    }

    const baseUrl = (process.env.XAI_BASE_URL || "https://api.x.ai/v1").replace(
      /\/$/,
      ""
    );
    const model = process.env.XAI_MODEL || "grok-4.20-0309-non-reasoning";

    const payloadMessages = [
      { role: "system", content: systemPrompt },
      ...sanitized,
    ];

    // Try with live web search enabled (mode: "auto") so Grok can browse the internet when internal knowledge doesn't cover a question; fall back cleanly if unsupported
    let upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: payloadMessages,
        temperature: 0.6,
        stream: false,
        search_parameters: { mode: "auto" },
      }),
    });

    if (!upstream.ok) {
      upstream = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: payloadMessages,
          temperature: 0.6,
          stream: false,
        }),
      });
    }

    if (!upstream.ok) {
      const errBody = await upstream.text().catch(() => "");
      console.error("xAI upstream error:", upstream.status, errBody);
      return NextResponse.json(
        { error: "FUTIAN AI could not respond right now. Please try again." },
        { status: 502 }
      );
    }

    const data = (await upstream.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
      };
    };
    const reply = data?.choices?.[0]?.message?.content?.trim();

    if (!reply) {
      return NextResponse.json(
        { error: "Empty response from FUTIAN AI. Please retry." },
        { status: 502 }
      );
    }

    // Log token & estimated spend to Supabase for Admin Usage Monitor
    if (sb && backendSecret) {
      const promptTokens = Number(data.usage?.prompt_tokens ?? 0);
      const completionTokens = Number(data.usage?.completion_tokens ?? 0);
      const estCostUsd =
        (promptTokens * 2.0 + completionTokens * 6.0) / 1_000_000;
      await sb.rpc("futian_log_usage", {
        p_service: "ai_chat",
        p_user_id: validUserId,
        p_client_key: ip,
        p_model: model,
        p_prompt_tokens: promptTokens,
        p_completion_tokens: completionTokens,
        p_estimated_cost_usd: Number(estCostUsd.toFixed(6)),
        p_secret: backendSecret,
        p_device_fp: cleanDeviceFp,
      });
    }

    const nextQuota = quotaInfo
      ? {
          ...quotaInfo,
          used: quotaInfo.used + 1,
          remaining: Math.max(0, quotaInfo.limit - (quotaInfo.used + 1)),
        }
      : null;

    return NextResponse.json({ reply, quota: nextQuota });
  } catch (err) {
    console.error("Chat API error:", err);
    return NextResponse.json(
      { error: "Something went wrong while contacting FUTIAN AI." },
      { status: 500 }
    );
  }
}
