import { NextRequest, NextResponse } from "next/server";
import { extractText } from "unpdf";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

function normalizeReg(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9/]/g, "");
}

function regsMatch(expected: string, extracted: string): boolean {
  const a = normalizeReg(expected);
  const b = normalizeReg(extracted);
  if (!a || !b) return false;
  if (a === b) return true;
  // Also tolerate leading-zero differences on the final serial (e.g., 067 vs 0067)
  const pa = a.split("/");
  const pb = b.split("/");
  if (pa.length === 4 && pb.length === 4) {
    return (
      pa[0] === pb[0] &&
      pa[1] === pb[1] &&
      pa[2] === pb[2] &&
      Number(pa[3]) === Number(pb[3]) &&
      Number.isFinite(Number(pa[3]))
    );
  }
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`verify-doc:${ip}`, 10, 10 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          verified: false,
          reason: `Too many verification attempts. Please wait ${rl.retryAfterSec}s and try again.`,
        },
        { status: 429 }
      );
    }

    const formData = await req.formData();
    const file = formData.get("file");
    const expectedReg = String(formData.get("regNumber") || "").trim();

    if (!(file instanceof File)) {
      return NextResponse.json(
        {
          verified: false,
          reason: "Please upload your FUTIA ID card, portal screenshot, or digital fee receipt.",
        },
        { status: 400 }
      );
    }

    if (!expectedReg) {
      return NextResponse.json(
        {
          verified: false,
          reason: "Registration number is required before verification.",
        },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        {
          verified: false,
          reason: "File is too large. Please upload an image or PDF under 10 MB.",
        },
        { status: 400 }
      );
    }

    const mime = (file.type || "").toLowerCase();
    const lowerName = (file.name || "").toLowerCase();
    const isPdf = mime === "application/pdf" || lowerName.endsWith(".pdf");
    const isImage =
      mime.startsWith("image/") ||
      /\.(png|jpe?g|webp|heic|heif)$/i.test(lowerName);

    if (!isPdf && !isImage) {
      return NextResponse.json(
        {
          verified: false,
          reason:
            "Only official FUTIA images (ID card photo, portal/receipt screenshot) or digital PDF receipts are accepted.",
        },
        { status: 400 }
      );
    }

    const xaiKey = process.env.XAI_API_KEY;
    if (!xaiKey) {
      return NextResponse.json(
        {
          verified: false,
          reason: "Verification service is not configured right now.",
        },
        { status: 503 }
      );
    }

    const baseUrl = (process.env.XAI_BASE_URL || "https://api.x.ai/v1").replace(
      /\/$/,
      ""
    );
    const model = process.env.XAI_MODEL || "grok-4.20-0309-non-reasoning";

    const verificationPrompt = `You are a strict forensic document verification officer for FUTIA (Federal University of Technology, Ikot Abasi, Nigeria).

Inspect the uploaded ${isPdf ? "digital PDF text" : "image"} carefully and return ONLY a valid JSON object (no markdown fences, no extra prose) with this exact schema:
{
  "isOfficialFutiaDocument": boolean,
  "isHandwrittenOrFake": boolean,
  "documentType": "id_card" | "portal_screenshot" | "fee_receipt_pdf" | "fee_receipt_screenshot" | "admission_or_registration" | "invalid",
  "extractedRegNumber": string | null,
  "reason": string
}

Target to verify:
- Expected Registration Number ONLY: "${expectedReg}"
- DO NOT check or reject based on the student's name or surname (ignore name/surname completely).

Genuine FUTIA documents & authenticity markers to check:
1. Physical FUTIA Student ID Card photo: Circular FUTIA crest at top, "FEDERAL UNIVERSITY OF TECHNOLOGY IKOT ABASI (FUTIA)", "PMB 1055 AKWA IBOM STATE, NIGERIA", faint repeated "FUTIA" watermark beside passport photo, reg number (e.g. 23/SEET/EEE/003), department, school code, "Validity:", "BG:", and bottom "STUDENT" banner. May be in a plastic lanyard/holder or slightly angled.
2. FUTIA Integrated Portal Basic Profile screenshot: portal.futia.edu.ng / "FUTIA Integrated Portal" banner, "Basic Profile", structured rows (Reg/Matriculation No, Full-Name, Faculty, Department, Programme, Current Level, Portal Category) + passport photo.
3. FUTIA Bursary Digital School Fee Receipt (PDF or screenshot): "FEDERAL UNIVERSITY OF TECHNOLOGY, IKOT ABASI", "PMB 1055 Ikot Abasi LGA Akwa Ibom State, Nigeria", "BURSARY DEPARTMENT", "Received From:", "Reg/Matriculation No", "Receipt Number" (long alphanumeric ID), "Academic Session", and "SCHOOL CHARGES BREAKDOWN" table.
4. Official FUTIA Admission Letter or Course Registration form (PDF or screenshot) with genuine FUTIA header and structure.

STRICT ANTI-FAKE & FORGERY REJECTION RULES:
- Set "isHandwrittenOrFake": true and "isOfficialFutiaDocument": false if:
  * It is handwritten on paper, notebook, or whiteboard.
  * It is plain text typed in a Notes app, WhatsApp, Word, Google Docs, or Paint without the genuine official FUTIA layout/structure.
  * There are signs of photo editing/tampering (mismatched font, crooked/pasted white box over the reg number, inconsistent text sharpness/alignment, or fabricated receipt numbers/headers).
  * It is a self-made text PDF that lacks genuine FUTIA Bursary/Portal structure.
- Set "isOfficialFutiaDocument": false if it belongs to another university or is blurry/unreadable.
- Extract "extractedRegNumber" character-by-character from the document.
- Write a short, polite, clear "reason" explaining the result.`;

    let messageContent: unknown;

    if (isPdf) {
      const buf = new Uint8Array(await file.arrayBuffer());
      let extractedText = "";
      try {
        const res = await extractText(buf, { mergePages: true });
        extractedText = String(res.text ?? "").trim();
      } catch {
        extractedText = "";
      }

      if (!extractedText || extractedText.length < 40) {
        return NextResponse.json(
          {
            verified: false,
            reason:
              "We couldn't read selectable text from this PDF. Please upload the original digital PDF downloaded from portal.futia.edu.ng or take a clear screenshot of it.",
          },
          { status: 422 }
        );
      }

      messageContent = `${verificationPrompt}\n\n--- EXTRACTED PDF TEXT (${file.name}) ---\n${extractedText.slice(0, 18000)}`;
    } else {
      const imgBuf = Buffer.from(await file.arrayBuffer());
      const dataUrl = `data:${mime || "image/jpeg"};base64,${imgBuf.toString("base64")}`;
      messageContent = [
        { type: "text", text: verificationPrompt },
        { type: "image_url", image_url: { url: dataUrl } },
      ];
    }

    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${xaiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 450,
        messages: [
          {
            role: "user",
            content: messageContent,
          },
        ],
      }),
    });

    if (!upstream.ok) {
      return NextResponse.json(
        {
          verified: false,
          reason: "Could not inspect your document right now. Please try again in a moment.",
        },
        { status: 502 }
      );
    }

    const aiJson = (await upstream.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const rawContent = (aiJson?.choices?.[0]?.message?.content || "").trim();
    const cleanedJson = rawContent
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    let parsed: {
      isOfficialFutiaDocument?: boolean;
      isHandwrittenOrFake?: boolean;
      documentType?: string;
      extractedRegNumber?: string | null;
      extractedFullName?: string | null;
      surnameMatches?: boolean;
      reason?: string;
    };

    try {
      parsed = JSON.parse(cleanedJson);
    } catch {
      return NextResponse.json(
        {
          verified: false,
          reason: "Could not read your document clearly. Please upload a sharper photo or screenshot.",
        },
        { status: 422 }
      );
    }

    if (parsed.isHandwrittenOrFake) {
      return NextResponse.json(
        {
          verified: false,
          reason:
            parsed.reason ||
            "Handwritten, edited, or fake documents are not accepted. Please upload an original FUTIA ID card, portal screenshot, or digital school fee receipt.",
        },
        { status: 422 }
      );
    }

    if (!parsed.isOfficialFutiaDocument) {
      return NextResponse.json(
        {
          verified: false,
          reason:
            parsed.reason ||
            "This file does not look like an official FUTIA ID card, portal profile, or Bursary receipt.",
        },
        { status: 422 }
      );
    }

    const extractedReg = (parsed.extractedRegNumber || "").trim();
    if (!extractedReg || !regsMatch(expectedReg, extractedReg)) {
      return NextResponse.json(
        {
          verified: false,
          extractedRegNumber: extractedReg || null,
          reason: extractedReg
            ? `The registration number on this document (${extractedReg}) does not match what you entered (${expectedReg}).`
            : `We could not clearly read your registration number (${expectedReg}) on this document. Please upload a clearer photo, screenshot, or PDF.`,
        },
        { status: 422 }
      );
    }

    const friendlyType: Record<string, string> = {
      id_card: "FUTIA Student ID Card",
      portal_screenshot: "FUTIA Portal Profile",
      fee_receipt_pdf: "FUTIA Digital Fee Receipt (PDF)",
      fee_receipt_screenshot: "FUTIA Digital Fee Receipt",
      admission_or_registration: "FUTIA Official Document",
    };

    return NextResponse.json({
      verified: true,
      documentType:
        friendlyType[parsed.documentType || ""] || "FUTIA Student Document",
      extractedRegNumber: extractedReg,
      reason: "Student identity verified.",
    });
  } catch (err) {
    console.error("Student doc verification error:", err);
    return NextResponse.json(
      {
        verified: false,
        reason: "Verification failed unexpectedly. Please try again.",
      },
      { status: 500 }
    );
  }
}
