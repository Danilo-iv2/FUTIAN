"use client";

import { useMemo, useState } from "react";
import LiquidGlassSelect from "@/components/LiquidGlassSelect";
import { updateProfileInSupabase } from "@/lib/futianDb";
import {
  DOB_MONTHS,
  FUTIA_SCHOOLS,
  STUDENT_LEVELS,
  calculateAgeFromDob,
  formatRegSuffix,
  getAvailableAdmissionYears,
  getDaysInMonth,
  getExpectedLevelForYear,
  getUserFirstName,
  getUserMiddleName,
  loadStoredAccounts,
  saveCurrentUser,
  saveStoredAccounts,
  validateEmail,
  type FutianUser,
} from "@/lib/futiaSchools";

interface EditProfileFormProps {
  user: FutianUser;
  onCancel: () => void;
  onSaved: (updated: FutianUser) => void;
}

export default function EditProfileForm({
  user,
  onCancel,
  onSaved,
}: EditProfileFormProps) {
  const [dobInitYear, dobInitMonth, dobInitDay] = useMemo(() => {
    if (!user.dateOfBirth) return ["", "", ""];
    const parts = user.dateOfBirth.split("-");
    return [
      parts[0] ? String(Number(parts[0])) : "",
      parts[1] ? String(Number(parts[1])) : "",
      parts[2] ? String(Number(parts[2])) : "",
    ];
  }, [user.dateOfBirth]);

  const initialRegSuffix = useMemo(() => {
    const parts = (user.regNumber || "").split("/");
    return parts.length >= 4 ? parts[3] : "";
  }, [user.regNumber]);

  const [surname, setSurname] = useState(user.surname);
  const [firstName, setFirstName] = useState(getUserFirstName(user));
  const [middleName, setMiddleName] = useState(getUserMiddleName(user));
  const [email, setEmail] = useState(user.email);
  const [dobDay, setDobDay] = useState(dobInitDay);
  const [dobMonth, setDobMonth] = useState(dobInitMonth);
  const [dobYear, setDobYear] = useState(dobInitYear);
  const [admissionYear, setAdmissionYear] = useState(String(user.admissionYear));
  const [level, setLevel] = useState(String(user.level || ""));
  const [schoolCode, setSchoolCode] = useState(user.schoolCode);
  const [departmentCode, setDepartmentCode] = useState(user.departmentCode);
  const [regSuffix, setRegSuffix] = useState(initialRegSuffix);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const admissionYears = useMemo(() => getAvailableAdmissionYears(), []);
  const dobYearOptions = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const list: { value: string; label: string }[] = [];
    for (let y = currentYear - 14; y >= currentYear - 65; y--) {
      list.push({ value: String(y), label: String(y) });
    }
    return list;
  }, []);

  const maxDays = useMemo(
    () => getDaysInMonth(Number(dobMonth) || 1, Number(dobYear) || 2000),
    [dobMonth, dobYear]
  );

  const dobDayOptions = useMemo(
    () =>
      Array.from({ length: maxDays }, (_, idx) => ({
        value: String(idx + 1),
        label: String(idx + 1),
      })),
    [maxDays]
  );

  const dobMonthOptions = useMemo(
    () => DOB_MONTHS.map((m) => ({ value: m.value, label: m.label })),
    []
  );

  const computedAge = useMemo(() => {
    if (!dobDay || !dobMonth || !dobYear) return user.age;
    return calculateAgeFromDob(Number(dobDay), Number(dobMonth), Number(dobYear));
  }, [dobDay, dobMonth, dobYear, user.age]);

  const selectedSchool = useMemo(
    () => FUTIA_SCHOOLS.find((s) => s.code === schoolCode) ?? null,
    [schoolCode]
  );

  const schoolOptions = useMemo(
    () =>
      FUTIA_SCHOOLS.map((s) => ({
        value: s.code,
        label: s.name,
        badge: s.code,
      })),
    []
  );

  const departmentOptions = useMemo(
    () =>
      (selectedSchool?.departments ?? []).map((d) => ({
        value: d.code,
        label: d.name,
        badge: d.code,
      })),
    [selectedSchool]
  );

  const yearOptions = useMemo(
    () => admissionYears.map((y) => ({ value: String(y), label: String(y) })),
    [admissionYears]
  );

  const levelOptions = useMemo(
    () =>
      STUDENT_LEVELS.map((lvl) => ({
        value: String(lvl),
        label: `${lvl} Level`,
      })),
    []
  );

  const regPrefix = useMemo(() => {
    const yy = admissionYear ? admissionYear.slice(-2) : "__";
    const sc = schoolCode || "____";
    const dp = departmentCode || "___";
    return `${yy}/${sc}/${dp}/`;
  }, [admissionYear, schoolCode, departmentCode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);

    const cleanSurname = surname.trim();
    const cleanFirst = firstName.trim();
    const cleanMiddle = middleName.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanSurname) {
      setError("Surname is required.");
      return;
    }
    if (!cleanFirst) {
      setError("First name is required.");
      return;
    }
    if (!cleanMiddle) {
      setError("Middle name is required.");
      return;
    }

    const emailErr = validateEmail(cleanEmail);
    if (emailErr) {
      setError(emailErr);
      return;
    }

    let nextDobIso = user.dateOfBirth;
    let nextAge = user.age;
    if (dobDay || dobMonth || dobYear) {
      if (!dobDay || !dobMonth || !dobYear) {
        setError("Please complete your Date of Birth (Day, Month, and Year).");
        return;
      }
      const d = Number(dobDay);
      const m = Number(dobMonth);
      const y = Number(dobYear);
      const age = calculateAgeFromDob(d, m, y);
      if (age < 14 || age > 70) {
        setError("Please select a valid Date of Birth.");
        return;
      }
      nextDobIso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      nextAge = age;
    }

    if (!admissionYear) {
      setError("Please select your Year of Admission.");
      return;
    }
    const yearNum = Number(admissionYear);
    if (!level) {
      setError("Please select your Level.");
      return;
    }
    const levelNum = Number(level);
    const expectedLevel = getExpectedLevelForYear(yearNum);
    if (levelNum !== expectedLevel) {
      setError(
        `Year of admission ${yearNum} corresponds to ${expectedLevel} Level.`
      );
      return;
    }

    if (!selectedSchool) {
      setError("Please select your School / Faculty.");
      return;
    }
    const selectedDept = selectedSchool.departments.find(
      (d) => d.code === departmentCode
    );
    if (!selectedDept) {
      setError("Please select your Department.");
      return;
    }

    const cleanSuffix = formatRegSuffix(regSuffix);
    if (!cleanSuffix) {
      setError("Please enter your Reg Number digits (e.g. 001).");
      return;
    }

    const fullRegNumber = `${String(yearNum).slice(-2)}/${selectedSchool.code}/${selectedDept.code}/${cleanSuffix}`;

    const updatedUser: FutianUser = {
      ...user,
      surname: cleanSurname,
      firstName: cleanFirst,
      middleName: cleanMiddle,
      otherNames: `${cleanFirst} ${cleanMiddle}`.trim(),
      email: cleanEmail,
      dateOfBirth: nextDobIso,
      age: nextAge,
      admissionYear: yearNum,
      level: levelNum,
      schoolCode: selectedSchool.code,
      schoolName: selectedSchool.name,
      departmentCode: selectedDept.code,
      departmentName: selectedDept.name,
      regNumber: fullRegNumber,
    };

    setSaving(true);
    try {
      const { user: savedUser, error: saveErr } = await updateProfileInSupabase(updatedUser);
      if (saveErr || !savedUser) {
        setError(saveErr || "Could not save profile changes.");
        return;
      }
      onSaved(savedUser);
    } catch {
      setError("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "w-full rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2.5 text-[14px] text-foreground placeholder:text-foreground/40 outline-none transition-colors focus:border-foreground/35";

  return (
    <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3.5">
      {error && (
        <div className="rounded-[14px] border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[13px] font-medium text-red-500">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label className="text-[12px] font-medium text-foreground/65">
          Surname
        </label>
        <input
          type="text"
          value={surname}
          onChange={(e) => setSurname(e.target.value)}
          placeholder="Surname"
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-[12px] font-medium text-foreground/65">
          First Name
        </label>
        <input
          type="text"
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
          placeholder="First name"
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-[12px] font-medium text-foreground/65">
          Middle Name
        </label>
        <input
          type="text"
          value={middleName}
          onChange={(e) => setMiddleName(e.target.value)}
          placeholder="Middle name"
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-[12px] font-medium text-foreground/65">
          Email
        </label>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@example.com"
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <label className="text-[12px] font-medium text-foreground/65">
            Date of Birth
          </label>
          <span className="text-[11.5px] font-medium text-foreground/55">
            Age: {computedAge}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <LiquidGlassSelect
            value={dobDay}
            onChange={setDobDay}
            options={dobDayOptions}
            placeholder="Day"
            label="Birth Day"
          />
          <LiquidGlassSelect
            value={dobMonth}
            onChange={(nextMonth) => {
              setDobMonth(nextMonth);
              const cap = getDaysInMonth(Number(nextMonth) || 1, Number(dobYear) || 2000);
              if (dobDay && Number(dobDay) > cap) setDobDay(String(cap));
            }}
            options={dobMonthOptions}
            placeholder="Month"
            label="Birth Month"
          />
          <LiquidGlassSelect
            value={dobYear}
            onChange={(nextYear) => {
              setDobYear(nextYear);
              const cap = getDaysInMonth(Number(dobMonth) || 1, Number(nextYear) || 2000);
              if (dobDay && Number(dobDay) > cap) setDobDay(String(cap));
            }}
            options={dobYearOptions}
            placeholder="Year"
            label="Birth Year"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label className="text-[12px] font-medium text-foreground/65">
            Year of Admission
          </label>
          <LiquidGlassSelect
            value={admissionYear}
            onChange={(val) => {
              setAdmissionYear(val);
              const expected = getExpectedLevelForYear(Number(val));
              if (STUDENT_LEVELS.includes(expected as (typeof STUDENT_LEVELS)[number])) {
                setLevel(String(expected));
              }
            }}
            options={yearOptions}
            placeholder="Select year"
            label="Year of Admission"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[12px] font-medium text-foreground/65">
            Level
          </label>
          <LiquidGlassSelect
            value={level}
            onChange={setLevel}
            options={levelOptions}
            placeholder="Select level"
            label="Student Level"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-[12px] font-medium text-foreground/65">
          School / Faculty
        </label>
        <LiquidGlassSelect
          value={schoolCode}
          onChange={(val) => {
            setSchoolCode(val);
            setDepartmentCode("");
          }}
          options={schoolOptions}
          placeholder="Select School / Faculty"
          label="School / Faculty"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-[12px] font-medium text-foreground/65">
          Department
        </label>
        <LiquidGlassSelect
          value={departmentCode}
          onChange={setDepartmentCode}
          options={departmentOptions}
          placeholder={
            selectedSchool ? "Select Department" : "Select School / Faculty first"
          }
          label="Department"
          disabled={!selectedSchool}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-[12px] font-medium text-foreground/65">
          Reg Number
        </label>
        <div className="flex items-center overflow-hidden rounded-[14px] border border-border-subtle bg-foreground/[0.04] focus-within:border-foreground/35">
          <span className="select-none border-r border-border-subtle bg-foreground/[0.04] px-3 py-2.5 font-mono text-[13px] font-medium text-foreground/70">
            {regPrefix}
          </span>
          <input
            type="text"
            inputMode="numeric"
            value={regSuffix}
            onChange={(e) =>
              setRegSuffix(e.target.value.replace(/\D/g, "").slice(0, 4))
            }
            placeholder="001"
            className="min-w-0 flex-1 bg-transparent px-3 py-2.5 font-mono text-[14px] text-foreground placeholder:text-foreground/35 outline-none"
          />
        </div>
      </div>

      <div className="mt-2 flex items-center justify-end gap-2 border-t border-border-subtle pt-3">
        <button
          type="button"
          onClick={onCancel}
          className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium text-foreground/80 transition-transform hover:text-foreground active:scale-95"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="cursor-pointer rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background transition-transform active:scale-95 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
