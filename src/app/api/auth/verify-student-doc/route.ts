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
    const expectedSurname = String(formData.get("surname") || "").trim();
    const expectedFirstName = String(formData.get("firstName") || "").trim();

    if (!(file instanceof File)) {
      return NextResponse.json(
        {
          verified: false,
          reason: "Please upload your FUTIA ID card, portal screenshot, or digital fee receipt.",
        },
        { status: 400 }
      );
    }

    if (!expectedReg || !expectedSurname) {
      return NextResponse.json(
        {
          verified: false,
          reason: "Registration number and surname are required before verification.",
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

    // 1. DIGITAL PDF VERIFICATION (e.g. Bursary School Fee Receipt PDF from portal.futia.edu.ng)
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

      const upper = extractedText.toUpperCase();
      const hasFutiaHeader =
        upper.includes("FEDERAL UNIVERSITY OF TECHNOLOGY") ||
        upper.includes("IKOT ABASI") ||
        upper.includes("FUTIA");
      const hasOfficialMarkers =
        upper.includes("BURSARY") ||
        upper.includes("RECEIPT") ||
        upper.includes("MATRICULATION") ||
        upper.includes("SCHOOL CHARGES") ||
        upper.includes("ADMISSION") ||
        upper.includes("COURSE REGISTRATION") ||
        upper.includes("PORTAL");

      if (!hasFutiaHeader || !hasOfficialMarkers) {
        return NextResponse.json(
          {
            verified: false,
            reason:
              "This PDF does not appear to be an official FUTIA digital receipt or portal document.",
          },
          { status: 422 }
        );
      }

      // Extract all FUTIA-format reg numbers from PDF text (e.g. 26/SEET/CPE/067)
      const regMatches = upper.match(/\b\d{2}\/[A-Z]{3,5}\/[A-Z]{2,4}\/\d{2,5}\b/g) || [];
      const uniqueRegs = Array.from(new Set(regMatches));
      const matchedReg = uniqueRegs.find((r) => regsMatch(expectedReg, r)) ?? null;

      if (!matchedReg) {
        const foundHint =
          uniqueRegs.length > 0 ? ` (found ${uniqueRegs[0]})` : "";
        return NextResponse.json(
          {
            verified: false,
            extractedRegNumber: uniqueRegs[0] ?? null,
            reason: `The registration number on this PDF${foundHint} does not match ${expectedReg}.`,
          },
          { status: 422 }
        );
      }

      const cleanSurnameUpper = expectedSurname.toUpperCase();
      if (!upper.includes(cleanSurnameUpper)) {
        return NextResponse.json(
          {
            verified: false,
            extractedRegNumber: matchedReg,
            reason: `The surname "${expectedSurname}" does not appear on this FUTIA document. Please upload your own document.`,
          },
          { status: 422 }
        );
      }

      return NextResponse.json({
        verified: true,
        documentType: "FUTIA Digital PDF Receipt",
        extractedRegNumber: matchedReg,
        reason: "Verified against your official FUTIA digital PDF.",
      });
    }

    // 2. IMAGE VERIFICATION via Grok 4.2 Vision (ID Card, Portal Screenshot, Digital Receipt Screenshot)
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

    const imgBuf = Buffer.from(await file.arrayBuffer());
    const dataUrl = `data:${mime || "image/jpeg"};base64,${imgBuf.toString("base64")}`;

    const baseUrl = (process.env.XAI_BASE_URL || "https://api.x.ai/v1").replace(
      /\/$/,
      ""
    );
    const model = process.env.XAI_MODEL || "grok-4.20-0309-non-reasoning";

    const verificationPrompt = `You are a strict student document verification officer for FUTIA (Federal University of Technology, Ikot Abasi, Nigeria).

Inspect the uploaded image carefully and return ONLY a valid JSON object (no markdown fences, no extra prose) with this exact schema:
{
  "isOfficialFutiaDocument": boolean,
  "isHandwrittenOrFake": boolean,
  "documentType": "id_card" | "portal_screenshot" | "fee_receipt_screenshot" | "admission_or_registration" | "invalid",
  "extractedRegNumber": string | null,
  "extractedFullName": string | null,
  "surnameMatches": boolean,
  "reason": string
}

Expected student details:
- Expected Registration Number: "${expectedReg}"
- Expected Surname: "${expectedSurname}"
- Expected First Name: "${expectedFirstName}"

Accepted genuine FUTIA documents:
1. Physical FUTIA Student ID Card photo (shows "FEDERAL UNIVERSITY OF TECHNOLOGY, IKOT ABASI (FUTIA)", passport photo, student name, reg number like 23/SEET/EEE/003, department, school code, "STUDENT" banner — may be in a blue/clear ID holder or slightly angled).
2. FUTIA Integrated Portal screenshot (portal.futia.edu.ng — "FUTIA Integrated Portal", "Basic Profile", Reg/Matriculation No, Full-Name, Faculty, Department, Level, Passport photo).
3. FUTIA Bursary Digital School Fee Receipt screenshot ("FEDERAL UNIVERSITY OF TECHNOLOGY, IKOT ABASI", "BURSARY DEPARTMENT", Reg/Matriculation No, Full-Name, Receipt Number, School Charges).
4. Official FUTIA Admission Letter or Course Registration form screenshot.

STRICT REJECTION RULES:
- Set "isHandwrittenOrFake": true and "isOfficialFutiaDocument": false if the image is handwritten on paper/notebook/whiteboard, typed in a phone Notes app/WhatsApp/Word/Paint, a blank screen with typed text, or obviously forged.
- Set "isOfficialFutiaDocument": false if it belongs to another university or is a random/blurry unreadable photo.
- Compare "extractedRegNumber" carefully character-by-character.
- Set "surnameMatches": true ONLY if "${expectedSurname}" clearly appears in the student's name on the document (ignore case and name order like "ANIETIE, Daniel Inyene" vs "Daniel Inyene ANIETIE").
- Write a short, polite, clear "reason" explaining the result.`;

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
            content: [
              { type: "text", text: verificationPrompt },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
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
            "Handwritten notes or plain typed text are not accepted. Please upload your official FUTIA ID card, portal screenshot, or digital school fee receipt.",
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
            "This image does not look like an official FUTIA ID card, portal profile, or Bursary receipt.",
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
            : `We could not clearly read your registration number (${expectedReg}) on this image. Please upload a clearer photo or screenshot.`,
        },
        { status: 422 }
      );
    }

    const nameMatches =
      Boolean(parsed.surnameMatches) ||
      (parsed.extractedFullName || "")
        .toUpperCase()
        .includes(expectedSurname.toUpperCase());

    if (!nameMatches) {
      return NextResponse.json(
        {
          verified: false,
          extractedRegNumber: extractedReg,
          reason: `The name on this document does not match your entered surname ("${expectedSurname}"). Please upload your own FUTIA document.`,
        },
        { status: 422 }
      );
    }

    const friendlyType: Record<string, string> = {
      id_card: "FUTIA Student ID Card",
      portal_screenshot: "FUTIA Portal Profile",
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
