"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import LiquidGlassSelect from "@/components/LiquidGlassSelect";
import LiquidGlassMultiSelect from "@/components/LiquidGlassMultiSelect";
import AdminKnowledgePanel, {
  type KnowledgeRow,
} from "@/components/AdminKnowledgePanel";
import PasswordInput from "@/components/PasswordInput";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import {
  changePasswordInSupabase,
  fetchCurrentSupabaseUser,
  signInWithSupabase,
  signOutFromSupabase,
} from "@/lib/futianDb";
import {
  FUTIA_SCHOOLS,
  STUDENT_LEVELS,
  getUserFullName,
  validateEmail,
  validatePassword,
  type FutianUser,
} from "@/lib/futiaSchools";
import { deleteR2FilesFromClient, uploadFileToR2 } from "@/lib/r2Client";
import {
  detectAttachmentType,
  generateLibraryDescription,
} from "@/lib/autoDescription";

type HubTab = "library" | "updates" | "knowledge" | "profile";
type LibMaterialType = "document" | "image" | "text" | "video" | "audio";
type PopupDurationUnit = "minutes" | "hours" | "days" | "months";

interface HubAttachment {
  url: string;
  name: string;
  type: string;
  size?: number;
}

interface MyLibraryRow {
  id: string;
  title: string;
  description: string;
  material_type: LibMaterialType;
  audience: "everyone" | "targeted";
  school_code: string | null;
  department_code: string | null;
  level: number | null;
  school_codes?: string[] | null;
  department_codes?: string[] | null;
  levels?: number[] | null;
  file_url: string | null;
  file_name: string | null;
  attachments?: HubAttachment[] | null;
  created_at: string;
}

interface MyUpdateRow {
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
  is_urgent?: boolean;
  popup_expires_at?: string | null;
  created_at: string;
}

const HUB_TABS: { id: HubTab; label: string }[] = [
  { id: "library", label: "Library" },
  { id: "updates", label: "Updates" },
  { id: "knowledge", label: "AI Knowledge" },
  { id: "profile", label: "Profile" },
];

const HUB_TAB_STORAGE_KEY = "futian-hub-active-tab";

function isHubTab(v: string | null): v is HubTab {
  return Boolean(v && HUB_TABS.some((t) => t.id === v));
}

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

export default function ContributorHub() {
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<FutianUser | null>(null);
  const [activeTab, setActiveTab] = useState<HubTab>("library");
  const [tabHydrated, setTabHydrated] = useState(false);
  const [themeMode, setThemeMode] = useState<"system" | "light" | "dark">("system");
  const [toast, setToast] = useState<string | null>(null);

  // Auth mode: login | signup | forgot (persisted across refresh)
  const [authMode, setAuthMode] = useState<"login" | "signup" | "forgot">("login");
  const [authModeHydrated, setAuthModeHydrated] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Contributor Sign Up fields
  const [suSurname, setSuSurname] = useState("");
  const [suFirstName, setSuFirstName] = useState("");
  const [suMiddleName, setSuMiddleName] = useState("");
  const [suEmail, setSuEmail] = useState("");
  const [suCategory, setSuCategory] = useState<string>("student");
  const [suRoleNote, setSuRoleNote] = useState("");
  const [suPassword, setSuPassword] = useState("");
  const [suConfirmPassword, setSuConfirmPassword] = useState("");

  // Forgot password (Brevo 6-digit OTP)
  const [forgotStep, setForgotStep] = useState<"email" | "code" | "reset">("email");
  const [forgotEmail, setForgotEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newResetPass, setNewResetPass] = useState("");
  const [confirmResetPass, setConfirmResetPass] = useState("");
  const [requestingAccess, setRequestingAccess] = useState(false);

  // My Published Items (strictly own uploads)
  const [myLibrary, setMyLibrary] = useState<MyLibraryRow[]>([]);
  const [myUpdates, setMyUpdates] = useState<MyUpdateRow[]>([]);
  const [myKnowledge, setMyKnowledge] = useState<KnowledgeRow[]>([]);
  const [loadingContent, setLoadingContent] = useState(false);

  // Search & 2-step delete confirms
  const [libSearch, setLibSearch] = useState("");
  const [updSearch, setUpdSearch] = useState("");
  const [confirmDeleteLibId, setConfirmDeleteLibId] = useState<string | null>(null);
  const [confirmDeleteUpdId, setConfirmDeleteUpdId] = useState<string | null>(null);

  // Library Upload form
  const [libTitle, setLibTitle] = useState("");
  const [libDesc, setLibDesc] = useState("");
  const [libType, setLibType] = useState<"mixed" | LibMaterialType>("mixed");
  const [libAudience, setLibAudience] = useState<"everyone" | "targeted">("everyone");
  const [libSchools, setLibSchools] = useState<string[]>([]);
  const [libDepts, setLibDepts] = useState<string[]>([]);
  const [libLevels, setLibLevels] = useState<string[]>([]);
  const [libTextContent, setLibTextContent] = useState("");
  const [libFiles, setLibFiles] = useState<File[]>([]);
  const [libUploadProgress, setLibUploadProgress] = useState<string | null>(null);
  const [libUploading, setLibUploading] = useState(false);

  // Library Edit Modal
  const [editingLib, setEditingLib] = useState<MyLibraryRow | null>(null);
  const [editLibTitle, setEditLibTitle] = useState("");
  const [editLibDesc, setEditLibDesc] = useState("");
  const [editLibAudience, setEditLibAudience] = useState<"everyone" | "targeted">("everyone");
  const [editLibSchools, setEditLibSchools] = useState<string[]>([]);
  const [editLibDepts, setEditLibDepts] = useState<string[]>([]);
  const [editLibLevels, setEditLibLevels] = useState<string[]>([]);
  const [savingLibEdit, setSavingLibEdit] = useState(false);

  // Updates Post form
  const [updTitle, setUpdTitle] = useState("");
  const [updBody, setUpdBody] = useState("");
  const [updCategory, setUpdCategory] = useState<MyUpdateRow["category"]>("general");
  const [updAudience, setUpdAudience] = useState<"everyone" | "targeted">("everyone");
  const [updSchools, setUpdSchools] = useState<string[]>([]);
  const [updDepts, setUpdDepts] = useState<string[]>([]);
  const [updLevels, setUpdLevels] = useState<string[]>([]);
  const [updImageFile, setUpdImageFile] = useState<File | null>(null);
  const [updIsUrgent, setUpdIsUrgent] = useState(false);
  const [updDurationValue, setUpdDurationValue] = useState(24);
  const [updDurationUnit, setUpdDurationUnit] = useState<PopupDurationUnit>("hours");
  const [updPosting, setUpdPosting] = useState(false);

  // Updates Edit Modal
  const [editingUpd, setEditingUpd] = useState<MyUpdateRow | null>(null);
  const [editUpdTitle, setEditUpdTitle] = useState("");
  const [editUpdBody, setEditUpdBody] = useState("");
  const [editUpdCategory, setEditUpdCategory] = useState<MyUpdateRow["category"]>("general");
  const [editUpdAudience, setEditUpdAudience] = useState<"everyone" | "targeted">("everyone");
  const [editUpdSchools, setEditUpdSchools] = useState<string[]>([]);
  const [editUpdDepts, setEditUpdDepts] = useState<string[]>([]);
  const [editUpdLevels, setEditUpdLevels] = useState<string[]>([]);
  const [editUpdIsUrgent, setEditUpdIsUrgent] = useState(false);
  const [editUpdDurationValue, setEditUpdDurationValue] = useState(24);
  const [editUpdDurationUnit, setEditUpdDurationUnit] = useState<PopupDurationUnit>("hours");
  const [savingUpdEdit, setSavingUpdEdit] = useState(false);

  // Profile edit & password change
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [epSurname, setEpSurname] = useState("");
  const [epFirstName, setEpFirstName] = useState("");
  const [epMiddleName, setEpMiddleName] = useState("");
  const [epCategory, setEpCategory] = useState("student");
  const [epRoleNote, setEpRoleNote] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [currPass, setCurrPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [confPass, setConfPass] = useState("");
  const [savingPass, setSavingPass] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Lock background page scroll when edit modal is open
  useEffect(() => {
    if (!editingLib && !editingUpd) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [editingLib, editingUpd]);

  // Restore active Hub tab & auth mode across refresh
  useEffect(() => {
    try {
      const hashTab = window.location.hash.replace(/^#/, "").trim();
      const stored = window.localStorage.getItem(HUB_TAB_STORAGE_KEY);
      if (isHubTab(hashTab)) setActiveTab(hashTab);
      else if (isHubTab(stored)) setActiveTab(stored);

      const savedAuthMode = window.sessionStorage.getItem("futian-hub-auth-mode");
      if (savedAuthMode === "login" || savedAuthMode === "signup" || savedAuthMode === "forgot") {
        setAuthMode(savedAuthMode);
      }
    } catch {
      // ignore
    } finally {
      setTabHydrated(true);
      setAuthModeHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!authModeHydrated) return;
    try {
      window.sessionStorage.setItem("futian-hub-auth-mode", authMode);
    } catch {
      // ignore
    }
  }, [authMode, authModeHydrated]);

  useEffect(() => {
    if (!tabHydrated) return;
    try {
      window.localStorage.setItem(HUB_TAB_STORAGE_KEY, activeTab);
      if (user && window.location.hash !== `#${activeTab}`) {
        window.history.replaceState(null, "", `#${activeTab}`);
      }
    } catch {
      // ignore
    }
  }, [activeTab, tabHydrated, user]);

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
    if (themeMode === "system") {
      const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      root.classList.toggle("dark", isDark);
      root.setAttribute("data-theme", isDark ? "dark" : "light");
    } else {
      root.classList.toggle("dark", themeMode === "dark");
      root.setAttribute("data-theme", themeMode);
    }
    try {
      window.localStorage.setItem("futian-theme", themeMode);
    } catch {
      // ignore
    }
  }, [themeMode]);

  const loadMyContributions = useCallback(async (uid: string) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setLoadingContent(true);
    try {
      const [libRes, updRes, knowRes] = await Promise.all([
        sb
          .from("library_items")
          .select("*")
          .eq("uploaded_by", uid)
          .order("created_at", { ascending: false }),
        sb
          .from("updates")
          .select("*")
          .eq("posted_by", uid)
          .order("created_at", { ascending: false }),
        sb
          .from("ai_knowledge")
          .select("*")
          .eq("created_by", uid)
          .order("updated_at", { ascending: false }),
      ]);
      if (!libRes.error && Array.isArray(libRes.data)) {
        setMyLibrary(libRes.data as MyLibraryRow[]);
      }
      if (!updRes.error && Array.isArray(updRes.data)) {
        setMyUpdates(updRes.data as MyUpdateRow[]);
      }
      if (!knowRes.error && Array.isArray(knowRes.data)) {
        setMyKnowledge(knowRes.data as KnowledgeRow[]);
      }
    } finally {
      setLoadingContent(false);
    }
  }, []);

  const refreshProfile = useCallback(
    async (silent = false) => {
      if (!silent) setChecking(true);
      try {
        const u = await fetchCurrentSupabaseUser();
        // Keep Admin Console session isolated so Admin never auto-logs into Contributor Hub
        if (!u || u.role === "admin") {
          setUser(null);
          return;
        }
        setUser(u);
        if (u.role === "contributor" && u.contributorStatus === "approved") {
          await loadMyContributions(u.id);
        }
      } finally {
        if (!silent) setChecking(false);
      }
    },
    [loadMyContributions]
  );

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  // Live sync: if Admin disables or re-enables this contributor account, update immediately
  useEffect(() => {
    if (!user?.id) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const channel = sb
      .channel(`hub-profile-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "profiles",
          filter: `id=eq.${user.id}`,
        },
        () => {
          void refreshProfile(true);
        }
      )
      .subscribe();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshProfile(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      void sb.removeChannel(channel);
    };
  }, [user?.id, refreshProfile]);

  const isApprovedContributor = Boolean(
    user &&
      !user.suspended &&
      user.role === "contributor" &&
      user.contributorStatus === "approved"
  );

  // Contributor Sign Up (rate-limited via /api/hub/signup)
  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthInfo(null);

    if (!suSurname.trim() || !suFirstName.trim() || !suMiddleName.trim()) {
      setAuthError("Surname, First Name, and Middle Name are all required.");
      return;
    }
    const emailErr = validateEmail(suEmail);
    if (emailErr) {
      setAuthError(emailErr);
      return;
    }
    const passErr = validatePassword(suPassword);
    if (passErr) {
      setAuthError(passErr);
      return;
    }
    if (suPassword !== suConfirmPassword) {
      setAuthError("Passwords do not match.");
      return;
    }

    setAuthBusy(true);
    try {
      const res = await fetch("/api/hub/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          surname: suSurname.trim(),
          firstName: suFirstName.trim(),
          middleName: suMiddleName.trim(),
          email: suEmail.trim().toLowerCase(),
          category: suCategory,
          roleNote: suRoleNote.trim(),
          password: suPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Could not submit contributor application.");
        return;
      }

      // Sign them in immediately so they see the Pending Approval status screen
      const loginRes = await signInWithSupabase(
        suEmail.trim().toLowerCase(),
        suPassword
      );
      if (loginRes.user) {
        setUser(loginRes.user);
      } else {
        setAuthMode("login");
        setLoginEmail(suEmail.trim().toLowerCase());
        setAuthInfo(data.message || "Application submitted! Log in to check approval status.");
      }
      setSuPassword("");
      setSuConfirmPassword("");
    } catch {
      setAuthError("Network error. Please try again.");
    } finally {
      setAuthBusy(false);
    }
  };

  // Contributor Login
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthInfo(null);
    const emailErr = validateEmail(loginEmail);
    if (emailErr) {
      setAuthError(emailErr);
      return;
    }
    if (!loginPassword) {
      setAuthError("Enter your password.");
      return;
    }
    setAuthBusy(true);
    try {
      const res = await signInWithSupabase(loginEmail.trim().toLowerCase(), loginPassword);
      if (res.error || !res.user) {
        setAuthError(res.error || "Invalid email or password.");
        return;
      }
      if (res.user.role === "admin") {
        setAuthError("Please use a Contributor account to sign in here.");
        return;
      }
      setUser(res.user);
      setLoginPassword("");
      if (res.user.role === "contributor" && res.user.contributorStatus === "approved") {
        void loadMyContributions(res.user.id);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  // Forgot Password (Brevo 6-digit OTP)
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
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Could not send code.");
        return;
      }
      setForgotStep("code");
      setAuthInfo(`A 6-digit code was sent to ${forgotEmail.trim().toLowerCase()}.`);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    const clean = otpCode.replace(/\D/g, "");
    if (clean.length !== 6) {
      setAuthError("Enter the 6-digit verification code.");
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotEmail.trim().toLowerCase(), code: clean }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Invalid or expired code.");
        return;
      }
      setForgotStep("reset");
      setAuthInfo(null);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotReset = async (e: React.FormEvent) => {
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
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Could not reset password.");
        return;
      }
      setAuthMode("login");
      setForgotStep("email");
      setLoginEmail(forgotEmail.trim().toLowerCase());
      setNewResetPass("");
      setConfirmResetPass("");
      setOtpCode("");
      setAuthInfo("Password reset successfully. Sign in below.");
    } finally {
      setAuthBusy(false);
    }
  };

  // Request Contributor Access (for an existing student account logging into /hub)
  const handleRequestContributorAccess = async () => {
    if (requestingAccess || !user) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setRequestingAccess(true);
    try {
      const { error } = await sb.rpc("futian_request_contributor_access");
      if (error) {
        showToast(error.message || "Could not submit application.");
        return;
      }
      await refreshProfile();
      showToast("Contributor request sent to Admin for approval.");
    } finally {
      setRequestingAccess(false);
    }
  };

  // Options
  const schoolOptions = useMemo(
    () => FUTIA_SCHOOLS.map((s) => ({ value: s.code, label: s.name, badge: s.code })),
    []
  );
  const levelOptions = useMemo(
    () => STUDENT_LEVELS.map((l) => ({ value: String(l), label: `${l} Level` })),
    []
  );
  const makeDeptOptions = (schools: string[]) => {
    const src =
      schools.length > 0
        ? FUTIA_SCHOOLS.filter((s) => schools.includes(s.code))
        : FUTIA_SCHOOLS;
    return src.flatMap((s) =>
      s.departments.map((d) => ({
        value: d.code,
        label: d.name,
        badge: d.code,
        group: s.code,
      }))
    );
  };
  const libDeptOptions = useMemo(() => makeDeptOptions(libSchools), [libSchools]);
  const updDeptOptions = useMemo(() => makeDeptOptions(updSchools), [updSchools]);
  const editLibDeptOptions = useMemo(() => makeDeptOptions(editLibSchools), [editLibSchools]);
  const editUpdDeptOptions = useMemo(() => makeDeptOptions(editUpdSchools), [editUpdSchools]);

  // Filtered own lists
  const filteredMyLibrary = useMemo(() => {
    const q = libSearch.trim().toLowerCase();
    if (!q) return myLibrary;
    return myLibrary.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.description || "").toLowerCase().includes(q) ||
        i.material_type.toLowerCase().includes(q)
    );
  }, [myLibrary, libSearch]);

  const filteredMyUpdates = useMemo(() => {
    const q = updSearch.trim().toLowerCase();
    if (!q) return myUpdates;
    return myUpdates.filter(
      (u) =>
        u.title.toLowerCase().includes(q) ||
        (u.body || "").toLowerCase().includes(q) ||
        u.category.toLowerCase().includes(q)
    );
  }, [myUpdates, updSearch]);

  // Library Upload
  const handleUploadLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (libUploading || !user) return;
    if (!libTitle.trim()) {
      showToast("Enter a material title.");
      return;
    }
    if (libType !== "text" && libFiles.length === 0) {
      showToast("Please select one or more files to upload.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;

    setLibUploading(true);
    try {
      const uploadedAttachments: HubAttachment[] = [];
      if (libType !== "text" && libFiles.length > 0) {
        for (let i = 0; i < libFiles.length; i++) {
          const f = libFiles[i];
          setLibUploadProgress(`Uploading ${i + 1} of ${libFiles.length}…`);
          const res = await uploadFileToR2(f, "library");
          uploadedAttachments.push({
            url: res.publicUrl,
            name: res.fileName,
            type: detectAttachmentType(f),
            size: res.fileSize,
          });
        }
      }

      const effectiveMaterialType: LibMaterialType =
        libType === "mixed"
          ? ((uploadedAttachments[0]?.type as LibMaterialType) || "document")
          : libType;

      const finalDescription =
        libDesc.trim() ||
        generateLibraryDescription({
          title: libTitle.trim(),
          materialType: effectiveMaterialType,
          audience: libAudience,
          schoolCodes: libSchools,
          departmentCodes: libDepts,
          levels: libLevels,
          files: libFiles.map((f) => ({ name: f.name, type: f.type })),
        });

      const primarySchool = FUTIA_SCHOOLS.find((s) => s.code === libSchools[0]);
      const primaryDept = FUTIA_SCHOOLS.flatMap((s) => s.departments).find(
        (d) => d.code === libDepts[0]
      );
      const parsedLevels = libLevels
        .map((l) => Number(l))
        .filter((n) => Number.isFinite(n));

      const { data, error } = await sb
        .from("library_items")
        .insert({
          title: libTitle.trim(),
          description: finalDescription,
          material_type: effectiveMaterialType,
          audience: libAudience,
          school_code: libAudience === "targeted" && libSchools[0] ? libSchools[0] : null,
          school_name: libAudience === "targeted" && primarySchool ? primarySchool.name : null,
          department_code: libAudience === "targeted" && libDepts[0] ? libDepts[0] : null,
          department_name: libAudience === "targeted" && primaryDept ? primaryDept.name : null,
          level: libAudience === "targeted" && parsedLevels[0] ? parsedLevels[0] : null,
          school_codes: libAudience === "targeted" && libSchools.length > 0 ? libSchools : null,
          department_codes: libAudience === "targeted" && libDepts.length > 0 ? libDepts : null,
          levels: libAudience === "targeted" && parsedLevels.length > 0 ? parsedLevels : null,
          file_url: uploadedAttachments[0]?.url ?? null,
          file_name: uploadedAttachments[0]?.name ?? null,
          file_size: uploadedAttachments[0]?.size
            ? `${Math.max(1, Math.round(uploadedAttachments[0].size / 1024))} KB`
            : null,
          attachments: uploadedAttachments,
          text_content: libType === "text" ? libTextContent.trim() || null : null,
          uploaded_by: user.id,
          uploader_name: getUserFullName(user),
          uploader_role: user.role === "admin" ? "Admin" : "Contributor",
          status: "published",
        })
        .select("*")
        .single();

      if (error || !data) {
        showToast(error?.message || "Failed to publish material.");
        return;
      }

      setMyLibrary((prev) => [data as MyLibraryRow, ...prev]);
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
          : "Published to Library!"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setLibUploading(false);
      setLibUploadProgress(null);
    }
  };

  const openEditLibrary = (item: MyLibraryRow) => {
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
    if (!editLibTitle.trim()) {
      showToast("Title cannot be empty.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingLibEdit(true);
    try {
      const parsedLevels = editLibLevels.map((l) => Number(l)).filter((n) => Number.isFinite(n));
      const { data, error } = await sb
        .from("library_items")
        .update({
          title: editLibTitle.trim(),
          description: editLibDesc.trim(),
          audience: editLibAudience,
          school_code: editLibAudience === "targeted" && editLibSchools[0] ? editLibSchools[0] : null,
          department_code: editLibAudience === "targeted" && editLibDepts[0] ? editLibDepts[0] : null,
          level: editLibAudience === "targeted" && parsedLevels[0] ? parsedLevels[0] : null,
          school_codes: editLibAudience === "targeted" && editLibSchools.length > 0 ? editLibSchools : null,
          department_codes: editLibAudience === "targeted" && editLibDepts.length > 0 ? editLibDepts : null,
          levels: editLibAudience === "targeted" && parsedLevels.length > 0 ? parsedLevels : null,
        })
        .eq("id", editingLib.id)
        .select("*")
        .single();
      if (error || !data) {
        showToast(error?.message || "Could not save changes.");
        return;
      }
      setMyLibrary((prev) =>
        prev.map((i) => (i.id === editingLib.id ? (data as MyLibraryRow) : i))
      );
      setEditingLib(null);
      showToast("Library material updated.");
    } finally {
      setSavingLibEdit(false);
    }
  };

  const handleDeleteMyLibrary = async (item: MyLibraryRow) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("library_items").delete().eq("id", item.id);
    if (error) {
      showToast(error.message);
      return;
    }
    const urls = new Set<string>();
    if (item.file_url) urls.add(item.file_url);
    if (Array.isArray(item.attachments)) {
      for (const a of item.attachments) if (a?.url) urls.add(a.url);
    }
    if (urls.size > 0) void deleteR2FilesFromClient(Array.from(urls));
    setMyLibrary((prev) => prev.filter((i) => i.id !== item.id));
    setConfirmDeleteLibId(null);
    showToast("Material & files removed.");
  };

  // Post Update (with Urgent Pop-Up Alert support!)
  const handlePostUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (updPosting || !user) return;
    if (!updTitle.trim()) {
      showToast("Enter an update title.");
      return;
    }
    if (!updBody.trim() && !updImageFile) {
      showToast("Add text or an image memo.");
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
      const parsedLevels = updLevels.map((l) => Number(l)).filter((n) => Number.isFinite(n));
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
          level: updAudience === "targeted" && parsedLevels[0] ? parsedLevels[0] : null,
          school_codes: updAudience === "targeted" && updSchools.length > 0 ? updSchools : null,
          department_codes: updAudience === "targeted" && updDepts.length > 0 ? updDepts : null,
          levels: updAudience === "targeted" && parsedLevels.length > 0 ? parsedLevels : null,
          posted_by: user.id,
          poster_name: getUserFullName(user),
          poster_role: user.role === "admin" ? "Admin" : "Contributor",
          status: "published",
          is_urgent: updIsUrgent,
          popup_expires_at: updIsUrgent
            ? computePopupExpiryIso(updDurationValue, updDurationUnit)
            : null,
        })
        .select("*")
        .single();

      if (error || !data) {
        showToast(error?.message || "Failed to publish update.");
        return;
      }

      setMyUpdates((prev) => [data as MyUpdateRow, ...prev]);
      setUpdTitle("");
      setUpdBody("");
      setUpdImageFile(null);
      setUpdSchools([]);
      setUpdDepts([]);
      setUpdLevels([]);
      setUpdIsUrgent(false);
      showToast(updIsUrgent ? "Urgent Update published live!" : "Update published live!");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to publish update.");
    } finally {
      setUpdPosting(false);
    }
  };

  const openEditUpdate = (u: MyUpdateRow) => {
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
    if (!editUpdTitle.trim()) {
      showToast("Title cannot be empty.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingUpdEdit(true);
    try {
      const parsedLevels = editUpdLevels.map((l) => Number(l)).filter((n) => Number.isFinite(n));
      const { data, error } = await sb
        .from("updates")
        .update({
          title: editUpdTitle.trim(),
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
        })
        .eq("id", editingUpd.id)
        .select("*")
        .single();
      if (error || !data) {
        showToast(error?.message || "Could not update post.");
        return;
      }
      setMyUpdates((prev) =>
        prev.map((item) => (item.id === editingUpd.id ? (data as MyUpdateRow) : item))
      );
      setEditingUpd(null);
      showToast("Update saved.");
    } finally {
      setSavingUpdEdit(false);
    }
  };

  const handleDeleteMyUpdate = async (u: MyUpdateRow) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("updates").delete().eq("id", u.id);
    if (error) {
      showToast(error.message);
      return;
    }
    if (u.image_url) void deleteR2FilesFromClient([u.image_url]);
    setMyUpdates((prev) => prev.filter((item) => item.id !== u.id));
    setConfirmDeleteUpdId(null);
    showToast("Update & media removed.");
  };

  const openEditProfile = () => {
    if (!user) return;
    setEpSurname(user.surname || "");
    setEpFirstName(user.firstName || (user.otherNames || "").split(/\s+/)[0] || "");
    setEpMiddleName(
      user.middleName || (user.otherNames || "").split(/\s+/).slice(1).join(" ") || ""
    );
    setEpCategory(user.contributorCategory || "student");
    setEpRoleNote(user.contributorNote || "");
    setEditProfileOpen(true);
  };

  const handleSaveContributorProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingProfile) return;
    const cleanS = epSurname.trim();
    const cleanF = epFirstName.trim();
    const cleanM = epMiddleName.trim();
    if (!cleanS || !cleanF || !cleanM) {
      showToast("Surname, First Name, and Middle Name are required.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingProfile(true);
    try {
      const catLabel =
        epCategory === "staff"
          ? "Staff / Official"
          : epCategory === "student"
            ? "Student"
            : "Others";
      const { error } = await sb
        .from("profiles")
        .update({
          surname: cleanS,
          first_name: cleanF,
          middle_name: cleanM,
          other_names: `${cleanF} ${cleanM}`,
          contributor_category: epCategory,
          contributor_note: epRoleNote.trim() || null,
          school_name: catLabel,
          department_name: epRoleNote.trim() || catLabel,
        })
        .eq("id", user.id);

      if (error) {
        showToast(error.message || "Could not update profile.");
        return;
      }
      await refreshProfile();
      setEditProfileOpen(false);
      showToast("Contributor profile updated.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingPass) return;
    const passErr = validatePassword(newPass);
    if (passErr) {
      showToast(passErr);
      return;
    }
    if (newPass !== confPass) {
      showToast("New passwords do not match.");
      return;
    }
    setSavingPass(true);
    try {
      const res = await changePasswordInSupabase(user.email, currPass, newPass);
      if (!res.ok) {
        showToast(res.error || "Could not update password.");
        return;
      }
      setCurrPass("");
      setNewPass("");
      setConfPass("");
      showToast("Password updated successfully.");
    } finally {
      setSavingPass(false);
    }
  };

  const inputClass =
    "w-full rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2.5 text-[14px] text-foreground placeholder:text-foreground/40 outline-none focus:border-foreground/35";

  if (checking) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-foreground">
        <div className="liquid-glass rounded-full px-6 py-3 text-[13.5px] font-medium text-foreground/70">
          Loading Contributor Hub…
        </div>
      </main>
    );
  }

  // 1. NOT LOGGED IN — Standalone Log In / Sign Up / Forgotten Password
  if (!user) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-8 text-foreground">
        <div className="liquid-glass-strong w-full max-w-[440px] rounded-[30px] p-6 sm:p-7">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-extrabold tracking-[0.18em] text-foreground/65">
              FUTIAN HUB
            </span>
            <Link
              href="/"
              className="liquid-glass-chip rounded-full px-3 py-1 text-[11.5px] font-medium text-foreground/75 hover:text-foreground"
            >
              FUTIAN App
            </Link>
          </div>

          {authMode !== "forgot" && (
            <div className="mt-4 grid grid-cols-2 gap-1 rounded-full border border-border-subtle bg-foreground/[0.04] p-1">
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login");
                  setAuthError(null);
                  setAuthInfo(null);
                }}
                className={`cursor-pointer rounded-full py-2 text-[13px] font-semibold transition-all ${
                  authMode === "login"
                    ? "bg-foreground text-background shadow-sm"
                    : "text-foreground/70 hover:text-foreground"
                }`}
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("signup");
                  setAuthError(null);
                  setAuthInfo(null);
                }}
                className={`cursor-pointer rounded-full py-2 text-[13px] font-semibold transition-all ${
                  authMode === "signup"
                    ? "bg-foreground text-background shadow-sm"
                    : "text-foreground/70 hover:text-foreground"
                }`}
              >
                Sign Up
              </button>
            </div>
          )}

          <h1 className="mt-4 text-[21px] font-bold tracking-tight">
            {authMode === "login"
              ? "Contributor Sign In"
              : authMode === "signup"
                ? "Apply as Contributor"
                : "Reset Password"}
          </h1>
          <p className="mt-1 text-[13px] text-foreground/55">
            {authMode === "login"
              ? "Sign in with your Contributor Hub credentials."
              : authMode === "signup"
                ? "Create your contributor account. Admin approval is required before publishing."
                : "Enter your email to receive a 6-digit verification code."}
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

          {authMode === "login" && (
            <form onSubmit={handleLogin} className="mt-5 flex flex-col gap-3.5">
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">Email</label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="name@example.com"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">Password</label>
                <PasswordInput
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter password"
                  className={inputClass}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("forgot");
                  setForgotStep("email");
                  setForgotEmail(loginEmail);
                  setAuthError(null);
                  setAuthInfo(null);
                }}
                className="self-end cursor-pointer text-[12.5px] font-medium text-foreground/65 underline underline-offset-2 hover:text-foreground"
              >
                Forgotten password?
              </button>
              <button
                type="submit"
                disabled={authBusy}
                className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background transition-transform active:scale-[0.98] disabled:opacity-50"
              >
                {authBusy ? "Signing in…" : "Sign In"}
              </button>
            </form>
          )}

          {authMode === "signup" && (
            <form onSubmit={handleSignup} className="mt-5 flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">Surname</label>
                <input
                  type="text"
                  required
                  value={suSurname}
                  onChange={(e) => setSuSurname(e.target.value)}
                  placeholder="e.g. Okonkwo"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">First Name</label>
                <input
                  type="text"
                  required
                  value={suFirstName}
                  onChange={(e) => setSuFirstName(e.target.value)}
                  placeholder="e.g. Daniel"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">Middle Name</label>
                <input
                  type="text"
                  required
                  value={suMiddleName}
                  onChange={(e) => setSuMiddleName(e.target.value)}
                  placeholder="e.g. Chidi"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">Email</label>
                <input
                  type="email"
                  required
                  value={suEmail}
                  onChange={(e) => setSuEmail(e.target.value)}
                  placeholder="name@example.com"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">Category</label>
                <LiquidGlassSelect
                  label="Contributor Category"
                  placeholder="Select category"
                  value={suCategory}
                  onChange={setSuCategory}
                  options={[
                    { value: "student", label: "Student" },
                    { value: "staff", label: "Staff / Official" },
                    { value: "others", label: "Others" },
                  ]}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">
                  Department / Role Note (optional)
                </label>
                <input
                  type="text"
                  value={suRoleNote}
                  onChange={(e) => setSuRoleNote(e.target.value)}
                  placeholder="e.g. 200L CPE Course Rep, SUG PRO, Lecturer"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">Password</label>
                <PasswordInput
                  required
                  value={suPassword}
                  onChange={(e) => setSuPassword(e.target.value)}
                  placeholder="Min. 6 characters"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">
                  Confirm Password
                </label>
                <PasswordInput
                  required
                  value={suConfirmPassword}
                  onChange={(e) => setSuConfirmPassword(e.target.value)}
                  placeholder="Retype password"
                  className={inputClass}
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background transition-transform active:scale-[0.98] disabled:opacity-50"
              >
                {authBusy ? "Submitting…" : "Submit Contributor Application"}
              </button>
            </form>
          )}

          {authMode === "forgot" && (
            <>
              {forgotStep === "email" && (
                <form onSubmit={handleForgotSendCode} className="mt-5 flex flex-col gap-3.5">
                  <input
                    type="email"
                    required
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="Enter your email"
                    className={inputClass}
                  />
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background disabled:opacity-50"
                  >
                    {authBusy ? "Sending code…" : "Send 6-Digit Code"}
                  </button>
                </form>
              )}
              {forgotStep === "code" && (
                <form onSubmit={handleForgotVerify} className="mt-5 flex flex-col gap-3.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="000000"
                    className={`${inputClass} text-center font-mono text-[20px] tracking-[0.35em]`}
                  />
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background disabled:opacity-50"
                  >
                    {authBusy ? "Verifying…" : "Verify Code"}
                  </button>
                </form>
              )}
              {forgotStep === "reset" && (
                <form onSubmit={handleForgotReset} className="mt-5 flex flex-col gap-3.5">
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
                    className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background disabled:opacity-50"
                  >
                    {authBusy ? "Updating…" : "Save New Password"}
                  </button>
                </form>
              )}
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login");
                  setAuthError(null);
                  setAuthInfo(null);
                }}
                className="mt-4 w-full cursor-pointer text-center text-[13px] font-medium text-foreground/65 hover:text-foreground"
              >
                ← Back to Sign In
              </button>
            </>
          )}
        </div>
      </main>
    );
  }

  // 2. LOGGED IN BUT NOT YET APPROVED
  if (!isApprovedContributor) {
    const status = user.contributorStatus;
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-8 text-foreground">
        <div className="liquid-glass-strong w-full max-w-[460px] rounded-[30px] p-6 text-center sm:p-7">
          <span className="text-[12px] font-extrabold tracking-[0.18em] text-foreground/60">
            FUTIAN CONTRIBUTOR HUB
          </span>
          <h1 className="mt-3 text-[21px] font-bold">
            {status === "pending"
              ? "Pending Admin Approval"
              : status === "rejected"
                ? "Application Not Approved"
                : status === "suspended"
                  ? "Contributor Account Disabled"
                  : "Request Contributor Access"}
          </h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-foreground/65">
            {status === "pending"
              ? `Hi ${getUserFullName(user)}, your Contributor Hub application is waiting for Admin review. Once approved, you can upload Library materials, post Campus Updates, and contribute AI Knowledge.`
              : status === "rejected"
                ? "Your contributor request was declined by the Admin. Contact hellofutian@gmail.com if you believe this was a mistake."
                : status === "suspended"
                  ? "Your FUTIAN Contributor account has been disabled by the Admin. You cannot upload materials, post updates, or edit AI Knowledge until it is re-enabled. Contact hellofutian@gmail.com for assistance."
                  : `Signed in as ${getUserFullName(user)} (${user.email}). Submit a contributor request for Admin approval.`}
          </p>

          <div className="mt-5 flex flex-col gap-2.5">
            {!status && (
              <button
                type="button"
                disabled={requestingAccess}
                onClick={() => void handleRequestContributorAccess()}
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {requestingAccess ? "Submitting…" : "Request Contributor Access"}
              </button>
            )}
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="liquid-glass-chip w-full cursor-pointer rounded-full py-2.5 text-[13.5px] font-medium"
            >
              Refresh Status
            </button>
            <button
              type="button"
              onClick={async () => {
                await signOutFromSupabase();
                setUser(null);
              }}
              className="w-full cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 py-2.5 text-[13.5px] font-medium text-red-500"
            >
              Log out
            </button>
          </div>
        </div>
      </main>
    );
  }

  // 3. APPROVED CONTRIBUTOR WORKSPACE (4 Tabs: Library, Updates, AI Knowledge, Profile)
  const categoryLabel =
    user.contributorCategory === "staff"
      ? "Staff / Official"
      : user.contributorCategory === "student"
        ? "Student"
        : user.contributorCategory === "others"
          ? "Others"
          : user.role === "admin"
            ? "Admin"
            : "Contributor";

  return (
    <main className="min-h-dvh bg-background text-foreground">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-background/80 px-4 py-3.5 backdrop-blur-xl sm:px-6">
        <div className="mx-auto flex max-w-[1120px] items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate whitespace-nowrap text-[13px] font-extrabold tracking-[0.12em] text-foreground sm:text-[14px] sm:tracking-[0.16em]">
              FUTIAN HUB
            </span>
            <span className="hidden rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 md:inline-block">
              Approved Contributor
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => void loadMyContributions(user.id)}
              disabled={loadingContent}
              className="liquid-glass-chip shrink-0 whitespace-nowrap cursor-pointer rounded-full px-3 py-1.5 text-[12px] font-medium text-foreground/80 hover:text-foreground active:scale-95 disabled:opacity-50 sm:px-3.5 sm:text-[12.5px]"
            >
              {loadingContent ? "Syncing…" : "Refresh"}
            </button>
            <button
              type="button"
              onClick={async () => {
                await signOutFromSupabase();
                setUser(null);
              }}
              className="shrink-0 whitespace-nowrap cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[12px] font-medium text-red-500 hover:bg-red-500/15 active:scale-95 sm:px-3.5 sm:text-[12.5px]"
            >
              Log out
            </button>
          </div>
        </div>

        {/* 4 Navigation Pills */}
        <nav className="no-scrollbar mx-auto mt-3 flex max-w-[1120px] items-center gap-1.5 overflow-x-auto pb-0.5">
          {HUB_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`shrink-0 cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium transition-all active:scale-95 ${
                activeTab === t.id
                  ? "bg-foreground text-background shadow-sm"
                  : "liquid-glass-chip text-foreground/75 hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Portaled Toast */}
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

      <div className="mx-auto max-w-[1120px] px-4 py-6 sm:px-6">
        {/* 1. LIBRARY TAB */}
        {activeTab === "library" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <form
              onSubmit={handleUploadLibrary}
              className="liquid-glass-strong flex flex-col gap-3.5 rounded-[26px] p-5"
            >
              <div>
                <h2 className="text-[17px] font-bold">Upload to Library</h2>
                <p className="text-[12.5px] text-foreground/55">
                  Uploads publish live to Cloudflare R2 immediately.
                </p>
              </div>
              <input
                type="text"
                required
                value={libTitle}
                onChange={(e) => setLibTitle(e.target.value)}
                placeholder="Material title"
                className={inputClass}
              />
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-foreground/65">
                    Description (leave blank to auto-generate)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const effType: LibMaterialType =
                        libType === "mixed"
                          ? ((libFiles[0] ? detectAttachmentType(libFiles[0]) : "document") as LibMaterialType)
                          : libType;
                      setLibDesc(
                        generateLibraryDescription({
                          title: libTitle.trim(),
                          materialType: effType,
                          audience: libAudience,
                          schoolCodes: libSchools,
                          departmentCodes: libDepts,
                          levels: libLevels,
                          files: libFiles.map((f) => ({ name: f.name, type: f.type })),
                        })
                      );
                    }}
                    className="liquid-glass-chip shrink-0 whitespace-nowrap cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-medium text-foreground/80 hover:text-foreground active:scale-95"
                  >
                    Auto-generate
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={libDesc}
                  onChange={(e) => setLibDesc(e.target.value)}
                  placeholder="Short description — or leave blank to auto-generate"
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <LiquidGlassSelect
                  label="Material Type"
                  placeholder="Type"
                  value={libType}
                  onChange={(v) => {
                    setLibType(v as "mixed" | LibMaterialType);
                    setLibFiles([]);
                  }}
                  options={[
                    { value: "mixed", label: "All Files (Mixed)" },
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
                    onChange={(next) => {
                      setLibSchools(next);
                      if (next.length > 0) {
                        const allowed = new Set(
                          FUTIA_SCHOOLS.filter((s) => next.includes(s.code)).flatMap((s) =>
                            s.departments.map((d) => d.code)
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
                  rows={5}
                  value={libTextContent}
                  onChange={(e) => setLibTextContent(e.target.value)}
                  placeholder="Write or paste full text note here…"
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
                        ? "Documents only (PDF, DOC, DOCX, PPT, XLS, TXT)"
                        : libType === "image"
                          ? "Images only (auto-compressed ≤ 1 MB)"
                          : libType === "video"
                            ? "Videos only"
                            : libType === "audio"
                              ? "Audio only"
                              : "Select multiple files of any type at once"}
                    </span>
                    <input
                      type="file"
                      multiple
                      accept={
                        libType === "document"
                          ? ".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.csv,.rtf,.odt"
                          : libType === "image"
                            ? "image/*"
                            : libType === "video"
                              ? "video/*"
                              : libType === "audio"
                                ? "audio/*"
                                : "*/*"
                      }
                      onChange={(e) => {
                        const chosen = Array.from(e.target.files ?? []);
                        if (chosen.length > 0) setLibFiles((prev) => [...prev, ...chosen]);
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
                              ({Math.max(1, Math.round(f.size / 1024))} KB)
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setLibFiles((prev) => prev.filter((_, i) => i !== idx))}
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
                My Library Uploads ({filteredMyLibrary.length})
              </h2>
              {myLibrary.length > 0 && (
                <input
                  type="text"
                  value={libSearch}
                  onChange={(e) => setLibSearch(e.target.value)}
                  placeholder="Search my uploads…"
                  className={inputClass}
                />
              )}
              {filteredMyLibrary.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  {myLibrary.length === 0
                    ? "You haven't uploaded any Library materials yet."
                    : "No uploads match your search."}
                </div>
              ) : (
                filteredMyLibrary.map((item) => (
                  <div
                    key={item.id}
                    className="liquid-glass flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <button
                      type="button"
                      onClick={() => openEditLibrary(item)}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <p className="truncate text-[14.5px] font-semibold text-foreground">
                        {item.title}
                      </p>
                      <p className="truncate text-[12px] text-foreground/55">
                        {item.material_type} ·{" "}
                        {new Date(item.created_at).toLocaleDateString()}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditLibrary(item)}
                        className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium text-foreground/85 active:scale-95"
                      >
                        Edit
                      </button>
                      {confirmDeleteLibId === item.id ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMyLibrary(item)}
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

        {/* 2. UPDATES TAB */}
        {activeTab === "updates" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <form
              onSubmit={handlePostUpdate}
              className="liquid-glass-strong flex flex-col gap-3.5 rounded-[26px] p-5"
            >
              <div>
                <h2 className="text-[17px] font-bold">Post Campus Update</h2>
                <p className="text-[12.5px] text-foreground/55">
                  Announcements go live immediately for targeted students.
                </p>
              </div>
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
                  onChange={(v) => setUpdCategory(v as MyUpdateRow["category"])}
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
                    onChange={(next) => {
                      setUpdSchools(next);
                      if (next.length > 0) {
                        const allowed = new Set(
                          FUTIA_SCHOOLS.filter((s) => next.includes(s.code)).flatMap((s) =>
                            s.departments.map((d) => d.code)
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
                      {updImageFile.name}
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

              {/* Urgent Post-Welcome Pop-Up Alert Toggle + Duration */}
              <div className="flex flex-col gap-2.5 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-3.5">
                <label className="flex cursor-pointer items-center justify-between gap-2 text-[13px] font-medium text-foreground">
                  <div>
                    <span className="block font-semibold">Show as Urgent Pop-Up Alert</span>
                    <span className="block text-[11.5px] font-normal text-foreground/55">
                      Pops up right after welcome screen until duration expires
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
                      <label className="text-[11.5px] font-medium text-foreground/65">Unit</label>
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
                My Published Updates ({filteredMyUpdates.length})
              </h2>
              {myUpdates.length > 0 && (
                <input
                  type="text"
                  value={updSearch}
                  onChange={(e) => setUpdSearch(e.target.value)}
                  placeholder="Search my updates…"
                  className={inputClass}
                />
              )}
              {filteredMyUpdates.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  {myUpdates.length === 0
                    ? "You haven't posted any updates yet."
                    : "No updates match your search."}
                </div>
              ) : (
                filteredMyUpdates.map((u) => (
                  <div
                    key={u.id}
                    className="liquid-glass flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <button
                      type="button"
                      onClick={() => openEditUpdate(u)}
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
                        {u.category} · {new Date(u.created_at).toLocaleDateString()}
                      </p>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditUpdate(u)}
                        className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium text-foreground/85 active:scale-95"
                      >
                        Edit
                      </button>
                      {confirmDeleteUpdId === u.id ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMyUpdate(u)}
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

        {/* 3. AI KNOWLEDGE TAB (Unified Composer, strictly own entries, 15/day cap) */}
        {activeTab === "knowledge" && (
          <div className="flex flex-col gap-3">
            <div className="liquid-glass flex flex-wrap items-center justify-between gap-2 rounded-[20px] px-4 py-2.5 text-[12.5px] text-foreground/70">
              <span>
                Entries you save here train FUTIAN AI immediately. Only your own entries are shown below.
              </span>
              <span className="rounded-full bg-foreground/8 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-foreground/80">
                15 AI generations / day
              </span>
            </div>
            <AdminKnowledgePanel
              adminUserId={user.id}
              items={myKnowledge}
              onItemsChange={setMyKnowledge}
              onToast={showToast}
            />
          </div>
        )}

        {/* 4. PROFILE TAB */}
        {activeTab === "profile" && (
          <div className="mx-auto flex max-w-[640px] flex-col gap-5">
            <div className="liquid-glass-strong flex flex-col gap-4 rounded-[26px] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[19px] font-bold">{getUserFullName(user)}</h2>
                  <p className="text-[13px] text-foreground/60">{user.email}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="liquid-glass-chip rounded-full px-3 py-1 text-[12px] font-semibold">
                    {categoryLabel}
                  </span>
                  <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-[12px] font-semibold text-emerald-600 dark:text-emerald-400">
                    Approved
                  </span>
                </div>
              </div>

              {user.contributorNote && (
                <p className="rounded-[14px] border border-border-subtle bg-foreground/[0.03] px-3.5 py-2 text-[13px] text-foreground/80">
                  Role / Note: <strong>{user.contributorNote}</strong>
                </p>
              )}

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={openEditProfile}
                  className="liquid-glass-chip cursor-pointer rounded-full px-4 py-1.5 text-[12.5px] font-semibold text-foreground/85 hover:text-foreground active:scale-95"
                >
                  Edit Profile
                </button>
              </div>

              {editProfileOpen && (
                <form
                  onSubmit={handleSaveContributorProfile}
                  className="flex flex-col gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[14.5px] font-bold">Edit Profile Details</h3>
                    <button
                      type="button"
                      onClick={() => setEditProfileOpen(false)}
                      className="cursor-pointer text-[12px] font-medium text-foreground/60 hover:text-foreground"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    <input
                      type="text"
                      required
                      value={epSurname}
                      onChange={(e) => setEpSurname(e.target.value)}
                      placeholder="Surname"
                      className={inputClass}
                    />
                    <input
                      type="text"
                      required
                      value={epFirstName}
                      onChange={(e) => setEpFirstName(e.target.value)}
                      placeholder="First Name"
                      className={inputClass}
                    />
                    <input
                      type="text"
                      required
                      value={epMiddleName}
                      onChange={(e) => setEpMiddleName(e.target.value)}
                      placeholder="Middle Name"
                      className={inputClass}
                    />
                  </div>
                  <LiquidGlassSelect
                    label="Contributor Category"
                    placeholder="Select category"
                    value={epCategory}
                    onChange={setEpCategory}
                    options={[
                      { value: "student", label: "Student" },
                      { value: "staff", label: "Staff / Official" },
                      { value: "others", label: "Others" },
                    ]}
                  />
                  <input
                    type="text"
                    value={epRoleNote}
                    onChange={(e) => setEpRoleNote(e.target.value)}
                    placeholder="Department / Role Note (e.g. 200L CPE Course Rep)"
                    className={inputClass}
                  />
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="self-start cursor-pointer rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background active:scale-95 disabled:opacity-50"
                  >
                    {savingProfile ? "Saving…" : "Save Profile"}
                  </button>
                </form>
              )}

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="rounded-[16px] border border-border-subtle bg-foreground/[0.03] p-3">
                  <p className="text-[20px] font-bold">{myLibrary.length}</p>
                  <p className="text-[11.5px] text-foreground/55">Library</p>
                </div>
                <div className="rounded-[16px] border border-border-subtle bg-foreground/[0.03] p-3">
                  <p className="text-[20px] font-bold">{myUpdates.length}</p>
                  <p className="text-[11.5px] text-foreground/55">Updates</p>
                </div>
                <div className="rounded-[16px] border border-border-subtle bg-foreground/[0.03] p-3">
                  <p className="text-[20px] font-bold">{myKnowledge.length}</p>
                  <p className="text-[11.5px] text-foreground/55">AI Knowledge</p>
                </div>
              </div>
            </div>

            <form
              onSubmit={handleChangePassword}
              className="liquid-glass-strong flex flex-col gap-3 rounded-[26px] p-5"
            >
              <h3 className="text-[16px] font-bold">Change Password</h3>
              <PasswordInput
                required
                value={currPass}
                onChange={(e) => setCurrPass(e.target.value)}
                placeholder="Current password"
                className={inputClass}
              />
              <PasswordInput
                required
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="New password (min 6 chars)"
                className={inputClass}
              />
              <PasswordInput
                required
                value={confPass}
                onChange={(e) => setConfPass(e.target.value)}
                placeholder="Confirm new password"
                className={inputClass}
              />
              <button
                type="submit"
                disabled={savingPass}
                className="self-start cursor-pointer rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background active:scale-95 disabled:opacity-50"
              >
                {savingPass ? "Updating…" : "Update Password"}
              </button>
            </form>

            <div className="liquid-glass-strong flex items-center justify-between gap-3 rounded-[26px] p-5">
              <span className="text-[14.5px] font-semibold">Appearance</span>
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

      {/* PORTALED LIBRARY EDIT MODAL */}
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
              className="liquid-glass-strong edit-modal-enter flex h-[86dvh] max-h-[680px] w-full max-w-[540px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border-subtle pb-3">
                <div>
                  <h3 className="text-[17px] font-bold">Edit Library Material</h3>
                  <p className="text-[12px] text-foreground/55">
                    {editingLib.material_type} · {new Date(editingLib.created_at).toLocaleDateString()}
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
                    <label className="text-[12px] font-medium text-foreground/65">Description</label>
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
                </div>
              </div>
              <div className="mt-4 flex shrink-0 items-center gap-2 border-t border-border-subtle pt-3">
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

      {/* PORTALED UPDATE EDIT MODAL */}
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
              className="liquid-glass-strong edit-modal-enter flex h-[86dvh] max-h-[700px] w-full max-w-[540px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border-subtle pb-3">
                <div>
                  <h3 className="text-[17px] font-bold">Edit Update</h3>
                  <p className="text-[12px] text-foreground/55">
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
                      onChange={(v) => setEditUpdCategory(v as MyUpdateRow["category"])}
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
              <div className="mt-4 flex shrink-0 items-center gap-2 border-t border-border-subtle pt-3">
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
    </main>
  );
}
