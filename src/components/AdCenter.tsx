"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import PasswordInput from "@/components/PasswordInput";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import {
  changePasswordInSupabase,
  DEFAULT_PLATFORM_SETTINGS,
  fetchCurrentSupabaseUser,
  loadPlatformSettingsFromSupabase,
  signInWithSupabase,
  signOutFromSupabase,
  type PlatformPricingSettings,
} from "@/lib/futianDb";
import {
  getUserFullName,
  validateEmail,
  validatePassword,
  type FutianUser,
} from "@/lib/futiaSchools";
import { deleteR2FilesFromClient, uploadFileToR2 } from "@/lib/r2Client";

type AdTab = "create" | "campaigns" | "profile";
type AdPlacement = "sidebar" | "welcome-modal" | "both";

interface MyAdRow {
  id: string;
  advertiser_id: string | null;
  sponsor_name: string;
  advertiser_email: string;
  contact_phone: string | null;
  title: string;
  body: string | null;
  image_url: string | null;
  cta_label: string | null;
  cta_url: string | null;
  placement: AdPlacement;
  duration_days: number;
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

const AD_TABS: { id: AdTab; label: string }[] = [
  { id: "create", label: "Create Ad" },
  { id: "campaigns", label: "My Campaigns" },
  { id: "profile", label: "Profile" },
];

const AD_TAB_STORAGE_KEY = "futian-ad-center-active-tab";
const PRESET_DAYS = [1, 3, 7, 14, 30] as const;

function isAdTab(v: string | null): v is AdTab {
  return Boolean(v && AD_TABS.some((t) => t.id === v));
}

function normalizeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function placementLabel(p: AdPlacement): string {
  if (p === "both") return "Both Slots (Bundle)";
  if (p === "welcome-modal") return "Post-Welcome Modal";
  return "Sidebar Card";
}

function computeCampaignTotalNgn(
  placement: AdPlacement,
  days: number,
  settings: PlatformPricingSettings
): { dailyRate: number; totalNgn: number; discountPct: number; fullBundlePerDay: number } {
  const sidebarPerDay = Math.max(100, Number(settings.sidebarAdRateNgn ?? 3000));
  const modalPerDay = Math.max(100, Number(settings.welcomeModalAdRateNgn ?? 5000));
  const discountPct = Math.min(50, Math.max(0, Number(settings.bothSlotsDiscountPct ?? 10)));
  const safeDays = Math.min(90, Math.max(1, Math.floor(Number(days) || 1)));
  const fullBundlePerDay = sidebarPerDay + modalPerDay;

  const dailyRate =
    placement === "welcome-modal"
      ? modalPerDay
      : placement === "both"
        ? Math.round(fullBundlePerDay * (1 - discountPct / 100))
        : sidebarPerDay;

  return {
    dailyRate,
    totalNgn: dailyRate * safeDays,
    discountPct,
    fullBundlePerDay,
  };
}

function AdLivePreview({
  placement,
  sponsorName,
  title,
  body,
  ctaLabel,
  imageUrl,
}: {
  placement: AdPlacement;
  sponsorName: string;
  title: string;
  body: string;
  ctaLabel: string;
  imageUrl: string | null;
}) {
  const displayHeadline = title.trim() || "Your ad headline appears here";
  const displayBody =
    body.trim() ||
    "Short description text shows cleanly to FUTIA students on the platform.";
  const displayCta = ctaLabel.trim() || "Learn more";
  const displaySponsor = sponsorName.trim() || "Your Brand";

  const showSidebar = placement === "sidebar" || placement === "both";
  const showModal = placement === "welcome-modal" || placement === "both";

  return (
    <div className="rounded-[20px] border border-border-subtle bg-foreground/[0.025] p-3.5 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground/55">
          Live Preview ({placementLabel(placement)})
        </span>
        <span className="text-[11px] text-foreground/45">Updates as you type</span>
      </div>

      <div
        className={`grid gap-4 ${
          showSidebar && showModal ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"
        }`}
      >
        {showSidebar && (
          <div className="flex flex-col items-center">
            {showModal && (
              <span className="mb-2 text-[11px] font-semibold text-foreground/55">
                1. Sidebar Menu Card
              </span>
            )}
            <div className="liquid-glass w-full max-w-[270px] rounded-[20px] p-3.5 text-left shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-foreground/55">
                  Sponsored · {displaySponsor}
                </span>
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-foreground/[0.06] text-foreground/50">
                  ✕
                </span>
              </div>
              {imageUrl && (
                <div className="mt-2.5 flex w-full items-center justify-center overflow-hidden rounded-[12px] bg-foreground/[0.04]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={imageUrl}
                    alt="Sidebar ad preview"
                    className="max-h-[140px] w-full object-contain"
                  />
                </div>
              )}
              <p className="mt-2.5 line-clamp-2 text-[13.5px] font-semibold leading-snug text-foreground">
                {displayHeadline}
              </p>
              <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-foreground/62">
                {displayBody}
              </p>
              <span className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-semibold text-foreground/85">
                {displayCta} →
              </span>
            </div>
          </div>
        )}

        {showModal && (
          <div className="flex flex-col items-center">
            {showSidebar && (
              <span className="mb-2 text-[11px] font-semibold text-foreground/55">
                2. Post-Welcome Modal Pop-Up
              </span>
            )}
            <div className="liquid-glass-strong w-full max-w-[340px] rounded-[24px] p-4 text-left shadow-md">
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-foreground/[0.08] px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-foreground/60">
                  Sponsored · {displaySponsor}
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-foreground/[0.06] text-[12px] text-foreground/60">
                  ✕
                </span>
              </div>
              {imageUrl && (
                <div className="mt-3 flex w-full items-center justify-center overflow-hidden rounded-[16px] bg-foreground/[0.04]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={imageUrl}
                    alt="Modal ad preview"
                    className="max-h-[190px] w-full object-contain"
                  />
                </div>
              )}
              <h4 className="mt-3 text-[16px] font-bold leading-snug text-foreground">
                {displayHeadline}
              </h4>
              <p className="mt-1.5 text-[13px] leading-relaxed text-foreground/68">
                {displayBody}
              </p>
              <div className="mt-3.5 flex items-center gap-2">
                <span className="flex-1 rounded-full bg-foreground py-2 text-center text-[13px] font-semibold text-background">
                  {displayCta}
                </span>
                <span className="liquid-glass-chip rounded-full px-3.5 py-2 text-[12.5px] font-medium text-foreground/75">
                  Close
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdCenter() {
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<FutianUser | null>(null);
  const [settings, setSettings] = useState<PlatformPricingSettings>(DEFAULT_PLATFORM_SETTINGS);
  const [activeTab, setActiveTab] = useState<AdTab>("create");
  const [tabHydrated, setTabHydrated] = useState(false);
  const [themeMode, setThemeMode] = useState<"system" | "light" | "dark">("system");
  const [toast, setToast] = useState<string | null>(null);

  // Auth screen state
  const [authMode, setAuthMode] = useState<"login" | "signup" | "forgot">("login");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [suBusinessName, setSuBusinessName] = useState("");
  const [suContactName, setSuContactName] = useState("");
  const [suEmail, setSuEmail] = useState("");
  const [suPhone, setSuPhone] = useState("");
  const [suPassword, setSuPassword] = useState("");
  const [suConfirmPassword, setSuConfirmPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Forgot password (Brevo 6-digit OTP)
  const [forgotStep, setForgotStep] = useState<"email" | "code" | "reset">("email");
  const [forgotEmail, setForgotEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newResetPass, setNewResetPass] = useState("");
  const [confirmResetPass, setConfirmResetPass] = useState("");

  // Campaigns state
  const [myAds, setMyAds] = useState<MyAdRow[]>([]);
  const [loadingAds, setLoadingAds] = useState(false);
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [payingAdId, setPayingAdId] = useState<string | null>(null);
  const [deletingAdId, setDeletingAdId] = useState<string | null>(null);

  // Create Campaign form
  const [placement, setPlacement] = useState<AdPlacement>("sidebar");
  const [durationDays, setDurationDays] = useState<number>(7);
  const [sponsorName, setSponsorName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [adTitle, setAdTitle] = useState("");
  const [adBody, setAdBody] = useState("");
  const [adCtaLabel, setAdCtaLabel] = useState("Learn more");
  const [adCtaUrl, setAdCtaUrl] = useState("");
  const [adImageFile, setAdImageFile] = useState<File | null>(null);
  const [adImagePreviewUrl, setAdImagePreviewUrl] = useState<string | null>(null);
  const [agreedPolicy, setAgreedPolicy] = useState(false);
  const [submittingAd, setSubmittingAd] = useState(false);

  // Edit & Resubmit Rejected Ad modal
  const [editingAd, setEditingAd] = useState<MyAdRow | null>(null);
  const [editSponsorName, setEditSponsorName] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editCtaLabel, setEditCtaLabel] = useState("");
  const [editCtaUrl, setEditCtaUrl] = useState("");
  const [editImageFile, setEditImageFile] = useState<File | null>(null);
  const [editImagePreviewUrl, setEditImagePreviewUrl] = useState<string | null>(null);
  const [editRemoveImage, setEditRemoveImage] = useState(false);
  const [savingEditAd, setSavingEditAd] = useState(false);

  // Profile & password state
  const [profBusinessName, setProfBusinessName] = useState("");
  const [profContactName, setProfContactName] = useState("");
  const [profPhone, setProfPhone] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [currPass, setCurrPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [confPass, setConfPass] = useState("");
  const [savingPass, setSavingPass] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  // Lock background scroll when Edit & Resubmit modal is open
  useEffect(() => {
    if (!editingAd) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [editingAd]);

  // Create object URL for create-ad image preview
  useEffect(() => {
    if (!adImageFile) {
      setAdImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(adImageFile);
    setAdImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [adImageFile]);

  // Create object URL for edit-ad image preview
  useEffect(() => {
    if (!editImageFile) {
      setEditImagePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(editImageFile);
    setEditImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [editImageFile]);

  // Restore active tab across refresh
  useEffect(() => {
    try {
      const hashTab = window.location.hash.replace(/^#/, "").trim();
      const stored = window.localStorage.getItem(AD_TAB_STORAGE_KEY);
      if (isAdTab(hashTab)) setActiveTab(hashTab);
      else if (isAdTab(stored)) setActiveTab(stored);
    } catch {
      // ignore
    } finally {
      setTabHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!tabHydrated) return;
    try {
      window.localStorage.setItem(AD_TAB_STORAGE_KEY, activeTab);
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
  }, [themeMode]);

  const loadMyAds = useCallback(async (uid: string) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setLoadingAds(true);
    try {
      const { data, error } = await sb
        .from("ads")
        .select("*")
        .eq("advertiser_id", uid)
        .order("created_at", { ascending: false });
      if (!error && Array.isArray(data)) {
        setMyAds(data as MyAdRow[]);
      }
    } finally {
      setLoadingAds(false);
    }
  }, []);

  const refreshAll = useCallback(
    async (silent = false) => {
      if (!silent) setChecking(true);
      try {
        const [u, ps] = await Promise.all([
          fetchCurrentSupabaseUser(),
          loadPlatformSettingsFromSupabase(),
        ]);
        setSettings(ps);
        // Keep Admin Console session isolated from Ad Center
        if (!u || u.role === "admin") {
          setUser(null);
          return;
        }
        setUser(u);
        const defaultBrand =
          u.role === "advertiser"
            ? u.schoolName || getUserFullName(u)
            : getUserFullName(u);
        const defaultPhone =
          u.role === "advertiser" && u.departmentName !== "Advertiser"
            ? u.departmentName
            : "";
        setSponsorName((prev) => prev || defaultBrand);
        setContactPhone((prev) => prev || defaultPhone);
        setProfBusinessName(defaultBrand);
        setProfContactName(getUserFullName(u));
        setProfPhone(defaultPhone);
        await loadMyAds(u.id);
      } finally {
        if (!silent) setChecking(false);
      }
    },
    [loadMyAds]
  );

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Verify Paystack ad checkout callback on return to /ad-center?paystack_ad_verify=1&reference=...
  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    const shouldVerify = params.get("paystack_ad_verify") === "1";
    const ref = params.get("reference") || params.get("trxref") || "";
    if (!shouldVerify || !ref) return;

    // Clean query string immediately so refresh doesn't re-verify
    window.history.replaceState(null, "", `${window.location.pathname}#campaigns`);
    setActiveTab("campaigns");

    const runVerify = async () => {
      const sb = getSupabaseBrowserClient();
      if (!sb) return;
      setVerifyingPayment(true);
      try {
        const { data: sess } = await sb.auth.getSession();
        const token = sess.session?.access_token;
        if (!token) return;
        const res = await fetch("/api/ads/paystack/verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ reference: ref }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          title?: string;
        };
        if (!res.ok || !data.ok) {
          showToast(data.error || "Could not verify payment. Please contact support.");
          return;
        }
        showToast("Payment confirmed! Your ad is now pending Admin review.");
        await loadMyAds(user.id);
      } finally {
        setVerifyingPayment(false);
      }
    };
    void runVerify();
  }, [user, loadMyAds, showToast]);

  // Live Realtime updates on advertiser's own ads (e.g. Admin approves/rejects/pauses)
  useEffect(() => {
    if (!user?.id) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const channel = sb
      .channel(`ad-center-ads-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ads",
          filter: `advertiser_id=eq.${user.id}`,
        },
        () => {
          void loadMyAds(user.id);
        }
      )
      .subscribe();
    return () => {
      void sb.removeChannel(channel);
    };
  }, [user?.id, loadMyAds]);

  // Auth Handlers
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthInfo(null);
    setAuthBusy(true);
    try {
      const res = await signInWithSupabase(loginEmail.trim().toLowerCase(), loginPassword);
      if (!res.user) {
        setAuthError(res.error || "Invalid email or password.");
        return;
      }
      await refreshAll();
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthInfo(null);

    if (!suBusinessName.trim()) {
      setAuthError("Business or Brand Name is required.");
      return;
    }
    if (!suContactName.trim()) {
      setAuthError("Contact Person Name is required.");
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
      const res = await fetch("/api/ads/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName: suBusinessName.trim(),
          contactName: suContactName.trim(),
          email: suEmail.trim().toLowerCase(),
          phone: suPhone.trim(),
          password: suPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Could not create advertiser account.");
        return;
      }

      const loginRes = await signInWithSupabase(suEmail.trim().toLowerCase(), suPassword);
      if (!loginRes.user) {
        setAuthMode("login");
        setLoginEmail(suEmail.trim().toLowerCase());
        setAuthInfo("Account created! Log in with your email and password.");
        return;
      }
      await refreshAll();
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError(null);
    setAuthInfo(null);
    const email = forgotEmail.trim().toLowerCase();
    const err = validateEmail(email);
    if (err) {
      setAuthError(err);
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setAuthError(data.error || "Could not send verification code.");
        return;
      }
      setForgotStep("code");
      setAuthInfo("A 6-digit verification code has been sent to your email.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleForgotVerify = async (e: React.FormEvent) => {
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
          code: otpCode.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Invalid or expired code.");
        return;
      }
      setForgotStep("reset");
      setAuthInfo("Code verified. Enter your new password.");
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
          code: otpCode.trim(),
          newPassword: newResetPass,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setAuthError(data.error || "Could not update password.");
        return;
      }
      setAuthMode("login");
      setForgotStep("email");
      setLoginEmail(forgotEmail.trim().toLowerCase());
      setOtpCode("");
      setNewResetPass("");
      setConfirmResetPass("");
      setAuthInfo("Password updated! Log in with your new password.");
    } finally {
      setAuthBusy(false);
    }
  };

  // Start Paystack checkout for a pending_payment ad
  const startPaystackForAd = async (adId: string) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setPayingAdId(adId);
    try {
      const { data: sess } = await sb.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) {
        showToast("Please log in again.");
        return;
      }
      const res = await fetch("/api/ads/paystack/initialize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ adId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        authorizationUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.authorizationUrl) {
        showToast(data.error || "Could not launch Paystack checkout.");
        return;
      }
      window.location.href = data.authorizationUrl;
    } finally {
      setPayingAdId(null);
    }
  };

  // Create campaign & immediately redirect to Paystack
  const handleCreateAndPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || submittingAd) return;
    if (!sponsorName.trim()) {
      showToast("Enter your business or sponsor name.");
      return;
    }
    if (!adTitle.trim()) {
      showToast("Enter your ad headline.");
      return;
    }
    if (!agreedPolicy) {
      showToast("Please agree to the FUTIAN Advertising Guidelines before paying.");
      return;
    }

    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSubmittingAd(true);
    try {
      let uploadedImageUrl: string | null = null;
      if (adImageFile) {
        const up = await uploadFileToR2(adImageFile, "ads");
        uploadedImageUrl = up.publicUrl;
      }

      const safeDays = Math.min(90, Math.max(1, Math.floor(Number(durationDays) || 1)));
      const { totalNgn } = computeCampaignTotalNgn(placement, safeDays, settings);

      const { data: inserted, error: insErr } = await sb
        .from("ads")
        .insert({
          advertiser_id: user.id,
          sponsor_name: sponsorName.trim(),
          advertiser_email: user.email,
          contact_phone: contactPhone.trim() || null,
          title: adTitle.trim(),
          body: adBody.trim() || null,
          image_url: uploadedImageUrl,
          cta_label: adCtaLabel.trim() || "Learn more",
          cta_url: normalizeUrl(adCtaUrl),
          placement,
          duration_days: safeDays,
          status: "pending_payment",
          amount_kobo: Math.round(totalNgn * 100),
        })
        .select("id")
        .single();

      if (insErr || !inserted?.id) {
        showToast(insErr?.message || "Could not create ad campaign.");
        return;
      }

      await startPaystackForAd(inserted.id as string);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not submit campaign.");
    } finally {
      setSubmittingAd(false);
    }
  };

  const handleDeleteDraftAd = async (ad: MyAdRow) => {
    if (ad.status !== "pending_payment") return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setDeletingAdId(ad.id);
    try {
      const { error } = await sb.from("ads").delete().eq("id", ad.id);
      if (error) {
        showToast(error.message || "Could not delete draft.");
        return;
      }
      if (ad.image_url) void deleteR2FilesFromClient([ad.image_url]);
      setMyAds((prev) => prev.filter((item) => item.id !== ad.id));
      showToast("Unpaid draft deleted.");
    } finally {
      setDeletingAdId(null);
    }
  };

  const openEditRejectedAd = (ad: MyAdRow) => {
    setEditingAd(ad);
    setEditSponsorName(ad.sponsor_name);
    setEditTitle(ad.title);
    setEditBody(ad.body || "");
    setEditCtaLabel(ad.cta_label || "Learn more");
    setEditCtaUrl(ad.cta_url || "");
    setEditImageFile(null);
    setEditRemoveImage(false);
  };

  const handleResubmitRejectedAd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAd || !user || savingEditAd) return;
    if (!editSponsorName.trim() || !editTitle.trim()) {
      showToast("Sponsor name and headline are required.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingEditAd(true);
    try {
      let nextImageUrl: string | null = editRemoveImage ? null : editingAd.image_url;
      if (editImageFile) {
        const up = await uploadFileToR2(editImageFile, "ads");
        if (editingAd.image_url) void deleteR2FilesFromClient([editingAd.image_url]);
        nextImageUrl = up.publicUrl;
      } else if (editRemoveImage && editingAd.image_url) {
        void deleteR2FilesFromClient([editingAd.image_url]);
      }

      const { error } = await sb
        .from("ads")
        .update({
          sponsor_name: editSponsorName.trim(),
          title: editTitle.trim(),
          body: editBody.trim() || null,
          cta_label: editCtaLabel.trim() || "Learn more",
          cta_url: normalizeUrl(editCtaUrl),
          image_url: nextImageUrl,
          status: "pending_review",
          rejection_reason: null,
        })
        .eq("id", editingAd.id)
        .eq("advertiser_id", user.id);

      if (error) {
        showToast(error.message || "Could not resubmit ad.");
        return;
      }

      // Notify Admin via Brevo that the rejected ad has been edited and resubmitted
      const { data: sess } = await sb.auth.getSession();
      const token = sess.session?.access_token;
      if (token) {
        void fetch("/api/ads/resubmit-notify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            title: editTitle.trim(),
            sponsorName: editSponsorName.trim(),
            placement: editingAd.placement,
          }),
        }).catch(() => {});
      }

      setEditingAd(null);
      await loadMyAds(user.id);
      showToast("Updated ad resubmitted for Admin review (no extra charge).");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not resubmit ad.");
    } finally {
      setSavingEditAd(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingProfile) return;
    if (!profBusinessName.trim()) {
      showToast("Business / Brand Name is required.");
      return;
    }
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingProfile(true);
    try {
      const parts = profContactName.trim().split(/\s+/).filter(Boolean);
      const patch: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      if (user.role === "advertiser") {
        patch.school_name = profBusinessName.trim();
        patch.department_name = profPhone.trim() || "Advertiser";
        if (parts.length > 0) {
          patch.first_name = parts[0];
          patch.surname = parts.length > 1 ? parts[parts.length - 1] : parts[0];
          patch.middle_name = parts.length > 2 ? parts.slice(1, -1).join(" ") : "";
        }
      }
      const { error } = await sb.from("profiles").update(patch).eq("id", user.id);
      if (error) {
        showToast(error.message || "Could not update profile.");
        return;
      }
      setSponsorName(profBusinessName.trim());
      setContactPhone(profPhone.trim());
      await refreshAll(true);
      showToast("Profile updated.");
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
      showToast("Password updated.");
    } finally {
      setSavingPass(false);
    }
  };

  const pricing = useMemo(
    () => computeCampaignTotalNgn(placement, durationDays, settings),
    [placement, durationDays, settings]
  );

  const stats = useMemo(() => {
    const active = myAds.filter((a) => a.status === "approved").length;
    const impressions = myAds.reduce((sum, a) => sum + (a.impressions || 0), 0);
    const clicks = myAds.reduce((sum, a) => sum + (a.clicks || 0), 0);
    const ctr = impressions > 0 ? ((clicks / impressions) * 100).toFixed(1) : "0.0";
    return { active, impressions, clicks, ctr };
  }, [myAds]);

  const inputClass =
    "w-full rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2.5 text-[14px] text-foreground placeholder:text-foreground/40 outline-none focus:border-foreground/35";

  if (checking) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background text-foreground">
        <div className="liquid-glass rounded-full px-6 py-3 text-[13.5px] font-medium text-foreground/70">
          Loading FUTIAN Ad Center…
        </div>
      </main>
    );
  }

  // 1. LOGGED OUT — Advertiser Sign In / Create Account / Forgot Password + Pricing Preview
  if (!user) {
    const sidebarRate = Number(settings.sidebarAdRateNgn ?? 3000);
    const modalRate = Number(settings.welcomeModalAdRateNgn ?? 5000);
    const discountPct = Number(settings.bothSlotsDiscountPct ?? 10);
    const bundleRate = Math.round((sidebarRate + modalRate) * (1 - discountPct / 100));

    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8 text-foreground">
        <div className="w-full max-w-[460px]">
          <div className="liquid-glass-strong rounded-[30px] p-6 sm:p-7">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-extrabold tracking-[0.18em] text-foreground/65">
                FUTIAN AD CENTER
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
                  Create Account
                </button>
              </div>
            )}

            {authError && (
              <div className="mt-4 rounded-[14px] border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] text-red-500">
                {authError}
              </div>
            )}
            {authInfo && (
              <div className="mt-4 rounded-[14px] border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[13px] text-emerald-600 dark:text-emerald-400">
                {authInfo}
              </div>
            )}

            {authMode === "login" && (
              <form onSubmit={handleLogin} className="mt-5 flex flex-col gap-3.5">
                <div>
                  <h1 className="text-[20px] font-bold">Promote to FUTIA Students</h1>
                  <p className="mt-1 text-[13px] text-foreground/60">
                    Sign in to launch campaigns, preview placements, and track views &amp; clicks.
                  </p>
                </div>
                <input
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="Email address"
                  className={inputClass}
                />
                <PasswordInput
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Password"
                  className={inputClass}
                />
                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
                >
                  {authBusy ? "Signing in…" : "Log In to Ad Center"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("forgot");
                    setForgotStep("email");
                    setForgotEmail(loginEmail);
                    setAuthError(null);
                    setAuthInfo(null);
                  }}
                  className="cursor-pointer text-center text-[13px] font-medium text-foreground/60 hover:text-foreground"
                >
                  Forgot password?
                </button>
              </form>
            )}

            {authMode === "signup" && (
              <form onSubmit={handleSignup} className="mt-5 flex flex-col gap-3">
                <div>
                  <h1 className="text-[20px] font-bold">Advertiser Sign Up</h1>
                  <p className="mt-1 text-[13px] text-foreground/60">
                    Open to campus vendors, student brands, and businesses. No student ID required.
                  </p>
                </div>
                <input
                  type="text"
                  required
                  value={suBusinessName}
                  onChange={(e) => setSuBusinessName(e.target.value)}
                  placeholder="Business / Brand Name"
                  className={inputClass}
                />
                <input
                  type="text"
                  required
                  value={suContactName}
                  onChange={(e) => setSuContactName(e.target.value)}
                  placeholder="Contact Person Name"
                  className={inputClass}
                />
                <input
                  type="email"
                  required
                  value={suEmail}
                  onChange={(e) => setSuEmail(e.target.value)}
                  placeholder="Email address"
                  className={inputClass}
                />
                <input
                  type="tel"
                  value={suPhone}
                  onChange={(e) => setSuPhone(e.target.value)}
                  placeholder="Phone / WhatsApp (optional)"
                  className={inputClass}
                />
                <PasswordInput
                  required
                  value={suPassword}
                  onChange={(e) => setSuPassword(e.target.value)}
                  placeholder="Create password (min 6 chars)"
                  className={inputClass}
                />
                <PasswordInput
                  required
                  value={suConfirmPassword}
                  onChange={(e) => setSuConfirmPassword(e.target.value)}
                  placeholder="Confirm password"
                  className={inputClass}
                />
                <button
                  type="submit"
                  disabled={authBusy}
                  className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-3 text-[14.5px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
                >
                  {authBusy ? "Creating account…" : "Create Advertiser Account"}
                </button>
              </form>
            )}

            {authMode === "forgot" && (
              <>
                <h1 className="mt-4 text-[20px] font-bold">Reset Password</h1>
                <p className="mt-1 text-[13px] text-foreground/60">
                  We will send a 6-digit verification code to your email.
                </p>
                {forgotStep === "email" && (
                  <form onSubmit={handleForgotSend} className="mt-5 flex flex-col gap-3.5">
                    <input
                      type="email"
                      required
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="Your account email"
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
                      onChange={(e) =>
                        setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                      }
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
                  ← Back to Log In
                </button>
              </>
            )}
          </div>

          {/* Transparent Per-Day Rates Card */}
          <div className="liquid-glass mt-4 rounded-[24px] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-foreground/55">
              Daily Ad Rates
            </p>
            <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-[16px] border border-border-subtle bg-foreground/[0.03] px-2 py-2.5">
                <p className="text-[11px] text-foreground/55">Sidebar Card</p>
                <p className="mt-0.5 text-[14px] font-bold">
                  ₦{sidebarRate.toLocaleString()}
                </p>
                <p className="text-[10.5px] text-foreground/45">/ day</p>
              </div>
              <div className="rounded-[16px] border border-border-subtle bg-foreground/[0.03] px-2 py-2.5">
                <p className="text-[11px] text-foreground/55">Welcome Modal</p>
                <p className="mt-0.5 text-[14px] font-bold">
                  ₦{modalRate.toLocaleString()}
                </p>
                <p className="text-[10.5px] text-foreground/45">/ day</p>
              </div>
              <div className="rounded-[16px] border border-emerald-500/25 bg-emerald-500/10 px-2 py-2.5">
                <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  Both ({discountPct}% off)
                </p>
                <p className="mt-0.5 text-[14px] font-bold text-foreground">
                  ₦{bundleRate.toLocaleString()}
                </p>
                <p className="text-[10.5px] text-foreground/55">/ day</p>
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  // 2. SIGNED-IN ADVERTISER WORKSPACE
  return (
    <main className="min-h-dvh bg-background text-foreground">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-background/80 px-4 py-3.5 backdrop-blur-xl sm:px-6">
        <div className="mx-auto flex max-w-[1040px] items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate whitespace-nowrap text-[13px] font-extrabold tracking-[0.12em] text-foreground sm:text-[14px] sm:tracking-[0.16em]">
              FUTIAN AD CENTER
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => void refreshAll(true)}
              className="liquid-glass-chip cursor-pointer whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-medium text-foreground/80 hover:text-foreground active:scale-95 sm:px-3.5 sm:text-[12.5px]"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={async () => {
                await signOutFromSupabase();
                setUser(null);
              }}
              className="cursor-pointer whitespace-nowrap rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[12px] font-medium text-red-500 active:scale-95 sm:px-3.5 sm:text-[12.5px]"
            >
              Log out
            </button>
          </div>
        </div>

        {/* Navigation Pills */}
        <div className="mx-auto mt-3 flex max-w-[1040px] items-center gap-1.5 overflow-x-auto pb-0.5">
          {AD_TABS.map((tab) => {
            const rejectedCount =
              tab.id === "campaigns"
                ? myAds.filter((a) => a.status === "rejected").length
                : 0;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-semibold transition-transform active:scale-95 ${
                  activeTab === tab.id
                    ? "bg-foreground text-background shadow-sm"
                    : "liquid-glass-chip text-foreground/75 hover:text-foreground"
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === "campaigns" && myAds.length > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-bold ${
                      rejectedCount > 0
                        ? "bg-red-500 text-white"
                        : activeTab === tab.id
                          ? "bg-background/20 text-background"
                          : "bg-foreground/10 text-foreground/70"
                    }`}
                  >
                    {myAds.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      <div className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6">
        {verifyingPayment && (
          <div className="mb-4 rounded-[18px] border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-[13.5px] font-medium text-emerald-600 dark:text-emerald-400">
            Verifying your Paystack payment and submitting your campaign for Admin review…
          </div>
        )}

        {/* TAB 1: CREATE CAMPAIGN */}
        {activeTab === "create" && (
          <form onSubmit={handleCreateAndPay} className="flex flex-col gap-5">
            <div className="liquid-glass rounded-[26px] p-5 sm:p-6">
              <h1 className="text-[19px] font-bold">Launch a Sponsored Ad</h1>
              <p className="mt-1 text-[13px] text-foreground/60">
                Choose your placement and duration, preview your ad live, then pay securely with Paystack. Your campaign goes to Admin review right after payment — your paid days only start counting once approved.
              </p>

              {/* Step 1: Placement */}
              <div className="mt-5">
                <label className="text-[12px] font-semibold uppercase tracking-wider text-foreground/60">
                  1. Choose Placement
                </label>
                <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {(
                    [
                      {
                        id: "sidebar" as const,
                        title: "Sidebar Card",
                        sub: "Visible inside the navigation menu",
                        rate: `₦${Number(settings.sidebarAdRateNgn ?? 3000).toLocaleString()} / day`,
                      },
                      {
                        id: "welcome-modal" as const,
                        title: "Post-Welcome Modal",
                        sub: "Full-focus pop-up after launch",
                        rate: `₦${Number(settings.welcomeModalAdRateNgn ?? 5000).toLocaleString()} / day`,
                      },
                      {
                        id: "both" as const,
                        title: "Both Slots (Bundle)",
                        sub: `Sidebar + Welcome Modal (${pricing.discountPct}% off)`,
                        rate: `₦${Math.round(
                          (Number(settings.sidebarAdRateNgn ?? 3000) +
                            Number(settings.welcomeModalAdRateNgn ?? 5000)) *
                            (1 - pricing.discountPct / 100)
                        ).toLocaleString()} / day`,
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPlacement(opt.id)}
                      className={`cursor-pointer rounded-[20px] border p-3.5 text-left transition-all active:scale-[0.99] ${
                        placement === opt.id
                          ? "border-foreground bg-foreground text-background shadow-sm"
                          : "border-border-subtle bg-foreground/[0.03] text-foreground hover:bg-foreground/[0.06]"
                      }`}
                    >
                      <p className="text-[14px] font-bold">{opt.title}</p>
                      <p
                        className={`mt-0.5 text-[12px] ${
                          placement === opt.id ? "text-background/75" : "text-foreground/55"
                        }`}
                      >
                        {opt.sub}
                      </p>
                      <p className="mt-2 text-[13.5px] font-extrabold">{opt.rate}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 2: Duration */}
              <div className="mt-5">
                <label className="text-[12px] font-semibold uppercase tracking-wider text-foreground/60">
                  2. Campaign Duration (Days)
                </label>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {PRESET_DAYS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDurationDays(d)}
                      className={`cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold active:scale-95 ${
                        durationDays === d
                          ? "bg-foreground text-background"
                          : "liquid-glass-chip text-foreground/75"
                      }`}
                    >
                      {d} {d === 1 ? "day" : "days"}
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] text-foreground/55">Custom:</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={durationDays}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "");
                        if (!digits) {
                          setDurationDays(1);
                          return;
                        }
                        setDurationDays(Math.min(90, Math.max(1, Number(digits))));
                      }}
                      className="w-[70px] rounded-full border border-border-subtle bg-foreground/[0.04] px-3 py-1.5 text-center text-[13px] font-semibold text-foreground outline-none focus:border-foreground/35"
                    />
                    <span className="text-[12px] text-foreground/55">days</span>
                  </div>
                </div>
              </div>

              {/* Step 3: Ad Creative */}
              <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Sponsor / Brand Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={sponsorName}
                    onChange={(e) => setSponsorName(e.target.value)}
                    placeholder="e.g. Campus Kitchens"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Contact Phone / WhatsApp (optional)
                  </label>
                  <input
                    type="tel"
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="e.g. 0801 234 5678"
                    className={inputClass}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Ad Headline *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={adTitle}
                    onChange={(e) => setAdTitle(e.target.value)}
                    placeholder="e.g. 20% Off Student Printing & Binding Near Main Gate"
                    className={inputClass}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Short Description
                  </label>
                  <textarea
                    rows={3}
                    maxLength={260}
                    value={adBody}
                    onChange={(e) => setAdBody(e.target.value)}
                    placeholder="Briefly describe your offer or event…"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Button Text
                  </label>
                  <input
                    type="text"
                    maxLength={32}
                    value={adCtaLabel}
                    onChange={(e) => setAdCtaLabel(e.target.value)}
                    placeholder="Learn more"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Destination Link (Website, WhatsApp, Instagram)
                  </label>
                  <input
                    type="text"
                    value={adCtaUrl}
                    onChange={(e) => setAdCtaUrl(e.target.value)}
                    placeholder="https://wa.me/234..."
                    className={inputClass}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-[12px] font-medium text-foreground/65">
                    Banner Image (optional — auto-compressed ≤ 1 MB)
                  </label>
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-[18px] border border-dashed border-border-subtle bg-foreground/[0.025] px-4 py-5 text-center transition-colors hover:bg-foreground/[0.05]">
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setAdImageFile(f);
                        e.target.value = "";
                      }}
                    />
                    <span className="text-[13.5px] font-semibold text-foreground/85">
                      {adImageFile ? adImageFile.name : "Tap to upload ad banner image"}
                    </span>
                    <span className="mt-1 text-[11.5px] text-foreground/50">
                      All image formats supported · Full image shown cleanly without cropping
                    </span>
                  </label>
                  {adImageFile && (
                    <button
                      type="button"
                      onClick={() => setAdImageFile(null)}
                      className="mt-2 cursor-pointer text-[12px] font-medium text-red-500 hover:underline"
                    >
                      Remove image
                    </button>
                  )}
                </div>
              </div>

              {/* Live Preview */}
              <div className="mt-5">
                <AdLivePreview
                  placement={placement}
                  sponsorName={sponsorName}
                  title={adTitle}
                  body={adBody}
                  ctaLabel={adCtaLabel}
                  imageUrl={adImagePreviewUrl}
                />
              </div>

              {/* Price Summary & Guidelines Checkbox */}
              <div className="mt-5 rounded-[20px] border border-border-subtle bg-foreground/[0.03] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13.5px]">
                  <span className="text-foreground/70">
                    {placementLabel(placement)} · {durationDays}{" "}
                    {durationDays === 1 ? "day" : "days"} × ₦
                    {pricing.dailyRate.toLocaleString()}/day
                  </span>
                  <span className="text-[18px] font-extrabold text-foreground">
                    ₦{pricing.totalNgn.toLocaleString()}
                  </span>
                </div>

                <label className="mt-3.5 flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-relaxed text-foreground/70">
                  <input
                    type="checkbox"
                    checked={agreedPolicy}
                    onChange={(e) => setAgreedPolicy(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-foreground"
                  />
                  <span>
                    I agree to the <strong>FUTIAN Advertising Guidelines</strong>: no scams,
                    fraud, adult/illegal content, or impersonating FUTIA officials. Ads are
                    reviewed by Admin after payment; if rejected, I can edit and resubmit
                    for free without paying again.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={submittingAd || !agreedPolicy}
                  className="mt-4 w-full cursor-pointer rounded-full bg-foreground py-3.5 text-[14.5px] font-semibold text-background transition-transform active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {submittingAd
                    ? "Preparing Paystack Checkout…"
                    : `Pay ₦${pricing.totalNgn.toLocaleString()} with Paystack`}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* TAB 2: MY CAMPAIGNS */}
        {activeTab === "campaigns" && (
          <div className="flex flex-col gap-4">
            {/* Summary Metrics */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="liquid-glass rounded-[22px] p-4">
                <p className="text-[11.5px] font-medium text-foreground/55">Live Ads</p>
                <p className="mt-1 text-[22px] font-extrabold">{stats.active}</p>
              </div>
              <div className="liquid-glass rounded-[22px] p-4">
                <p className="text-[11.5px] font-medium text-foreground/55">Total Views</p>
                <p className="mt-1 text-[22px] font-extrabold">
                  {stats.impressions.toLocaleString()}
                </p>
              </div>
              <div className="liquid-glass rounded-[22px] p-4">
                <p className="text-[11.5px] font-medium text-foreground/55">Total Clicks</p>
                <p className="mt-1 text-[22px] font-extrabold">
                  {stats.clicks.toLocaleString()}
                </p>
              </div>
              <div className="liquid-glass rounded-[22px] p-4">
                <p className="text-[11.5px] font-medium text-foreground/55">Click Rate</p>
                <p className="mt-1 text-[22px] font-extrabold">{stats.ctr}%</p>
              </div>
            </div>

            {loadingAds ? (
              <div className="liquid-glass rounded-[24px] px-6 py-12 text-center text-[14px] text-foreground/55">
                Loading your campaigns…
              </div>
            ) : myAds.length === 0 ? (
              <div className="liquid-glass rounded-[24px] px-6 py-12 text-center">
                <p className="text-[15px] font-semibold text-foreground">
                  No ad campaigns yet
                </p>
                <p className="mt-1 text-[13px] text-foreground/55">
                  Create your first campaign to reach FUTIA students.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab("create")}
                  className="mt-4 cursor-pointer rounded-full bg-foreground px-5 py-2.5 text-[13px] font-semibold text-background active:scale-95"
                >
                  Create Ad Campaign
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {myAds.map((ad) => {
                  const statusBadge =
                    ad.status === "approved"
                      ? {
                          label: "Live",
                          cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                        }
                      : ad.status === "pending_review"
                        ? {
                            label: "Pending Review",
                            cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
                          }
                        : ad.status === "rejected"
                          ? {
                              label: "Rejected — Action Needed",
                              cls: "bg-red-500/15 text-red-500",
                            }
                          : ad.status === "paused"
                            ? {
                                label: "Paused",
                                cls: "liquid-glass-chip text-foreground/70",
                              }
                            : ad.status === "expired"
                              ? {
                                  label: "Expired",
                                  cls: "liquid-glass-chip text-foreground/55",
                                }
                              : {
                                  label: "Awaiting Payment",
                                  cls: "liquid-glass-chip text-foreground/75",
                                };

                  const paidNgn = Math.round((ad.amount_kobo || 0) / 100);

                  return (
                    <div
                      key={ad.id}
                      className="liquid-glass rounded-[24px] p-4 sm:p-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-[16px] font-bold text-foreground">
                              {ad.title}
                            </h3>
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge.cls}`}
                            >
                              {statusBadge.label}
                            </span>
                          </div>
                          <p className="mt-1 text-[12.5px] text-foreground/60">
                            {ad.sponsor_name} · {placementLabel(ad.placement)} ·{" "}
                            {ad.duration_days || 7}{" "}
                            {(ad.duration_days || 7) === 1 ? "day" : "days"} · ₦
                            {paidNgn.toLocaleString()}
                          </p>
                          {ad.ends_at && ad.status === "approved" && (
                            <p className="mt-0.5 text-[12px] text-emerald-600 dark:text-emerald-400">
                              Running until{" "}
                              {new Date(ad.ends_at).toLocaleDateString(undefined, {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                              })}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-3 text-right">
                          <div>
                            <p className="text-[11px] text-foreground/50">Views</p>
                            <p className="text-[15px] font-bold">
                              {(ad.impressions || 0).toLocaleString()}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-foreground/50">Clicks</p>
                            <p className="text-[15px] font-bold">
                              {(ad.clicks || 0).toLocaleString()}
                            </p>
                          </div>
                        </div>
                      </div>

                      {ad.image_url && (
                        <div className="mt-3 flex w-full items-center justify-center overflow-hidden rounded-[14px] bg-foreground/[0.04]">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={ad.image_url}
                            alt={ad.title}
                            className="max-h-[160px] w-full object-contain"
                          />
                        </div>
                      )}

                      {ad.status === "pending_review" && (
                        <p className="mt-3 rounded-[14px] border border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-[12.5px] text-amber-700 dark:text-amber-300">
                          Payment received! Your ad is in the Admin review queue. Your{" "}
                          {ad.duration_days || 7}-day countdown begins once approved.
                        </p>
                      )}

                      {ad.status === "rejected" && (
                        <div className="mt-3 rounded-[16px] border border-red-500/25 bg-red-500/10 p-3.5">
                          <p className="text-[12.5px] font-semibold text-red-500">
                            Admin Note: {ad.rejection_reason || "Please update your ad content or image and resubmit."}
                          </p>
                          <p className="mt-1 text-[12px] text-foreground/70">
                            You have already paid for this campaign. Edit it and resubmit for free review.
                          </p>
                          <button
                            type="button"
                            onClick={() => openEditRejectedAd(ad)}
                            className="mt-2.5 cursor-pointer rounded-full bg-foreground px-4 py-2 text-[12.5px] font-semibold text-background active:scale-95"
                          >
                            Edit &amp; Resubmit (Free)
                          </button>
                        </div>
                      )}

                      {ad.status === "pending_payment" && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={payingAdId === ad.id}
                            onClick={() => void startPaystackForAd(ad.id)}
                            className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[12.5px] font-semibold text-background active:scale-95 disabled:opacity-50"
                          >
                            {payingAdId === ad.id
                              ? "Opening Paystack…"
                              : `Complete Payment (₦${paidNgn.toLocaleString()})`}
                          </button>
                          <button
                            type="button"
                            disabled={deletingAdId === ad.id}
                            onClick={() => void handleDeleteDraftAd(ad)}
                            className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2 text-[12.5px] font-medium text-red-500 active:scale-95 disabled:opacity-50"
                          >
                            Delete Draft
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PROFILE */}
        {activeTab === "profile" && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <form
              onSubmit={handleSaveProfile}
              className="liquid-glass flex flex-col gap-3.5 rounded-[26px] p-5 sm:p-6"
            >
              <h2 className="text-[17px] font-bold">Advertiser Profile</h2>
              <p className="text-[12.5px] text-foreground/60">{user.email}</p>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                  Business / Brand Name
                </label>
                <input
                  type="text"
                  required
                  value={profBusinessName}
                  onChange={(e) => setProfBusinessName(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                  Contact Person Name
                </label>
                <input
                  type="text"
                  value={profContactName}
                  onChange={(e) => setProfContactName(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                  Phone / WhatsApp
                </label>
                <input
                  type="tel"
                  value={profPhone}
                  onChange={(e) => setProfPhone(e.target.value)}
                  placeholder="Optional"
                  className={inputClass}
                />
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="mt-1 cursor-pointer rounded-full bg-foreground py-2.5 text-[13.5px] font-semibold text-background active:scale-95 disabled:opacity-50"
              >
                {savingProfile ? "Saving…" : "Save Profile"}
              </button>
            </form>

            <form
              onSubmit={handleChangePassword}
              className="liquid-glass flex flex-col gap-3.5 rounded-[26px] p-5 sm:p-6"
            >
              <h2 className="text-[17px] font-bold">Change Password</h2>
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
                className="mt-1 cursor-pointer rounded-full bg-foreground py-2.5 text-[13.5px] font-semibold text-background active:scale-95 disabled:opacity-50"
              >
                {savingPass ? "Updating…" : "Update Password"}
              </button>
            </form>
          </div>
        )}
      </div>

      {/* PORTALED EDIT & RESUBMIT REJECTED AD MODAL */}
      {editingAd &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setEditingAd(null)}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 px-4 py-6 backdrop-blur-[6px]"
          >
            <form
              onSubmit={handleResubmitRejectedAd}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter flex max-h-[90dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-[28px] text-foreground"
            >
              <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
                <div>
                  <h3 className="text-[17px] font-bold">Edit &amp; Resubmit Ad</h3>
                  <p className="text-[12px] text-foreground/60">
                    No extra payment required — updates go straight back to Admin review.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingAd(null)}
                  className="liquid-glass-chip flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[13px]"
                >
                  ✕
                </button>
              </div>

              <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
                {editingAd.rejection_reason && (
                  <div className="rounded-[14px] border border-red-500/25 bg-red-500/10 px-3.5 py-2.5 text-[12.5px] text-red-500">
                    <strong>Admin Reason:</strong> {editingAd.rejection_reason}
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Sponsor / Brand Name
                  </label>
                  <input
                    type="text"
                    required
                    value={editSponsorName}
                    onChange={(e) => setEditSponsorName(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Headline
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    maxLength={260}
                    value={editBody}
                    onChange={(e) => setEditBody(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                      Button Text
                    </label>
                    <input
                      type="text"
                      value={editCtaLabel}
                      onChange={(e) => setEditCtaLabel(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                      Destination Link
                    </label>
                    <input
                      type="text"
                      value={editCtaUrl}
                      onChange={(e) => setEditCtaUrl(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[12px] font-medium text-foreground/65">
                    Replace Banner Image (optional)
                  </label>
                  <label className="flex cursor-pointer items-center justify-center rounded-[14px] border border-dashed border-border-subtle bg-foreground/[0.03] px-4 py-3 text-[13px] font-medium hover:bg-foreground/[0.06]">
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setEditImageFile(f);
                        if (f) setEditRemoveImage(false);
                        e.target.value = "";
                      }}
                    />
                    <span>
                      {editImageFile ? editImageFile.name : "Choose new banner image"}
                    </span>
                  </label>
                  {(editingAd.image_url || editImageFile) && !editRemoveImage && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditImageFile(null);
                        setEditRemoveImage(true);
                      }}
                      className="mt-1.5 cursor-pointer text-[12px] text-red-500 hover:underline"
                    >
                      Remove banner image
                    </button>
                  )}
                </div>

                <AdLivePreview
                  placement={editingAd.placement}
                  sponsorName={editSponsorName}
                  title={editTitle}
                  body={editBody}
                  ctaLabel={editCtaLabel}
                  imageUrl={
                    editImagePreviewUrl ||
                    (editRemoveImage ? null : editingAd.image_url)
                  }
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setEditingAd(null)}
                  className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEditAd}
                  className="cursor-pointer rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background active:scale-95 disabled:opacity-50"
                >
                  {savingEditAd ? "Resubmitting…" : "Resubmit for Review"}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 z-[150] -translate-x-1/2">
          <div className="liquid-glass-strong whitespace-nowrap rounded-full px-4 py-2.5 text-[13px] font-semibold text-foreground shadow-lg">
            {toast}
          </div>
        </div>
      )}
    </main>
  );
}
