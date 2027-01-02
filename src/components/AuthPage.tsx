"use client";

import { useEffect, useMemo, useState } from "react";
import LiquidGlassSelect from "@/components/LiquidGlassSelect";
import LegalModal from "@/components/LegalModal";
import type { LegalDocType } from "@/lib/futianLegal";
import {
  checkAvailabilityInSupabase,
  signInWithSupabase,
  signUpWithSupabase,
} from "@/lib/futianDb";
import {
  DOB_MONTHS,
  FUTIA_SCHOOLS,
  STUDENT_LEVELS,
  calculateAgeFromDob,
  formatRegSuffix,
  getAvailableAdmissionYears,
  getDaysInMonth,
  getExpectedLevelForYear,
  loadCurrentUser,
  loadStoredAccounts,
  saveCurrentUser,
  saveStoredAccounts,
  validateEmail,
  validatePassword,
  type FutianUser,
} from "@/lib/futiaSchools";

export type AuthViewMode = "login" | "signup" | "forgot";

interface AuthPageProps {
  initialMode: AuthViewMode;
  closing?: boolean;
  showWatermark?: boolean;
  onModeChange?: (mode: AuthViewMode) => void;
  onClose: () => void;
  onAuthSuccess: (user: FutianUser) => void;
}

export default function AuthPage({
  initialMode,
  closing = false,
  showWatermark = true,
  onModeChange,
  onClose,
  onAuthSuccess,
}: AuthPageProps) {
  const [mode, setMode] = useState<AuthViewMode>(initialMode);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
    setInfoMessage(null);
  }, [initialMode]);

  // Login state
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Forgot password state
  const [forgotStep, setForgotStep] = useState<"email" | "code" | "reset">("email");
  const [forgotEmail, setForgotEmail] = useState("");
  const [generatedCode, setGeneratedCode] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  // Sign up state
  const [surname, setSurname] = useState("");
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [dobDay, setDobDay] = useState("");
  const [dobMonth, setDobMonth] = useState("");
  const [dobYear, setDobYear] = useState("");
  const [email, setEmail] = useState("");
  const [admissionYear, setAdmissionYear] = useState("");
  const [level, setLevel] = useState("");
  const [schoolCode, setSchoolCode] = useState("");
  const [departmentCode, setDepartmentCode] = useState("");
  const [regSuffix, setRegSuffix] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [signupStep, setSignupStep] = useState<"details" | "verify">("details");
  const [verifyDocFile, setVerifyDocFile] = useState<File | null>(null);
  const [verifyingDoc, setVerifyingDoc] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const admissionYears = useMemo(() => getAvailableAdmissionYears(), []);

  const dobYears = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const years: number[] = [];
    for (let y = currentYear - 14; y >= currentYear - 70; y--) {
      years.push(y);
    }
    return years;
  }, []);

  const dobDaysCount = useMemo(
    () => getDaysInMonth(Number(dobMonth), Number(dobYear)),
    [dobMonth, dobYear]
  );

  const dobDays = useMemo(
    () => Array.from({ length: dobDaysCount }, (_, i) => i + 1),
    [dobDaysCount]
  );

  const computedAge = useMemo(() => {
    if (!dobDay || !dobMonth || !dobYear) return null;
    return calculateAgeFromDob(Number(dobDay), Number(dobMonth), Number(dobYear));
  }, [dobDay, dobMonth, dobYear]);

  const expectedLevel = useMemo(() => {
    if (!admissionYear) return null;
    return getExpectedLevelForYear(Number(admissionYear));
  }, [admissionYear]);

  const levelMismatchMessage = useMemo(() => {
    if (!admissionYear || !level || expectedLevel === null) return null;
    if (Number(level) !== expectedLevel) {
      return `Year of admission ${admissionYear} corresponds to ${expectedLevel} Level (you selected ${level} Level).`;
    }
    return null;
  }, [admissionYear, level, expectedLevel]);

  const selectedSchool = useMemo(
    () => FUTIA_SCHOOLS.find((s) => s.code === schoolCode) ?? null,
    [schoolCode]
  );

  const selectedDepartment = useMemo(
    () =>
      selectedSchool?.departments.find((d) => d.code === departmentCode) ?? null,
    [selectedSchool, departmentCode]
  );

  const regPrefix = useMemo(() => {
    const yy = admissionYear ? admissionYear.slice(-2) : "__";
    const sc = schoolCode || "____";
    const dc = departmentCode || "___";
    return `${yy}/${sc}/${dc}/`;
  }, [admissionYear, schoolCode, departmentCode]);

  const isPrefixReady = Boolean(admissionYear && schoolCode && departmentCode);

  const switchMode = (next: AuthViewMode) => {
    setMode(next);
    setError(null);
    setInfoMessage(null);
    if (next === "forgot") {
      setForgotStep("email");
      setCodeInput("");
      setResetPassword("");
      setResetConfirmPassword("");
      if (loginEmail && !forgotEmail) {
        setForgotEmail(loginEmail);
      }
    }
    onModeChange?.(next);
  };

  const handleSendResetCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setInfoMessage(null);

    const emailErr = validateEmail(forgotEmail);
    if (emailErr) {
      setError(emailErr);
      return;
    }

    const normalized = forgotEmail.trim().toLowerCase();
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalized }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Could not send verification code.");
        return;
      }
      setGeneratedCode("sent");
      setCodeInput("");
      setForgotStep("code");
      setInfoMessage(
        data.message || `A 6-digit verification code has been sent to ${normalized}.`
      );
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyResetCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const cleanCode = codeInput.replace(/\D/g, "");
    if (cleanCode.length !== 6) {
      setError("Please enter the 6-digit verification code.");
      return;
    }

    const normalized = forgotEmail.trim().toLowerCase();
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalized, code: cleanCode }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Invalid or expired verification code.");
        return;
      }
      setInfoMessage(null);
      setForgotStep("reset");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompletePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const passErr = validatePassword(resetPassword);
    if (passErr) {
      setError(passErr);
      return;
    }
    if (resetPassword !== resetConfirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    const normalized = forgotEmail.trim().toLowerCase();
    const cleanCode = codeInput.replace(/\D/g, "");
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: normalized,
          code: cleanCode,
          newPassword: resetPassword,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error || "Could not reset password. Request a new code.");
        return;
      }

      setLoginEmail(normalized);
      setLoginPassword("");
      setResetPassword("");
      setResetConfirmPassword("");
      setCodeInput("");
      setMode("login");
      onModeChange?.("login");
      setInfoMessage("Password reset successfully. You can now log in.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const emailErr = validateEmail(loginEmail);
    if (emailErr) {
      setError(emailErr);
      return;
    }
    if (!loginPassword) {
      setError("Please enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      const { user, error: loginErr } = await signInWithSupabase(
        loginEmail,
        loginPassword
      );
      if (loginErr || !user) {
        setError(loginErr || "Incorrect email or password.");
        return;
      }
      onAuthSuccess(user);
    } catch {
      setError("Could not log in right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    const cleanSurname = surname.trim();
    if (!cleanSurname) {
      setError("Please enter your surname.");
      return;
    }
    if (/\s/.test(cleanSurname)) {
      setError("Surname should be a single name.");
      return;
    }

    const cleanFirstName = firstName.trim();
    if (!cleanFirstName) {
      setError("Please enter your first name.");
      return;
    }
    if (/\s/.test(cleanFirstName)) {
      setError("First name should be a single name.");
      return;
    }

    const cleanMiddleName = middleName.trim();
    if (!cleanMiddleName) {
      setError("Please enter your middle name.");
      return;
    }
    if (/\s/.test(cleanMiddleName)) {
      setError("Middle name should be a single name.");
      return;
    }

    const cleanOtherNames = [cleanFirstName, cleanMiddleName]
      .filter(Boolean)
      .join(" ");

    if (!dobDay || !dobMonth || !dobYear || computedAge === null) {
      setError("Please select your complete date of birth (day, month, and year).");
      return;
    }

    if (computedAge < 14 || computedAge > 80) {
      setError("Please enter a valid date of birth.");
      return;
    }

    const emailErr = validateEmail(email);
    if (emailErr) {
      setError(emailErr);
      return;
    }

    if (!admissionYear) {
      setError("Please select your year of admission.");
      return;
    }

    if (!level) {
      setError("Please select your level.");
      return;
    }

    const expected = getExpectedLevelForYear(Number(admissionYear));
    if (Number(level) !== expected) {
      setError(
        `Your selected level (${level} Level) does not match your year of admission (${admissionYear} → ${expected} Level).`
      );
      return;
    }

    if (!selectedSchool) {
      setError("Please select your School / Faculty.");
      return;
    }

    if (!selectedDepartment) {
      setError("Please select your Department.");
      return;
    }

    const formattedSuffix = formatRegSuffix(regSuffix);
    if (!formattedSuffix) {
      setError("Please enter your registration number digits.");
      return;
    }

    const passErr = validatePassword(password);
    if (passErr) {
      setError(passErr);
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    const fullRegNumber = `${admissionYear.slice(-2)}/${selectedSchool.code}/${selectedDepartment.code}/${formattedSuffix}`;
    const normalizedEmail = email.trim().toLowerCase();

    // Step 1: Validate availability first, then advance to FUTIA Student Document Verification
    if (signupStep === "details") {
      setSubmitting(true);
      try {
        const avail = await checkAvailabilityInSupabase(normalizedEmail, fullRegNumber);
        if (avail.error) {
          setError(avail.error);
          return;
        }
        if (avail.emailTaken) {
          setError("An account with this email already exists. Please log in.");
          return;
        }
        if (avail.regNumberTaken) {
          setError("This Registration Number is already linked to another FUTIAN account.");
          return;
        }
        setSignupStep("verify");
      } catch {
        setError("Network error while checking availability. Please try again.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Step 2: Verify uploaded FUTIA ID card / Portal screenshot / Digital Fee Receipt PDF
    if (!verifyDocFile) {
      setError("Please upload your FUTIA ID card, portal screenshot, or digital school fee receipt.");
      return;
    }

    const isoDob = `${dobYear}-${dobMonth.padStart(2, "0")}-${dobDay.padStart(2, "0")}`;

    setVerifyingDoc(true);
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("file", verifyDocFile);
      fd.append("regNumber", fullRegNumber);
      fd.append("surname", cleanSurname);
      fd.append("firstName", cleanFirstName);

      const vRes = await fetch("/api/auth/verify-student-doc", {
        method: "POST",
        body: fd,
      });
      const vData = (await vRes.json().catch(() => ({}))) as {
        verified?: boolean;
        reason?: string;
      };

      if (!vRes.ok || !vData.verified) {
        setError(
          vData.reason ||
            "Document verification failed. Please upload a clear FUTIA ID card, portal screenshot, or digital fee receipt."
        );
        return;
      }

      const { user, error: signUpErr } = await signUpWithSupabase({
        surname: cleanSurname,
        firstName: cleanFirstName,
        middleName: cleanMiddleName,
        email: normalizedEmail,
        dateOfBirth: isoDob,
        admissionYear: Number(admissionYear),
        level: Number(level),
        schoolCode: selectedSchool.code,
        schoolName: selectedSchool.name,
        departmentCode: selectedDepartment.code,
        departmentName: selectedDepartment.name,
        regNumber: fullRegNumber,
        password,
      });

      if (signUpErr || !user) {
        setError(signUpErr || "Could not create account. Please try again.");
        return;
      }

      onAuthSuccess(user);
    } catch {
      setError("Network error during verification. Please try again.");
    } finally {
      setVerifyingDoc(false);
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full rounded-[16px] border border-border-subtle bg-background/60 px-3.5 py-2.5 text-[15px] text-foreground outline-none transition-colors placeholder:text-foreground/40 focus:border-foreground/35";
  const labelClass =
    "mb-1.5 block px-0.5 text-[12.5px] font-medium text-foreground/75";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === "login" ? "Log in to FUTIAN" : "Sign up for FUTIAN"}
      className={`${
        closing ? "modal-backdrop-exit" : "modal-backdrop-enter"
      } fixed inset-x-0 z-50 flex flex-col overflow-hidden bg-background text-foreground`}
      style={{
        top: "var(--vvt, 0px)",
        height: "var(--vvh, 100dvh)",
      }}
    >
      {/* Subtle 45-degree FUTIAN watermark background */}
      <div
        aria-hidden="true"
        className={`watermark-mask pointer-events-none absolute inset-0 z-0 overflow-hidden transition-opacity duration-300 ${
          showWatermark ? "opacity-100" : "opacity-0"
        }`}
      >
        <div className="absolute inset-[-18%]">
          <svg
            className="watermark-breathe h-full w-full text-foreground"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <pattern
                id="futian-auth-watermark"
                width="104"
                height="28"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(-45)"
              >
                <text
                  x="0"
                  y="20"
                  fill="currentColor"
                  fontFamily="var(--font-sans), Arial, Helvetica, sans-serif"
                  fontWeight="700"
                  fontSize="18"
                  letterSpacing="0.16em"
                >
                  FUTIAN
                </text>
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#futian-auth-watermark)" />
          </svg>
        </div>
      </div>

      {/* Top Bar */}
      <header
        className="relative z-10 flex shrink-0 items-center justify-between px-4 pb-2"
        style={{
          paddingTop: "max(1rem, env(safe-area-inset-top))",
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Back to FUTIAN"
          className="liquid-glass-capsule-btn flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[14px] font-medium text-foreground transition-transform duration-150 active:scale-95"
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          <span>Back</span>
        </button>

        <span className="font-sans text-[15px] font-black tracking-[0.14em] text-foreground">
          FUTIAN
        </span>

        <div className="w-[74px]" aria-hidden="true" />
      </header>

      {/* Scrollable centered full-page form container */}
      <div
        className="composer-scroll relative z-10 flex-1 overflow-y-auto px-4 py-4 sm:py-8"
        style={{
          paddingBottom: "max(2rem, env(safe-area-inset-bottom))",
        }}
      >
        <div
          className={`${
            closing ? "edit-modal-exit" : "edit-modal-enter"
          } liquid-glass-strong mx-auto w-full max-w-[480px] rounded-[28px] p-5 sm:p-7`}
        >
          {/* Mode Switcher */}
          {mode !== "forgot" && (
            <div className="mb-6 grid grid-cols-2 gap-1 rounded-full border border-border-subtle bg-foreground/[0.05] p-1">
              <button
                type="button"
                onClick={() => switchMode("login")}
                className={`cursor-pointer rounded-full py-2 text-[14px] font-semibold transition-all duration-150 ${
                  mode === "login"
                    ? "bg-foreground text-background shadow-sm"
                    : "text-foreground/70 hover:text-foreground"
                }`}
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => switchMode("signup")}
                className={`cursor-pointer rounded-full py-2 text-[14px] font-semibold transition-all duration-150 ${
                  mode === "signup"
                    ? "bg-foreground text-background shadow-sm"
                    : "text-foreground/70 hover:text-foreground"
                }`}
              >
                Sign Up
              </button>
            </div>
          )}

          <div className="mb-5">
            <h1 className="text-[22px] font-bold tracking-tight text-foreground">
              {mode === "login"
                ? "Welcome back"
                : mode === "signup"
                  ? "Create your FUTIAN account"
                  : forgotStep === "email"
                    ? "Reset your password"
                    : forgotStep === "code"
                      ? "Enter 6-digit code"
                      : "Set a new password"}
            </h1>
            <p className="mt-1 text-[13.5px] text-foreground/60">
              {mode === "login"
                ? "Sign in with your email and password."
                : mode === "signup"
                  ? "Enter your student details to get started."
                  : forgotStep === "email"
                    ? "Enter your account email and we will send a 6-digit verification code."
                    : forgotStep === "code"
                      ? `Enter the 6-digit code sent to ${forgotEmail.trim()}.`
                      : "Choose a new password for your FUTIAN account."}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="danger-text mb-4 rounded-[16px] border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] font-medium"
            >
              {error}
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              className="mb-4 rounded-[16px] border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-300"
            >
              {infoMessage}
            </div>
          )}

          {mode === "forgot" ? (
            forgotStep === "email" ? (
              <form onSubmit={handleSendResetCode} noValidate className="flex flex-col gap-4">
                <div>
                  <label htmlFor="futian-forgot-email" className={labelClass}>
                    Email
                  </label>
                  <input
                    id="futian-forgot-email"
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="name@example.com"
                    autoComplete="email"
                    className={inputClass}
                  />
                </div>

                <button
                  type="submit"
                  className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-3 text-[15px] font-semibold text-background transition-transform duration-150 active:scale-[0.98]"
                >
                  Send Code
                </button>

                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className="cursor-pointer text-center text-[13px] font-medium text-foreground/65 transition-colors hover:text-foreground"
                >
                  Back to Log In
                </button>
              </form>
            ) : forgotStep === "code" ? (
              <form onSubmit={handleVerifyResetCode} noValidate className="flex flex-col gap-4">
                <div>
                  <label htmlFor="futian-reset-code" className={labelClass}>
                    6-Digit Verification Code
                  </label>
                  <input
                    id="futian-reset-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={codeInput}
                    onChange={(e) =>
                      setCodeInput(e.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                    placeholder="000000"
                    className={`${inputClass} text-center font-mono text-[20px] tracking-[0.35em]`}
                  />
                </div>

                <button
                  type="submit"
                  className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-3 text-[15px] font-semibold text-background transition-transform duration-150 active:scale-[0.98]"
                >
                  Proceed
                </button>

                <div className="flex items-center justify-between px-1 text-[13px]">
                  <button
                    type="button"
                    onClick={() => {
                      setForgotStep("email");
                      setError(null);
                      setInfoMessage(null);
                    }}
                    className="cursor-pointer font-medium text-foreground/65 hover:text-foreground"
                  >
                    Change email
                  </button>
                  <button
                    type="button"
                    onClick={handleSendResetCode}
                    className="cursor-pointer font-semibold text-foreground underline underline-offset-2"
                  >
                    Resend code
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleCompletePasswordReset} noValidate className="flex flex-col gap-3.5">
                <div>
                  <label htmlFor="futian-new-password" className={labelClass}>
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      id="futian-new-password"
                      type={showResetPassword ? "text" : "password"}
                      value={resetPassword}
                      onChange={(e) => setResetPassword(e.target.value)}
                      placeholder="Min. 6 characters"
                      autoComplete="new-password"
                      className={`${inputClass} pr-11`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPassword((prev) => !prev)}
                      aria-label={showResetPassword ? "Hide password" : "Show password"}
                      className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-foreground/55 transition-colors hover:text-foreground"
                    >
                      {showResetPassword ? (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                          <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="futian-new-confirm-password" className={labelClass}>
                    Retype New Password
                  </label>
                  <div className="relative">
                    <input
                      id="futian-new-confirm-password"
                      type={showResetConfirmPassword ? "text" : "password"}
                      value={resetConfirmPassword}
                      onChange={(e) => setResetConfirmPassword(e.target.value)}
                      placeholder="Retype new password"
                      autoComplete="new-password"
                      className={`${inputClass} pr-11`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetConfirmPassword((prev) => !prev)}
                      aria-label={
                        showResetConfirmPassword ? "Hide password" : "Show password"
                      }
                      className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-foreground/55 transition-colors hover:text-foreground"
                    >
                      {showResetConfirmPassword ? (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                          <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      ) : (
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="mt-2 w-full cursor-pointer rounded-full bg-foreground py-3 text-[15px] font-semibold text-background transition-transform duration-150 active:scale-[0.98]"
                >
                  Reset Password
                </button>
              </form>
            )
          ) : mode === "login" ? (
            <form onSubmit={handleLoginSubmit} noValidate className="flex flex-col gap-4">
              <div>
                <label htmlFor="futian-login-email" className={labelClass}>
                  Email
                </label>
                <input
                  id="futian-login-email"
                  type="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="futian-login-password" className={labelClass}>
                  Password
                </label>
                <div className="relative">
                  <input
                    id="futian-login-password"
                    type={showLoginPassword ? "text" : "password"}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    className={`${inputClass} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    aria-label={showLoginPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-foreground/55 transition-colors hover:text-foreground"
                  >
                    {showLoginPassword ? (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
                <div className="mt-1.5 flex justify-end px-0.5">
                  <button
                    type="button"
                    onClick={() => switchMode("forgot")}
                    className="cursor-pointer text-[12.5px] font-medium text-foreground/65 transition-colors hover:text-foreground"
                  >
                    Forgot password?
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-3 text-[15px] font-semibold text-background transition-transform duration-150 active:scale-[0.98]"
              >
                Log In
              </button>

              <p className="text-center text-[13px] text-foreground/60">
                Don&apos;t have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signup")}
                  className="cursor-pointer font-semibold text-foreground underline underline-offset-2"
                >
                  Sign Up
                </button>
              </p>
            </form>
          ) : (
            <form onSubmit={handleSignupSubmit} noValidate className="flex flex-col gap-3.5">
              <div className={signupStep === "verify" ? "hidden" : "flex flex-col gap-3.5"}>
              {/* Surname */}
              <div>
                <label htmlFor="futian-surname" className={labelClass}>
                  Surname
                </label>
                <input
                  id="futian-surname"
                  type="text"
                  value={surname}
                  onChange={(e) => setSurname(e.target.value)}
                  placeholder="e.g. Okonkwo"
                  autoComplete="family-name"
                  className={inputClass}
                />
              </div>

              {/* First Name */}
              <div>
                <label htmlFor="futian-first-name" className={labelClass}>
                  First Name
                </label>
                <input
                  id="futian-first-name"
                  type="text"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="e.g. Daniel"
                  autoComplete="given-name"
                  className={inputClass}
                />
              </div>

              {/* Middle Name */}
              <div>
                <label htmlFor="futian-middle-name" className={labelClass}>
                  Middle Name
                </label>
                <input
                  id="futian-middle-name"
                  type="text"
                  value={middleName}
                  onChange={(e) => setMiddleName(e.target.value)}
                  placeholder="e.g. Chidi"
                  autoComplete="additional-name"
                  className={inputClass}
                />
              </div>

              {/* Email */}
              <div>
                <label htmlFor="futian-signup-email" className={labelClass}>
                  Email
                </label>
                <input
                  id="futian-signup-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  autoComplete="email"
                  className={inputClass}
                />
              </div>

              {/* Date of Birth (auto-calculates Age) */}
              <div>
                <div className="mb-1.5 flex items-center justify-between px-0.5">
                  <span className="text-[12.5px] font-medium text-foreground/75">
                    Date of Birth
                  </span>
                  {computedAge !== null && (
                    <span className="liquid-glass-chip rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold text-foreground">
                      Age: {computedAge}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <LiquidGlassSelect
                    id="futian-dob-day"
                    label="Day"
                    placeholder="Day"
                    value={dobDay}
                    onChange={setDobDay}
                    options={dobDays.map((d) => ({
                      value: String(d),
                      label: String(d).padStart(2, "0"),
                    }))}
                  />
                  <LiquidGlassSelect
                    id="futian-dob-month"
                    label="Month"
                    placeholder="Month"
                    value={dobMonth}
                    onChange={(nextMonth) => {
                      setDobMonth(nextMonth);
                      const maxDays = getDaysInMonth(Number(nextMonth), Number(dobYear));
                      if (dobDay && Number(dobDay) > maxDays) {
                        setDobDay(String(maxDays));
                      }
                    }}
                    options={DOB_MONTHS.map((m) => ({
                      value: m.value,
                      label: m.label,
                    }))}
                  />
                  <LiquidGlassSelect
                    id="futian-dob-year"
                    label="Year"
                    placeholder="Year"
                    value={dobYear}
                    onChange={(nextYear) => {
                      setDobYear(nextYear);
                      const maxDays = getDaysInMonth(Number(dobMonth), Number(nextYear));
                      if (dobDay && Number(dobDay) > maxDays) {
                        setDobDay(String(maxDays));
                      }
                    }}
                    options={dobYears.map((yr) => ({
                      value: String(yr),
                      label: String(yr),
                    }))}
                  />
                </div>
              </div>

              {/* Year of Admission */}
              <div>
                <label htmlFor="futian-admission-year" className={labelClass}>
                  Year of Admission
                </label>
                <LiquidGlassSelect
                  id="futian-admission-year"
                  label="Year of Admission"
                  placeholder="Select year"
                  value={admissionYear}
                  onChange={setAdmissionYear}
                  options={admissionYears.map((yr) => ({
                    value: String(yr),
                    label: String(yr),
                  }))}
                />
              </div>

              {/* Level */}
              <div>
                <label htmlFor="futian-level" className={labelClass}>
                  Level
                </label>
                <LiquidGlassSelect
                  id="futian-level"
                  label="Select Level"
                  placeholder="Select level"
                  value={level}
                  onChange={setLevel}
                  options={STUDENT_LEVELS.map((lvl) => ({
                    value: String(lvl),
                    label: `${lvl} Level`,
                  }))}
                />
                {levelMismatchMessage && (
                  <p className="danger-text mt-1 px-0.5 text-[12px] font-medium">
                    {levelMismatchMessage}
                  </p>
                )}
              </div>

              {/* School / Faculty */}
              <div>
                <label htmlFor="futian-school" className={labelClass}>
                  School / Faculty
                </label>
                <LiquidGlassSelect
                  id="futian-school"
                  label="School / Faculty"
                  placeholder="Select School / Faculty"
                  value={schoolCode}
                  onChange={(next) => {
                    setSchoolCode(next);
                    setDepartmentCode("");
                  }}
                  options={FUTIA_SCHOOLS.map((school) => ({
                    value: school.code,
                    label: school.name,
                    badge: school.code,
                  }))}
                />
              </div>

              {/* Department */}
              <div>
                <label htmlFor="futian-department" className={labelClass}>
                  Department
                </label>
                <LiquidGlassSelect
                  id="futian-department"
                  label="Department"
                  placeholder={
                    selectedSchool
                      ? "Select Department"
                      : "Select School / Faculty first"
                  }
                  value={departmentCode}
                  disabled={!selectedSchool}
                  onChange={setDepartmentCode}
                  options={(selectedSchool?.departments ?? []).map((dept) => ({
                    value: dept.code,
                    label: dept.name,
                    badge: dept.code,
                  }))}
                />
              </div>

              {/* Auto-prefixed Reg Number */}
              <div>
                <label htmlFor="futian-reg-suffix" className={labelClass}>
                  Reg Number
                </label>
                <div className="flex items-center overflow-hidden rounded-[16px] border border-border-subtle bg-background/60 transition-colors focus-within:border-foreground/35">
                  <span className="shrink-0 select-none border-r border-border-subtle bg-foreground/[0.05] px-3 py-2.5 font-mono text-[14px] font-semibold tracking-tight text-foreground/80">
                    {regPrefix}
                  </span>
                  <input
                    id="futian-reg-suffix"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    disabled={!isPrefixReady}
                    value={regSuffix}
                    onChange={(e) =>
                      setRegSuffix(e.target.value.replace(/\D/g, "").slice(0, 4))
                    }
                    onBlur={() => {
                      if (regSuffix) {
                        setRegSuffix(formatRegSuffix(regSuffix));
                      }
                    }}
                    placeholder={isPrefixReady ? "001" : "Select year, school & dept"}
                    className="min-w-0 flex-1 bg-transparent px-3 py-2.5 font-mono text-[15px] text-foreground outline-none placeholder:font-sans placeholder:text-[13.5px] placeholder:text-foreground/40 disabled:cursor-not-allowed disabled:opacity-50"
                  />
                </div>
                {isPrefixReady && regSuffix && (
                  <p className="mt-1 px-0.5 font-mono text-[12px] text-foreground/60">
                    Full Reg No: {regPrefix}
                    {formatRegSuffix(regSuffix)}
                  </p>
                )}
              </div>

              {/* Password */}
              <div>
                <label htmlFor="futian-signup-password" className={labelClass}>
                  Password
                </label>
                <div className="relative">
                  <input
                    id="futian-signup-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 6 characters"
                    autoComplete="new-password"
                    className={`${inputClass} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-foreground/55 transition-colors hover:text-foreground"
                  >
                    {showPassword ? (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
                <p className="mt-1 px-0.5 text-[11.5px] text-foreground/50">
                  At least 6 characters (letters, numbers, or symbols; no repeated spaces).
                </p>
              </div>

              {/* Retype Password */}
              <div>
                <label htmlFor="futian-confirm-password" className={labelClass}>
                  Retype Password
                </label>
                <div className="relative">
                  <input
                    id="futian-confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Retype your password"
                    autoComplete="new-password"
                    className={`${inputClass} pr-11`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword ? "Hide password" : "Show password"
                    }
                    className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-foreground/55 transition-colors hover:text-foreground"
                  >
                    {showConfirmPassword ? (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                        <line x1="1" y1="1" x2="23" y2="23" />
                      </svg>
                    ) : (
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
              </div>

              {signupStep === "verify" ? (
                <div className="flex flex-col gap-4">
                  <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.04] p-3.5 text-[13px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        Step 2 of 2 · Verify Student Identity
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setSignupStep("details");
                        }}
                        className="cursor-pointer text-[12px] font-medium text-accent underline underline-offset-2"
                      >
                        Edit details
                      </button>
                    </div>
                    <p className="mt-1.5 text-[12.5px] text-foreground/75">
                      {surname.trim()} {firstName.trim()} {middleName.trim()} ·{" "}
                      <span className="font-mono font-semibold text-foreground">
                        {admissionYear.slice(-2)}/{schoolCode}/{departmentCode}/
                        {formatRegSuffix(regSuffix)}
                      </span>
                    </p>
                  </div>

                  <div className="rounded-[16px] border border-border-subtle bg-background/50 p-3.5 text-[12.5px] leading-relaxed text-foreground/75">
                    <p className="font-semibold text-foreground">
                      Upload any ONE official FUTIA document:
                    </p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4">
                      <li>Photo of your <strong>FUTIA Student ID Card</strong></li>
                      <li>Screenshot of your <strong>FUTIA Portal Basic Profile</strong> (portal.futia.edu.ng)</li>
                      <li><strong>Digital School Fee Receipt</strong> (PDF or screenshot)</li>
                    </ul>
                    <p className="mt-2 text-[11.5px] text-foreground/55">
                      No handwritten notes or plain typed text. Your document is checked instantly to prevent duplicate accounts and is <strong>never stored</strong>.
                    </p>
                  </div>

                  <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[18px] border border-dashed border-foreground/25 bg-foreground/[0.03] px-4 py-6 text-center transition-colors hover:border-foreground/45 hover:bg-foreground/[0.06]">
                    <span className="liquid-glass-chip flex h-11 w-11 items-center justify-center rounded-full text-foreground/80">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="17 8 12 3 7 8" />
                        <line x1="12" y1="3" x2="12" y2="15" />
                      </svg>
                    </span>
                    <span className="text-[14px] font-semibold text-foreground">
                      {verifyDocFile ? "Change document" : "Tap to upload ID card, screenshot, or PDF"}
                    </span>
                    <span className="text-[11.5px] text-foreground/55">
                      JPG, PNG, WebP, or PDF (max 10 MB)
                    </span>
                    <input
                      type="file"
                      accept="image/*,.pdf,application/pdf"
                      onChange={(e) => {
                        setError(null);
                        setVerifyDocFile(e.target.files?.[0] ?? null);
                      }}
                      className="sr-only"
                    />
                  </label>

                  {verifyDocFile && (
                    <div className="flex items-center justify-between gap-2 rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2.5 text-[12.5px]">
                      <span className="truncate font-medium text-foreground">
                        {verifyDocFile.name}{" "}
                        <span className="text-foreground/55">
                          ({Math.max(1, Math.round(verifyDocFile.size / 1024))} KB)
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setVerifyDocFile(null)}
                        className="shrink-0 cursor-pointer text-[12px] font-semibold text-red-500 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || verifyingDoc || !verifyDocFile}
                    className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-3 text-[15px] font-semibold text-background transition-transform duration-150 active:scale-[0.98] disabled:opacity-50"
                  >
                    {verifyingDoc
                      ? "Verifying FUTIA document…"
                      : submitting
                        ? "Creating account…"
                        : "Verify & Create Account"}
                  </button>
                </div>
              ) : (
                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-2 w-full cursor-pointer rounded-full bg-foreground py-3 text-[15px] font-semibold text-background transition-transform duration-150 active:scale-[0.98] disabled:opacity-50"
                >
                  {submitting ? "Checking details…" : "Continue to Verification"}
                </button>
              )}

              <p className="text-center text-[11.5px] leading-relaxed text-foreground/55">
                By creating an account, you agree to FUTIAN&apos;s{" "}
                <button
                  type="button"
                  onClick={() => setLegalDoc("terms")}
                  className="cursor-pointer font-medium text-foreground/85 underline underline-offset-2 hover:text-foreground"
                >
                  Terms of Use
                </button>{" "}
                and{" "}
                <button
                  type="button"
                  onClick={() => setLegalDoc("privacy")}
                  className="cursor-pointer font-medium text-foreground/85 underline underline-offset-2 hover:text-foreground"
                >
                  Privacy Policy
                </button>
                . FUTIAN is an independent student-built platform, not officially affiliated with FUTIA.
              </p>

              <p className="text-center text-[13px] text-foreground/60">
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("login")}
                  className="cursor-pointer font-semibold text-foreground underline underline-offset-2"
                >
                  Log In
                </button>
              </p>
            </form>
          )}
        </div>
      </div>

      <LegalModal
        docType={legalDoc}
        onChangeDoc={setLegalDoc}
        onClose={() => setLegalDoc(null)}
      />
    </div>
  );
}
