import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.env.PORT || 8080);
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "";
const FUTIAN_BACKEND_SECRET = process.env.FUTIAN_BACKEND_SECRET || "";
const XAI_API_KEY = process.env.XAI_API_KEY || "";
const XAI_BASE_URL = (process.env.XAI_BASE_URL || "https://api.x.ai/v1").replace(
  /\/$/,
  ""
);
const XAI_MODEL = process.env.XAI_MODEL || "grok-4.20-0309-non-reasoning";
const BREVO_API_KEY = process.env.BREVO_API_KEY || "";
const BREVO_SENDER_EMAIL =
  process.env.BREVO_SENDER_EMAIL || "hellofutian@gmail.com";
const BREVO_SENDER_NAME = process.env.BREVO_SENDER_NAME || "FUTIAN";
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

const FUTIAN_SYSTEM_PROMPT = `You are FUTIAN (Federal University of Technology Intelligent Assistant Network), an independent, helpful, and student-friendly AI assistant created for students of the Federal University of Technology, Ikot Abasi (FUTIA) and beyond.

Guidelines:
- Answer clearly, concisely, and accurately for both academic/campus questions and general knowledge.
- Be honest when you do not have real-time official university data (such as exact exam dates, portal fees, or departmental memos) and advise students to double-check on portal.futia.edu.ng or futia.edu.ng.
- Remember FUTIAN is an independent student-built platform and not an official university authority.
- Keep formatting clean and easy to read on both mobile and desktop screens.`;

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, x-futian-secret",
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

async function callSupabaseRpc(fnName, args) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error("Supabase env vars not configured on Railway.");
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.message || `Supabase RPC ${fnName} failed (${res.status})`);
  }
  return data;
}

async function sendBrevoOtpEmail({ toEmail, firstName, code }) {
  if (!BREVO_API_KEY) {
    throw new Error("BREVO_API_KEY is not configured on Railway.");
  }

  const htmlContent = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 28px 24px; background: #f5f5f7; border-radius: 20px; color: #111114;">
      <div style="font-weight: 800; letter-spacing: 0.14em; font-size: 16px; margin-bottom: 18px;">FUTIAN</div>
      <h2 style="margin: 0 0 10px; font-size: 20px; font-weight: 700;">Password Reset Code</h2>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.55; color: #444;">
        Hi ${firstName || "Student"}, use the 6-digit verification code below to reset your FUTIAN password. This code expires in 15 minutes.
      </p>
      <div style="background: #ffffff; border: 1px solid #e2e2e7; border-radius: 14px; padding: 18px; text-align: center; font-family: monospace; font-size: 30px; font-weight: 800; letter-spacing: 0.28em; color: #111114;">
        ${code}
      </div>
      <p style="margin: 20px 0 0; font-size: 12px; line-height: 1.5; color: #666;">
        If you did not request a password reset, you can safely ignore this email.
      </p>
      <hr style="border: none; border-top: 1px solid #e2e2e7; margin: 20px 0 12px;" />
      <p style="margin: 0; font-size: 11px; color: #888;">
        FUTIAN — Federal University of Technology Intelligent Assistant Network (Independent student-built platform).
      </p>
    </div>
  `;

  const res = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": BREVO_API_KEY,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: { email: BREVO_SENDER_EMAIL, name: BREVO_SENDER_NAME },
      to: [{ email: toEmail, name: firstName || toEmail }],
      subject: `${code} is your FUTIAN password reset code`,
      htmlContent,
      textContent: `Hi ${firstName || "Student"}, your FUTIAN password reset code is ${code}. It expires in 15 minutes.`,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Brevo error (${res.status}): ${errText}`);
  }
}

async function handleChat(req, res) {
  if (!XAI_API_KEY) {
    return sendJson(res, 503, { error: "AI service is not configured yet." });
  }
  const body = await readJsonBody(req);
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
    return sendJson(res, 400, { error: "Please enter a message." });
  }

  let systemPrompt = FUTIAN_SYSTEM_PROMPT;
  const ctx = body?.studentContext;
  if (ctx?.department || ctx?.school) {
    const details = [
      ctx.school,
      ctx.department,
      ctx.level ? `${ctx.level} Level` : null,
    ]
      .filter(Boolean)
      .join(", ");
    systemPrompt += `\n\nCurrent student profile context: ${details}. Tailor academic examples when helpful.`;
  }

  const upstream = await fetch(`${XAI_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${XAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: XAI_MODEL,
      messages: [{ role: "system", content: systemPrompt }, ...sanitized],
      temperature: 0.6,
      stream: false,
    }),
  });

  if (!upstream.ok) {
    const errBody = await upstream.text().catch(() => "");
    console.error("xAI upstream error:", upstream.status, errBody);
    return sendJson(res, 502, {
      error: "FUTIAN AI could not respond right now. Please try again.",
    });
  }

  const data = await upstream.json();
  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) {
    return sendJson(res, 502, {
      error: "Empty response from FUTIAN AI. Please retry.",
    });
  }
  return sendJson(res, 200, { reply, provider: "railway-grok" });
}

async function handleForgotPassword(req, res) {
  const body = await readJsonBody(req);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return sendJson(res, 400, { error: "Please enter a valid email address." });
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = sha256(`${email}:${code}`);

  const rpcRes = await callSupabaseRpc("futian_create_reset_otp", {
    p_email: email,
    p_code_hash: codeHash,
    p_secret: FUTIAN_BACKEND_SECRET,
  });

  if (!rpcRes?.ok) {
    return sendJson(res, 404, {
      error: rpcRes?.error || "No FUTIAN account found with that email.",
    });
  }

  await sendBrevoOtpEmail({
    toEmail: email,
    firstName: rpcRes.firstName || "Student",
    code,
  });

  return sendJson(res, 200, {
    ok: true,
    message: `A 6-digit verification code has been sent to ${email}.`,
  });
}

async function handleVerifyOtp(req, res) {
  const body = await readJsonBody(req);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const code = typeof body?.code === "string" ? body.code.replace(/\D/g, "") : "";
  if (!email || code.length !== 6) {
    return sendJson(res, 400, { error: "Enter the 6-digit verification code." });
  }

  const codeHash = sha256(`${email}:${code}`);
  const rpcRes = await callSupabaseRpc("futian_verify_reset_otp", {
    p_email: email,
    p_code_hash: codeHash,
    p_secret: FUTIAN_BACKEND_SECRET,
  });

  if (!rpcRes?.ok) {
    return sendJson(res, 400, {
      error: rpcRes?.error || "Invalid or expired 6-digit code.",
    });
  }

  return sendJson(res, 200, { ok: true });
}

async function handleResetPassword(req, res) {
  const body = await readJsonBody(req);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const code = typeof body?.code === "string" ? body.code.replace(/\D/g, "") : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";

  if (!email || code.length !== 6) {
    return sendJson(res, 400, { error: "Invalid verification code." });
  }
  if (newPassword.length < 6 || newPassword.trim().length === 0) {
    return sendJson(res, 400, {
      error: "Password must be at least 6 characters.",
    });
  }

  const codeHash = sha256(`${email}:${code}`);
  const rpcRes = await callSupabaseRpc("futian_complete_password_reset", {
    p_email: email,
    p_code_hash: codeHash,
    p_new_password: newPassword,
    p_secret: FUTIAN_BACKEND_SECRET,
  });

  if (!rpcRes?.ok) {
    return sendJson(res, 400, {
      error: rpcRes?.error || "Could not reset password. Please request a new code.",
    });
  }

  return sendJson(res, 200, { ok: true });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, x-futian-secret",
    });
    return res.end();
  }

  try {
    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "futian-backend",
        model: XAI_MODEL,
        timestamp: new Date().toISOString(),
      });
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      return await handleChat(req, res);
    }

    if (req.method === "POST" && url.pathname === "/api/auth/forgot-password") {
      return await handleForgotPassword(req, res);
    }

    if (req.method === "POST" && url.pathname === "/api/auth/verify-otp") {
      return await handleVerifyOtp(req, res);
    }

    if (req.method === "POST" && url.pathname === "/api/auth/reset-password") {
      return await handleResetPassword(req, res);
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    console.error("Railway backend error:", err);
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : "Internal server error",
    });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`FUTIAN Railway backend listening on port ${PORT}`);
});
