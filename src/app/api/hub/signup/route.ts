import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { validateEmail, validatePassword } from "@/lib/futiaSchools";

const ALLOWED_CATEGORIES = new Set(["student", "staff", "others"]);

export async function POST(req: NextRequest) {
  try {
    // Strict rate limit: max 2 contributor sign-up requests per hour per IP
    const ip = getClientIp(req);
    const rl = checkRateLimit(`hub-signup:${ip}`, 2, 60 * 60_000);
    if (!rl.allowed) {
      const mins = Math.max(1, Math.ceil(rl.retryAfterSec / 60));
      return NextResponse.json(
        {
          error: `Too many contributor requests from this device. Please wait ${mins} minute${mins === 1 ? "" : "s"} and try again.`,
        },
        { status: 429 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      surname?: string;
      firstName?: string;
      middleName?: string;
      email?: string;
      category?: string;
      roleNote?: string;
      password?: string;
    } | null;

    const surname = (body?.surname || "").trim();
    const firstName = (body?.firstName || "").trim();
    const middleName = (body?.middleName || "").trim();
    const email = (body?.email || "").trim().toLowerCase();
    const category = (body?.category || "").trim().toLowerCase();
    const roleNote = (body?.roleNote || "").trim().slice(0, 120);
    const password = String(body?.password || "");

    if (!surname || !firstName || !middleName) {
      return NextResponse.json(
        { error: "Surname, First Name, and Middle Name are all required." },
        { status: 400 }
      );
    }
    if (/\s/.test(surname) || /\s/.test(firstName) || /\s/.test(middleName)) {
      return NextResponse.json(
        { error: "Each name field should be a single word without spaces." },
        { status: 400 }
      );
    }
    const emailErr = validateEmail(email);
    if (emailErr) {
      return NextResponse.json({ error: emailErr }, { status: 400 });
    }
    if (!ALLOWED_CATEGORIES.has(category)) {
      return NextResponse.json(
        { error: "Please select your category (Student, Staff / Official, or Others)." },
        { status: 400 }
      );
    }
    const passErr = validatePassword(password);
    if (passErr) {
      return NextResponse.json({ error: passErr }, { status: 400 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
    }

    const sb = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const synthReg = `HUB/${category.toUpperCase()}/${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const { data: avail } = await sb.rpc("futian_check_availability", {
      p_email: email,
      p_reg_number: synthReg,
    });
    if (avail?.emailTaken) {
      return NextResponse.json(
        { error: "An account with this email already exists. Please log in instead." },
        { status: 409 }
      );
    }

    const { data: signUpData, error: signUpErr } = await sb.auth.signUp({
      email,
      password,
    });
    if (signUpErr || !signUpData.user) {
      return NextResponse.json(
        { error: signUpErr?.message || "Could not create contributor account." },
        { status: 400 }
      );
    }

    let accessToken = signUpData.session?.access_token ?? null;
    if (!accessToken) {
      const { data: signInData } = await sb.auth.signInWithPassword({
        email,
        password,
      });
      accessToken = signInData?.session?.access_token ?? null;
    }

    if (!accessToken) {
      return NextResponse.json(
        { error: "Account created, please log in to complete your application." },
        { status: 201 }
      );
    }

    const authedSb = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const categoryLabel =
      category === "staff"
        ? "Staff / Official"
        : category === "student"
          ? "Student"
          : "Others";

    const { error: profErr } = await authedSb.from("profiles").insert({
      id: signUpData.user.id,
      email,
      surname,
      first_name: firstName,
      middle_name: middleName,
      other_names: `${firstName} ${middleName}`,
      age: 20,
      admission_year: new Date().getFullYear(),
      level: 100,
      school_code: "HUB",
      school_name: categoryLabel,
      department_code: category.toUpperCase(),
      department_name: roleNote || categoryLabel,
      reg_number: synthReg,
      role: "contributor",
      contributor_status: "pending",
      contributor_category: category,
      contributor_note: roleNote || null,
      plan: "free",
    });

    if (profErr) {
      return NextResponse.json(
        { error: profErr.message || "Could not save contributor profile." },
        { status: 500 }
      );
    }

    // Best-effort Brevo email alert to Admin
    const brevoKey = process.env.BREVO_API_KEY;
    const senderEmail = process.env.BREVO_SENDER_EMAIL || "hellofutian@gmail.com";
    const adminEmail = process.env.ADMIN_NOTIFY_EMAIL || "hellofutian@gmail.com";
    if (brevoKey) {
      void fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": brevoKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sender: { name: "FUTIAN Hub", email: senderEmail },
          to: [{ email: adminEmail, name: "FUTIAN Admin" }],
          subject: `New Contributor Application: ${surname} ${firstName}`,
          htmlContent: `<p><strong>${surname} ${firstName} ${middleName}</strong> (${email}) applied to join FUTIAN Contributor Hub.</p><p>Category: <strong>${categoryLabel}</strong>${roleNote ? `<br/>Role / Note: <strong>${roleNote}</strong>` : ""}</p><p>Open FUTIAN Console → Contributors to approve or reject.</p>`,
        }),
      }).catch(() => {});
    }

    return NextResponse.json({
      ok: true,
      message: "Application submitted! Waiting for Admin approval.",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not process sign up." },
      { status: 500 }
    );
  }
}
