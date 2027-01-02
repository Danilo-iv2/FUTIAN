export interface FutiaDepartment {
  name: string;
  code: string;
}

export interface FutiaSchool {
  name: string;
  code: string;
  departments: FutiaDepartment[];
}

export const FUTIA_SCHOOLS: FutiaSchool[] = [
  {
    name: "School of Agriculture",
    code: "SAGR",
    departments: [
      { name: "Agriculture", code: "AGR" },
      { name: "Food Science Technology", code: "FST" },
    ],
  },
  {
    name: "School of Computing and Information Technology",
    code: "SCIT",
    departments: [
      { name: "Computer Science", code: "CSC" },
      { name: "Cybersecurity", code: "CYB" },
      { name: "Library and Information Technology", code: "LIT" },
      { name: "Software Engineering", code: "SEN" },
    ],
  },
  {
    name: "School of Engineering and Engineering Technology",
    code: "SEET",
    departments: [
      { name: "Aerospace Engineering", code: "ASE" },
      { name: "Biomedical Engineering", code: "BME" },
      { name: "Chemical Engineering", code: "CE" },
      { name: "Computer Engineering", code: "CPE" },
      { name: "Civil and Environmental Engineering", code: "CEE" },
      { name: "Electrical and Electronics Engineering", code: "EEE" },
      { name: "Materials and Metallurgical Engineering", code: "MME" },
      { name: "Mechanical Engineering", code: "MEE" },
      { name: "Mechatronics Engineering", code: "MCE" },
      { name: "Petroleum and Gas Engineering", code: "PGE" },
    ],
  },
  {
    name: "School of Environmental Science and Technology",
    code: "SEST",
    departments: [
      { name: "Architecture", code: "ARC" },
      { name: "Building Technology", code: "BLD" },
      { name: "Environmental Management Technology", code: "EMT" },
      { name: "Estate Management", code: "ESM" },
      { name: "Naval Architecture", code: "NAR" },
      { name: "Quantity Surveying", code: "QSV" },
    ],
  },
  {
    name: "School of Health Technology",
    code: "SHET",
    departments: [
      { name: "Environmental Health Science", code: "EHS" },
      { name: "Health Information Management", code: "HIM" },
      { name: "Community Health Science", code: "CHS" },
    ],
  },
  {
    name: "School of Management Technology",
    code: "SMAT",
    departments: [
      { name: "Accounting", code: "ACC" },
      { name: "Business Management", code: "BUM" },
      { name: "Tourism and Hospitality Management", code: "THM" },
      { name: "Transportation Management Technology", code: "TMT" },
    ],
  },
  {
    name: "School of Pure and Applied Sciences",
    code: "SPAS",
    departments: [
      { name: "Biochemistry", code: "BCH" },
      { name: "Biotechnology", code: "BTG" },
      { name: "Chemistry", code: "CHM" },
      { name: "Industrial Chemistry", code: "ICH" },
      { name: "Mathematics and Statistics", code: "MTS" },
      { name: "Microbiology", code: "MCB" },
      { name: "Physics", code: "PHY" },
    ],
  },
];

export interface UserCustomLimits {
  codeId?: string;
  code?: string;
  dailyAiLimit?: number;
  allowLibraryDownload?: boolean;
  hideAds?: boolean;
  maxDevices?: number;
}

export interface FutianUser {
  id: string;
  surname: string;
  firstName?: string;
  middleName?: string;
  otherNames: string;
  dateOfBirth?: string; // YYYY-MM-DD
  age: number;
  email: string;
  admissionYear: number;
  level: number;
  schoolCode: string;
  schoolName: string;
  departmentCode: string;
  departmentName: string;
  regNumber: string;
  password: string;
  role?: "student" | "contributor" | "advertiser" | "admin";
  contributorStatus?: "pending" | "approved" | "rejected" | "suspended" | null;
  contributorCategory?: "student" | "staff" | "others" | null;
  contributorNote?: string | null;
  plan?: "free" | "premium";
  planExpiresAt?: string | null;
  customLimits?: UserCustomLimits | null;
  suspended?: boolean;
  createdAt: number;
}

export function getUserFirstName(user: FutianUser): string {
  if (user.firstName) return user.firstName;
  return (user.otherNames || "").trim().split(/\s+/)[0] || "";
}

export function getUserMiddleName(user: FutianUser): string {
  if (typeof user.middleName === "string") return user.middleName;
  const parts = (user.otherNames || "").trim().split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : "";
}

export function getUserFullName(user: FutianUser): string {
  return [user.surname, getUserFirstName(user), getUserMiddleName(user)]
    .filter(Boolean)
    .join(" ");
}

export function getUserShortName(user: FutianUser): string {
  return [user.surname, getUserFirstName(user)].filter(Boolean).join(" ");
}

export const DOB_MONTHS = [
  { value: "1", label: "January" },
  { value: "2", label: "February" },
  { value: "3", label: "March" },
  { value: "4", label: "April" },
  { value: "5", label: "May" },
  { value: "6", label: "June" },
  { value: "7", label: "July" },
  { value: "8", label: "August" },
  { value: "9", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
] as const;

export function getDaysInMonth(month: number, year: number): number {
  if (!month) return 31;
  const safeYear = year || 2000;
  return new Date(safeYear, month, 0).getDate();
}

export function calculateAgeFromDob(
  day: number,
  month: number,
  year: number,
  now = new Date()
): number {
  let age = now.getFullYear() - year;
  const currentMonth = now.getMonth() + 1;
  const currentDay = now.getDate();
  if (currentMonth < month || (currentMonth === month && currentDay < day)) {
    age -= 1;
  }
  return age;
}

export function formatDobDisplay(iso?: string): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const monthLabel = DOB_MONTHS[m - 1]?.label ?? String(m);
  return `${d} ${monthLabel} ${y}`;
}

export const STUDENT_LEVELS = [100, 200, 300, 400, 500] as const;

export function getCurrentAcademicYear(now = new Date()): number {
  const currentYear = now.getFullYear();
  return now.getMonth() >= 7 ? currentYear : currentYear - 1;
}

export function getExpectedLevelForYear(
  admissionYear: number,
  now = new Date()
): number {
  return (getCurrentAcademicYear(now) - admissionYear + 1) * 100;
}

/**
 * Returns selectable admission years starting from 2023.
 * A new academic year (e.g. 2027) unlocks automatically starting in August (month index 7).
 */
export function getAvailableAdmissionYears(now = new Date()): number[] {
  const startYear = 2023;
  const maxYear = getCurrentAcademicYear(now);
  const safeMax = Math.max(startYear, maxYear);
  const years: number[] = [];
  for (let y = safeMax; y >= startYear; y--) {
    years.push(y);
  }
  return years;
}

export function validateEmail(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return "Please enter your email address.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
    return "Enter a valid email address with @ and a domain (e.g. name@example.com).";
  }
  return null;
}

export function validatePassword(password: string): string | null {
  if (password.length < 6) {
    return "Password must be at least 6 characters.";
  }
  if (password.trim().length === 0) {
    return "Password cannot be only spaces.";
  }
  if (/ {2,}/.test(password)) {
    return "Password cannot contain multiple spaces in a row.";
  }
  if (/^\s|\s$/.test(password)) {
    return "Password cannot start or end with a space.";
  }
  return null;
}

export function formatRegSuffix(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 4);
  if (!digits) return "";
  return digits.length < 3 ? digits.padStart(3, "0") : digits;
}

export const ACCOUNTS_STORAGE_KEY = "futian-accounts";
export const CURRENT_USER_STORAGE_KEY = "futian-current-user";

export function loadStoredAccounts(): FutianUser[] {
  try {
    const raw = window.localStorage.getItem(ACCOUNTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FutianUser[]) : [];
  } catch {
    return [];
  }
}

export function saveStoredAccounts(accounts: FutianUser[]) {
  try {
    window.localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(accounts));
  } catch {
    // ignore storage errors
  }
}

export function loadCurrentUser(): FutianUser | null {
  try {
    const raw = window.localStorage.getItem(CURRENT_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FutianUser;
    return parsed && typeof parsed.email === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveCurrentUser(user: FutianUser | null) {
  try {
    if (user) {
      window.localStorage.setItem(CURRENT_USER_STORAGE_KEY, JSON.stringify(user));
    } else {
      window.localStorage.removeItem(CURRENT_USER_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}
