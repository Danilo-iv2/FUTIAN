"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import LiquidGlassSelect from "@/components/LiquidGlassSelect";
import LiquidGlassMultiSelect from "@/components/LiquidGlassMultiSelect";
import PasswordInput from "@/components/PasswordInput";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import {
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
import { uploadFileToR2 } from "@/lib/r2Client";
import {
  detectAttachmentType,
  generateLibraryDescription,
} from "@/lib/autoDescription";

type HubTab = "library" | "updates";
type LibMaterialType = "document" | "image" | "text" | "video" | "audio";

interface MyLibraryRow {
  id: string;
  title: string;
  material_type: LibMaterialType;
  created_at: string;
}

interface MyUpdateRow {
  id: string;
  title: string;
  category: string;
  created_at: string;
}

export default function ContributorHub() {
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<FutianUser | null>(null);
  const [activeTab, setActiveTab] = useState<HubTab>("library");
  const [themeMode, setThemeMode] = useState<"system" | "light" | "dark">("system");
  const [toast, setToast] = useState<string | null>(null);

  // Auth state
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
  const [requestingAccess, setRequestingAccess] = useState(false);

  // My Published Items
  const [myLibrary, setMyLibrary] = useState<MyLibraryRow[]>([]);
  const [myUpdates, setMyUpdates] = useState<MyUpdateRow[]>([]);

  // Library upload form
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

  // Updates post form
  const [updTitle, setUpdTitle] = useState("");
  const [updBody, setUpdBody] = useState("");
  const [updCategory, setUpdCategory] = useState<
    "general" | "academic" | "exams" | "memo" | "events"
  >("general");
  const [updAudience, setUpdAudience] = useState<"everyone" | "targeted">("everyone");
  const [updSchools, setUpdSchools] = useState<string[]>([]);
  const [updDepts, setUpdDepts] = useState<string[]>([]);
  const [updLevels, setUpdLevels] = useState<string[]>([]);
  const [updImageFile, setUpdImageFile] = useState<File | null>(null);
  const [updPosting, setUpdPosting] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3000);
  }, []);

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

  const loadMyContributions = useCallback(async (uid: string) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const [libRes, updRes] = await Promise.all([
      sb
        .from("library_items")
        .select("id, title, material_type, created_at")
        .eq("uploaded_by", uid)
        .order("created_at", { ascending: false }),
      sb
        .from("updates")
        .select("id, title, category, created_at")
        .eq("posted_by", uid)
        .order("created_at", { ascending: false }),
    ]);
    if (!libRes.error && Array.isArray(libRes.data)) {
      setMyLibrary(libRes.data as MyLibraryRow[]);
    }
    if (!updRes.error && Array.isArray(updRes.data)) {
      setMyUpdates(updRes.data as MyUpdateRow[]);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const fresh = await fetchCurrentSupabaseUser();
    setUser(fresh);
    if (
      fresh &&
      (fresh.role === "admin" ||
        (fresh.role === "contributor" && fresh.contributorStatus === "approved"))
    ) {
      await loadMyContributions(fresh.id);
    }
  }, [loadMyContributions]);

  useEffect(() => {
    void (async () => {
      try {
        await refreshProfile();
      } finally {
        setChecking(false);
      }
    })();
  }, [refreshProfile]);

  const isApproved = Boolean(
    user &&
      !user.suspended &&
      (user.role === "admin" ||
        (user.role === "contributor" && user.contributorStatus === "approved"))
  );

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthInfo(null);
    setAuthBusy(true);
    try {
      const { user: signedIn, error } = await signInWithSupabase(
        loginEmail,
        loginPassword
      );
      if (error || !signedIn) {
        setAuthError(error || "Incorrect email or password.");
        return;
      }
      setUser(signedIn);
      setLoginPassword("");
      if (
        signedIn.role === "admin" ||
        (signedIn.role === "contributor" && signedIn.contributorStatus === "approved")
      ) {
        await loadMyContributions(signedIn.id);
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    const err = validateEmail(forgotEmail);
    if (err) {
      setAuthError(err);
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
      setAuthInfo(data.message || "6-digit code sent to your email.");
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
        setAuthError(data.error || "Could not reset password.");
        return;
      }
      setLoginEmail(forgotEmail.trim().toLowerCase());
      setForgotMode(false);
      setForgotStep("email");
      setOtpCode("");
      setNewResetPass("");
      setConfirmResetPass("");
      setAuthInfo("Password reset. You can now sign in.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRequestContributorAccess = async () => {
    if (requestingAccess) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setRequestingAccess(true);
    try {
      const { data, error } = await sb.rpc("futian_request_contributor_access");
      if (error || !data?.ok) {
        showToast(error?.message || data?.error || "Could not submit application.");
        return;
      }
      await refreshProfile();
      showToast("Contributor application submitted for Admin review.");
    } finally {
      setRequestingAccess(false);
    }
  };

  const handleLibraryPublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (libUploading || !user || !isApproved) return;
    if (!libTitle.trim()) {
      showToast("Enter a material title.");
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
      const resolvedMaterialType: LibMaterialType =
        libType === "mixed" ? firstFile?.type ?? "document" : libType;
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
      const parsedLevels = libLevels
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
          level: libAudience === "targeted" && parsedLevels[0] ? parsedLevels[0] : null,
          school_codes: libAudience === "targeted" && libSchools.length > 0 ? libSchools : null,
          department_codes: libAudience === "targeted" && libDepts.length > 0 ? libDepts : null,
          levels: libAudience === "targeted" && parsedLevels.length > 0 ? parsedLevels : null,
          file_url: firstFile?.url ?? null,
          file_name: firstFile?.name ?? null,
          file_size_bytes: firstFile?.sizeBytes ?? null,
          files: uploadedAttachments,
          text_content: libType === "text" ? libTextContent.trim() : null,
          uploaded_by: user.id,
          uploader_name: getUserFullName(user),
          uploader_role: user.role === "admin" ? "Admin" : "Contributor",
          status: "published",
        })
        .select("id, title, material_type, created_at")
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
      showToast("Published live to FUTIAN Library.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setLibUploading(false);
      setLibUploadProgress(null);
    }
  };

  const handleUpdatePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (updPosting || !user || !isApproved) return;
    if (!updTitle.trim()) {
      showToast("Enter an update title.");
      return;
    }
    if (!updBody.trim() && !updImageFile) {
      showToast("Add text or attach an image memo.");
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

      const parsedLevels = updLevels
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
          level: updAudience === "targeted" && parsedLevels[0] ? parsedLevels[0] : null,
          school_codes: updAudience === "targeted" && updSchools.length > 0 ? updSchools : null,
          department_codes: updAudience === "targeted" && updDepts.length > 0 ? updDepts : null,
          levels: updAudience === "targeted" && parsedLevels.length > 0 ? parsedLevels : null,
          posted_by: user.id,
          poster_name: getUserFullName(user),
          poster_role: user.role === "admin" ? "Admin" : "Contributor",
          status: "published",
        })
        .select("id, title, category, created_at")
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
      showToast("Update published live.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to publish update.");
    } finally {
      setUpdPosting(false);
    }
  };

  const handleDeleteMyLibrary = async (id: string) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("library_items").delete().eq("id", id);
    if (error) {
      showToast(error.message);
      return;
    }
    setMyLibrary((prev) => prev.filter((i) => i.id !== id));
    showToast("Removed from Library.");
  };

  const handleDeleteMyUpdate = async (id: string) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("updates").delete().eq("id", id);
    if (error) {
      showToast(error.message);
      return;
    }
    setMyUpdates((prev) => prev.filter((u) => u.id !== id));
    showToast("Update removed.");
  };

  const schoolOptions = useMemo(
    () => FUTIA_SCHOOLS.map((s) => ({ value: s.code, label: s.name, badge: s.code })),
    []
  );
  const libDeptOptions = useMemo(() => {
    const src =
      libSchools.length > 0
        ? FUTIA_SCHOOLS.filter((s) => libSchools.includes(s.code))
        : FUTIA_SCHOOLS;
    return src.flatMap((s) =>
      s.departments.map((d) => ({
        value: d.code,
        label: d.name,
        badge: d.code,
        group: s.code,
      }))
    );
  }, [libSchools]);
  const updDeptOptions = useMemo(() => {
    const src =
      updSchools.length > 0
        ? FUTIA_SCHOOLS.filter((s) => updSchools.includes(s.code))
        : FUTIA_SCHOOLS;
    return src.flatMap((s) =>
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

  if (checking) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-foreground">
        <div className="liquid-glass rounded-full px-5 py-2.5 text-[13.5px] font-medium text-foreground/70">
          Loading FUTIAN Hub…
        </div>
      </main>
    );
  }

  // 1. Not Signed In
  if (!user) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
        <div className="liquid-glass-strong w-full max-w-[420px] rounded-[30px] p-6 sm:p-7">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-extrabold tracking-[0.16em]">
              FUTIAN HUB
            </span>
            <Link
              href="/"
              className="text-[12px] font-medium text-foreground/60 hover:text-foreground"
            >
              Back to FUTIAN
            </Link>
          </div>

          <h1 className="mt-4 text-[22px] font-bold tracking-tight">
            {forgotMode ? "Reset Password" : "Contributor Sign In"}
          </h1>
          <p className="mt-1 text-[13px] text-foreground/60">
            {forgotMode
              ? "Enter your email to receive a 6-digit verification code."
              : "Sign in with your FUTIAN student account to apply or publish."}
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
            <form onSubmit={handleLogin} className="mt-5 flex flex-col gap-3.5">
              <div className="flex flex-col gap-1">
                <label className="text-[12px] font-medium text-foreground/65">Email</label>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="Enter email"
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
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {authBusy ? "Signing in…" : "Sign In"}
              </button>
              <p className="mt-1 text-center text-[12.5px] text-foreground/55">
                Need a FUTIAN account first?{" "}
                <Link href="/" className="font-semibold text-foreground underline underline-offset-2">
                  Sign up on FUTIAN
                </Link>
              </p>
            </form>
          ) : forgotStep === "email" ? (
            <form onSubmit={handleForgotSendCode} className="mt-5 flex flex-col gap-3.5">
              <input
                type="email"
                required
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="Enter email"
                className={inputClass}
              />
              <button
                type="submit"
                disabled={authBusy}
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14px] font-semibold text-background disabled:opacity-50"
              >
                {authBusy ? "Sending…" : "Send 6-Digit Code"}
              </button>
              <button
                type="button"
                onClick={() => setForgotMode(false)}
                className="liquid-glass-chip w-full cursor-pointer rounded-full py-2.5 text-[13.5px] font-medium"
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
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14px] font-semibold text-background disabled:opacity-50"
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
                className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14px] font-semibold text-background disabled:opacity-50"
              >
                {authBusy ? "Updating…" : "Update Password"}
              </button>
            </form>
          )}
        </div>
      </main>
    );
  }

  // 2. Signed in, but not yet an Approved Contributor
  if (!isApproved) {
    const status = user.contributorStatus;
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10 text-foreground">
        <div className="liquid-glass-strong w-full max-w-[440px] rounded-[30px] p-6 text-center sm:p-7">
          <span className="text-[12.5px] font-extrabold tracking-[0.16em] text-foreground/65">
            FUTIAN HUB
          </span>
          <h1 className="mt-3 text-[21px] font-bold tracking-tight">
            {status === "pending"
              ? "Application Pending Review"
              : status === "rejected"
                ? "Application Not Approved"
                : status === "suspended"
                  ? "Contributor Access Suspended"
                  : "Apply to Become a Contributor"}
          </h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-foreground/65">
            {status === "pending"
              ? `Hi ${getUserFullName(user)}, your contributor application is waiting for Admin approval. Once approved, you'll get an email and instant publishing access.`
              : status === "rejected"
                ? "Your previous contributor application was not approved. You can re-apply below or contact hellofutian@gmail.com."
                : status === "suspended"
                  ? "Your contributor access is currently suspended. Contact hellofutian@gmail.com for assistance."
                  : `Signed in as ${getUserFullName(user)} (${user.regNumber}). Submit your request below for Admin approval to upload Library materials and post campus Updates.`}
          </p>

          <div className="mt-6 flex flex-col gap-2.5">
            {status === "pending" ? (
              <button
                type="button"
                onClick={() => void refreshProfile()}
                className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98]"
              >
                Refresh Status
              </button>
            ) : status !== "suspended" ? (
              <button
                type="button"
                disabled={requestingAccess}
                onClick={() => void handleRequestContributorAccess()}
                className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {requestingAccess ? "Submitting…" : "Request Contributor Access"}
              </button>
            ) : null}

            <button
              type="button"
              onClick={async () => {
                await signOutFromSupabase();
                setUser(null);
              }}
              className="liquid-glass-chip w-full cursor-pointer rounded-full py-2.5 text-[13.5px] font-medium text-foreground/80"
            >
              Log out
            </button>
          </div>
        </div>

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
      </main>
    );
  }

  // 3. Approved Contributor Dashboard
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-background/80 px-4 py-3.5 backdrop-blur-xl sm:px-6">
        <div className="mx-auto flex max-w-[1040px] items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-[14px] font-extrabold tracking-[0.16em]">
              FUTIAN HUB
            </span>
            <span className="hidden rounded-full bg-foreground/8 px-2.5 py-0.5 text-[11px] font-medium text-foreground/65 sm:inline-block">
              {getUserFullName(user)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="liquid-glass-chip rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/80 hover:text-foreground"
            >
              Open FUTIAN
            </Link>
            <button
              type="button"
              onClick={async () => {
                await signOutFromSupabase();
                setUser(null);
              }}
              className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-3.5 py-1.5 text-[12.5px] font-medium text-red-500 active:scale-95"
            >
              Log out
            </button>
          </div>
        </div>

        <nav className="mx-auto mt-3 flex max-w-[1040px] items-center gap-2">
          {(["library", "updates"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setActiveTab(t)}
              className={`cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium capitalize transition-all active:scale-95 ${
                activeTab === t
                  ? "bg-foreground text-background shadow-sm"
                  : "liquid-glass-chip text-foreground/75 hover:text-foreground"
              }`}
            >
              {t === "library" ? "Library Uploads" : "Campus Updates"}
            </button>
          ))}
        </nav>
      </header>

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

      <div className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6">
        {activeTab === "library" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <form
              onSubmit={handleLibraryPublish}
              className="liquid-glass-strong flex flex-col gap-3.5 rounded-[26px] p-5"
            >
              <h2 className="text-[17px] font-bold">Upload to Library</h2>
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
                    className="liquid-glass-chip cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px] font-medium text-foreground/80 active:scale-95"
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
                    setLibType(v as "mixed" | LibMaterialType);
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
                  placeholder="Paste study note text here…"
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
                    <span className="text-[13.5px] font-semibold">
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
                        if (picked.length > 0) setLibFiles((prev) => [...prev, ...picked]);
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
                          <span className="truncate font-medium">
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
                            className="shrink-0 cursor-pointer text-[12px] font-semibold text-red-500"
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
                className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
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
                My Library Uploads ({myLibrary.length})
              </h2>
              {myLibrary.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  You haven&apos;t uploaded any Library materials yet.
                </div>
              ) : (
                myLibrary.map((item) => (
                  <div
                    key={item.id}
                    className="liquid-glass flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[14.5px] font-semibold">{item.title}</p>
                      <p className="text-[12px] capitalize text-foreground/55">
                        {item.material_type} · {new Date(item.created_at).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMyLibrary(item.id)}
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

        {activeTab === "updates" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <form
              onSubmit={handleUpdatePublish}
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
                placeholder="Update details (optional if attaching an image memo)"
                className={inputClass}
              />

              <div className="grid grid-cols-2 gap-3">
                <LiquidGlassSelect
                  label="Category"
                  placeholder="Category"
                  value={updCategory}
                  onChange={(v) =>
                    setUpdCategory(
                      v as "general" | "academic" | "exams" | "memo" | "events"
                    )
                  }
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
                  <span className="text-[13.5px] font-semibold">
                    {updImageFile ? "Change memo image" : "Tap to attach image memo (optional)"}
                  </span>
                  <span className="text-[11.5px] text-foreground/55">
                    Images only (compressed ≤ 1 MB)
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
                    <span className="truncate font-medium">
                      {updImageFile.name} ({Math.max(1, Math.round(updImageFile.size / 1024))} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() => setUpdImageFile(null)}
                      className="shrink-0 cursor-pointer text-[12px] font-semibold text-red-500"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={updPosting}
                className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
              >
                {updPosting ? "Publishing…" : "Publish Update"}
              </button>
            </form>

            <div className="flex flex-col gap-2.5">
              <h2 className="px-1 text-[16px] font-bold">
                My Published Updates ({myUpdates.length})
              </h2>
              {myUpdates.length === 0 ? (
                <div className="liquid-glass rounded-[22px] px-5 py-10 text-center text-[13.5px] text-foreground/55">
                  You haven&apos;t posted any updates yet.
                </div>
              ) : (
                myUpdates.map((u) => (
                  <div
                    key={u.id}
                    className="liquid-glass flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[14.5px] font-semibold">{u.title}</p>
                      <p className="text-[12px] capitalize text-foreground/55">
                        {u.category} · {new Date(u.created_at).toLocaleDateString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteMyUpdate(u.id)}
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
      </div>
    </main>
  );
}
