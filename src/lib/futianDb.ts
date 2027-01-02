import { getSupabaseBrowserClient } from "@/lib/supabase";
import {
  calculateAgeFromDob,
  type FutianUser,
} from "@/lib/futiaSchools";

export interface DbChatMessage {
  id: string;
  text: string;
  role?: "user" | "assistant";
}

export interface DbChatSession {
  id: string;
  title: string;
  pinned: boolean;
  updatedAt: number;
  messages: DbChatMessage[];
}

export interface SignUpPayload {
  surname: string;
  firstName: string;
  middleName: string;
  email: string;
  dateOfBirth: string; // YYYY-MM-DD
  admissionYear: number;
  level: number;
  schoolCode: string;
  schoolName: string;
  departmentCode: string;
  departmentName: string;
  regNumber: string;
  password: string;
}

function parseAgeFromIso(iso?: string | null): number {
  if (!iso) return 0;
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return 0;
  return calculateAgeFromDob(d, m, y);
}

export interface PlatformPricingSettings {
  premiumFeeNgn: number;
  premiumDays: number;
  guestDailyAiLimit: number;
  freeDailyAiLimit: number;
  premiumDailyAiLimit: number;
  freeDailyDownloadLimit: number;
  maxDevices: number;
  libraryDownloadPremiumOnly: boolean;
  hideAdsForPremium: boolean;
  sidebarAdRateNgn: number;
  welcomeModalAdRateNgn: number;
  bothSlotsDiscountPct?: number;
}

export const DEFAULT_PLATFORM_SETTINGS: PlatformPricingSettings = {
  premiumFeeNgn: 5000,
  premiumDays: 30,
  guestDailyAiLimit: 3,
  freeDailyAiLimit: 5,
  premiumDailyAiLimit: 15,
  freeDailyDownloadLimit: 1,
  maxDevices: 2,
  libraryDownloadPremiumOnly: false,
  hideAdsForPremium: true,
  sidebarAdRateNgn: 3000,
  welcomeModalAdRateNgn: 5000,
  bothSlotsDiscountPct: 10,
};

export function isUserPremium(user: FutianUser | null): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  if (user.plan !== "premium") return false;
  if (!user.planExpiresAt) return true;
  return new Date(user.planExpiresAt).getTime() > Date.now();
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = window.localStorage.getItem("futian-device-id");
    if (existing) return existing;
    const id =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem("futian-device-id", id);
    return id;
  } catch {
    return "dev-fallback";
  }
}

export async function loadPlatformSettingsFromSupabase(): Promise<PlatformPricingSettings> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return DEFAULT_PLATFORM_SETTINGS;
  const { data } = await sb
    .from("platform_settings")
    .select("value")
    .eq("key", "pricing_and_limits")
    .maybeSingle();
  if (!data?.value || typeof data.value !== "object") {
    return DEFAULT_PLATFORM_SETTINGS;
  }
  return {
    ...DEFAULT_PLATFORM_SETTINGS,
    ...(data.value as Partial<PlatformPricingSettings>),
  };
}

export function mapProfileRowToUser(row: Record<string, unknown>): FutianUser {
  const dob = typeof row.date_of_birth === "string" ? row.date_of_birth : undefined;
  const firstName = String(row.first_name ?? "");
  const middleName = String(row.middle_name ?? "");
  return {
    id: String(row.id ?? ""),
    surname: String(row.surname ?? ""),
    firstName,
    middleName,
    otherNames: `${firstName} ${middleName}`.trim(),
    dateOfBirth: dob,
    age: parseAgeFromIso(dob),
    email: String(row.email ?? ""),
    admissionYear: Number(row.admission_year ?? 2023),
    level: Number(row.level ?? 100),
    schoolCode: String(row.school_code ?? ""),
    schoolName: String(row.school_name ?? ""),
    departmentCode: String(row.department_code ?? ""),
    departmentName: String(row.department_name ?? ""),
    regNumber: String(row.reg_number ?? ""),
    password: "",
    role: (row.role as FutianUser["role"]) || "student",
    contributorStatus:
      (row.contributor_status as FutianUser["contributorStatus"]) ?? null,
    contributorCategory:
      (row.contributor_category as FutianUser["contributorCategory"]) ?? null,
    contributorNote:
      typeof row.contributor_note === "string" ? row.contributor_note : null,
    plan: row.plan === "premium" ? "premium" : "free",
    planExpiresAt:
      typeof row.plan_expires_at === "string" ? row.plan_expires_at : null,
    customLimits:
      row.custom_limits && typeof row.custom_limits === "object"
        ? (row.custom_limits as FutianUser["customLimits"])
        : null,
    suspended: Boolean(row.suspended),
    createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
  };
}

export async function fetchCurrentSupabaseUser(): Promise<FutianUser | null> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return null;

  const { data: sessionData } = await sb.auth.getSession();
  const authUser = sessionData?.session?.user;
  if (!authUser) return null;

  const { data: profile, error } = await sb
    .from("profiles")
    .select("*")
    .eq("id", authUser.id)
    .maybeSingle();

  if (error || !profile) return null;
  return mapProfileRowToUser(profile as Record<string, unknown>);
}

export async function checkAvailabilityInSupabase(
  email: string,
  regNumber: string
): Promise<{ emailTaken: boolean; regNumberTaken: boolean; error?: string }> {
  const sb = getSupabaseBrowserClient();
  if (!sb) {
    return { emailTaken: false, regNumberTaken: false, error: "Database connection is not configured." };
  }
  const { data: avail, error } = await sb.rpc("futian_check_availability", {
    p_email: email.trim().toLowerCase(),
    p_reg_number: regNumber.trim().toUpperCase(),
  });
  if (error) {
    return { emailTaken: false, regNumberTaken: false, error: error.message };
  }
  return {
    emailTaken: Boolean(avail?.emailTaken),
    regNumberTaken: Boolean(avail?.regNumberTaken),
  };
}

export async function signUpWithSupabase(
  payload: SignUpPayload
): Promise<{ user?: FutianUser; error?: string }> {
  const sb = getSupabaseBrowserClient();
  if (!sb) {
    return { error: "Database connection is not configured." };
  }

  const cleanEmail = payload.email.trim().toLowerCase();
  const cleanReg = payload.regNumber.trim().toUpperCase();

  // Check email and reg number availability first
  const { data: avail } = await sb.rpc("futian_check_availability", {
    p_email: cleanEmail,
    p_reg_number: cleanReg,
  });
  if (avail?.emailTaken) {
    return { error: "An account with this email already exists. Please log in." };
  }
  if (avail?.regNumberTaken) {
    return { error: "This Reg Number is already registered to another account." };
  }

  // Create Supabase Auth user (auto-confirmed via DB trigger — NO OTP on sign up)
  const { data: signUpData, error: signUpErr } = await sb.auth.signUp({
    email: cleanEmail,
    password: payload.password,
  });

  if (signUpErr) {
    return { error: signUpErr.message || "Could not create account." };
  }

  let userId = signUpData.user?.id;
  if (!signUpData.session) {
    // Sign in immediately so RLS allows inserting the profile row
    const { data: signInData, error: signInErr } = await sb.auth.signInWithPassword({
      email: cleanEmail,
      password: payload.password,
    });
    if (signInErr) {
      return {
        error:
          signInErr.message ||
          "Account created, but automatic sign-in failed. Please log in.",
      };
    }
    userId = signInData.user?.id;
  }

  if (!userId) {
    return { error: "Account creation failed. Please try again." };
  }

  const { data: profileRow, error: profileErr } = await sb
    .from("profiles")
    .upsert(
      {
        id: userId,
        email: cleanEmail,
        surname: payload.surname.trim(),
        first_name: payload.firstName.trim(),
        middle_name: payload.middleName.trim(),
        date_of_birth: payload.dateOfBirth,
        admission_year: payload.admissionYear,
        level: payload.level,
        school_code: payload.schoolCode,
        school_name: payload.schoolName,
        department_code: payload.departmentCode,
        department_name: payload.departmentName,
        reg_number: cleanReg,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    )
    .select("*")
    .single();

  if (profileErr || !profileRow) {
    return {
      error:
        profileErr?.message ||
        "Account created, but failed to save student profile.",
    };
  }

  return { user: mapProfileRowToUser(profileRow as Record<string, unknown>) };
}

export async function signInWithSupabase(
  email: string,
  password: string
): Promise<{ user?: FutianUser; error?: string }> {
  const sb = getSupabaseBrowserClient();
  if (!sb) {
    return { error: "Database connection is not configured." };
  }

  const cleanEmail = email.trim().toLowerCase();
  const { data, error } = await sb.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });

  if (error || !data.user) {
    return { error: "Incorrect email or password." };
  }

  const { data: profile, error: profErr } = await sb
    .from("profiles")
    .select("*")
    .eq("id", data.user.id)
    .maybeSingle();

  if (profErr || !profile) {
    return { error: "Student profile not found. Please contact support." };
  }

  if (profile.suspended) {
    await sb.auth.signOut().catch(() => {});
    return { error: "This account has been suspended. Contact hellofutian@gmail.com." };
  }

  // Enforce max active devices (default 2) for non-admin accounts
  if (profile.role !== "admin") {
    const deviceId = getOrCreateDeviceId();
    const deviceLabel =
      typeof navigator !== "undefined"
        ? navigator.userAgent.slice(0, 80)
        : "Browser";
    const { data: devRes } = await sb.rpc("futian_register_device", {
      p_device_id: deviceId,
      p_device_label: deviceLabel,
    });
    if (devRes && devRes.ok === false) {
      await sb.auth.signOut().catch(() => {});
      return {
        error:
          devRes.error ||
          "Maximum active devices reached. Log out of another device first.",
      };
    }
  }

  return { user: mapProfileRowToUser(profile as Record<string, unknown>) };
}

export async function signOutFromSupabase(): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return;
  try {
    const { data } = await sb.auth.getSession();
    const uid = data?.session?.user?.id;
    if (uid) {
      const deviceId = getOrCreateDeviceId();
      await sb
        .from("user_devices")
        .delete()
        .eq("user_id", uid)
        .eq("device_id", deviceId);
    }
  } catch {
    // ignore cleanup errors
  }
  await sb.auth.signOut();
}

export async function updateProfileInSupabase(
  user: FutianUser
): Promise<{ user?: FutianUser; error?: string }> {
  const sb = getSupabaseBrowserClient();
  if (!sb) {
    return { error: "Database connection is not configured." };
  }

  const cleanEmail = user.email.trim().toLowerCase();
  const { data: row, error } = await sb
    .from("profiles")
    .update({
      email: cleanEmail,
      surname: user.surname.trim(),
      first_name: (user.firstName || "").trim(),
      middle_name: (user.middleName || "").trim(),
      date_of_birth: user.dateOfBirth,
      admission_year: user.admissionYear,
      level: user.level,
      school_code: user.schoolCode,
      school_name: user.schoolName,
      department_code: user.departmentCode,
      department_name: user.departmentName,
      reg_number: user.regNumber.trim().toUpperCase(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", user.id)
    .select("*")
    .single();

  if (error || !row) {
    if (error?.message?.toLowerCase().includes("reg_number")) {
      return { error: "That Reg Number is already in use by another account." };
    }
    if (error?.message?.toLowerCase().includes("email")) {
      return { error: "That email is already in use by another account." };
    }
    return { error: error?.message || "Could not update profile." };
  }

  return { user: mapProfileRowToUser(row as Record<string, unknown>) };
}

export async function changePasswordInSupabase(
  email: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return { ok: false, error: "Database connection is not configured." };

  // Verify current password first
  const { error: verifyErr } = await sb.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password: currentPassword,
  });
  if (verifyErr) {
    return { ok: false, error: "Current password is incorrect." };
  }

  const { error: updateErr } = await sb.auth.updateUser({
    password: newPassword,
  });
  if (updateErr) {
    return { ok: false, error: updateErr.message || "Failed to update password." };
  }

  return { ok: true };
}

export async function deleteOwnAccountInSupabase(): Promise<{
  ok: boolean;
  error?: string;
}> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return { ok: false, error: "Database connection is not configured." };

  const { error } = await sb.rpc("futian_delete_own_account");
  if (error) {
    return { ok: false, error: error.message || "Could not delete account." };
  }
  await sb.auth.signOut().catch(() => {});
  return { ok: true };
}

export async function loadUserChatsFromSupabase(
  userId: string
): Promise<DbChatSession[]> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return [];

  const [sessionsRes, messagesRes] = await Promise.all([
    sb
      .from("chat_sessions")
      .select("id, title, pinned, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
    sb
      .from("chat_messages")
      .select("id, session_id, role, content, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: true }),
  ]);

  if (sessionsRes.error || !Array.isArray(sessionsRes.data)) return [];

  const msgsBySession = new Map<string, DbChatMessage[]>();
  if (!messagesRes.error && Array.isArray(messagesRes.data)) {
    for (const row of messagesRes.data) {
      const sid = String(row.session_id);
      const list = msgsBySession.get(sid) ?? [];
      list.push({
        id: String(row.id),
        role: row.role === "assistant" ? "assistant" : "user",
        text: String(row.content ?? ""),
      });
      msgsBySession.set(sid, list);
    }
  }

  return sessionsRes.data.map((s) => ({
    id: String(s.id),
    title: String(s.title ?? "Untitled chat"),
    pinned: Boolean(s.pinned),
    updatedAt: s.updated_at ? new Date(String(s.updated_at)).getTime() : Date.now(),
    messages: msgsBySession.get(String(s.id)) ?? [],
  }));
}

export async function upsertChatSessionInSupabase(
  userId: string,
  session: { id: string; title: string; pinned: boolean }
): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return;
  await sb.from("chat_sessions").upsert(
    {
      id: session.id,
      user_id: userId,
      title: session.title,
      pinned: session.pinned,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" }
  );
}

export async function insertChatMessageInSupabase(
  userId: string,
  sessionId: string,
  message: DbChatMessage
): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return;
  await sb.from("chat_messages").upsert(
    {
      id: message.id,
      session_id: sessionId,
      user_id: userId,
      role: message.role === "assistant" ? "assistant" : "user",
      content: message.text,
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Uploads any local guest chats into Supabase Cloud when a user signs up or logs in,
 * guaranteeing valid UUIDs for sessions and messages.
 */
export async function syncLocalChatsToSupabase(
  userId: string,
  localSessions: DbChatSession[]
): Promise<DbChatSession[]> {
  const sb = getSupabaseBrowserClient();
  if (!sb || localSessions.length === 0) return localSessions;

  const normalized: DbChatSession[] = [];
  for (const s of localSessions) {
    const sessionId = UUID_REGEX.test(s.id) ? s.id : makeUuid();
    await sb.from("chat_sessions").upsert(
      {
        id: sessionId,
        user_id: userId,
        title: s.title,
        pinned: s.pinned,
        updated_at: new Date(s.updatedAt || Date.now()).toISOString(),
      },
      { onConflict: "id", ignoreDuplicates: true }
    );

    const normalizedMsgs: DbChatMessage[] = [];
    for (const m of s.messages) {
      const msgId = UUID_REGEX.test(m.id) ? m.id : makeUuid();
      normalizedMsgs.push({ ...m, id: msgId });
    }
    if (normalizedMsgs.length > 0) {
      await sb.from("chat_messages").upsert(
        normalizedMsgs.map((m) => ({
          id: m.id,
          session_id: sessionId,
          user_id: userId,
          role: m.role === "assistant" ? "assistant" : "user",
          content: m.text,
        })),
        { onConflict: "id", ignoreDuplicates: true }
      );
    }

    normalized.push({ ...s, id: sessionId, messages: normalizedMsgs });
  }
  return normalized;
}

export async function updateChatMessageInSupabase(
  messageId: string,
  content: string
): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return;
  await sb
    .from("chat_messages")
    .update({ content })
    .eq("id", messageId);
}

export async function deleteChatSessionInSupabase(
  sessionId: string
): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return;
  await sb.from("chat_sessions").delete().eq("id", sessionId);
}

export async function deleteAllUserChatsInSupabase(
  userId: string
): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return;
  await sb.from("chat_sessions").delete().eq("user_id", userId);
}

export async function trackAdEventInSupabase(
  adId: string,
  event: "impression" | "click"
): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb || !adId) return;
  await sb.rpc("futian_track_ad_event", {
    p_ad_id: adId,
    p_event: event,
  });
}

/**
 * Checks whether this browser's device_id is still an active session in user_devices.
 * Returns false if a 3rd device logged in and evicted this device.
 */
export async function checkCurrentDeviceActiveInSupabase(): Promise<boolean> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return true;
  const deviceId = getOrCreateDeviceId();
  const { data, error } = await sb.rpc("futian_is_device_active", {
    p_device_id: deviceId,
  });
  if (error) return true; // Fail open on transient network errors
  return Boolean(data);
}

export async function loadUserReadUpdatesFromSupabase(
  userId: string
): Promise<string[]> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return [];
  const { data, error } = await sb
    .from("update_reads")
    .select("update_id")
    .eq("user_id", userId);
  if (error || !Array.isArray(data)) return [];
  return data.map((r) => String(r.update_id));
}

export async function markUpdateReadInSupabase(
  userId: string,
  updateId: string
): Promise<void> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return;
  await sb
    .from("update_reads")
    .upsert({ user_id: userId, update_id: updateId }, { onConflict: "user_id,update_id" });
}

export async function requestLibraryDownloadInSupabase(
  itemId: string
): Promise<{ allowed: boolean; tier?: string; error?: string }> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return { allowed: true };

  const { data, error } = await sb.rpc("futian_record_library_download", {
    p_item_id: itemId,
  });

  if (error) {
    return {
      allowed: false,
      error: error.message || "Could not verify download limit.",
    };
  }
  return {
    allowed: Boolean(data?.allowed),
    tier: typeof data?.tier === "string" ? data.tier : undefined,
    error: typeof data?.error === "string" ? data.error : undefined,
  };
}

export async function redeemCodeInSupabase(
  code: string
): Promise<{ ok: boolean; user?: FutianUser; durationDays?: number; error?: string }> {
  const sb = getSupabaseBrowserClient();
  if (!sb) return { ok: false, error: "Database connection is not configured." };

  const { data, error } = await sb.rpc("futian_redeem_code", {
    p_code: code.trim().toUpperCase(),
  });

  if (error) {
    return { ok: false, error: error.message || "Could not redeem code." };
  }
  if (!data?.ok) {
    return { ok: false, error: data?.error || "Invalid redemption code." };
  }

  const freshUser = await fetchCurrentSupabaseUser();
  return {
    ok: true,
    user: freshUser ?? undefined,
    durationDays: Number(data.durationDays || 30),
  };
}
