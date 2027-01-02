"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import LiquidGlassSelect from "@/components/LiquidGlassSelect";
import LiquidGlassMultiSelect from "@/components/LiquidGlassMultiSelect";
import AdminKnowledgePanel, {
  type KnowledgeRow,
} from "@/components/AdminKnowledgePanel";
import PasswordInput from "@/components/PasswordInput";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import {
  DEFAULT_PLATFORM_SETTINGS,
  changePasswordInSupabase,
  mapProfileRowToUser,
  signOutFromSupabase,
  type PlatformPricingSettings,
} from "@/lib/futianDb";
import {
  FUTIA_SCHOOLS,
  STUDENT_LEVELS,
  formatDobDisplay,
  getUserFirstName,
  getUserFullName,
  getUserMiddleName,
  validateEmail,
  validatePassword,
  type FutianUser,
} from "@/lib/futiaSchools";
import { deleteR2FilesFromClient, uploadFileToR2 } from "@/lib/r2Client";
import {
  detectAttachmentType,
  generateLibraryDescription,
} from "@/lib/autoDescription";

type AdminTab =
  | "overview"
  | "users"
  | "contributors"
  | "ads"
  | "library"
  | "updates"
  | "knowledge"
  | "codes"
  | "premium"
  | "settings";

interface RedemptionCodeRow {
  id: string;
  code: string;
  label: string | null;
  duration_days: number;
  daily_ai_limit: number;
  allow_library_download: boolean;
  allow_cloud_chat: boolean;
  hide_ads: boolean;
  max_devices: number;
  status: "active" | "redeemed" | "cancelled";
  redeemed_by_email: string | null;
  redeemed_at: string | null;
  expires_at: string | null;
  created_at: string;
}

interface AdminAdRow {
  id: string;
  sponsor_name: string;
  advertiser_email: string;
  contact_phone?: string | null;
  title: string;
  body: string | null;
  image_url: string | null;
  cta_label: string | null;
  cta_url: string | null;
  placement: "sidebar" | "welcome-modal" | "both";
  duration_days?: number;
  status: string;
  amount_kobo: number;
  paystack_reference: string | null;
  starts_at: string | null;
  ends_at: string | null;
  impressions: number;
  clicks: number;
  rejection_reason: string | null;
  created_at: string;
}

interface AdminLibraryAttachment {
  url: string;
  name: string;
  type: string;
  size?: number;
}

interface AdminLibraryRow {
  id: string;
  title: string;
  description: string;
  material_type: "document" | "image" | "text" | "video" | "audio";
  audience: "everyone" | "targeted";
  school_code: string | null;
  department_code: string | null;
  level: number | null;
  school_codes?: string[] | null;
  department_codes?: string[] | null;
  levels?: number[] | null;
  file_url: string | null;
  file_name: string | null;
  attachments?: AdminLibraryAttachment[] | null;
  text_content?: string | null;
  uploader_name: string;
  uploader_role: string;
  status: string;
  created_at: string;
}

interface AdminUpdateRow {
  id: string;
  title: string;
  body: string | null;
  image_url: string | null;
  category: "general" | "academic" | "exams" | "memo" | "events";
  audience: "everyone" | "targeted";
  school_code: string | null;
  department_code: string | null;
  level: number | null;
  school_codes?: string[] | null;
  department_codes?: string[] | null;
  levels?: number[] | null;
  poster_name: string;
  poster_role: string;
  status: string;
  is_urgent?: boolean;
  popup_expires_at?: string | null;
  created_at: string;
}

type PopupDurationUnit = "minutes" | "hours" | "days" | "months";

function computePopupExpiryIso(value: number, unit: PopupDurationUnit): string {
  const n = Math.max(1, Number(value) || 1);
  const msMap: Record<PopupDurationUnit, number> = {
    minutes: 60_000,
    hours: 3_600_000,
    days: 86_400_000,
    months: 30 * 86_400_000,
  };
  return new Date(Date.now() + n * msMap[unit]).toISOString();
}

interface UsageRow {
  id: string;
  service: string;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  created_at: string;
}

interface PaymentRow {
  id: string;
  email?: string | null;
  paystack_reference?: string | null;
  amount_kobo: number;
  status: string;
  purpose: string;
  created_at: string;
}

interface StorageStatsResponse {
  r2: {
    configured: boolean;
    bucket: string;
    totalObjects: number;
    totalBytes: number;
    freeTierBytes: number;
    folders: {
      library: { count: number; bytes: number };
      updates: { count: number; bytes: number };
      ads: { count: number; bytes: number };
      map: { count: number; bytes: number };
      other: { count: number; bytes: number };
    };
  };
  supabase: {
    dbSizeBytes: number;
    dbFreeTierBytes: number;
    authFreeTierUsers: number;
    profiles: number;
    chatSessions: number;
    chatMessages: number;
    libraryItems: number;
    updates: number;
    aiKnowledge: number;
    ads: number;
    payments: number;
    usageLogs: number;
  };
  brevo: {
    todaySent: number;
    dailyFreeLimit: number;
  };
}

function formatBytesHuman(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const NAV_TABS: { id: AdminTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "users", label: "Users" },
  { id: "contributors", label: "Contributors" },
  { id: "ads", label: "Ads" },
  { id: "library", label: "Library" },
  { id: "updates", label: "Updates" },
  { id: "knowledge", label: "AI Knowledge" },
  { id: "codes", label: "Redemption Codes" },
  { id: "premium", label: "Premium & Limits" },
  { id: "settings", label: "Admin Settings" },
];

const ADMIN_TAB_STORAGE_KEY = "futian-admin-active-tab";

function isAdminTab(value: string | null): value is AdminTab {
  return Boolean(value && NAV_TABS.some((t) => t.id === value));
}

export default function AdminConsole() {
  const [authChecking, setAuthChecking] = useState(true);
  const [adminUser, setAdminUser] = useState<FutianUser | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  const [tabHydrated, setTabHydrated] = useState(false);
  const [themeMode, setThemeMode] = useState<"system" | "light" | "dark">("system");

  // Login & Forgot Password state
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotStep, setForgotStep] = useState<"email" | "code" | "reset">("email");
  const [forgotEmail, setForgotEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newResetPass, setNewResetPass] = useState("");
  const [confirmResetPass, setConfirmResetPass] = useState("");

  // Live Supabase data
  const [users, setUsers] = useState<FutianUser[]>([]);
  const [ads, setAds] = useState<AdminAdRow[]>([]);
  const [libraryItems, setLibraryItems] = useState<AdminLibraryRow[]>([]);
  const [updates, setUpdates] = useState<AdminUpdateRow[]>([]);
  const [usageLogs, setUsageLogs] = useState<UsageRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [knowledgeItems, setKnowledgeItems] = useState<KnowledgeRow[]>([]);
  const [redemptionCodes, setRedemptionCodes] = useState<RedemptionCodeRow[]>([]);
  const [storageStats, setStorageStats] = useState<StorageStatsResponse | null>(null);
  const [codeLabel, setCodeLabel] = useState("");
  const [codeDurationDays, setCodeDurationDays] = useState(30);
  const [codeDailyAiLimit, setCodeDailyAiLimit] = useState(15);
  const [codeMaxDevices, setCodeMaxDevices] = useState(2);
  const [codeAllowLibrary, setCodeAllowLibrary] = useState(true);
  const [codeHideAds, setCodeHideAds] = useState(true);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [platformSettings, setPlatformSettings] = useState<PlatformPricingSettings>(
    DEFAULT_PLATFORM_SETTINGS
  );
  const [loadingData, setLoadingData] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Filters & Modals
  const [userSearch, setUserSearch] = useState("");
  const [userSchoolFilter, setUserSchoolFilter] = useState("all");
  const [userPlanFilter, setUserPlanFilter] = useState("all");
  const [userLevelFilter, setUserLevelFilter] = useState("all");
  const [selectedUser, setSelectedUser] = useState<FutianUser | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  const [contribFilter, setContribFilter] = useState("all");
  const [selectedContrib, setSelectedContrib] = useState<FutianUser | null>(null);

  const [adFilter, setAdFilter] = useState("all");
  const [selectedAd, setSelectedAd] = useState<AdminAdRow | null>(null);
  const [adRejectReason, setAdRejectReason] = useState("");
  const [createAdOpen, setCreateAdOpen] = useState(false);
  const [newAdSponsor, setNewAdSponsor] = useState("");
  const [newAdEmail, setNewAdEmail] = useState("");
  const [newAdTitle, setNewAdTitle] = useState("");
  const [newAdBody, setNewAdBody] = useState("");
  const [newAdCtaLabel, setNewAdCtaLabel] = useState("");
  const [newAdCtaUrl, setNewAdCtaUrl] = useState("");
  const [newAdPlacement, setNewAdPlacement] = useState<"sidebar" | "welcome-modal" | "both">("sidebar");
  const [newAdDurationDays, setNewAdDurationDays] = useState(30);
  const [newAdImageFile, setNewAdImageFile] = useState<File | null>(null);
  const [newAdImagePreviewUrl, setNewAdImagePreviewUrl] = useState<string | null>(null);
  const [creatingAd, setCreatingAd] = useState(false);

  // Live object URL preview for attached Ad banner image
  useEffect(() => {
    if (!newAdImageFile) {
      setNewAdImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(newAdImageFile);
    setNewAdImagePreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [newAdImageFile]);

  // Search, inline delete confirm & edit modals for Library, Updates, Codes
  const [libSearch, setLibSearch] = useState("");
  const [updSearch, setUpdSearch] = useState("");
  const [codeSearch, setCodeSearch] = useState("");
  const [confirmDeleteLibId, setConfirmDeleteLibId] = useState<string | null>(null);
  const [confirmDeleteUpdId, setConfirmDeleteUpdId] = useState<string | null>(null);
  const [confirmCancelCodeId, setConfirmCancelCodeId] = useState<string | null>(null);

  const [editingLib, setEditingLib] = useState<AdminLibraryRow | null>(null);
  const [editLibTitle, setEditLibTitle] = useState("");
  const [editLibDesc, setEditLibDesc] = useState("");
  const [editLibAudience, setEditLibAudience] = useState<"everyone" | "targeted">("everyone");
  const [editLibSchools, setEditLibSchools] = useState<string[]>([]);
  const [editLibDepts, setEditLibDepts] = useState<string[]>([]);
  const [editLibLevels, setEditLibLevels] = useState<string[]>([]);
  const [savingLibEdit, setSavingLibEdit] = useState(false);

  const [editingUpd, setEditingUpd] = useState<AdminUpdateRow | null>(null);
  const [editUpdTitle, setEditUpdTitle] = useState("");
  const [editUpdBody, setEditUpdBody] = useState("");
  const [editUpdCategory, setEditUpdCategory] = useState<AdminUpdateRow["category"]>("general");
  const [editUpdAudience, setEditUpdAudience] = useState<"everyone" | "targeted">("everyone");
  const [editUpdSchools, setEditUpdSchools] = useState<string[]>([]);
  const [editUpdDepts, setEditUpdDepts] = useState<string[]>([]);
  const [editUpdLevels, setEditUpdLevels] = useState<string[]>([]);
  const [editUpdIsUrgent, setEditUpdIsUrgent] = useState(false);
  const [editUpdDurationValue, setEditUpdDurationValue] = useState(24);
  const [editUpdDurationUnit, setEditUpdDurationUnit] = useState<PopupDurationUnit>("hours");
  const [savingUpdEdit, setSavingUpdEdit] = useState(false);

  // Library Upload form
  const [libTitle, setLibTitle] = useState("");
  const [libDesc, setLibDesc] = useState("");
  const [libType, setLibType] = useState<
    "mixed" | AdminLibraryRow["material_type"]
  >("mixed");
  const [libAudience, setLibAudience] = useState<"everyone" | "targeted">("everyone");
  const [libSchools, setLibSchools] = useState<string[]>([]);
  const [libDepts, setLibDepts] = useState<string[]>([]);
  const [libLevels, setLibLevels] = useState<string[]>([]);
  const [libTextContent, setLibTextContent] = useState("");
  const [libFiles, setLibFiles] = useState<File[]>([]);
  const [libUploadProgress, setLibUploadProgress] = useState<string | null>(null);
  const [libUploading, setLibUploading] = useState(false);

  // Update Post form
  const [updTitle, setUpdTitle] = useState("");
  const [updBody, setUpdBody] = useState("");
  const [updCategory, setUpdCategory] = useState<AdminUpdateRow["category"]>("general");
  const [updAudience, setUpdAudience] = useState<"everyone" | "targeted">("everyone");
  const [updSchools, setUpdSchools] = useState<string[]>([]);
  const [updDepts, setUpdDepts] = useState<string[]>([]);
  const [updLevels, setUpdLevels] = useState<string[]>([]);
  const [updImageFile, setUpdImageFile] = useState<File | null>(null);
  const [updIsUrgent, setUpdIsUrgent] = useState(false);
  const [updDurationValue, setUpdDurationValue] = useState(24);
  const [updDurationUnit, setUpdDurationUnit] = useState<PopupDurationUnit>("hours");
  const [updPosting, setUpdPosting] = useState(false);

  // Settings saving
  const [savingSettings, setSavingSettings] = useState(false);
  const [adminNewEmail, setAdminNewEmail] = useState("");
  const [adminCurrPass, setAdminCurrPass] = useState("");
  const [adminNewPass, setAdminNewPass] = useState("");
  const [adminConfPass, setAdminConfPass] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

  // Lock background page scroll whenever an Admin modal is open
  useEffect(() => {
    if (
      !selectedUser &&
      !selectedContrib &&
      !selectedAd &&
      !editingLib &&
      !editingUpd &&
      !createAdOpen
    ) {
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [selectedUser, selectedContrib, selectedAd, editingLib, editingUpd, createAdOpen]);

  const [todayCutoffMs, setTodayCutoffMs] = useState<number>(0);

  // Compute start-of-today timestamp on the client (Next.js 16 cacheComponents safe)
  useEffect(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    setTodayCutoffMs(startOfToday.getTime());
  }, []);

  // Restore last active Admin tab on refresh (URL hash first, then localStorage)
  useEffect(() => {
    try {
      const hashTab = window.location.hash.replace(/^#/, "").trim();
      const storedTab = window.localStorage.getItem(ADMIN_TAB_STORAGE_KEY);
      if (isAdminTab(hashTab)) {
        setActiveTab(hashTab);
      } else if (isAdminTab(storedTab)) {
        setActiveTab(storedTab);
      }
    } catch {
      // ignore
    } finally {
      setTabHydrated(true);
    }
  }, []);

  // Persist active Admin tab to localStorage + URL hash whenever it changes
  useEffect(() => {
    if (!tabHydrated) return;
    try {
      window.localStorage.setItem(ADMIN_TAB_STORAGE_KEY, activeTab);
      if (adminUser && window.location.hash !== `#${activeTab}`) {
        window.history.replaceState(null, "", `#${activeTab}`);
      }
    } catch {
      // ignore
    }
  }, [activeTab, tabHydrated, adminUser]);

  // Dynamically set browser tab title: neutral "Sign In" when logged out, "FUTIAN Console" once authenticated
  useEffect(() => {
    document.title = adminUser ? "FUTIAN Console" : "Sign In";
  }, [adminUser]);

  // Theme sync
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("futian-theme");
      if (saved === "light" || saved === "dark" || saved === "system") {
        setThemeMode(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (themeMode === "system") delete root.dataset.theme;
    else root.dataset.theme = themeMode;
    try {
      window.localStorage.setItem("futian-theme", themeMode);
    } catch {
      // ignore
    }
  }, [themeMode]);

  const loadAllAdminData = useCallback(async () => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setLoadingData(true);
    try {
      const [
        usersRes,
        adsRes,
        libRes,
        updRes,
        usageRes,
        payRes,
        setRes,
        codesRes,
        knowledgeRes,
      ] = await Promise.all([
        sb.from("profiles").select("*").order("created_at", { ascending: false }),
        sb.from("ads").select("*").order("created_at", { ascending: false }),
        sb.from("library_items").select("*").order("created_at", { ascending: false }),
        sb.from("updates").select("*").order("created_at", { ascending: false }),
        sb.from("usage_logs").select("*").order("created_at", { ascending: false }).limit(500),
        sb.from("payments").select("*").order("created_at", { ascending: false }).limit(500),
        sb.from("platform_settings").select("value").eq("key", "pricing_and_limits").maybeSingle(),
        sb.from("redemption_codes").select("*").order("created_at", { ascending: false }),
        sb.from("ai_knowledge").select("*").order("updated_at", { ascending: false }),
      ]);

      if (!usersRes.error && Array.isArray(usersRes.data)) {
        setUsers(
          usersRes.data.map((r) => mapProfileRowToUser(r as Record<string, unknown>))
        );
      }
      if (!adsRes.error && Array.isArray(adsRes.data)) {
        setAds(adsRes.data as AdminAdRow[]);
      }
      if (!libRes.error && Array.isArray(libRes.data)) {
        setLibraryItems(libRes.data as AdminLibraryRow[]);
      }
      if (!updRes.error && Array.isArray(updRes.data)) {
        setUpdates(updRes.data as AdminUpdateRow[]);
      }
      if (!usageRes.error && Array.isArray(usageRes.data)) {
        setUsageLogs(usageRes.data as UsageRow[]);
      }
      if (!payRes.error && Array.isArray(payRes.data)) {
        setPayments(payRes.data as PaymentRow[]);
      }
      if (!setRes.error && setRes.data?.value && typeof setRes.data.value === "object") {
        setPlatformSettings({
          ...DEFAULT_PLATFORM_SETTINGS,
          ...(setRes.data.value as Partial<PlatformPricingSettings>),
        });
      }
      if (!codesRes.error && Array.isArray(codesRes.data)) {
        setRedemptionCodes(codesRes.data as RedemptionCodeRow[]);
      }
      if (!knowledgeRes.error && Array.isArray(knowledgeRes.data)) {
        setKnowledgeItems(knowledgeRes.data as KnowledgeRow[]);
      }

      // Fetch live Cloudflare R2 + Supabase storage statistics
      try {
        const { data: sessData } = await sb.auth.getSession();
        const token = sessData?.session?.access_token;
        if (token) {
          const stRes = await fetch("/api/admin/storage-stats", {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (stRes.ok) {
            const stJson = (await stRes.json()) as StorageStatsResponse;
            setStorageStats(stJson);
          }
        }
      } catch {
        // ignore storage fetch errors
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  // Check existing admin session on mount
  useEffect(() => {
    const sb = getSupabaseBrowserClient();
    if (!sb) {
      setAuthChecking(false);
      return;
    }
    void (async () => {
      try {
        const { data } = await sb.auth.getSession();
        const uid = data?.session?.user?.id;
        if (uid) {
          const { data: prof } = await sb
            .from("profiles")
            .select("*")
            .eq("id", uid)
            .maybeSingle();
          if (prof && prof.role === "admin" && !prof.suspended) {
            const mapped = mapProfileRowToUser(prof as Record<string, unknown>);
            setAdminUser(mapped);
            setAdminNewEmail(mapped.email);
            await loadAllAdminData();
          }
        }
      } finally {
        setAuthChecking(false);
      }
    })();
  }, [loadAllAdminData]);

  const sendAdminNotificationEmail = useCallback(
    async (toEmail: string, toName: string, subject: string, message: string) => {
      const sb = getSupabaseBrowserClient();
      if (!sb) return;
      const { data } = await sb.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) return;
      await fetch("/api/admin/notify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ toEmail, toName, subject, message }),
      }).catch(() => {});
    },
    []
  );

  // Admin Login
  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthInfo(null);
    const sb = getSupabaseBrowserClient();
    if (!sb) {
      setAuthError("Supabase is not configured.");
      return;
    }

    setAuthBusy(true);
    try {
      const { data, error } = await sb.auth.signInWithPassword({
        email: loginEmail.trim().toLowerCase(),
        password: loginPassword,
      });
      if (error || !data.user) {
        setAuthError("Invalid email or password.");
        return;
      }
      const { data: prof } = await sb
        .from("profiles")
        .select("*")
        .eq("id", data.user.id)
        .maybeSingle();

      if (!prof || prof.role !== "admin" || prof.suspended) {
        await sb.auth.signOut().catch(() => {});
        setAuthError("Invalid email or password.");
        return;
      }

      const mapped = mapProfileRowToUser(prof as Record<string, unknown>);
      setAdminUser(mapped);
      setAdminNewEmail(mapped.email);
      setLoginPassword("");
      await loadAllAdminData();
    } finally {
      setAuthBusy(false);
    }
  };

  // Admin Forgot Password (Brevo 6-digit OTP)
  const handleForgotSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthInfo(null);
    const emailErr = validateEmail(forgotEmail);
    if (emailErr) {
      setAuthError(emailErr);
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotEmail.trim().toLowerCase() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Could not send verification code.");
        return;
      }
      setForgotStep("code");
      setAuthInfo(data.message || "6-digit code sent via Brevo.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: forgotEmail.trim().toLowerCase(),
          code: otpCode.replace(/\D/g, ""),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Invalid or expired code.");
        return;
      }
      setAuthInfo(null);
      setForgotStep("reset");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotResetPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    const passErr = validatePassword(newResetPass);
    if (passErr) {
      setAuthError(passErr);
      return;
    }
    if (newResetPass !== confirmResetPass) {
      setAuthError("Passwords do not match.");
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: forgotEmail.trim().toLowerCase(),
          code: otpCode.replace(/\D/g, ""),
          newPassword: newResetPass,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Failed to reset password.");
        return;
      }
      setLoginEmail(forgotEmail.trim().toLowerCase());
      setForgotMode(false);
      setForgotStep("email");
      setOtpCode("");
      setNewResetPass("");
      setConfirmResetPass("");
      setAuthInfo("Admin password updated. Log in with your new password.");
    } finally {
      setAuthBusy(false);
    }
  };

  // Admin User Actions
  const handleUpdateUser = async (
    target: FutianUser,
    patch: Record<string, unknown>,
    successMsg: string
  ) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { data, error } = await sb
      .from("profiles")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", target.id)
      .select("*")
      .single();
    if (error || !data) {
      showToast(error?.message || "Update failed.");
      return;
    }
    const updated = mapProfileRowToUser(data as Record<string, unknown>);
    setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
    if (selectedUser?.id === updated.id) setSelectedUser(updated);
    if (selectedContrib?.id === updated.id) setSelectedContrib(updated);
    showToast(successMsg);
  };

  const handleDeleteUser = async (target: FutianUser) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.rpc("futian_admin_delete_user", {
      p_target_user_id: target.id,
    });
    if (error) {
      showToast(error.message || "Could not delete user.");
      return;
    }
    setUsers((prev) => prev.filter((u) => u.id !== target.id));
    setSelectedUser(null);
    setConfirmDeleteUserId(null);
    showToast("User deleted.");
  };

  // Contributor Actions (Approve / Enable / Disable / Reject)
  const handleContributorDecision = async (
    target: FutianUser,
    status: "approved" | "rejected" | "suspended"
  ) => {
    const wasDisabled = target.contributorStatus === "suspended";
    const toastMsg =
      status === "suspended"
        ? "Contributor account disabled."
        : status === "approved"
          ? wasDisabled
            ? "Contributor account enabled."
            : "Contributor approved."
          : "Contributor application rejected.";

    await handleUpdateUser(
      target,
      {
        role: status === "approved" ? "contributor" : "student",
        contributor_status: status,
      },
      toastMsg
    );

    const firstName = getUserFirstName(target) || target.surname;
    const subject =
      status === "approved"
        ? wasDisabled
          ? "Your FUTIAN Contributor account has been re-enabled"
          : "Your FUTIAN Contributor access is approved"
        : status === "suspended"
          ? "Your FUTIAN Contributor account has been disabled"
          : "Update on your FUTIAN Contributor application";
    const body =
      status === "approved"
        ? wasDisabled
          ? `Hi ${firstName},\n\nYour FUTIAN Contributor account has been re-enabled. You can now sign back into the Contributor Hub to upload Library materials, post Updates, and contribute AI Knowledge.\n\nThank you for helping FUTIA students.`
          : `Hi ${firstName},\n\nYour FUTIAN Contributor application has been approved! Anything you upload to Library or post in Updates will publish automatically.\n\nThank you for helping FUTIA students.`
        : status === "suspended"
          ? `Hi ${firstName},\n\nYour FUTIAN Contributor account has been disabled by the Admin. Reach out to hellofutian@gmail.com if you have questions.`
          : `Hi ${firstName},\n\nYour FUTIAN Contributor application was not approved. Reach out to hellofutian@gmail.com if you have questions.`;
    void sendAdminNotificationEmail(target.email, getUserFullName(target), subject, body);
  };

  // Ad Actions
  const handleAdDecision = async (
    ad: AdminAdRow,
    status: "approved" | "paused" | "rejected"
  ) => {
    const sb = getSupabaseBrowserClient();
    if (!sb || !adminUser) return;
    const patch: Record<string, unknown> = {
      status,
      reviewed_by: adminUser.id,
      rejection_reason: status === "rejected" ? adRejectReason.trim() || null : null,
    };
    if (status === "approved") {
      const now = Date.now();
      const days = Math.max(1, Number(ad.duration_days ?? 7));
      if (!ad.starts_at) {
        patch.starts_at = new Date(now).toISOString();
      }
      if (!ad.ends_at || ad.status === "pending_review") {
        patch.starts_at = new Date(now).toISOString();
        patch.ends_at = new Date(now + days * 86_400_000).toISOString();
      }
    }
    const { data, error } = await sb
      .from("ads")
      .update(patch)
      .eq("id", ad.id)
      .select("*")
      .single();
    if (error || !data) {
      showToast(error?.message || "Could not update ad.");
      return;
    }
    const updated = data as AdminAdRow;
    setAds((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    setSelectedAd(updated);
    setAdRejectReason("");
    showToast(`Ad ${status}.`);

    if (status === "approved" || status === "rejected") {
      void sendAdminNotificationEmail(
        ad.advertiser_email,
        ad.sponsor_name,
        status === "approved"
          ? `Your FUTIAN Ad "${ad.title}" is now live`
          : `Your FUTIAN Ad "${ad.title}" was not approved`,
        status === "approved"
          ? `Hi ${ad.sponsor_name},\n\nYour ad "${ad.title}" has been approved and is now live on FUTIAN.`
          : `Hi ${ad.sponsor_name},\n\nYour ad "${ad.title}" was rejected.${adRejectReason.trim() ? `\nReason: ${adRejectReason.trim()}` : ""}\n\nContact hellofutian@gmail.com for assistance.`
      );
    }
  };

  // Admin Upload to Library (supports multiple files — PDFs, images <=100KB, videos, audio — to Cloudflare R2)
  const handleAdminLibraryUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (libUploading || !adminUser) return;
    if (!libTitle.trim()) {
      showToast("Enter a title for the material.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;

    setLibUploading(true);
    setLibUploadProgress(null);
    try {
      const uploadedAttachments: {
        name: string;
        url: string;
        sizeBytes: number;
        type: "document" | "image" | "video" | "audio";
      }[] = [];

      if (libType !== "text" && libFiles.length > 0) {
        for (let i = 0; i < libFiles.length; i++) {
          const f = libFiles[i];
          setLibUploadProgress(`Uploading ${i + 1}/${libFiles.length}…`);
          const attType = detectAttachmentType(f);
          const uploaded = await uploadFileToR2(f, "library", {
            forceImageCompress: attType === "image",
          });
          uploadedAttachments.push({
            name: uploaded.fileName,
            url: uploaded.publicUrl,
            sizeBytes: uploaded.fileSize,
            type: attType,
          });
        }
      }

      const firstFile = uploadedAttachments[0] ?? null;
      const resolvedMaterialType: AdminLibraryRow["material_type"] =
        libType === "mixed"
          ? firstFile?.type ?? "document"
          : libType;
      const finalDescription =
        libDesc.trim() ||
        generateLibraryDescription({
          title: libTitle.trim(),
          materialType: resolvedMaterialType,
          files: libFiles.map((f) => ({ name: f.name, type: f.type })),
          audience: libAudience,
          schoolCodes: libSchools,
          departmentCodes: libDepts,
          levels: libLevels,
        });

      const primarySchool = FUTIA_SCHOOLS.find((s) => s.code === libSchools[0]);
      const primaryDept = FUTIA_SCHOOLS.flatMap((s) => s.departments).find(
        (d) => d.code === libDepts[0]
      );
      const parsedLibLevels = libLevels
        .map((l) => Number(l))
        .filter((n) => Number.isFinite(n));

      const { data, error } = await sb
        .from("library_items")
        .insert({
          title: libTitle.trim(),
          description: finalDescription,
          material_type: resolvedMaterialType,
          audience: libAudience,
          school_code: libAudience === "targeted" && libSchools[0] ? libSchools[0] : null,
          school_name: libAudience === "targeted" && primarySchool ? primarySchool.name : null,
          department_code: libAudience === "targeted" && libDepts[0] ? libDepts[0] : null,
          department_name: libAudience === "targeted" && primaryDept ? primaryDept.name : null,
          level: libAudience === "targeted" && parsedLibLevels[0] ? parsedLibLevels[0] : null,
          school_codes: libAudience === "targeted" && libSchools.length > 0 ? libSchools : null,
          department_codes: libAudience === "targeted" && libDepts.length > 0 ? libDepts : null,
          levels: libAudience === "targeted" && parsedLibLevels.length > 0 ? parsedLibLevels : null,
          file_url: firstFile?.url ?? null,
          file_name: firstFile?.name ?? null,
          file_size_bytes: firstFile?.sizeBytes ?? null,
          files: uploadedAttachments,
          text_content: libType === "text" ? libTextContent.trim() : null,
          uploaded_by: adminUser.id,
          uploader_name: "FUTIAN Admin",
          uploader_role: "Admin",
          status: "published",
        })
        .select("*")
        .single();

      if (error || !data) {
        showToast(error?.message || "Failed to publish material.");
        return;
      }
      setLibraryItems((prev) => [data as AdminLibraryRow, ...prev]);
      setLibTitle("");
      setLibDesc("");
      setLibTextContent("");
      setLibFiles([]);
      setLibSchools([]);
      setLibDepts([]);
      setLibLevels([]);
      showToast(
        uploadedAttachments.length > 1
          ? `Published pack (${uploadedAttachments.length} files) to Library.`
          : "Published to Library."
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setLibUploading(false);
      setLibUploadProgress(null);
    }
  };

  const handleRemoveLibraryItem = async (item: AdminLibraryRow) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("library_items").delete().eq("id", item.id);
    if (error) {
      showToast(error.message);
      return;
    }
    const urlsToDelete = new Set<string>();
    if (item.file_url) urlsToDelete.add(item.file_url);
    if (Array.isArray(item.attachments)) {
      for (const a of item.attachments) {
        if (a?.url) urlsToDelete.add(a.url);
      }
    }
    if (urlsToDelete.size > 0) {
      void deleteR2FilesFromClient(Array.from(urlsToDelete));
    }
    setLibraryItems((prev) => prev.filter((i) => i.id !== item.id));
    setConfirmDeleteLibId(null);
    if (editingLib?.id === item.id) setEditingLib(null);
    showToast("Library material & R2 files removed.");
  };

  const openEditLibraryModal = (item: AdminLibraryRow) => {
    setEditingLib(item);
    setEditLibTitle(item.title);
    setEditLibDesc(item.description || "");
    setEditLibAudience(item.audience);
    setEditLibSchools(
      item.school_codes && item.school_codes.length > 0
        ? item.school_codes
        : item.school_code
          ? [item.school_code]
          : []
    );
    setEditLibDepts(
      item.department_codes && item.department_codes.length > 0
        ? item.department_codes
        : item.department_code
          ? [item.department_code]
          : []
    );
    setEditLibLevels(
      item.levels && item.levels.length > 0
        ? item.levels.map(String)
        : item.level
          ? [String(item.level)]
          : []
    );
  };

  const handleSaveLibraryEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLib || savingLibEdit) return;
    const trimmedTitle = editLibTitle.trim();
    if (!trimmedTitle) {
      showToast("Title cannot be empty.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingLibEdit(true);
    try {
      const parsedLevels = editLibLevels
        .map((l) => Number(l))
        .filter((n) => Number.isFinite(n));
      const payload = {
        title: trimmedTitle,
        description: editLibDesc.trim(),
        audience: editLibAudience,
        school_code: editLibAudience === "targeted" && editLibSchools[0] ? editLibSchools[0] : null,
        department_code: editLibAudience === "targeted" && editLibDepts[0] ? editLibDepts[0] : null,
        level: editLibAudience === "targeted" && parsedLevels[0] ? parsedLevels[0] : null,
        school_codes: editLibAudience === "targeted" && editLibSchools.length > 0 ? editLibSchools : null,
        department_codes: editLibAudience === "targeted" && editLibDepts.length > 0 ? editLibDepts : null,
        levels: editLibAudience === "targeted" && parsedLevels.length > 0 ? parsedLevels : null,
      };
      const { data, error } = await sb
        .from("library_items")
        .update(payload)
        .eq("id", editingLib.id)
        .select("*")
        .single();
      if (error || !data) {
        showToast(error?.message || "Could not update material.");
        return;
      }
      setLibraryItems((prev) =>
        prev.map((i) => (i.id === editingLib.id ? (data as AdminLibraryRow) : i))
      );
      setEditingLib(null);
      showToast("Library material updated.");
    } finally {
      setSavingLibEdit(false);
    }
  };

  // Admin Post Update (images auto-compressed <= 100 KB)
  const handleAdminPostUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (updPosting || !adminUser) return;
    if (!updTitle.trim()) {
      showToast("Enter an update title.");
      return;
    }
    if (!updBody.trim() && !updImageFile) {
      showToast("Add text or an image memo for the update.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;

    setUpdPosting(true);
    try {
      let imageUrl: string | null = null;
      if (updImageFile) {
        const uploaded = await uploadFileToR2(updImageFile, "updates", {
          forceImageCompress: true,
        });
        imageUrl = uploaded.publicUrl;
      }

      const parsedUpdLevels = updLevels
        .map((l) => Number(l))
        .filter((n) => Number.isFinite(n));

      const { data, error } = await sb
        .from("updates")
        .insert({
          title: updTitle.trim(),
          body: updBody.trim() || null,
          image_url: imageUrl,
          category: updCategory,
          audience: updAudience,
          school_code: updAudience === "targeted" && updSchools[0] ? updSchools[0] : null,
          department_code: updAudience === "targeted" && updDepts[0] ? updDepts[0] : null,
          level: updAudience === "targeted" && parsedUpdLevels[0] ? parsedUpdLevels[0] : null,
          school_codes: updAudience === "targeted" && updSchools.length > 0 ? updSchools : null,
          department_codes: updAudience === "targeted" && updDepts.length > 0 ? updDepts : null,
          levels: updAudience === "targeted" && parsedUpdLevels.length > 0 ? parsedUpdLevels : null,
          posted_by: adminUser.id,
          poster_name: "FUTIAN Admin",
          poster_role: "Admin",
          status: "published",
          is_urgent: updIsUrgent,
          popup_expires_at: updIsUrgent
            ? computePopupExpiryIso(updDurationValue, updDurationUnit)
            : null,
        })
        .select("*")
        .single();

      if (error || !data) {
        showToast(error?.message || "Failed to post update.");
        return;
      }
      setUpdates((prev) => [data as AdminUpdateRow, ...prev]);
      setUpdTitle("");
      setUpdBody("");
      setUpdImageFile(null);
      setUpdSchools([]);
      setUpdDepts([]);
      setUpdLevels([]);
      setUpdIsUrgent(false);
      showToast(updIsUrgent ? "Urgent Update published live!" : "Update published live.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to post update.");
    } finally {
      setUpdPosting(false);
    }
  };

  const handleRemoveUpdate = async (u: AdminUpdateRow) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("updates").delete().eq("id", u.id);
    if (error) {
      showToast(error.message);
      return;
    }
    if (u.image_url) {
      void deleteR2FilesFromClient([u.image_url]);
    }
    setUpdates((prev) => prev.filter((item) => item.id !== u.id));
    setConfirmDeleteUpdId(null);
    if (editingUpd?.id === u.id) setEditingUpd(null);
    showToast("Update & media removed.");
  };

  const openEditUpdateModal = (u: AdminUpdateRow) => {
    setEditingUpd(u);
    setEditUpdTitle(u.title);
    setEditUpdBody(u.body || "");
    setEditUpdCategory(u.category);
    setEditUpdAudience(u.audience);
    setEditUpdSchools(
      u.school_codes && u.school_codes.length > 0
        ? u.school_codes
        : u.school_code
          ? [u.school_code]
          : []
    );
    setEditUpdDepts(
      u.department_codes && u.department_codes.length > 0
        ? u.department_codes
        : u.department_code
          ? [u.department_code]
          : []
    );
    setEditUpdLevels(
      u.levels && u.levels.length > 0
        ? u.levels.map(String)
        : u.level
          ? [String(u.level)]
          : []
    );
    setEditUpdIsUrgent(Boolean(u.is_urgent));
    setEditUpdDurationValue(24);
    setEditUpdDurationUnit("hours");
  };

  const handleSaveUpdateEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUpd || savingUpdEdit) return;
    const trimmedTitle = editUpdTitle.trim();
    if (!trimmedTitle) {
      showToast("Title cannot be empty.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingUpdEdit(true);
    try {
      const parsedLevels = editUpdLevels
        .map((l) => Number(l))
        .filter((n) => Number.isFinite(n));
      const payload = {
        title: trimmedTitle,
        body: editUpdBody.trim() || null,
        category: editUpdCategory,
        audience: editUpdAudience,
        school_code: editUpdAudience === "targeted" && editUpdSchools[0] ? editUpdSchools[0] : null,
        department_code: editUpdAudience === "targeted" && editUpdDepts[0] ? editUpdDepts[0] : null,
        level: editUpdAudience === "targeted" && parsedLevels[0] ? parsedLevels[0] : null,
        school_codes: editUpdAudience === "targeted" && editUpdSchools.length > 0 ? editUpdSchools : null,
        department_codes: editUpdAudience === "targeted" && editUpdDepts.length > 0 ? editUpdDepts : null,
        levels: editUpdAudience === "targeted" && parsedLevels.length > 0 ? parsedLevels : null,
        is_urgent: editUpdIsUrgent,
        popup_expires_at: editUpdIsUrgent
          ? computePopupExpiryIso(editUpdDurationValue, editUpdDurationUnit)
          : null,
      };
      const { data, error } = await sb
        .from("updates")
        .update(payload)
        .eq("id", editingUpd.id)
        .select("*")
        .single();
      if (error || !data) {
        showToast(error?.message || "Could not update post.");
        return;
      }
      setUpdates((prev) =>
        prev.map((item) => (item.id === editingUpd.id ? (data as AdminUpdateRow) : item))
      );
      setEditingUpd(null);
      showToast("Update saved.");
    } finally {
      setSavingUpdEdit(false);
    }
  };

  // Direct Admin Ad Creation (house promo or offline-paid sponsor)
  const handleCreateDirectAd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingAd || !adminUser) return;
    if (!newAdSponsor.trim() || !newAdTitle.trim()) {
      showToast("Enter sponsor name and ad title.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setCreatingAd(true);
    try {
      let imageUrl: string | null = null;
      if (newAdImageFile) {
        const uploaded = await uploadFileToR2(newAdImageFile, "ads", {
          forceImageCompress: true,
        });
        imageUrl = uploaded.publicUrl;
      }
      const nowIso = new Date().toISOString();
      const days = Math.max(1, Number(newAdDurationDays) || 30);
      const endsIso = new Date(Date.now() + days * 86400_000).toISOString();
      const { data, error } = await sb
        .from("ads")
        .insert({
          sponsor_name: newAdSponsor.trim(),
          advertiser_email: newAdEmail.trim().toLowerCase() || adminUser.email,
          title: newAdTitle.trim(),
          body: newAdBody.trim() || null,
          image_url: imageUrl,
          cta_label: newAdCtaLabel.trim() || null,
          cta_url: newAdCtaUrl.trim() || null,
          placement: newAdPlacement,
          status: "approved",
          amount_kobo: 0,
          starts_at: nowIso,
          ends_at: endsIso,
          reviewed_by: adminUser.id,
          reviewed_at: nowIso,
        })
        .select("*")
        .single();
      if (error || !data) {
        showToast(error?.message || "Could not create ad.");
        return;
      }
      setAds((prev) => [data as AdminAdRow, ...prev]);
      setNewAdSponsor("");
      setNewAdEmail("");
      setNewAdTitle("");
      setNewAdBody("");
      setNewAdCtaLabel("");
      setNewAdCtaUrl("");
      setNewAdImageFile(null);
      setCreateAdOpen(false);
      showToast("Ad published live.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not create ad.");
    } finally {
      setCreatingAd(false);
    }
  };

  // Generate one-time Redemption Code
  const handleGenerateRedemptionCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generatingCode || !adminUser) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setGeneratingCode(true);
    try {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const seg = (n: number) =>
        Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
      const generated = `FUTIAN-${seg(4)}-${seg(4)}`;

      const { data, error } = await sb
        .from("redemption_codes")
        .insert({
          code: generated,
          label: codeLabel.trim() || null,
          duration_days: Math.max(1, codeDurationDays),
          daily_ai_limit: Math.max(0, codeDailyAiLimit),
          allow_library_download: codeAllowLibrary,
          allow_cloud_chat: true,
          hide_ads: codeHideAds,
          max_devices: Math.max(1, codeMaxDevices),
          status: "active",
          created_by: adminUser.id,
        })
        .select("*")
        .single();

      if (error || !data) {
        showToast(error?.message || "Could not generate code.");
        return;
      }
      setRedemptionCodes((prev) => [data as RedemptionCodeRow, ...prev]);
      setCodeLabel("");
      navigator.clipboard?.writeText(generated).catch(() => {});
      showToast(`Code ${generated} generated & copied.`);
    } finally {
      setGeneratingCode(false);
    }
  };

  const handleCancelRedemptionCode = async (row: RedemptionCodeRow) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { data, error } = await sb.rpc("futian_admin_cancel_code", {
      p_code_id: row.id,
    });
    if (error || !data?.ok) {
      showToast(error?.message || data?.error || "Could not cancel code.");
      return;
    }
    setRedemptionCodes((prev) =>
      prev.map((c) => (c.id === row.id ? { ...c, status: "cancelled" } : c))
    );
    showToast(
      row.status === "redeemed"
        ? "Code cancelled & user access revoked."
        : "Code cancelled."
    );
  };

  // Save Platform Settings (Premium fee, AI limits, Ad rates, toggles)
  const handleSavePlatformSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSettings || !adminUser) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingSettings(true);
    try {
      const { error } = await sb.from("platform_settings").upsert(
        {
          key: "pricing_and_limits",
          value: platformSettings,
          updated_by: adminUser.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );
      if (error) {
        showToast(error.message || "Could not save settings.");
        return;
      }
      showToast("Premium fee & limits saved live.");
    } finally {
      setSavingSettings(false);
    }
  };

  // Admin Email & Password Update
  const handleUpdateAdminEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateEmail(adminNewEmail);
    if (err) {
      showToast(err);
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.rpc("futian_admin_update_email", {
      p_new_email: adminNewEmail.trim().toLowerCase(),
    });
    if (error) {
      showToast(error.message || "Could not update admin email.");
      return;
    }
    setAdminUser((prev) =>
      prev ? { ...prev, email: adminNewEmail.trim().toLowerCase() } : prev
    );
    showToast("Admin login email updated.");
  };

  const handleUpdateAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminUser) return;
    const passErr = validatePassword(adminNewPass);
    if (passErr) {
      showToast(passErr);
      return;
    }
    if (adminNewPass !== adminConfPass) {
      showToast("New passwords do not match.");
      return;
    }
    const res = await changePasswordInSupabase(
      adminUser.email,
      adminCurrPass,
      adminNewPass
    );
    if (!res.ok) {
      showToast(res.error || "Could not update password.");
      return;
    }
    setAdminCurrPass("");
    setAdminNewPass("");
    setAdminConfPass("");
    showToast("Admin password updated.");
  };

  // Computed metrics
  const studentUsers = useMemo(
    () => users.filter((u) => u.role !== "admin"),
    [users]
  );
  const premiumCount = useMemo(
    () =>
      studentUsers.filter(
        (u) =>
          u.plan === "premium" &&
          (!u.planExpiresAt || new Date(u.planExpiresAt).getTime() > Date.now())
      ).length,
    [studentUsers]
  );
  const contributors = useMemo(
    () =>
      users.filter(
        (u) => u.role === "contributor" || u.contributorStatus !== null
      ),
    [users]
  );
  const pendingContributorsCount = useMemo(
    () => contributors.filter((u) => u.contributorStatus === "pending").length,
    [contributors]
  );
  const pendingAdsCount = useMemo(
    () => ads.filter((a) => a.status === "pending_review").length,
    [ads]
  );
  const totalRevenueNgn = useMemo(
    () =>
      payments
        .filter((p) => p.status === "success")
        .reduce((sum, p) => sum + Number(p.amount_kobo || 0), 0) / 100,
    [payments]
  );
  const aiLogs = useMemo(
    () => usageLogs.filter((u) => u.service === "ai_chat"),
    [usageLogs]
  );
  const brevoLogs = useMemo(
    () => usageLogs.filter((u) => u.service === "brevo_email"),
    [usageLogs]
  );
  const totalTokens = useMemo(
    () => aiLogs.reduce((sum, l) => sum + Number(l.total_tokens || 0), 0),
    [aiLogs]
  );
  const totalAiSpendUsd = useMemo(
    () => aiLogs.reduce((sum, l) => sum + Number(l.estimated_cost_usd || 0), 0),
    [aiLogs]
  );
  const todayAiLogs = useMemo(() => {
    if (!todayCutoffMs) return [];
    return aiLogs.filter((l) => new Date(l.created_at).getTime() >= todayCutoffMs);
  }, [aiLogs, todayCutoffMs]);
  const todayAiSpendUsd = useMemo(
    () => todayAiLogs.reduce((sum, l) => sum + Number(l.estimated_cost_usd || 0), 0),
    [todayAiLogs]
  );

  // Live service quota & rate-limit meters (alerts at >= 70% amber, >= 90% red)
  const capacityMeters = useMemo(() => {
    const r2Bytes = storageStats?.r2.totalBytes ?? 0;
    const r2Limit = storageStats?.r2.freeTierBytes ?? 10 * 1024 * 1024 * 1024;
    const r2Pct = Math.min(100, (r2Bytes / Math.max(1, r2Limit)) * 100);

    const dbBytes = storageStats?.supabase.dbSizeBytes ?? 0;
    const dbLimit = storageStats?.supabase.dbFreeTierBytes ?? 500 * 1024 * 1024;
    const dbPct = Math.min(100, (dbBytes / Math.max(1, dbLimit)) * 100);

    const brevoToday = storageStats?.brevo.todaySent ?? 0;
    const brevoLimit = storageStats?.brevo.dailyFreeLimit ?? 300;
    const brevoPct = Math.min(100, (brevoToday / Math.max(1, brevoLimit)) * 100);

    const authUsers = storageStats?.supabase.profiles ?? studentUsers.length;
    const authLimit = storageStats?.supabase.authFreeTierUsers ?? 50000;
    const authPct = Math.min(100, (authUsers / Math.max(1, authLimit)) * 100);

    const aiBudgetUsd = 10; // $10.00 soft alert threshold
    const aiPct = Math.min(100, (totalAiSpendUsd / aiBudgetUsd) * 100);

    return [
      {
        id: "r2",
        name: "Cloudflare R2 Storage",
        usedLabel: formatBytesHuman(r2Bytes),
        limitLabel: "10 GB Free Tier",
        pct: r2Pct,
        hint: "Zero egress fee; $0.015/GB/mo only above 10 GB",
      },
      {
        id: "supabase-db",
        name: "Supabase Postgres Database",
        usedLabel: formatBytesHuman(dbBytes),
        limitLabel: "500 MB Free Tier",
        pct: dbPct,
        hint: "Upgrade to Supabase Pro before reaching 500 MB",
      },
      {
        id: "brevo",
        name: "Brevo Daily Email Limit",
        usedLabel: `${brevoToday} sent today`,
        limitLabel: `${brevoLimit} / day Free Tier`,
        pct: brevoPct,
        hint: "Resets daily at midnight UTC",
      },
      {
        id: "auth",
        name: "Supabase Auth Accounts",
        usedLabel: `${authUsers.toLocaleString()} accounts`,
        limitLabel: `${authLimit.toLocaleString()} MAU Free Tier`,
        pct: authPct,
        hint: "Student, contributor & admin accounts",
      },
      {
        id: "xai",
        name: "xAI Grok 4.2 Spend Alert",
        usedLabel: `$${totalAiSpendUsd.toFixed(4)}`,
        limitLabel: `$${aiBudgetUsd.toFixed(2)} alert cap`,
        pct: aiPct,
        hint: "Top up xAI credits before balance runs low",
      },
    ];
  }, [storageStats, studentUsers.length, totalAiSpendUsd]);

  const limitAlerts = useMemo(
    () => capacityMeters.filter((m) => m.pct >= 70),
    [capacityMeters]
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return studentUsers.filter((u) => {
      if (userSchoolFilter !== "all" && u.schoolCode !== userSchoolFilter) return false;
      if (userPlanFilter !== "all" && (u.plan || "free") !== userPlanFilter) return false;
      if (userLevelFilter !== "all" && String(u.level) !== userLevelFilter) return false;
      if (!q) return true;
      return (
        getUserFullName(u).toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.regNumber.toLowerCase().includes(q) ||
        u.departmentName.toLowerCase().includes(q)
      );
    });
  }, [studentUsers, userSearch, userSchoolFilter, userPlanFilter, userLevelFilter]);

  const filteredLibraryItems = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    if (!q) return libraryItems;
    return libraryItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.description || "").toLowerCase().includes(q) ||
        item.uploader_name.toLowerCase().includes(q) ||
        item.material_type.toLowerCase().includes(q)
    );
  }, [libraryItems, libSearch]);

  const filteredUpdates = useMemo(() => {
    const q = updSearch.trim().toLowerCase();
    if (!q) return updates;
    return updates.filter(
      (u) =>
        u.title.toLowerCase().includes(q) ||
        (u.body || "").toLowerCase().includes(q) ||
        u.category.toLowerCase().includes(q) ||
        u.poster_name.toLowerCase().includes(q)
    );
  }, [updates, updSearch]);

  const filteredCodes = useMemo(() => {
    const q = codeSearch.trim().toLowerCase();
    if (!q) return redemptionCodes;
    return redemptionCodes.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        (c.label || "").toLowerCase().includes(q) ||
        (c.redeemed_by_email || "").toLowerCase().includes(q) ||
        c.status.toLowerCase().includes(q)
    );
  }, [redemptionCodes, codeSearch]);

  const filteredContributors = useMemo(() => {
    if (contribFilter === "all") return contributors;
    return contributors.filter((c) => c.contributorStatus === contribFilter);
  }, [contributors, contribFilter]);

  const filteredAds = useMemo(() => {
    if (adFilter === "all") return ads;
    return ads.filter((a) => a.status === adFilter);
  }, [ads, adFilter]);

  const schoolOptions = useMemo(
    () => FUTIA_SCHOOLS.map((s) => ({ value: s.code, label: s.name, badge: s.code })),
    []
  );
  const libDeptOptions = useMemo(() => {
    const sourceSchools =
      libSchools.length > 0
        ? FUTIA_SCHOOLS.filter((s) => libSchools.includes(s.code))
        : FUTIA_SCHOOLS;
    return sourceSchools.flatMap((s) =>
      s.departments.map((d) => ({
        value: d.code,
        label: d.name,
        badge: d.code,
        group: s.code,
      }))
    );
  }, [libSchools]);
  const updDeptOptions = useMemo(() => {
    const sourceSchools =
      updSchools.length > 0
        ? FUTIA_SCHOOLS.filter((s) => updSchools.includes(s.code))
        : FUTIA_SCHOOLS;
    return sourceSchools.flatMap((s) =>
      s.departments.map((d) => ({
        value: d.code,
        label: d.name,
        badge: d.code,
        group: s.code,
      }))
    );
  }, [updSchools]);
  const editLibDeptOptions = useMemo(() => {
    const sourceSchools =
      editLibSchools.length > 0
        ? FUTIA_SCHOOLS.filter((s) => editLibSchools.includes(s.code))
        : FUTIA_SCHOOLS;
    return sourceSchools.flatMap((s) =>
      s.departments.map((d) => ({
        value: d.code,
        label: d.name,
        badge: d.code,
        group: s.code,
      }))
    );
  }, [editLibSchools]);
  const editUpdDeptOptions = useMemo(() => {
    const sourceSchools =
      editUpdSchools.length > 0
        ? FUTIA_SCHOOLS.filter((s) => editUpdSchools.includes(s.code))
        : FUTIA_SCHOOLS;
    return sourceSchools.flatMap((s) =>
      s.departments.map((d) => ({
        value: d.code,
        label: d.name,
        badge: d.code,
        group: s.code,
      }))
    );
  }, [editUpdSchools]);
  const levelOptions = useMemo(
    () => STUDENT_LEVELS.map((l) => ({ value: String(l), label: `${l} Level` })),
    []
  );

  const inputClass =
    "w-full rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2.5 text-[14px] text-foreground placeholder:text-foreground/40 outline-none focus:border-foreground/35";

  if (authChecking) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-foreground">
        <div className="liquid-glass rounded-full px-5 py-2.5 text-[13.5px] font-medium text-foreground/70">
          Loading…
        </div>
      </main>
    );
  }

  // Restricted Login Screen (intentionally neutral, zero hardcoded hints)
  if (!adminUser) {
    return (
      <main className="relative flex min-h-dvh items-center justify-center bg-background px-4 py-10 text-foreground">
        <div className="liquid-glass-strong w-full max-w-[400px] rounded-[30px] p-6 sm:p-7">
          <h1 className="text-[22px] font-bold tracking-tight text-foreground">
            {forgotMode ? "Reset Password" : "Sign In"}
          </h1>
          <p className="mt-1 text-[13px] text-foreground/55">
            {forgotMode
              ? "Enter your email to receive a 6-digit verification code."
              : "Enter your credentials to continue."}
          </p>

          {authError && (
            <div className="mt-4 rounded-[14px] border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] font-medium text-red-500">
              {authError}
            </div>
          )}
          {authInfo && (
            <div className="mt-4 rounded-[14px] border border-foreground/20 bg-foreground/[0.06] px-3.5 py-2.5 text-[13px] text-foreground/85">
              {authInfo}
            </div>
          )}

          {!forgotMode ? (
            <form onSubmit={handleAdminLogin} autoComplete="off" className="mt-5 flex flex-col gap-3.5">
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">
                  Email
                </label>
                <input
                  type="email"
                  required
                  autoComplete="off"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="Enter email"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">
                  Password
                </label>
                <PasswordInput
                  required
                  autoComplete="off"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter password"
                  className={inputClass}
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setForgotMode(true);
                    setForgotStep("email");
                    setForgotEmail(loginEmail);
                    setAuthError(null);
                    setAuthInfo(null);
                  }}
                  className="cursor-pointer text-[12.5px] font-medium text-foreground/65 underline underline-offset-2 hover:text-foreground"
                >
                  Forgotten password?
                </button>
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background transition-transform active:scale-[0.98] disabled:opacity-50"
              >
                {authBusy ? "Signing in…" : "Sign In"}
              </button>
            </form>
          ) : forgotStep === "email" ? (
            <form onSubmit={handleForgotSendCode} autoComplete="off" className="mt-5 flex flex-col gap-3.5">
              <input
                type="email"
                required
                autoComplete="off"
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="Enter email"
                className={inputClass}
              />
              <button
                type="submit"
                disabled={authBusy}
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {authBusy ? "Sending code…" : "Send 6-Digit Code"}
              </button>
              <button
                type="button"
                onClick={() => setForgotMode(false)}
                className="liquid-glass-chip w-full cursor-pointer rounded-full py-2.5 text-[13.5px] font-medium text-foreground/80"
              >
                Back to Sign In
              </button>
            </form>
          ) : forgotStep === "code" ? (
            <form onSubmit={handleForgotVerifyCode} className="mt-5 flex flex-col gap-3.5">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="6-digit OTP code"
                className={`${inputClass} text-center font-mono text-[18px] tracking-[0.25em]`}
              />
              <button
                type="submit"
                disabled={authBusy}
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {authBusy ? "Verifying…" : "Verify Code"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleForgotResetPass} className="mt-5 flex flex-col gap-3.5">
              <PasswordInput
                required
                value={newResetPass}
                onChange={(e) => setNewResetPass(e.target.value)}
                placeholder="New password (min 6 chars)"
                className={inputClass}
              />
              <PasswordInput
                required
                value={confirmResetPass}
                onChange={(e) => setConfirmResetPass(e.target.value)}
                placeholder="Confirm new password"
                className={inputClass}
              />
              <button
                type="submit"
                disabled={authBusy}
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {authBusy ? "Updating…" : "Update Password"}
              </button>
            </form>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-background text-foreground">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-background/80 px-4 py-3.5 backdrop-blur-xl sm:px-6">
        <div className="mx-auto flex max-w-[1160px] items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate whitespace-nowrap text-[13px] font-extrabold tracking-[0.12em] text-foreground sm:text-[14px] sm:tracking-[0.16em]">
              FUTIAN CONSOLE
            </span>
            <span className="hidden rounded-full bg-foreground/8 px-2.5 py-0.5 text-[11px] font-medium text-foreground/65 md:inline-block">
              {adminUser.email}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => void loadAllAdminData()}
              disabled={loadingData}
              className="liquid-glass-chip shrink-0 whitespace-nowrap cursor-pointer rounded-full px-3 py-1.5 text-[12px] font-medium text-foreground/80 transition-all hover:text-foreground active:scale-95 disabled:opacity-50 sm:px-3.5 sm:text-[12.5px]"
            >
              {loadingData ? "Syncing…" : "Refresh"}
            </button>
            <button
              type="button"
              onClick={async () => {
                await signOutFromSupabase();
                setAdminUser(null);
              }}
              className="shrink-0 whitespace-nowrap cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[12px] font-medium text-red-500 transition-all hover:bg-red-500/15 active:scale-95 sm:px-3.5 sm:text-[12.5px]"
            >
              Log out
            </button>
          </div>
        </div>

        {/* Navigation Pills */}
        <nav className="no-scrollbar mx-auto mt-3 flex max-w-[1160px] items-center gap-1.5 overflow-x-auto pb-0.5">
          {NAV_TABS.map((t) => {
            const active = activeTab === t.id;
            const badge =
              t.id === "contributors" && pendingContributorsCount > 0
                ? pendingContributorsCount
                : t.id === "ads" && pendingAdsCount > 0
                  ? pendingAdsCount
                  : null;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-medium transition-all active:scale-95 ${
                  active
                    ? "bg-foreground text-background shadow-sm"
                    : "liquid-glass-chip text-foreground/75 hover:text-foreground"
                }`}
              >
                <span>{t.label}</span>
                {badge !== null && (
                  <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Toast (fixed wrapper so liquid-glass-strong's position:relative never overrides fixed) */}
      {toast &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[140] flex justify-center px-4">
            <div className="liquid-glass-strong pointer-events-auto max-w-[90vw] rounded-full px-5 py-2.5 text-center text-[13px] font-medium text-foreground shadow-lg">
              {toast}
            </div>
          </div>,
          document.body
        )}

      {/* Main Content */}
      <div className="mx-auto max-w-[1160px] px-4 py-6 sm:px-6">
        {/* 1. OVERVIEW & USAGE MONITOR */}
        {activeTab === "overview" && (
          <div className="flex flex-col gap-5">
            {/* Proactive Capacity / Rate-Limit Warning Banner (appears automatically if any service >= 70%) */}
            {limitAlerts.length > 0 && (
              <div className="liquid-glass-strong flex flex-col gap-2 rounded-[22px] border border-amber-500/40 bg-amber-500/10 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[14px] font-bold text-amber-600 dark:text-amber-400">
                    Heads up — {limitAlerts.length}{" "}
                    {limitAlerts.length === 1 ? "service is" : "services are"} approaching limit
                  </p>
                  <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Action recommended
                  </span>
                </div>
                <ul className="flex flex-col gap-1 text-[12.5px] text-foreground/85">
                  {limitAlerts.map((a) => (
                    <li key={a.id}>
                      • <strong>{a.name}</strong> is at{" "}
                      <strong>{a.pct.toFixed(1)}%</strong> ({a.usedLabel} / {a.limitLabel}) —{" "}
                      {a.hint}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
              {[
                {
                  label: "Total Students",
                  value: String(studentUsers.length),
                  sub: `${premiumCount} Premium active`,
                  onClick: () => setActiveTab("users"),
                },
                {
                  label: "Pending Contributors",
                  value: String(pendingContributorsCount),
                  sub: `${contributors.length} total`,
                  onClick: () => {
                    setContribFilter("pending");
                    setActiveTab("contributors");
                  },
                },
                {
                  label: "Pending Ads",
                  value: String(pendingAdsCount),
                  sub: `${ads.filter((a) => a.status === "approved").length} live now`,
                  onClick: () => {
                    setAdFilter("pending_review");
                    setActiveTab("ads");
                  },
                },
                {
                  label: "Paystack Revenue",
                  value: `₦${totalRevenueNgn.toLocaleString()}`,
                  sub: `${payments.filter((p) => p.status === "success").length} verified`,
                  onClick: () => {
                    document
                      .getElementById("admin-recent-payments")
                      ?.scrollIntoView({ behavior: "smooth" });
                  },
                },
              ].map((card) => (
                <button
                  key={card.label}
                  type="button"
                  onClick={card.onClick}
                  className="liquid-glass cursor-pointer rounded-[24px] p-4 text-left transition-transform hover:scale-[1.01] active:scale-[0.98] sm:p-5"
                >
                  <p className="text-[12px] font-medium text-foreground/55">{card.label}</p>
                  <p className="mt-1.5 text-[24px] font-bold tracking-tight text-foreground sm:text-[28px]">
                    {card.value}
                  </p>
                  <p className="mt-1 text-[11.5px] text-foreground/50">{card.sub}</p>
                </button>
              ))}
            </div>

            {/* Usage & Spend Monitor */}
            <div className="liquid-glass-strong rounded-[26px] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[17px] font-bold tracking-tight">
                    Usage &amp; Spend Monitor
                  </h2>
                  <p className="text-[12.5px] text-foreground/55">
                    Live tracking across Grok 4.2 AI, Brevo Email, AI Knowledge, Library, and Updates
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <p className="text-[12px] text-foreground/55">Grok 4.2 AI (Today / All-Time)</p>
                  <p className="mt-1 text-[22px] font-bold">
                    {todayAiLogs.length}{" "}
                    <span className="text-[14px] font-medium text-foreground/50">
                      / {aiLogs.length}
                    </span>
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-foreground/55">
                    Today: ${todayAiSpendUsd.toFixed(4)} · Total: ${totalAiSpendUsd.toFixed(4)} ({totalTokens.toLocaleString()} tok)
                  </p>
                </div>
                <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <p className="text-[12px] text-foreground/55">Brevo Emails Sent</p>
                  <p className="mt-1 text-[22px] font-bold">{brevoLogs.length}</p>
                  <p className="mt-1 text-[11.5px] text-foreground/55">
                    OTPs &amp; Admin notifications
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("knowledge")}
                  className="cursor-pointer rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4 text-left transition-colors hover:bg-foreground/[0.06]"
                >
                  <p className="text-[12px] text-foreground/55">AI Knowledge Base</p>
                  <p className="mt-1 text-[22px] font-bold">{knowledgeItems.length}</p>
                  <p className="mt-1 text-[11.5px] text-foreground/55">
                    Trained entries active for Grok
                  </p>
                </button>
                <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <p className="text-[12px] text-foreground/55">Published Content</p>
                  <p className="mt-1 text-[22px] font-bold">
                    {libraryItems.length + updates.length}
                  </p>
                  <p className="mt-1 text-[11.5px] text-foreground/55">
                    {libraryItems.length} Library · {updates.length} Updates
                  </p>
                </div>
              </div>
            </div>

            {/* Storage & Infrastructure Monitor (Cloudflare R2 + Supabase Cloud DB) */}
            <div className="liquid-glass-strong rounded-[26px] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[17px] font-bold tracking-tight">
                    Storage &amp; Infrastructure Monitor
                  </h2>
                  <p className="text-[12.5px] text-foreground/55">
                    Live usage across Cloudflare R2 Object Storage and Supabase Cloud Database
                  </p>
                </div>
                <span className="liquid-glass-chip rounded-full px-3 py-1 text-[11.5px] font-semibold text-foreground/75">
                  R2 Egress: Free (Zero bandwidth fee)
                </span>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {/* Cloudflare R2 */}
                <div className="flex flex-col gap-2.5 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-semibold text-foreground">
                      Cloudflare R2 ({storageStats?.r2.bucket || "futian-library"})
                    </p>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      {storageStats?.r2.configured ? "Connected" : "Checking…"}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-[22px] font-bold text-foreground">
                      {storageStats ? formatBytesHuman(storageStats.r2.totalBytes) : "—"}
                    </p>
                    <p className="text-[11.5px] text-foreground/55">
                      of 10 GB Free Tier · {storageStats?.r2.totalObjects ?? 0} files
                    </p>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
                    <div
                      className="h-full rounded-full bg-foreground transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          storageStats
                            ? (storageStats.r2.totalBytes /
                                Math.max(1, storageStats.r2.freeTierBytes)) *
                              100
                            : 0
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="mt-0.5 grid grid-cols-2 gap-1.5 text-[11.5px] text-foreground/65">
                    <span>
                      Library: <strong>{storageStats?.r2.folders.library.count ?? 0}</strong> (
                      {formatBytesHuman(storageStats?.r2.folders.library.bytes ?? 0)})
                    </span>
                    <span>
                      Updates: <strong>{storageStats?.r2.folders.updates.count ?? 0}</strong> (
                      {formatBytesHuman(storageStats?.r2.folders.updates.bytes ?? 0)})
                    </span>
                    <span>
                      Ads: <strong>{storageStats?.r2.folders.ads.count ?? 0}</strong> (
                      {formatBytesHuman(storageStats?.r2.folders.ads.bytes ?? 0)})
                    </span>
                    <span>
                      Map / Other:{" "}
                      <strong>
                        {(storageStats?.r2.folders.map.count ?? 0) +
                          (storageStats?.r2.folders.other.count ?? 0)}
                      </strong>{" "}
                      (
                      {formatBytesHuman(
                        (storageStats?.r2.folders.map.bytes ?? 0) +
                          (storageStats?.r2.folders.other.bytes ?? 0)
                      )}
                      )
                    </span>
                  </div>
                </div>

                {/* Supabase Cloud Database */}
                <div className="flex flex-col gap-2.5 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-semibold text-foreground">
                      Supabase Cloud Database (Postgres)
                    </p>
                    <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                      Live
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-[22px] font-bold text-foreground">
                      {storageStats
                        ? (
                            storageStats.supabase.profiles +
                            storageStats.supabase.chatSessions +
                            storageStats.supabase.chatMessages +
                            storageStats.supabase.libraryItems +
                            storageStats.supabase.updates +
                            storageStats.supabase.aiKnowledge +
                            storageStats.supabase.ads +
                            storageStats.supabase.payments +
                            storageStats.supabase.usageLogs
                          ).toLocaleString()
                        : "—"}
                    </p>
                    <p className="text-[11.5px] text-foreground/55">
                      total records · 500 MB Free Tier
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11.5px] text-foreground/65">
                    <span>
                      Profiles: <strong>{storageStats?.supabase.profiles ?? 0}</strong>
                    </span>
                    <span>
                      Cloud Chats: <strong>{storageStats?.supabase.chatSessions ?? 0}</strong> (
                      {storageStats?.supabase.chatMessages ?? 0} msgs)
                    </span>
                    <span>
                      AI Knowledge: <strong>{storageStats?.supabase.aiKnowledge ?? 0}</strong>
                    </span>
                    <span>
                      Library / Updates:{" "}
                      <strong>
                        {(storageStats?.supabase.libraryItems ?? 0) +
                          (storageStats?.supabase.updates ?? 0)}
                      </strong>
                    </span>
                    <span>
                      Ads / Payments:{" "}
                      <strong>
                        {(storageStats?.supabase.ads ?? 0) +
                          (storageStats?.supabase.payments ?? 0)}
                      </strong>
                    </span>
                    <span>
                      Usage Logs: <strong>{storageStats?.supabase.usageLogs ?? 0}</strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Service Capacity & Rate-Limit Meters */}
              <div className="mt-4 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[13.5px] font-bold text-foreground">
                      Quota &amp; Rate-Limit Meters
                    </p>
                    <p className="text-[11.5px] text-foreground/55">
                      Green &lt; 70% · Amber warning ≥ 70% · Red critical ≥ 90%
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      limitAlerts.some((a) => a.pct >= 90)
                        ? "bg-red-500/15 text-red-500"
                        : limitAlerts.length > 0
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    }`}
                  >
                    {limitAlerts.some((a) => a.pct >= 90)
                      ? "Critical Limit Near"
                      : limitAlerts.length > 0
                        ? `${limitAlerts.length} Approaching Limit`
                        : "All Systems Healthy"}
                  </span>
                </div>

                <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {capacityMeters.map((m) => {
                    const barColor =
                      m.pct >= 90
                        ? "bg-red-500"
                        : m.pct >= 70
                          ? "bg-amber-500"
                          : "bg-emerald-500";
                    const pctTextColor =
                      m.pct >= 90
                        ? "text-red-500"
                        : m.pct >= 70
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-emerald-600 dark:text-emerald-400";
                    return (
                      <div
                        key={m.id}
                        className="flex flex-col gap-1.5 rounded-[14px] border border-border-subtle bg-background/50 p-3"
                      >
                        <div className="flex items-center justify-between gap-2 text-[12.5px]">
                          <span className="font-semibold text-foreground">{m.name}</span>
                          <span className={`font-mono text-[11.5px] font-bold ${pctTextColor}`}>
                            {m.pct < 0.1 && m.pct > 0 ? "<0.1%" : `${m.pct.toFixed(1)}%`}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-foreground/10">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                            style={{ width: `${Math.max(m.pct > 0 ? 2 : 0, m.pct)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-foreground/60">
                          <span>{m.usedLabel}</span>
                          <span>{m.limitLabel}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Recent Paystack Payments */}
            <div
              id="admin-recent-payments"
              className="liquid-glass-strong rounded-[26px] p-5"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[17px] font-bold tracking-tight">
                    Recent Paystack Payments
                  </h2>
                  <p className="text-[12.5px] text-foreground/55">
                    Verified &amp; pending Premium subscriptions and Ad payments
                  </p>
                </div>
                <span className="liquid-glass-chip rounded-full px-3 py-1 text-[12px] font-semibold">
                  {payments.length} total
                </span>
              </div>

              {payments.length === 0 ? (
                <p className="mt-4 rounded-[18px] border border-border-subtle bg-foreground/[0.03] px-4 py-8 text-center text-[13.5px] text-foreground/55">
                  No Paystack transactions recorded yet.
                </p>
              ) : (
                <div className="mt-4 flex flex-col gap-2">
                  {payments.slice(0, 20).map((p) => (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-border-subtle bg-foreground/[0.03] px-4 py-3 text-[13px]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">
                          {p.email || "Student / Advertiser"}{" "}
                          <span className="font-normal text-foreground/55">
                            · {p.purpose.replace(/_/g, " ")}
                          </span>
                        </p>
                        <p className="truncate font-mono text-[11px] text-foreground/50">
                          {p.paystack_reference || p.id.slice(0, 8)} ·{" "}
                          {new Date(p.created_at).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-bold text-foreground">
                          ₦{(Number(p.amount_kobo || 0) / 100).toLocaleString()}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                            p.status === "success"
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                              : "bg-foreground/10 text-foreground/70"
                          }`}
                        >
                          {p.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 2. USERS MONITOR */}
        {activeTab === "users" && (
          <div className="flex flex-col gap-4">
            <div className="liquid-glass rounded-[24px] p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search name, email, reg number…"
                  className={inputClass}
                />
                <LiquidGlassSelect
                  label="Filter School"
                  placeholder="All Schools"
                  value={userSchoolFilter}
                  onChange={setUserSchoolFilter}
                  options={[{ value: "all", label: "All Schools" }, ...schoolOptions]}
                />
                <LiquidGlassSelect
                  label="Filter Level"
                  placeholder="All Levels"
                  value={userLevelFilter}
                  onChange={setUserLevelFilter}
                  options={[
                    { value: "all", label: "All Levels" },
                    ...levelOptions,
                  ]}
                />
                <LiquidGlassSelect
                  label="Filter Plan"
                  placeholder="All Plans"
                  value={userPlanFilter}
                  onChange={setUserPlanFilter}
                  options={[
                    { value: "all", label: "All Plans" },
                    { value: "premium", label: "Premium" },
                    { value: "free", label: "Free" },
                  ]}
                />
              </div>
            </div>

            {filteredUsers.length === 0 ? (
              <div className="liquid-glass rounded-[24px] px-6 py-12 text-center text-[14px] text-foreground/55">
                No signed-up students yet.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filteredUsers.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setSelectedUser(u);
                      setConfirmDeleteUserId(null);
                    }}
                    className="liquid-glass flex w-full cursor-pointer items-center justify-between gap-3 rounded-[20px] px-4 py-3.5 text-left transition-transform active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold text-foreground">
                        {getUserFullName(u)}
                      </p>
                      <p className="truncate text-[12.5px] text-foreground/55">
                        {u.email} · {u.regNumber} · {u.level}L
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {u.suspended && (
                        <span className="rounded-full bg-red-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-red-500">
                          Suspended
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          u.plan === "premium"
                            ? "bg-foreground text-background"
                            : "bg-foreground/10 text-foreground/75"
                        }`}
                      >
                        {u.plan === "premium" ? "Premium" : "Free"}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. CONTRIBUTORS APPROVAL */}
        {activeTab === "contributors" && (
          <div className="flex flex-col gap-4">
            <div className="liquid-glass flex flex-wrap items-center justify-between gap-3 rounded-[24px] p-4">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "pending", label: "Pending" },
                    { id: "approved", label: "Active" },
                    { id: "suspended", label: "Disabled" },
                    { id: "rejected", label: "Rejected" },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setContribFilter(st.id)}
                    className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium active:scale-95 ${
                      contribFilter === st.id
                        ? "bg-foreground text-background"
                        : "liquid-glass-chip text-foreground/75"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  const inviteUrl = `${window.location.origin}/hub`;
                  navigator.clipboard?.writeText(inviteUrl).catch(() => {});
                  showToast("Contributor Hub invite link copied.");
                }}
                className="liquid-glass-chip cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/85 hover:text-foreground active:scale-95"
              >
                Copy Contributor Invite Link
              </button>
            </div>

            {filteredContributors.length === 0 ? (
              <div className="liquid-glass rounded-[24px] px-6 py-12 text-center text-[14px] text-foreground/55">
                No contributor applications yet.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filteredContributors.map((c) => {
                  const status = c.contributorStatus || "approved";
                  const isActive = status === "approved";
                  const isDisabled = status === "suspended";
                  const isPending = status === "pending";
                  const statusLabel = isActive
                    ? "Active"
                    : isDisabled
                      ? "Disabled"
                      : isPending
                        ? "Pending"
                        : "Rejected";
                  const statusBadgeClass = isActive
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : isDisabled
                      ? "bg-red-500/15 text-red-500"
                      : isPending
                        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                        : "liquid-glass-chip text-foreground/65";
                  const subtitle = c.contributorCategory
                    ? `${c.email} · ${
                        c.contributorCategory === "staff"
                          ? "Staff / Official"
                          : c.contributorCategory === "student"
                            ? "Student"
                            : "Others"
                      }${c.contributorNote ? ` · ${c.contributorNote}` : ""}`
                    : `${c.email} · ${c.schoolCode}/${c.departmentCode} · ${c.level}L`;

                  return (
                    <div
                      key={c.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedContrib(c)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedContrib(c);
                        }
                      }}
                      className="liquid-glass flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 rounded-[20px] px-4 py-3.5 text-left transition-transform active:scale-[0.99]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[15px] font-semibold text-foreground">
                            {getUserFullName(c)}
                          </p>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[12.5px] text-foreground/55">
                          {subtitle}
                        </p>
                      </div>
                      <div
                        className="flex shrink-0 items-center gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isActive && (
                          <button
                            type="button"
                            onClick={() => void handleContributorDecision(c, "suspended")}
                            className="cursor-pointer whitespace-nowrap rounded-full border border-red-500/30 bg-red-500/10 px-3.5 py-1.5 text-[12px] font-semibold text-red-500 transition-transform active:scale-95"
                          >
                            Disable
                          </button>
                        )}
                        {isDisabled && (
                          <button
                            type="button"
                            onClick={() => void handleContributorDecision(c, "approved")}
                            className="cursor-pointer whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-1.5 text-[12px] font-semibold text-emerald-600 transition-transform active:scale-95 dark:text-emerald-400"
                          >
                            Enable
                          </button>
                        )}
                        {isPending && (
                          <button
                            type="button"
                            onClick={() => void handleContributorDecision(c, "approved")}
                            className="cursor-pointer whitespace-nowrap rounded-full bg-foreground px-3.5 py-1.5 text-[12px] font-semibold text-background transition-transform active:scale-95"
                          >
                            Approve
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 4. ADS APPROVAL */}
        {activeTab === "ads" && (
          <div className="flex flex-col gap-4">
            <div className="liquid-glass flex flex-wrap items-center justify-between gap-3 rounded-[24px] p-4">
              <div className="flex flex-wrap items-center gap-1.5">
                {(["all", "pending_review", "approved", "paused", "rejected", "pending_payment"] as const).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setAdFilter(st)}
                      className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium active:scale-95 ${
                        adFilter === st
                          ? "bg-foreground text-background"
                          : "liquid-glass-chip text-foreground/75"
                      }`}
                    >
                      {st.replace("_", " ")}
                    </button>
                  )
                )}
              </div>
              <button
                type="button"
                onClick={() => setCreateAdOpen(true)}
                className="cursor-pointer rounded-full bg-foreground px-4 py-1.5 text-[12.5px] font-semibold text-background active:scale-95"
              >
                + Create Ad
              </button>
            </div>

            {filteredAds.length === 0 ? (
              <div className="liquid-glass rounded-[24px] px-6 py-12 text-center text-[14px] text-foreground/55">
                No ad campaigns submitted yet.
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {filteredAds.map((ad) => (
                  <button
                    key={ad.id}
                    type="button"
                    onClick={() => {
                      setSelectedAd(ad);
                      setAdRejectReason(ad.rejection_reason || "");
                    }}
                    className="liquid-glass flex w-full cursor-pointer items-center justify-between gap-3 rounded-[20px] px-4 py-3.5 text-left active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold text-foreground">
                        {ad.title}
                      </p>
                      <p className="truncate text-[12.5px] text-foreground/55">
                        {ad.sponsor_name} · {ad.placement === "sidebar" ? "Sidebar Card" : "Post-Welcome Modal"} · ₦{(ad.amount_kobo / 100).toLocaleString()}
                      </p>
                    </div>
                    <span className="liquid-glass-chip rounded-full px-3 py-1 text-[11.5px] font-semibold capitalize text-foreground/80">
                      {ad.status.replace("_", " ")}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 5. LIBRARY MANAGER */}
        {activeTab === "library" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <form
              onSubmit={handleAdminLibraryUpload}
              className="liquid-glass-strong flex flex-col gap-3.5 rounded-[26px] p-5"
            >
              <h2 className="text-[17px] font-bold">Add to Library</h2>
              <input
                type="text"
                required
                value={libTitle}
                onChange={(e) => setLibTitle(e.target.value)}
                placeholder="Material title"
                className={inputClass}
              />
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium text-foreground/60">
                    Description (leave blank to auto-generate)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setLibDesc(
                        generateLibraryDescription({
                          title: libTitle.trim(),
                          materialType:
                            libType === "mixed"
                              ? libFiles[0]
                                ? detectAttachmentType(libFiles[0])
                                : "document"
                              : libType,
                          files: libFiles.map((f) => ({ name: f.name, type: f.type })),
                          audience: libAudience,
                          schoolCodes: libSchools,
                          departmentCodes: libDepts,
                          levels: libLevels,
                        })
                      )
                    }
                    className="liquid-glass-chip shrink-0 whitespace-nowrap cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-medium text-foreground/80 hover:text-foreground active:scale-95"
                  >
                    Auto-generate
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={libDesc}
                  onChange={(e) => setLibDesc(e.target.value)}
                  placeholder="Optional — auto-generated automatically if left blank"
                  className={inputClass}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <LiquidGlassSelect
                  label="Material Type"
                  placeholder="Type"
                  value={libType}
                  onChange={(v) => {
                    setLibType(v as "mixed" | AdminLibraryRow["material_type"]);
                    setLibFiles([]);
                  }}
                  options={[
                    { value: "mixed", label: "All Files" },
                    { value: "document", label: "Documents Only" },
                    { value: "image", label: "Images Only" },
                    { value: "video", label: "Videos Only" },
                    { value: "audio", label: "Audio Only" },
                    { value: "text", label: "Text Note" },
                  ]}
                />
                <LiquidGlassSelect
                  label="Target Audience"
                  placeholder="Audience"
                  value={libAudience}
                  onChange={(v) => setLibAudience(v as "everyone" | "targeted")}
                  options={[
                    { value: "everyone", label: "Everyone" },
                    { value: "targeted", label: "Specific School/Dept" },
                  ]}
                />
              </div>

              {libAudience === "targeted" && (
                <div className="flex flex-col gap-2.5">
                  <LiquidGlassMultiSelect
                    label="Target Schools / Faculties"
                    placeholder="Select one or more schools (optional)"
                    values={libSchools}
                    onChange={(nextSchools) => {
                      setLibSchools(nextSchools);
                      if (nextSchools.length > 0) {
                        const allowed = new Set(
                          FUTIA_SCHOOLS.filter((s) => nextSchools.includes(s.code)).flatMap(
                            (s) => s.departments.map((d) => d.code)
                          )
                        );
                        setLibDepts((prev) => prev.filter((c) => allowed.has(c)));
                      }
                    }}
                    options={schoolOptions}
                  />
                  <LiquidGlassMultiSelect
                    label="Target Departments"
                    placeholder="Select one or more departments (optional)"
                    values={libDepts}
                    onChange={setLibDepts}
                    options={libDeptOptions}
                  />
                  <LiquidGlassMultiSelect
                    label="Target Levels"
                    placeholder="Select one or more levels (optional)"
                    values={libLevels}
                    onChange={setLibLevels}
                    options={levelOptions}
                  />
                </div>
              )}

              {libType === "text" ? (
                <textarea
                  rows={4}
                  value={libTextContent}
                  onChange={(e) => setLibTextContent(e.target.value)}
                  placeholder="Paste text material here…"
                  className={inputClass}
                />
              ) : (
                <div className="flex flex-col gap-2">
                  <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[18px] border border-dashed border-foreground/25 bg-foreground/[0.03] px-4 py-5 text-center transition-colors hover:border-foreground/45 hover:bg-foreground/[0.06]">
                    <span className="liquid-glass-chip flex h-10 w-10 items-center justify-center rounded-full text-foreground/80">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                    </span>
                    <span className="text-[13.5px] font-semibold text-foreground">
                      {libFiles.length > 0
                        ? `Add more files (${libFiles.length} selected)`
                        : "Tap to choose one or more files"}
                    </span>
                    <span className="text-[11.5px] text-foreground/55">
                      {libType === "document"
                        ? "Documents only (PDF, Word, Excel, PowerPoint, TXT, etc.)"
                        : libType === "image"
                          ? "Images only (compressed ≤ 1 MB)"
                          : libType === "video"
                            ? "Videos only"
                            : libType === "audio"
                              ? "Audio only"
                              : "Any files (documents, images, videos, audio)"}
                    </span>
                    <input
                      type="file"
                      multiple
                      accept={
                        libType === "document"
                          ? ".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.rtf,.odt,.ods,.odp,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                          : libType === "image"
                            ? "image/*"
                            : libType === "video"
                              ? "video/*"
                              : libType === "audio"
                                ? "audio/*"
                                : "*/*"
                      }
                      onChange={(e) => {
                        const picked = Array.from(e.target.files ?? []);
                        if (picked.length > 0) {
                          setLibFiles((prev) => [...prev, ...picked]);
                        }
                        e.target.value = "";
                      }}
                      className="hidden"
                    />
                  </label>
                  {libFiles.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {libFiles.map((f, idx) => (
                        <div
                          key={`${f.name}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2 text-[12.5px]"
                        >
                          <span className="truncate font-medium text-foreground">
                            {f.name}{" "}
                            <span className="text-foreground/55">
                              ({f.size >= 1024 * 1024
                                ? `${(f.size / (1024 * 1024)).toFixed(2)} MB`
                                : `${Math.max(1, Math.round(f.size / 1024))} KB`})
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setLibFiles((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="shrink-0 cursor-pointer text-[12px] font-semibold text-red-500 hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={libUploading}
                className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {libUploading
                  ? libUploadProgress || "Publishing…"
                  : libFiles.length > 1
                    ? `Publish Pack (${libFiles.length} files)`
                    : "Publish to Library"}
              </button>
            </form>

            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-[16px] font-bold">
                  Published Materials ({filteredLibraryItems.length})
                </h2>
              </div>
              {libraryItems.length > 0 && (
                <input
                  type="text"
                  value={libSearch}
                  onChange={(e) => setLibSearch(e.target.value)}
                  placeholder="Search library materials…"
                  className={inputClass}
                />
              )}
              {filteredLibraryItems.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  {libraryItems.length === 0
                    ? "No library materials published yet."
                    : "No materials match your search."}
                </div>
              ) : (
                filteredLibraryItems.map((item) => (
                  <div
                    key={item.id}
                    className="liquid-glass flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <button
                      type="button"
                      onClick={() => openEditLibraryModal(item)}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <p className="truncate text-[14.5px] font-semibold text-foreground">
                        {item.title}
                      </p>
                      <p className="truncate text-[12px] text-foreground/55">
                        {item.material_type} ·{" "}
                        {Array.isArray(item.attachments) && item.attachments.length > 1
                          ? `${item.attachments.length} files · `
                          : ""}
                        by {item.uploader_name} ({item.uploader_role})
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditLibraryModal(item)}
                        className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium text-foreground/85 active:scale-95"
                      >
                        Edit
                      </button>
                      {confirmDeleteLibId === item.id ? (
                        <button
                          type="button"
                          onClick={() => void handleRemoveLibraryItem(item)}
                          className="cursor-pointer rounded-full bg-red-600 px-3 py-1 text-[12px] font-semibold text-white active:scale-95"
                        >
                          Confirm?
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteLibId(item.id)}
                          className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[12px] font-medium text-red-500 active:scale-95"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 6. UPDATES MANAGER */}
        {activeTab === "updates" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <form
              onSubmit={handleAdminPostUpdate}
              className="liquid-glass-strong flex flex-col gap-3.5 rounded-[26px] p-5"
            >
              <h2 className="text-[17px] font-bold">Post Campus Update</h2>
              <input
                type="text"
                required
                value={updTitle}
                onChange={(e) => setUpdTitle(e.target.value)}
                placeholder="Update title"
                className={inputClass}
              />
              <textarea
                rows={4}
                value={updBody}
                onChange={(e) => setUpdBody(e.target.value)}
                placeholder="Update message (optional if uploading an image memo)"
                className={inputClass}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <LiquidGlassSelect
                  label="Category"
                  placeholder="Category"
                  value={updCategory}
                  onChange={(v) => setUpdCategory(v as AdminUpdateRow["category"])}
                  options={[
                    { value: "general", label: "General / Campus" },
                    { value: "academic", label: "Academic / Classes" },
                    { value: "exams", label: "Exams & Deadlines" },
                    { value: "memo", label: "Internal Memo" },
                    { value: "events", label: "Events" },
                  ]}
                />
                <LiquidGlassSelect
                  label="Audience"
                  placeholder="Audience"
                  value={updAudience}
                  onChange={(v) => setUpdAudience(v as "everyone" | "targeted")}
                  options={[
                    { value: "everyone", label: "Everyone" },
                    { value: "targeted", label: "Specific School/Dept" },
                  ]}
                />
              </div>

              {updAudience === "targeted" && (
                <div className="flex flex-col gap-2.5">
                  <LiquidGlassMultiSelect
                    label="Target Schools / Faculties"
                    placeholder="Select one or more schools (optional)"
                    values={updSchools}
                    onChange={(nextSchools) => {
                      setUpdSchools(nextSchools);
                      if (nextSchools.length > 0) {
                        const allowed = new Set(
                          FUTIA_SCHOOLS.filter((s) => nextSchools.includes(s.code)).flatMap(
                            (s) => s.departments.map((d) => d.code)
                          )
                        );
                        setUpdDepts((prev) => prev.filter((c) => allowed.has(c)));
                      }
                    }}
                    options={schoolOptions}
                  />
                  <LiquidGlassMultiSelect
                    label="Target Departments"
                    placeholder="Select one or more departments (optional)"
                    values={updDepts}
                    onChange={setUpdDepts}
                    options={updDeptOptions}
                  />
                  <LiquidGlassMultiSelect
                    label="Target Levels"
                    placeholder="Select one or more levels (optional)"
                    values={updLevels}
                    onChange={setUpdLevels}
                    options={levelOptions}
                  />
                </div>
              )}

              <div className="flex flex-col gap-2">
                <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[18px] border border-dashed border-foreground/25 bg-foreground/[0.03] px-4 py-5 text-center transition-colors hover:border-foreground/45 hover:bg-foreground/[0.06]">
                  <span className="liquid-glass-chip flex h-10 w-10 items-center justify-center rounded-full text-foreground/80">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <rect x="3" y="3" width="18" height="18" rx="3" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <path d="m21 15-5-5L5 21" />
                    </svg>
                  </span>
                  <span className="text-[13.5px] font-semibold text-foreground">
                    {updImageFile ? "Change memo image" : "Tap to attach image memo (optional)"}
                  </span>
                  <span className="text-[11.5px] text-foreground/55">
                    PNG, JPG, WebP — automatically compressed ≤ 1 MB
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setUpdImageFile(e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                </label>
                {updImageFile && (
                  <div className="flex items-center justify-between gap-2 rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2 text-[12.5px]">
                    <span className="truncate font-medium text-foreground">
                      {updImageFile.name}{" "}
                      <span className="text-foreground/55">
                        ({Math.max(1, Math.round(updImageFile.size / 1024))} KB)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setUpdImageFile(null)}
                      className="shrink-0 cursor-pointer text-[12px] font-semibold text-red-500 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              {/* Urgent Post-Welcome Pop-Up Alert Toggle + Duration (Minutes / Hours / Days / Months) */}
              <div className="flex flex-col gap-2.5 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-3.5">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-[13px] font-medium text-foreground">
                  <div>
                    <span className="block font-semibold">Show as Urgent Pop-Up Alert</span>
                    <span className="block text-[11.5px] font-normal text-foreground/55">
                      Pops up right after the welcome screen until duration expires (stays in Updates tab forever)
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={updIsUrgent}
                    onChange={(e) => setUpdIsUrgent(e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-foreground"
                  />
                </label>
                {updIsUrgent && (
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div className="flex flex-col gap-1">
                      <label className="text-[11.5px] font-medium text-foreground/65">
                        Pop-Up Duration
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={updDurationValue}
                        onChange={(e) =>
                          setUpdDurationValue(Math.max(1, Number(e.target.value) || 1))
                        }
                        className={inputClass}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[11.5px] font-medium text-foreground/65">
                        Unit
                      </label>
                      <LiquidGlassSelect
                        label="Duration Unit"
                        placeholder="Unit"
                        value={updDurationUnit}
                        onChange={(v) => setUpdDurationUnit(v as PopupDurationUnit)}
                        options={[
                          { value: "minutes", label: "Minutes" },
                          { value: "hours", label: "Hours" },
                          { value: "days", label: "Days" },
                          { value: "months", label: "Months" },
                        ]}
                      />
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={updPosting}
                className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {updPosting ? "Publishing…" : "Publish Update"}
              </button>
            </form>

            <div className="flex flex-col gap-2.5">
              <h2 className="px-1 text-[16px] font-bold">
                Published Updates ({filteredUpdates.length})
              </h2>
              {updates.length > 0 && (
                <input
                  type="text"
                  value={updSearch}
                  onChange={(e) => setUpdSearch(e.target.value)}
                  placeholder="Search updates…"
                  className={inputClass}
                />
              )}
              {filteredUpdates.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  {updates.length === 0
                    ? "No updates published yet."
                    : "No updates match your search."}
                </div>
              ) : (
                filteredUpdates.map((u) => (
                  <div
                    key={u.id}
                    className="liquid-glass flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <button
                      type="button"
                      onClick={() => openEditUpdateModal(u)}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <p className="flex items-center gap-1.5 truncate text-[14.5px] font-semibold text-foreground">
                        <span className="truncate">{u.title}</span>
                        {u.is_urgent && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">
                            Urgent
                          </span>
                        )}
                      </p>
                      <p className="truncate text-[12px] text-foreground/55">
                        {u.category} · by {u.poster_name} ({u.poster_role})
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditUpdateModal(u)}
                        className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium text-foreground/85 active:scale-95"
                      >
                        Edit
                      </button>
                      {confirmDeleteUpdId === u.id ? (
                        <button
                          type="button"
                          onClick={() => void handleRemoveUpdate(u)}
                          className="cursor-pointer rounded-full bg-red-600 px-3 py-1 text-[12px] font-semibold text-white active:scale-95"
                        >
                          Confirm?
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteUpdId(u.id)}
                          className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[12px] font-medium text-red-500 active:scale-95"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 6A. AI KNOWLEDGE */}
        {activeTab === "knowledge" && (
          <AdminKnowledgePanel
            adminUserId={adminUser.id}
            items={knowledgeItems}
            onItemsChange={setKnowledgeItems}
            onToast={showToast}
          />
        )}

        {/* 6B. REDEMPTION CODES */}
        {activeTab === "codes" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <form
              onSubmit={handleGenerateRedemptionCode}
              className="liquid-glass-strong flex flex-col gap-3.5 rounded-[26px] p-5"
            >
              <div>
                <h2 className="text-[17px] font-bold">Generate One-Time Code</h2>
                <p className="text-[12.5px] text-foreground/55">
                  Create a single-use code with custom duration and limits. Cancel anytime.
                </p>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">
                  Note / Recipient (optional)
                </label>
                <input
                  type="text"
                  value={codeLabel}
                  onChange={(e) => setCodeLabel(e.target.value)}
                  placeholder="e.g. Beta tester — Daniel"
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Duration (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={codeDurationDays}
                    onChange={(e) => setCodeDurationDays(Number(e.target.value) || 1)}
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    AI Limit / Day
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={codeDailyAiLimit}
                    onChange={(e) => setCodeDailyAiLimit(Number(e.target.value) || 0)}
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Max Devices
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={codeMaxDevices}
                    onChange={(e) => setCodeMaxDevices(Number(e.target.value) || 1)}
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-3.5 text-[13px]">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span>Allow Library Downloads</span>
                  <input
                    type="checkbox"
                    checked={codeAllowLibrary}
                    onChange={(e) => setCodeAllowLibrary(e.target.checked)}
                    className="h-4 w-4 accent-foreground"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span>Hide All Ads</span>
                  <input
                    type="checkbox"
                    checked={codeHideAds}
                    onChange={(e) => setCodeHideAds(e.target.checked)}
                    className="h-4 w-4 accent-foreground"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={generatingCode}
                className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {generatingCode ? "Generating…" : "Generate & Copy Code"}
              </button>
            </form>

            <div className="flex flex-col gap-2.5">
              <h2 className="px-1 text-[16px] font-bold">
                Generated Codes ({filteredCodes.length})
              </h2>
              {redemptionCodes.length > 0 && (
                <input
                  type="text"
                  value={codeSearch}
                  onChange={(e) => setCodeSearch(e.target.value)}
                  placeholder="Search code, note, email, or status…"
                  className={inputClass}
                />
              )}
              {filteredCodes.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  {redemptionCodes.length === 0
                    ? "No redemption codes generated yet."
                    : "No codes match your search."}
                </div>
              ) : (
                filteredCodes.map((c) => (
                  <div
                    key={c.id}
                    className="liquid-glass flex flex-col gap-2 rounded-[20px] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[14.5px] font-bold tracking-wider text-foreground">
                        {c.code}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                          c.status === "active"
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : c.status === "redeemed"
                              ? "bg-foreground/12 text-foreground/80"
                              : "bg-red-500/15 text-red-500"
                        }`}
                      >
                        {c.status}
                      </span>
                    </div>

                    <p className="text-[12px] text-foreground/60">
                      {c.duration_days}d · {c.daily_ai_limit} AI/day · {c.max_devices} devices
                      {c.allow_library_download ? " · Library" : ""}
                      {c.hide_ads ? " · Ad-free" : ""}
                    </p>
                    {c.label && (
                      <p className="text-[12px] text-foreground/75">Note: {c.label}</p>
                    )}
                    {c.redeemed_by_email && (
                      <p className="text-[12px] text-foreground/60">
                        Redeemed by <strong>{c.redeemed_by_email}</strong>
                        {c.expires_at
                          ? ` · Expires ${new Date(c.expires_at).toLocaleDateString()}`
                          : ""}
                      </p>
                    )}

                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(c.code).catch(() => {});
                          showToast(`Copied ${c.code}`);
                        }}
                        className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium text-foreground/85 active:scale-95"
                      >
                        Copy
                      </button>
                      {c.status !== "cancelled" &&
                        (confirmCancelCodeId === c.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmCancelCodeId(null);
                              void handleCancelRedemptionCode(c);
                            }}
                            className="cursor-pointer rounded-full bg-red-600 px-3 py-1 text-[12px] font-semibold text-white active:scale-95"
                          >
                            Confirm Cancel?
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelCodeId(c.id)}
                            className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[12px] font-medium text-red-500 active:scale-95"
                          >
                            {c.status === "redeemed" ? "Cancel & Revoke Access" : "Cancel Code"}
                          </button>
                        ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 7. PREMIUM FEE & PLATFORM LIMITS + SEPARATE AD CENTER PRICING */}
        {activeTab === "premium" && (
          <div className="mx-auto flex max-w-[680px] flex-col gap-5">
            {/* CARD 1: PREMIUM FEE & PLATFORM LIMITS */}
            <form
              onSubmit={handleSavePlatformSettings}
              className="liquid-glass-strong flex flex-col gap-4 rounded-[26px] p-5 sm:p-6"
            >
              <div>
                <h2 className="text-[18px] font-bold">Premium Fee &amp; Platform Limits</h2>
                <p className="text-[13px] text-foreground/55">
                  Student subscription price, daily AI &amp; download limits, and device caps.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Premium Fee (₦ Naira)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={platformSettings.premiumFeeNgn}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        premiumFeeNgn: Number(e.target.value) || 0,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Premium Duration (Days)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={platformSettings.premiumDays}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        premiumDays: Number(e.target.value) || 30,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Guest AI Questions / Day
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={platformSettings.guestDailyAiLimit}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        guestDailyAiLimit: Number(e.target.value) || 0,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Free Signed-Up AI Questions / Day
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={platformSettings.freeDailyAiLimit}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        freeDailyAiLimit: Number(e.target.value) || 0,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Premium AI Questions / Day
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={platformSettings.premiumDailyAiLimit}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        premiumDailyAiLimit: Number(e.target.value) || 15,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Free Signed-Up Library Downloads / Day
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={platformSettings.freeDailyDownloadLimit}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        freeDailyDownloadLimit: Number(e.target.value) || 0,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Max Active Devices / Account
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={platformSettings.maxDevices}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        maxDevices: Number(e.target.value) || 2,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2.5 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                {[
                  {
                    key: "libraryDownloadPremiumOnly" as const,
                    label: "Library downloads require Premium (free users can browse only)",
                  },
                  {
                    key: "hideAdsForPremium" as const,
                    label: "Hide all Ads for Premium users",
                  },
                ].map((row) => (
                  <label
                    key={row.key}
                    className="flex cursor-pointer items-center justify-between gap-3 text-[13.5px]"
                  >
                    <span>{row.label}</span>
                    <input
                      type="checkbox"
                      checked={platformSettings[row.key]}
                      onChange={(e) =>
                        setPlatformSettings((p) => ({
                          ...p,
                          [row.key]: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-foreground"
                    />
                  </label>
                ))}
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {savingSettings ? "Saving…" : "Save Premium & Limits"}
              </button>
            </form>

            {/* CARD 2: AD CENTER PRICING & DISCOUNTS */}
            <form
              onSubmit={handleSavePlatformSettings}
              className="liquid-glass-strong flex flex-col gap-4 rounded-[26px] p-5 sm:p-6"
            >
              <div>
                <h2 className="text-[18px] font-bold">Ad Center Pricing &amp; Discounts</h2>
                <p className="text-[13px] text-foreground/55">
                  Daily rates charged to advertisers on FUTIAN Ad Center. Updates apply live immediately.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Sidebar Card Ad Rate (₦ / day)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={platformSettings.sidebarAdRateNgn}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        sidebarAdRateNgn: Number(e.target.value) || 0,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Post-Welcome Modal Ad Rate (₦ / day)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={platformSettings.welcomeModalAdRateNgn}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        welcomeModalAdRateNgn: Number(e.target.value) || 0,
                      }))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Both Slots Bundle Discount (%) — set 0 for no discount
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={platformSettings.bothSlotsDiscountPct ?? 10}
                    onChange={(e) =>
                      setPlatformSettings((p) => ({
                        ...p,
                        bothSlotsDiscountPct: Math.min(50, Math.max(0, Number(e.target.value) || 0)),
                      }))
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.03] px-4 py-3 text-[12.5px] text-foreground/70">
                <span className="font-semibold text-foreground">Live Daily Rates Preview: </span>
                Sidebar ₦{Number(platformSettings.sidebarAdRateNgn || 0).toLocaleString()}/day ·
                Modal ₦{Number(platformSettings.welcomeModalAdRateNgn || 0).toLocaleString()}/day ·
                Both Slots ₦
                {Math.round(
                  (Number(platformSettings.sidebarAdRateNgn || 0) +
                    Number(platformSettings.welcomeModalAdRateNgn || 0)) *
                    (1 - Number(platformSettings.bothSlotsDiscountPct ?? 10) / 100)
                ).toLocaleString()}
                /day
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {savingSettings ? "Saving…" : "Save Ad Pricing"}
              </button>
            </form>
          </div>
        )}

        {/* 8. ADMIN SETTINGS */}
        {activeTab === "settings" && (
          <div className="mx-auto flex max-w-[620px] flex-col gap-5">
            <form
              onSubmit={handleUpdateAdminEmail}
              className="liquid-glass-strong flex flex-col gap-3 rounded-[26px] p-5"
            >
              <h2 className="text-[16.5px] font-bold">Change Admin Login Email</h2>
              <p className="text-[12px] text-foreground/55">
                Supabase will send a confirmation link to verify your new login email.
              </p>
              <input
                type="email"
                required
                value={adminNewEmail}
                onChange={(e) => setAdminNewEmail(e.target.value)}
                className={inputClass}
              />
              <button
                type="submit"
                className="self-start cursor-pointer rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background active:scale-95"
              >
                Update Email
              </button>
            </form>

            <form
              onSubmit={handleUpdateAdminPassword}
              className="liquid-glass-strong flex flex-col gap-3 rounded-[26px] p-5"
            >
              <h2 className="text-[16.5px] font-bold">Change Admin Password</h2>
              <PasswordInput
                required
                value={adminCurrPass}
                onChange={(e) => setAdminCurrPass(e.target.value)}
                placeholder="Current password"
                className={inputClass}
              />
              <PasswordInput
                required
                value={adminNewPass}
                onChange={(e) => setAdminNewPass(e.target.value)}
                placeholder="New password (min 6 chars)"
                className={inputClass}
              />
              <PasswordInput
                required
                value={adminConfPass}
                onChange={(e) => setAdminConfPass(e.target.value)}
                placeholder="Confirm new password"
                className={inputClass}
              />
              <button
                type="submit"
                className="self-start cursor-pointer rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background active:scale-95"
              >
                Update Password
              </button>
            </form>

            <div className="liquid-glass-strong flex items-center justify-between gap-3 rounded-[26px] p-5">
              <span className="text-[14.5px] font-semibold">Theme</span>
              <div className="flex items-center gap-1.5">
                {(["system", "light", "dark"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setThemeMode(m)}
                    className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium capitalize active:scale-95 ${
                      themeMode === m
                        ? "bg-foreground text-background"
                        : "liquid-glass-chip text-foreground/75"
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* PORTALED USER DETAIL MODAL */}
      {selectedUser &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setSelectedUser(null)}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter flex max-h-[86dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="flex items-start justify-between gap-3 border-b border-border-subtle pb-3">
                <div className="min-w-0">
                  <h3 className="truncate text-[18px] font-bold">
                    {getUserFullName(selectedUser)}
                  </h3>
                  <p className="truncate text-[12.5px] text-foreground/55">
                    {selectedUser.email}
                  </p>
                </div>
                <span className="liquid-glass-chip shrink-0 rounded-full px-3 py-1 font-mono text-[12px] font-semibold">
                  {selectedUser.regNumber}
                </span>
              </div>

              <div className="composer-scroll mt-3.5 grid min-h-0 flex-1 grid-cols-2 gap-3 overflow-y-auto pr-1 text-[13px]">
                <div><span className="block text-[11px] text-foreground/50">Surname</span><strong>{selectedUser.surname}</strong></div>
                <div><span className="block text-[11px] text-foreground/50">First Name</span><strong>{getUserFirstName(selectedUser)}</strong></div>
                <div><span className="block text-[11px] text-foreground/50">Middle Name</span><strong>{getUserMiddleName(selectedUser)}</strong></div>
                <div><span className="block text-[11px] text-foreground/50">DOB / Age</span><strong>{formatDobDisplay(selectedUser.dateOfBirth)} ({selectedUser.age})</strong></div>
                <div className="col-span-2"><span className="block text-[11px] text-foreground/50">School / Faculty</span><strong>{selectedUser.schoolName} ({selectedUser.schoolCode})</strong></div>
                <div className="col-span-2"><span className="block text-[11px] text-foreground/50">Department</span><strong>{selectedUser.departmentName} ({selectedUser.departmentCode})</strong></div>
                <div><span className="block text-[11px] text-foreground/50">Admission Year</span><strong>{selectedUser.admissionYear}</strong></div>
                <div><span className="block text-[11px] text-foreground/50">Level</span><strong>{selectedUser.level} Level</strong></div>
                <div><span className="block text-[11px] text-foreground/50">Plan</span><strong className="capitalize">{selectedUser.plan || "free"}</strong></div>
                <div><span className="block text-[11px] text-foreground/50">Role</span><strong className="capitalize">{selectedUser.role || "student"}</strong></div>
                <div>
                  <span className="block text-[11px] text-foreground/50">Joined</span>
                  <strong>
                    {selectedUser.createdAt
                      ? new Date(selectedUser.createdAt).toLocaleDateString()
                      : "—"}
                  </strong>
                </div>
                <div>
                  <span className="block text-[11px] text-foreground/50">Premium Until</span>
                  <strong>
                    {selectedUser.plan === "premium" && selectedUser.planExpiresAt
                      ? new Date(selectedUser.planExpiresAt).toLocaleDateString()
                      : "—"}
                  </strong>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3.5">
                {selectedUser.plan === "premium" ? (
                  <button
                    type="button"
                    onClick={() =>
                      void handleUpdateUser(
                        selectedUser,
                        { plan: "free", plan_expires_at: null },
                        "Reverted to Free plan."
                      )
                    }
                    className="liquid-glass-chip cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium"
                  >
                    Revoke Premium
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      const expires = new Date(
                        Date.now() + platformSettings.premiumDays * 86400_000
                      ).toISOString();
                      void handleUpdateUser(
                        selectedUser,
                        { plan: "premium", plan_expires_at: expires },
                        `Granted ${platformSettings.premiumDays}-day Premium.`
                      );
                    }}
                    className="cursor-pointer rounded-full bg-foreground px-3.5 py-1.5 text-[12.5px] font-semibold text-background"
                  >
                    Grant {platformSettings.premiumDays}d Premium
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    void handleUpdateUser(
                      selectedUser,
                      { suspended: !selectedUser.suspended },
                      selectedUser.suspended ? "Account unsuspended." : "Account suspended."
                    )
                  }
                  className="liquid-glass-chip cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium"
                >
                  {selectedUser.suspended ? "Unsuspend" : "Suspend"}
                </button>

                {confirmDeleteUserId === selectedUser.id ? (
                  <button
                    type="button"
                    onClick={() => void handleDeleteUser(selectedUser)}
                    className="cursor-pointer rounded-full bg-red-600 px-3.5 py-1.5 text-[12.5px] font-semibold text-white"
                  >
                    Confirm Delete
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteUserId(selectedUser.id)}
                    className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3.5 py-1.5 text-[12.5px] font-medium text-red-500"
                  >
                    Delete User
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                className="liquid-glass-chip mt-3 w-full cursor-pointer rounded-full py-2.5 text-[13.5px] font-medium"
              >
                Close
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* PORTALED CONTRIBUTOR MODAL */}
      {selectedContrib &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setSelectedContrib(null)}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter w-full max-w-[460px] rounded-[28px] p-5 text-foreground"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-[18px] font-bold">{getUserFullName(selectedContrib)}</h3>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                    selectedContrib.contributorStatus === "approved"
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                      : selectedContrib.contributorStatus === "suspended"
                        ? "bg-red-500/15 text-red-500"
                        : selectedContrib.contributorStatus === "pending"
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          : "liquid-glass-chip text-foreground/65"
                  }`}
                >
                  {selectedContrib.contributorStatus === "approved"
                    ? "Active"
                    : selectedContrib.contributorStatus === "suspended"
                      ? "Disabled"
                      : selectedContrib.contributorStatus === "pending"
                        ? "Pending"
                        : "Rejected"}
                </span>
              </div>
              <p className="mt-0.5 text-[13px] text-foreground/60">
                {selectedContrib.email}
                {selectedContrib.contributorCategory
                  ? ` · ${
                      selectedContrib.contributorCategory === "staff"
                        ? "Staff / Official"
                        : selectedContrib.contributorCategory === "student"
                          ? "Student"
                          : "Others"
                    }`
                  : ` · ${selectedContrib.regNumber}`}
              </p>
              {selectedContrib.contributorNote ? (
                <p className="mt-2 rounded-[14px] border border-border-subtle bg-foreground/[0.03] px-3 py-2 text-[13px] text-foreground/80">
                  Role / Note: <strong>{selectedContrib.contributorNote}</strong>
                </p>
              ) : (
                <p className="mt-2 text-[13px] text-foreground/75">
                  {selectedContrib.schoolName} — {selectedContrib.departmentName} ({selectedContrib.level} Level)
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {selectedContrib.contributorStatus === "approved" ? (
                  <button
                    type="button"
                    onClick={() => void handleContributorDecision(selectedContrib, "suspended")}
                    className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2 text-[13px] font-semibold text-red-500 active:scale-95"
                  >
                    Disable Account
                  </button>
                ) : selectedContrib.contributorStatus === "suspended" ? (
                  <button
                    type="button"
                    onClick={() => void handleContributorDecision(selectedContrib, "approved")}
                    className="cursor-pointer rounded-full border border-emerald-500/30 bg-emerald-500/15 px-4 py-2 text-[13px] font-semibold text-emerald-600 active:scale-95 dark:text-emerald-400"
                  >
                    Enable Account
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleContributorDecision(selectedContrib, "approved")}
                    className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13px] font-semibold text-background active:scale-95"
                  >
                    Approve
                  </button>
                )}
                {selectedContrib.contributorStatus !== "rejected" && (
                  <button
                    type="button"
                    onClick={() => void handleContributorDecision(selectedContrib, "rejected")}
                    className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium active:scale-95"
                  >
                    Reject
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedContrib(null)}
                className="liquid-glass-chip mt-4 w-full cursor-pointer rounded-full py-2.5 text-[13.5px] font-medium"
              >
                Close
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* PORTALED AD PREVIEW & APPROVAL MODAL */}
      {selectedAd &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setSelectedAd(null)}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter flex max-h-[86dvh] w-full max-w-[480px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="composer-scroll min-h-0 flex-1 overflow-y-auto pr-1">
                <span className="rounded-full bg-foreground/8 px-2.5 py-0.5 text-[11px] font-semibold uppercase">
                  {selectedAd.placement === "sidebar" ? "Sidebar Card" : "Post-Welcome Modal"} · {selectedAd.status.replace("_", " ")}
                </span>
                <h3 className="mt-2.5 text-[18px] font-bold">{selectedAd.title}</h3>
                <p className="text-[12.5px] text-foreground/55">
                  By {selectedAd.sponsor_name} ({selectedAd.advertiser_email}) · ₦{(selectedAd.amount_kobo / 100).toLocaleString()}
                </p>
                {selectedAd.image_url && (
                  <div className="mt-3 overflow-hidden rounded-[16px] border border-border-subtle bg-foreground/[0.04]">
                    <img
                      src={selectedAd.image_url}
                      alt={selectedAd.title}
                      className="max-h-[240px] w-full object-contain"
                    />
                  </div>
                )}
                {selectedAd.body && (
                  <p className="mt-3 text-[13.5px] leading-relaxed text-foreground/75">
                    {selectedAd.body}
                  </p>
                )}
                {selectedAd.cta_url && (
                  <p className="mt-2 truncate text-[12px] text-accent">
                    Link: {selectedAd.cta_url}
                  </p>
                )}
                <input
                  type="text"
                  value={adRejectReason}
                  onChange={(e) => setAdRejectReason(e.target.value)}
                  placeholder="Optional rejection reason…"
                  className={`${inputClass} mt-3.5`}
                />
              </div>
              <div className="mt-4 flex flex-wrap gap-2 border-t border-border-subtle pt-3">
                <button
                  type="button"
                  onClick={() => void handleAdDecision(selectedAd, "approved")}
                  className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13px] font-semibold text-background"
                >
                  Approve &amp; Go Live
                </button>
                <button
                  type="button"
                  onClick={() => void handleAdDecision(selectedAd, "paused")}
                  className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium"
                >
                  Pause
                </button>
                <button
                  type="button"
                  onClick={() => void handleAdDecision(selectedAd, "rejected")}
                  className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2 text-[13px] font-medium text-red-500"
                >
                  Reject
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAd(null)}
                className="liquid-glass-chip mt-3 w-full cursor-pointer rounded-full py-2.5 text-[13.5px] font-medium"
              >
                Close
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* PORTALED LIBRARY PREVIEW & EDIT MODAL */}
      {editingLib &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setEditingLib(null)}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
          >
            <form
              onSubmit={handleSaveLibraryEdit}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter flex max-h-[88dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="flex items-start justify-between gap-2 border-b border-border-subtle pb-3">
                <div>
                  <h3 className="text-[17px] font-bold">Preview &amp; Edit Material</h3>
                  <p className="text-[12px] text-foreground/55">
                    {editingLib.material_type} · uploaded by {editingLib.uploader_name} ·{" "}
                    {new Date(editingLib.created_at).toLocaleDateString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingLib(null)}
                  className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium"
                >
                  Close
                </button>
              </div>

              <div className="composer-scroll mt-3.5 min-h-0 flex-1 overflow-y-auto pr-1">
                <div className="space-y-3.5 pb-1">
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">Title</label>
                  <input
                    type="text"
                    required
                    value={editLibTitle}
                    onChange={(e) => setEditLibTitle(e.target.value)}
                    className={inputClass}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    value={editLibDesc}
                    onChange={(e) => setEditLibDesc(e.target.value)}
                    className={inputClass}
                  />
                </div>

                <LiquidGlassSelect
                  label="Audience"
                  placeholder="Audience"
                  value={editLibAudience}
                  onChange={(v) => setEditLibAudience(v as "everyone" | "targeted")}
                  options={[
                    { value: "everyone", label: "Everyone" },
                    { value: "targeted", label: "Specific School/Dept" },
                  ]}
                />

                {editLibAudience === "targeted" && (
                  <div className="flex flex-col gap-2.5">
                    <LiquidGlassMultiSelect
                      label="Target Schools / Faculties"
                      placeholder="Select schools (optional)"
                      values={editLibSchools}
                      onChange={(next) => {
                        setEditLibSchools(next);
                        if (next.length > 0) {
                          const allowed = new Set(
                            FUTIA_SCHOOLS.filter((s) => next.includes(s.code)).flatMap((s) =>
                              s.departments.map((d) => d.code)
                            )
                          );
                          setEditLibDepts((prev) => prev.filter((c) => allowed.has(c)));
                        }
                      }}
                      options={schoolOptions}
                    />
                    <LiquidGlassMultiSelect
                      label="Target Departments"
                      placeholder="Select departments (optional)"
                      values={editLibDepts}
                      onChange={setEditLibDepts}
                      options={editLibDeptOptions}
                    />
                    <LiquidGlassMultiSelect
                      label="Target Levels"
                      placeholder="Select levels (optional)"
                      values={editLibLevels}
                      onChange={setEditLibLevels}
                      options={levelOptions}
                    />
                  </div>
                )}

                {/* Attached Files Preview */}
                {((Array.isArray(editingLib.attachments) && editingLib.attachments.length > 0) ||
                  editingLib.file_url) && (
                  <div className="rounded-[16px] border border-border-subtle bg-foreground/[0.03] p-3">
                    <p className="text-[11.5px] font-semibold text-foreground/60">
                      Attached Files
                    </p>
                    <div className="mt-2 flex flex-col gap-1.5">
                      {(Array.isArray(editingLib.attachments) && editingLib.attachments.length > 0
                        ? editingLib.attachments
                        : editingLib.file_url
                          ? [
                              {
                                url: editingLib.file_url,
                                name: editingLib.file_name || "Download file",
                                type: editingLib.material_type,
                              },
                            ]
                          : []
                      ).map((att, idx) => (
                        <a
                          key={`${att.url}-${idx}`}
                          href={att.url}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate text-[12.5px] font-medium text-accent hover:underline"
                        >
                          {att.name} ({att.type})
                        </a>
                      ))}
                    </div>
                  </div>
                )}
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-border-subtle pt-3">
                <button
                  type="submit"
                  disabled={savingLibEdit}
                  className="flex-1 cursor-pointer rounded-full bg-foreground py-2.5 text-[13.5px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
                >
                  {savingLibEdit ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* PORTALED UPDATE PREVIEW & EDIT MODAL */}
      {editingUpd &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setEditingUpd(null)}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
          >
            <form
              onSubmit={handleSaveUpdateEdit}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter flex max-h-[88dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="flex items-start justify-between gap-2 border-b border-border-subtle pb-3">
                <div>
                  <h3 className="text-[17px] font-bold">Preview &amp; Edit Update</h3>
                  <p className="text-[12px] text-foreground/55">
                    Posted by {editingUpd.poster_name} ·{" "}
                    {new Date(editingUpd.created_at).toLocaleDateString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUpd(null)}
                  className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium"
                >
                  Close
                </button>
              </div>

              <div className="composer-scroll mt-3.5 min-h-0 flex-1 overflow-y-auto pr-1">
                <div className="space-y-3.5 pb-1">
                {editingUpd.image_url && (
                  <div className="overflow-hidden rounded-[16px] border border-border-subtle bg-foreground/[0.04]">
                    <img
                      src={editingUpd.image_url}
                      alt={editingUpd.title}
                      className="max-h-[240px] w-full object-contain"
                    />
                  </div>
                )}
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">Title</label>
                  <input
                    type="text"
                    required
                    value={editUpdTitle}
                    onChange={(e) => setEditUpdTitle(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/65">Message</label>
                  <textarea
                    rows={4}
                    value={editUpdBody}
                    onChange={(e) => setEditUpdBody(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <LiquidGlassSelect
                    label="Category"
                    placeholder="Category"
                    value={editUpdCategory}
                    onChange={(v) => setEditUpdCategory(v as AdminUpdateRow["category"])}
                    options={[
                      { value: "general", label: "General / Campus" },
                      { value: "academic", label: "Academic / Classes" },
                      { value: "exams", label: "Exams & Deadlines" },
                      { value: "memo", label: "Internal Memo" },
                      { value: "events", label: "Events" },
                    ]}
                  />
                  <LiquidGlassSelect
                    label="Audience"
                    placeholder="Audience"
                    value={editUpdAudience}
                    onChange={(v) => setEditUpdAudience(v as "everyone" | "targeted")}
                    options={[
                      { value: "everyone", label: "Everyone" },
                      { value: "targeted", label: "Specific School/Dept" },
                    ]}
                  />
                </div>
                {editUpdAudience === "targeted" && (
                  <div className="flex flex-col gap-2.5">
                    <LiquidGlassMultiSelect
                      label="Target Schools / Faculties"
                      placeholder="Select schools (optional)"
                      values={editUpdSchools}
                      onChange={(next) => {
                        setEditUpdSchools(next);
                        if (next.length > 0) {
                          const allowed = new Set(
                            FUTIA_SCHOOLS.filter((s) => next.includes(s.code)).flatMap((s) =>
                              s.departments.map((d) => d.code)
                            )
                          );
                          setEditUpdDepts((prev) => prev.filter((c) => allowed.has(c)));
                        }
                      }}
                      options={schoolOptions}
                    />
                    <LiquidGlassMultiSelect
                      label="Target Departments"
                      placeholder="Select departments (optional)"
                      values={editUpdDepts}
                      onChange={setEditUpdDepts}
                      options={editUpdDeptOptions}
                    />
                    <LiquidGlassMultiSelect
                      label="Target Levels"
                      placeholder="Select levels (optional)"
                      values={editUpdLevels}
                      onChange={setEditUpdLevels}
                      options={levelOptions}
                    />
                  </div>
                )}
                <div className="flex flex-col gap-2.5 rounded-[16px] border border-border-subtle bg-foreground/[0.03] p-3">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-[12.5px] font-semibold text-foreground">
                    <span>Show as Urgent Pop-Up Alert</span>
                    <input
                      type="checkbox"
                      checked={editUpdIsUrgent}
                      onChange={(e) => setEditUpdIsUrgent(e.target.checked)}
                      className="h-4 w-4 accent-foreground"
                    />
                  </label>
                  {editUpdIsUrgent && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={editUpdDurationValue}
                        onChange={(e) =>
                          setEditUpdDurationValue(Math.max(1, Number(e.target.value) || 1))
                        }
                        className={inputClass}
                      />
                      <LiquidGlassSelect
                        label="Duration Unit"
                        placeholder="Unit"
                        value={editUpdDurationUnit}
                        onChange={(v) => setEditUpdDurationUnit(v as PopupDurationUnit)}
                        options={[
                          { value: "minutes", label: "Minutes" },
                          { value: "hours", label: "Hours" },
                          { value: "days", label: "Days" },
                          { value: "months", label: "Months" },
                        ]}
                      />
                    </div>
                  )}
                </div>

                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-border-subtle pt-3">
                <button
                  type="submit"
                  disabled={savingUpdEdit}
                  className="flex-1 cursor-pointer rounded-full bg-foreground py-2.5 text-[13.5px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
                >
                  {savingUpdEdit ? "Saving…" : "Save Changes"}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* PORTALED DIRECT AD CREATION MODAL */}
      {createAdOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setCreateAdOpen(false)}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
          >
            <form
              onSubmit={handleCreateDirectAd}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter flex h-[88dvh] max-h-[760px] w-full max-w-[540px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border-subtle pb-3">
                <div>
                  <h3 className="text-[17px] font-bold">Create Direct Ad</h3>
                  <p className="text-[12px] text-foreground/55">
                    Publish a house promo or offline-paid sponsor ad directly to live.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateAdOpen(false)}
                  className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium"
                >
                  Close
                </button>
              </div>

              <div className="composer-scroll mt-3.5 min-h-0 flex-1 overflow-y-auto pr-1">
                <div className="space-y-3.5 pb-1">
                  {/* Placement Segmented Switcher */}
                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-medium text-foreground/65">
                      Ad Placement
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 rounded-[16px] border border-border-subtle bg-foreground/[0.04] p-1">
                      {(
                        [
                          { id: "sidebar", label: "Sidebar Card" },
                          { id: "welcome-modal", label: "Welcome Modal" },
                          { id: "both", label: "Both Slots" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setNewAdPlacement(opt.id)}
                          className={`cursor-pointer rounded-[12px] py-2 text-[12px] font-semibold transition-all active:scale-[0.98] ${
                            newAdPlacement === opt.id
                              ? "bg-foreground text-background shadow-sm"
                              : "text-foreground/70 hover:text-foreground"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11.5px] text-foreground/50">
                      {newAdPlacement === "sidebar"
                        ? "Displays as a dismissible card inside the left navigation menu."
                        : newAdPlacement === "welcome-modal"
                          ? "Pops up as a centered modal right after the FUTIAN welcome screen finishes."
                          : "Displays in BOTH the Sidebar Menu Card and the Post-Welcome Modal."}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label className="text-[12px] font-medium text-foreground/65">
                        Sponsor / Brand Name
                      </label>
                      <input
                        type="text"
                        required
                        value={newAdSponsor}
                        onChange={(e) => setNewAdSponsor(e.target.value)}
                        placeholder="e.g. FUTIAN Premium"
                        className={inputClass}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[12px] font-medium text-foreground/65">
                        Duration (Days)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        value={newAdDurationDays}
                        onChange={(e) =>
                          setNewAdDurationDays(Math.max(1, Number(e.target.value) || 1))
                        }
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] font-medium text-foreground/65">
                      Sponsor Email (optional)
                    </label>
                    <input
                      type="email"
                      value={newAdEmail}
                      onChange={(e) => setNewAdEmail(e.target.value)}
                      placeholder="sponsor@example.com"
                      className={inputClass}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] font-medium text-foreground/65">
                      Ad Headline / Title
                    </label>
                    <input
                      type="text"
                      required
                      value={newAdTitle}
                      onChange={(e) => setNewAdTitle(e.target.value)}
                      placeholder="Clear, catchy headline"
                      className={inputClass}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[12px] font-medium text-foreground/65">
                      Ad Copy / Description (optional)
                    </label>
                    <textarea
                      rows={3}
                      value={newAdBody}
                      onChange={(e) => setNewAdBody(e.target.value)}
                      placeholder="Short details about the offer or announcement…"
                      className={inputClass}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <label className="text-[12px] font-medium text-foreground/65">
                        Button Label (optional)
                      </label>
                      <input
                        type="text"
                        value={newAdCtaLabel}
                        onChange={(e) => setNewAdCtaLabel(e.target.value)}
                        placeholder="e.g. Learn More"
                        className={inputClass}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[12px] font-medium text-foreground/65">
                        Destination Link (optional)
                      </label>
                      <input
                        type="url"
                        value={newAdCtaUrl}
                        onChange={(e) => setNewAdCtaUrl(e.target.value)}
                        placeholder="https://…"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-[12px] font-medium text-foreground/65">
                      Banner Image (optional)
                    </label>
                    <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[16px] border border-dashed border-foreground/25 bg-foreground/[0.03] px-4 py-4 text-center transition-colors hover:border-foreground/45 hover:bg-foreground/[0.06]">
                      <span className="text-[13px] font-semibold">
                        {newAdImageFile
                          ? "Change banner image"
                          : "Tap to attach ad banner image"}
                      </span>
                      <span className="text-[11px] text-foreground/55">
                        PNG, JPG, WebP — auto-compressed ≤ 1 MB on Cloudflare R2
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => setNewAdImageFile(e.target.files?.[0] ?? null)}
                        className="hidden"
                      />
                    </label>
                    {newAdImageFile && (
                      <div className="flex items-center justify-between gap-2 rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2 text-[12.5px]">
                        <span className="truncate font-medium text-foreground">
                          {newAdImageFile.name}{" "}
                          <span className="text-foreground/55">
                            ({Math.max(1, Math.round(newAdImageFile.size / 1024))} KB)
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setNewAdImageFile(null)}
                          className="shrink-0 cursor-pointer text-[12px] font-semibold text-red-500 hover:underline"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Real-Time Live Ad Preview */}
                  <div className="flex flex-col gap-2 rounded-[20px] border border-border-subtle bg-foreground/[0.03] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-bold uppercase tracking-[0.06em] text-foreground/60">
                        Live Preview ({newAdPlacement === "sidebar" ? "Sidebar Card" : "Post-Welcome Modal"})
                      </span>
                      <span className="text-[11px] text-foreground/50">
                        Updates as you type
                      </span>
                    </div>

                    {newAdPlacement === "sidebar" ? (
                      <div className="mx-auto w-full max-w-[260px] rounded-[20px] border border-border-subtle bg-background/85 p-3 shadow-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-block rounded-full bg-foreground/8 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-foreground/55">
                            Sponsored
                          </span>
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-foreground/[0.07] text-[11px] text-foreground/65">
                            ✕
                          </span>
                        </div>
                        {newAdImagePreviewUrl && (
                          <div className="mt-2 overflow-hidden rounded-[12px] border border-border-subtle bg-foreground/[0.04]">
                            <img
                              src={newAdImagePreviewUrl}
                              alt="Ad preview"
                              className="max-h-[160px] w-full object-contain"
                            />
                          </div>
                        )}
                        <p className="mt-2 text-[13px] font-semibold leading-snug text-foreground">
                          {newAdTitle.trim() || "Your ad headline appears here"}
                        </p>
                        {(newAdBody.trim() || !newAdTitle.trim()) && (
                          <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-foreground/65">
                            {newAdBody.trim() ||
                              "Short description text shows cleanly in two lines inside the sidebar menu."}
                          </p>
                        )}
                        {(newAdCtaUrl.trim() || newAdCtaLabel.trim()) && (
                          <span className="mt-2.5 inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1 text-[11.5px] font-semibold text-background">
                            {newAdCtaLabel.trim() || "Learn more"}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="mx-auto w-full max-w-[360px] rounded-[24px] border border-border-subtle bg-background/90 p-4 shadow-md">
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-full bg-foreground/8 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-foreground/60">
                            Sponsored{newAdSponsor.trim() ? ` · ${newAdSponsor.trim()}` : ""}
                          </span>
                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-foreground/[0.07] text-[12px] text-foreground/65">
                            ✕
                          </span>
                        </div>
                        {newAdImagePreviewUrl && (
                          <div className="mt-2.5 overflow-hidden rounded-[16px] border border-border-subtle bg-foreground/[0.04]">
                            <img
                              src={newAdImagePreviewUrl}
                              alt="Ad preview"
                              className="max-h-[220px] w-full object-contain"
                            />
                          </div>
                        )}
                        <h4 className="mt-3 text-[16.5px] font-bold tracking-tight text-foreground">
                          {newAdTitle.trim() || "Your ad headline appears here"}
                        </h4>
                        <p className="mt-1 text-[13px] leading-relaxed text-foreground/70">
                          {newAdBody.trim() ||
                            "Your ad message will appear here right after the FUTIAN welcome screen."}
                        </p>
                        <div className="mt-3.5 flex flex-col gap-1.5">
                          {(newAdCtaUrl.trim() || newAdCtaLabel.trim()) && (
                            <span className="flex w-full items-center justify-center rounded-full bg-foreground py-2 text-[13px] font-semibold text-background">
                              {newAdCtaLabel.trim() || "Open"}
                            </span>
                          )}
                          <span className="flex w-full items-center justify-center rounded-full border border-border-subtle bg-foreground/[0.05] py-2 text-[13px] font-medium text-foreground/80">
                            Close
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex shrink-0 items-center gap-2 border-t border-border-subtle pt-3">
                <button
                  type="submit"
                  disabled={creatingAd}
                  className="flex-1 cursor-pointer rounded-full bg-foreground py-2.5 text-[13.5px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
                >
                  {creatingAd
                    ? "Publishing…"
                    : `Publish ${
                        newAdPlacement === "sidebar" ? "Sidebar" : "Modal"
                      } Ad (${newAdDurationDays}d)`}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </main>
  );
}
