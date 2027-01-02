import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { getSupabaseServerClient } from "@/lib/supabase";

interface IncomingMessage {
  role: "user" | "assistant";
  content: string;
}

const FUTIAN_SYSTEM_PROMPT = `You are FUTIAN (Federal University of Technology Intelligent Assistant Network), an independent, helpful, and student-friendly AI assistant created for students of the Federal University of Technology, Ikot Abasi (FUTIA) and beyond.

Guidelines:
- Answer clearly, concisely, and accurately for both academic/campus questions and general knowledge.
- Be honest when you do not have real-time official university data (such as exact exam dates, portal fees, or departmental memos) and advise students to double-check on portal.futia.edu.ng or futia.edu.ng.
- Remember FUTIAN is an independent student-built platform and not an official university authority.
- Keep formatting clean and easy to read on both mobile and desktop screens.`;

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

    // Enforce Admin-configured daily AI limits (Guest: 3, Free: 5, Premium: 15)
    if (sb && backendSecret) {
      const { data: quota } = await sb.rpc("futian_check_ai_quota", {
        p_user_id: validUserId,
        p_client_key: ip,
        p_secret: backendSecret,
      });

      if (quota && quota.allowed === false) {
        const tier = String(quota.tier || "guest");
        const limit = Number(quota.limit || 3);
        let msg = `You've reached your daily limit of ${limit} AI questions.`;
        if (tier === "guest") {
          msg = `You've used all ${limit} free guest questions for today. Sign up for more daily questions or upgrade to Premium.`;
        } else if (tier === "free") {
          msg = `You've used all ${limit} free questions for today. Upgrade to FUTIAN Premium for more daily questions and unlimited Library downloads.`;
        }
        return NextResponse.json(
          { error: msg, quotaExceeded: true, quota },
          { status: 429 }
        );
      }
    }

    // Forward to Railway backend when configured
    const railwayUrl = process.env.RAILWAY_API_URL?.replace(/\/$/, "");
    if (railwayUrl) {
      try {
        const railwayRes = await fetch(`${railwayUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: rawBody,
        });
        const railwayData = await railwayRes.json().catch(() => ({}));
        if (railwayRes.ok && railwayData?.reply) {
          return NextResponse.json(railwayData);
        }
      } catch (e) {
        console.warn("Railway chat fallback to direct xAI:", e);
      }
    }

    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "AI service is not configured yet." },
        { status: 503 }
      );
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

    let systemPrompt = FUTIAN_SYSTEM_PROMPT;
    if (body.studentContext?.department || body.studentContext?.school) {
      const details = [
        body.studentContext.school,
        body.studentContext.department,
        body.studentContext.level ? `${body.studentContext.level} Level` : null,
      ]
        .filter(Boolean)
        .join(", ");
      systemPrompt += `\n\nCurrent student profile context: ${details}. Tailor academic examples when helpful.`;
    }

    const baseUrl = (process.env.XAI_BASE_URL || "https://api.x.ai/v1").replace(
      /\/$/,
      ""
    );
    const model = process.env.XAI_MODEL || "grok-4.20-0309-non-reasoning";

    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt },
          ...sanitized,
        ],
        temperature: 0.6,
        stream: false,
      }),
    });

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
      // Approximate blended xAI non-reasoning pricing ($2 / 1M input, $6 / 1M output)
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
      });
    }

    return NextResponse.json({ reply });
  } catch (err) {
    console.error("Chat API error:", err);
    return NextResponse.json(
      { error: "Something went wrong while contacting FUTIAN AI." },
      { status: 500 }
    );
  }
}
