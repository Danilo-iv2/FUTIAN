import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { validateEmail, validatePassword } from "@/lib/futiaSchools";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`ads-signup:${ip}`, 3, 60 * 60_000);
    if (!rl.allowed) {
      const mins = Math.max(1, Math.ceil(rl.retryAfterSec / 60));
      return NextResponse.json(
        {
          error: `Too many sign-up attempts from this device. Please wait ${mins} minute${mins === 1 ? "" : "s"} and try again.`,
        },
        { status: 429 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      businessName?: string;
      contactName?: string;
      email?: string;
      phone?: string;
      password?: string;
    } | null;

    const businessName = (body?.businessName || "").trim().slice(0, 80);
    const contactName = (body?.contactName || "").trim().slice(0, 80);
    const email = (body?.email || "").trim().toLowerCase();
    const phone = (body?.phone || "").trim().slice(0, 32);
    const password = String(body?.password || "");

    if (!businessName) {
      return NextResponse.json(
        { error: "Business or Brand Name is required." },
        { status: 400 }
      );
    }
    if (!contactName) {
      return NextResponse.json(
        { error: "Contact Person Name is required." },
        { status: 400 }
      );
    }
    const emailErr = validateEmail(email);
    if (emailErr) {
      return NextResponse.json({ error: emailErr }, { status: 400 });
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

    const synthReg = `ADV/${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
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
        { error: signUpErr?.message || "Could not create advertiser account." },
        { status: 400 }
      );
    }

    const nameParts = contactName.split(/\s+/).filter(Boolean);
    const firstName = nameParts[0] || businessName;
    const surname = nameParts.length > 1 ? nameParts[nameParts.length - 1] : businessName;
    const middleName =
      nameParts.length > 2 ? nameParts.slice(1, -1).join(" ") : "";

    const authedClient = signUpData.session?.access_token
      ? createClient(supabaseUrl, supabaseAnonKey, {
          global: {
            headers: {
              Authorization: `Bearer ${signUpData.session.access_token}`,
            },
          },
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : sb;

    const { error: profErr } = await authedClient.from("profiles").insert({
      id: signUpData.user.id,
      email,
      surname,
      first_name: firstName,
      middle_name: middleName,
      date_of_birth: "2000-01-01",
      admission_year: 2023,
      level: 100,
      school_code: "ADV",
      school_name: businessName,
      department_code: "ADV",
      department_name: phone || "Advertiser",
      reg_number: synthReg,
      role: "advertiser",
      contributor_status: null,
      plan: "free",
    });

    if (profErr) {
      return NextResponse.json(
        { error: profErr.message || "Could not save advertiser profile." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      message: "Advertiser account created! You can now create and launch ad campaigns.",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Advertiser sign-up failed." },
      { status: 500 }
    );
  }
}
