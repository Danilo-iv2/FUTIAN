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
import { uploadFileToR2 } from "@/lib/r2Client";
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
  title: string;
  body: string | null;
  image_url: string | null;
  cta_label: string | null;
  cta_url: string | null;
  placement: "sidebar" | "welcome-modal";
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

interface AdminLibraryRow {
  id: string;
  title: string;
  description: string;
  material_type: "document" | "image" | "text" | "video" | "audio";
  audience: "everyone" | "targeted";
  school_code: string | null;
  department_code: string | null;
  level: number | null;
  file_url: string | null;
  file_name: string | null;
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
  poster_name: string;
  poster_role: string;
  status: string;
  created_at: string;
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
  amount_kobo: number;
  status: string;
  purpose: string;
  created_at: string;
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
  const [codeLabel, setCodeLabel] = useState("");
  const [codeDurationDays, setCodeDurationDays] = useState(30);
  const [codeDailyAiLimit, setCodeDailyAiLimit] = useState(15);
  const [codeMaxDevices, setCodeMaxDevices] = useState(2);
  const [codeAllowLibrary, setCodeAllowLibrary] = useState(true);
  const [codeAllowCloudChat, setCodeAllowCloudChat] = useState(true);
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
  const [selectedUser, setSelectedUser] = useState<FutianUser | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  const [contribFilter, setContribFilter] = useState("all");
  const [selectedContrib, setSelectedContrib] = useState<FutianUser | null>(null);

  const [adFilter, setAdFilter] = useState("all");
  const [selectedAd, setSelectedAd] = useState<AdminAdRow | null>(null);
  const [adRejectReason, setAdRejectReason] = useState("");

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

  // Lock background page scroll whenever an Admin detail modal is open
  useEffect(() => {
    if (!selectedUser && !selectedContrib && !selectedAd) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [selectedUser, selectedContrib, selectedAd]);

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

  // Contributor Actions
  const handleContributorDecision = async (
    target: FutianUser,
    status: "approved" | "rejected" | "suspended"
  ) => {
    await handleUpdateUser(
      target,
      {
        role: status === "approved" ? "contributor" : "student",
        contributor_status: status,
      },
      `Contributor ${status}.`
    );
    const subject =
      status === "approved"
        ? "Your FUTIAN Contributor access is approved"
        : `Update on your FUTIAN Contributor status (${status})`;
    const body =
      status === "approved"
        ? `Hi ${getUserFirstName(target) || target.surname},\n\nYour FUTIAN Contributor application has been approved! Anything you upload to Library or post in Updates will publish automatically.\n\nThank you for helping FUTIA students.`
        : `Hi ${getUserFirstName(target) || target.surname},\n\nYour FUTIAN Contributor status has been updated to: ${status}. Reach out to hellofutian@gmail.com if you have questions.`;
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
    if (status === "approved" && !ad.starts_at) {
      patch.starts_at = new Date().toISOString();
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

  const handleRemoveLibraryItem = async (id: string) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("library_items").delete().eq("id", id);
    if (error) {
      showToast(error.message);
      return;
    }
    setLibraryItems((prev) => prev.filter((i) => i.id !== id));
    showToast("Library material removed.");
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
      showToast("Update published live.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to post update.");
    } finally {
      setUpdPosting(false);
    }
  };

  const handleRemoveUpdate = async (id: string) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("updates").delete().eq("id", id);
    if (error) {
      showToast(error.message);
      return;
    }
    setUpdates((prev) => prev.filter((u) => u.id !== id));
    showToast("Update removed.");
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
          allow_cloud_chat: codeAllowCloudChat,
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

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return studentUsers.filter((u) => {
      if (userSchoolFilter !== "all" && u.schoolCode !== userSchoolFilter) return false;
      if (userPlanFilter !== "all" && (u.plan || "free") !== userPlanFilter) return false;
      if (!q) return true;
      return (
        getUserFullName(u).toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.regNumber.toLowerCase().includes(q) ||
        u.departmentName.toLowerCase().includes(q)
      );
    });
  }, [studentUsers, userSearch, userSchoolFilter, userPlanFilter]);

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
        <div className="mx-auto flex max-w-[1160px] items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-[14px] font-extrabold tracking-[0.16em] text-foreground">
              FUTIAN CONSOLE
            </span>
            <span className="hidden rounded-full bg-foreground/8 px-2.5 py-0.5 text-[11px] font-medium text-foreground/65 sm:inline-block">
              {adminUser.email}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAllAdminData()}
              disabled={loadingData}
              className="liquid-glass-chip cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/80 transition-all hover:text-foreground active:scale-95 disabled:opacity-50"
            >
              {loadingData ? "Syncing…" : "Refresh"}
            </button>
            <button
              type="button"
              onClick={async () => {
                await signOutFromSupabase();
                setAdminUser(null);
              }}
              className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3.5 py-1.5 text-[12.5px] font-medium text-red-500 transition-all hover:bg-red-500/15 active:scale-95"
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
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
              {[
                { label: "Total Students", value: String(studentUsers.length), sub: `${premiumCount} Premium active` },
                { label: "Pending Contributors", value: String(pendingContributorsCount), sub: `${contributors.length} total` },
                { label: "Pending Ads", value: String(pendingAdsCount), sub: `${ads.filter((a) => a.status === "approved").length} live now` },
                { label: "Paystack Revenue", value: `₦${totalRevenueNgn.toLocaleString()}`, sub: `${payments.filter((p) => p.status === "success").length} verified` },
              ].map((card) => (
                <div key={card.label} className="liquid-glass rounded-[24px] p-4 sm:p-5">
                  <p className="text-[12px] font-medium text-foreground/55">{card.label}</p>
                  <p className="mt-1.5 text-[24px] font-bold tracking-tight text-foreground sm:text-[28px]">
                    {card.value}
                  </p>
                  <p className="mt-1 text-[11.5px] text-foreground/50">{card.sub}</p>
                </div>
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
                    Live tracking across Grok 4.2 AI, Brevo Email, Library, and Updates
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <p className="text-[12px] text-foreground/55">xAI Grok 4.2 Requests</p>
                  <p className="mt-1 text-[22px] font-bold">{aiLogs.length}</p>
                  <p className="mt-1 font-mono text-[11.5px] text-foreground/55">
                    {totalTokens.toLocaleString()} tokens · est. ${totalAiSpendUsd.toFixed(4)}
                  </p>
                </div>
                <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <p className="text-[12px] text-foreground/55">Brevo Emails Sent</p>
                  <p className="mt-1 text-[22px] font-bold">{brevoLogs.length}</p>
                  <p className="mt-1 text-[11.5px] text-foreground/55">
                    OTPs &amp; Admin notifications
                  </p>
                </div>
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
          </div>
        )}

        {/* 2. USERS MONITOR */}
        {activeTab === "users" && (
          <div className="flex flex-col gap-4">
            <div className="liquid-glass rounded-[24px] p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                {(["all", "pending", "approved", "rejected", "suspended"] as const).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setContribFilter(st)}
                      className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium capitalize active:scale-95 ${
                        contribFilter === st
                          ? "bg-foreground text-background"
                          : "liquid-glass-chip text-foreground/75"
                      }`}
                    >
                      {st}
                    </button>
                  )
                )}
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
                {filteredContributors.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedContrib(c)}
                    className="liquid-glass flex w-full cursor-pointer items-center justify-between gap-3 rounded-[20px] px-4 py-3.5 text-left active:scale-[0.99]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold text-foreground">
                        {getUserFullName(c)}
                      </p>
                      <p className="truncate text-[12.5px] text-foreground/55">
                        {c.email} · {c.schoolCode}/{c.departmentCode} · {c.level}L
                      </p>
                    </div>
                    <span className="liquid-glass-chip rounded-full px-3 py-1 text-[11.5px] font-semibold capitalize text-foreground/80">
                      {c.contributorStatus || "approved"}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 4. ADS APPROVAL */}
        {activeTab === "ads" && (
          <div className="flex flex-col gap-4">
            <div className="liquid-glass flex flex-wrap items-center gap-1.5 rounded-[24px] p-4">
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
                    className="liquid-glass-chip cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-medium text-foreground/80 hover:text-foreground active:scale-95"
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
              <div className="grid grid-cols-2 gap-3">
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
                      className="sr-only"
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
              <h2 className="px-1 text-[16px] font-bold">
                Published Materials ({libraryItems.length})
              </h2>
              {libraryItems.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  No library materials published yet.
                </div>
              ) : (
                libraryItems.map((item) => (
                  <div
                    key={item.id}
                    className="liquid-glass flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[14.5px] font-semibold">{item.title}</p>
                      <p className="truncate text-[12px] text-foreground/55">
                        {item.material_type} · by {item.uploader_name} ({item.uploader_role})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemoveLibraryItem(item.id)}
                      className="shrink-0 cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[12px] font-medium text-red-500 active:scale-95"
                    >
                      Remove
                    </button>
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
              <div className="grid grid-cols-2 gap-3">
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
                    className="sr-only"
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
                Published Updates ({updates.length})
              </h2>
              {updates.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  No updates published yet.
                </div>
              ) : (
                updates.map((u) => (
                  <div
                    key={u.id}
                    className="liquid-glass flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[14.5px] font-semibold">{u.title}</p>
                      <p className="truncate text-[12px] text-foreground/55">
                        {u.category} · by {u.poster_name} ({u.poster_role})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemoveUpdate(u.id)}
                      className="shrink-0 cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[12px] font-medium text-red-500 active:scale-95"
                    >
                      Remove
                    </button>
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
                  <span>Enable Cloud Chat Sync</span>
                  <input
                    type="checkbox"
                    checked={codeAllowCloudChat}
                    onChange={(e) => setCodeAllowCloudChat(e.target.checked)}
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
                Generated Codes ({redemptionCodes.length})
              </h2>
              {redemptionCodes.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  No redemption codes generated yet.
                </div>
              ) : (
                redemptionCodes.map((c) => (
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
                      {c.allow_cloud_chat ? " · Cloud Chat" : ""}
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
                      {c.status !== "cancelled" && (
                        <button
                          type="button"
                          onClick={() => void handleCancelRedemptionCode(c)}
                          className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[12px] font-medium text-red-500 active:scale-95"
                        >
                          {c.status === "redeemed" ? "Cancel & Revoke Access" : "Cancel Code"}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 7. PREMIUM FEE & PLATFORM LIMITS */}
        {activeTab === "premium" && (
          <form
            onSubmit={handleSavePlatformSettings}
            className="liquid-glass-strong mx-auto flex max-w-[680px] flex-col gap-4 rounded-[26px] p-5 sm:p-6"
          >
            <div>
              <h2 className="text-[18px] font-bold">Premium Fee &amp; Platform Limits</h2>
              <p className="text-[13px] text-foreground/55">
                Changes apply live across FUTIAN immediately after saving.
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
              <div className="flex flex-col gap-1">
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
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">
                  Sidebar Ad Rate (₦)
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
                  Post-Welcome Modal Ad Rate (₦)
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
        )}

        {/* 8. ADMIN SETTINGS */}
        {activeTab === "settings" && (
          <div className="mx-auto flex max-w-[620px] flex-col gap-5">
            <form
              onSubmit={handleUpdateAdminEmail}
              className="liquid-glass-strong flex flex-col gap-3 rounded-[26px] p-5"
            >
              <h2 className="text-[16.5px] font-bold">Change Admin Login Email</h2>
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
              <h3 className="text-[18px] font-bold">{getUserFullName(selectedContrib)}</h3>
              <p className="mt-0.5 text-[13px] text-foreground/60">
                {selectedContrib.email} · {selectedContrib.regNumber}
              </p>
              <p className="mt-2 text-[13px] text-foreground/75">
                {selectedContrib.schoolName} — {selectedContrib.departmentName} ({selectedContrib.level} Level)
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleContributorDecision(selectedContrib, "approved")}
                  className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13px] font-semibold text-background"
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() => void handleContributorDecision(selectedContrib, "rejected")}
                  className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={() => void handleContributorDecision(selectedContrib, "suspended")}
                  className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2 text-[13px] font-medium text-red-500"
                >
                  Suspend
                </button>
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
                  <img
                    src={selectedAd.image_url}
                    alt={selectedAd.title}
                    className="mt-3 max-h-[220px] w-full rounded-[16px] object-cover"
                  />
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
    </main>
  );
}
