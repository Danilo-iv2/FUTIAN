"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import LiquidGlassSelect from "@/components/LiquidGlassSelect";
import {
  FUTIA_SCHOOLS,
  STUDENT_LEVELS,
  type FutianUser,
} from "@/lib/futiaSchools";
import { requestLibraryDownloadInSupabase } from "@/lib/futianDb";

export type LibraryMaterialType =
  | "document"
  | "image"
  | "text"
  | "video"
  | "audio";

export interface LibraryAttachment {
  name: string;
  url: string;
  sizeBytes?: number;
  type: "document" | "image" | "video" | "audio";
}

export interface LibraryItem {
  id: string;
  title: string;
  description: string;
  type: LibraryMaterialType;
  audience: "everyone" | "targeted";
  schoolCode?: string;
  schoolName?: string;
  schoolCodes?: string[];
  departmentCode?: string;
  departmentName?: string;
  departmentCodes?: string[];
  level?: number;
  levels?: number[];
  uploadedBy: string;
  uploaderRole: "Admin" | "Contributor";
  fileUrl?: string;
  fileName?: string;
  fileSize?: string;
  files?: LibraryAttachment[];
  textContent?: string;
  createdAt: number;
}

type LibrarySort = "newest" | "oldest" | "az" | "za";
type LibraryScope = "for-you" | "all";

interface LibraryViewProps {
  items: LibraryItem[];
  currentUser: FutianUser | null;
  canDownload?: boolean;
  freeDailyDownloadLimit?: number;
  premiumFeeNgn?: number;
  premiumDays?: number;
  onOpenAuth: (mode: "login" | "signup") => void;
  onOpenSubscription?: () => void;
}

const MATERIAL_TYPE_LABELS: Record<LibraryMaterialType, string> = {
  document: "Document / PDF",
  image: "Image",
  text: "Text",
  video: "Video",
  audio: "Audio",
};

const SORT_OPTIONS: { value: LibrarySort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "az", label: "Title (A–Z)" },
  { value: "za", label: "Title (Z–A)" },
];

function renderMaterialIcon(type: LibraryMaterialType) {
  switch (type) {
    case "document":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="8" y1="13" x2="16" y2="13" />
          <line x1="8" y1="17" x2="13" y2="17" />
        </svg>
      );
    case "image":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <path d="m21 15-5-5L5 21" />
        </svg>
      );
    case "text":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 6h16" />
          <path d="M4 12h16" />
          <path d="M4 18h10" />
        </svg>
      );
    case "video":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="2" y="5" width="15" height="14" rx="2.5" />
          <path d="m17 10 5-3v10l-5-3z" />
        </svg>
      );
    case "audio":
      return (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        </svg>
      );
  }
}

function formatAudienceLabel(item: LibraryItem): string {
  if (item.audience === "everyone") return "Everyone";
  const parts: string[] = [];
  const schools = item.schoolCodes?.length
    ? item.schoolCodes
    : item.schoolCode
      ? [item.schoolCode]
      : [];
  const depts = item.departmentCodes?.length
    ? item.departmentCodes
    : item.departmentCode
      ? [item.departmentCode]
      : [];
  const lvls = item.levels?.length
    ? item.levels
    : item.level
      ? [item.level]
      : [];
  if (schools.length > 0) parts.push(schools.join(", "));
  if (depts.length > 0) parts.push(depts.join(", "));
  if (lvls.length > 0) parts.push(lvls.map((l) => `${l}L`).join(", "));
  return parts.length > 0 ? parts.join(" · ") : "Targeted";
}

function useModalPresence(isOpen: boolean, durationMs = 200) {
  const [rendered, setRendered] = useState(isOpen);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const t = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, durationMs);
    return () => window.clearTimeout(t);
  }, [isOpen, rendered, durationMs]);

  return { rendered, closing };
}

export default function LibraryView({
  items,
  currentUser,
  canDownload = false,
  freeDailyDownloadLimit = 1,
  premiumFeeNgn = 5000,
  premiumDays = 30,
  onOpenAuth,
  onOpenSubscription,
}: LibraryViewProps) {
  const [scope, setScope] = useState<LibraryScope>(currentUser ? "for-you" : "all");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<LibrarySort>("newest");

  // Filters
  const [filterType, setFilterType] = useState<string>("all");
  const [filterSchool, setFilterSchool] = useState<string>("all");
  const [filterDepartment, setFilterDepartment] = useState<string>("all");
  const [filterLevel, setFilterLevel] = useState<string>("all");

  // Modals
  const [sortOpen, setSortOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<LibraryItem | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadingBusy, setDownloadingBusy] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  const sortPresence = useModalPresence(sortOpen, 200);
  const filterPresence = useModalPresence(filterOpen, 200);
  const detailPresence = useModalPresence(Boolean(selectedItem), 200);

  // Keep last selected item visible during modal exit animation
  const [renderedItem, setRenderedItem] = useState<LibraryItem | null>(null);
  useEffect(() => {
    if (selectedItem) {
      setRenderedItem(selectedItem);
    }
  }, [selectedItem]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (selectedItem) {
        e.stopPropagation();
        setSelectedItem(null);
      } else if (filterOpen) {
        e.stopPropagation();
        setFilterOpen(false);
      } else if (sortOpen) {
        e.stopPropagation();
        setSortOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [filterOpen, selectedItem, sortOpen]);

  const selectedSchoolObj = useMemo(
    () => FUTIA_SCHOOLS.find((s) => s.code === filterSchool) ?? null,
    [filterSchool]
  );

  const activeFilterCount =
    (filterType !== "all" ? 1 : 0) +
    (filterSchool !== "all" ? 1 : 0) +
    (filterDepartment !== "all" ? 1 : 0) +
    (filterLevel !== "all" ? 1 : 0);

  const resetFilters = () => {
    setFilterType("all");
    setFilterSchool("all");
    setFilterDepartment("all");
    setFilterLevel("all");
  };

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();

    const matches = items.filter((item) => {
      const itemSchools = item.schoolCodes?.length
        ? item.schoolCodes
        : item.schoolCode
          ? [item.schoolCode]
          : [];
      const itemDepts = item.departmentCodes?.length
        ? item.departmentCodes
        : item.departmentCode
          ? [item.departmentCode]
          : [];
      const itemLevels = item.levels?.length
        ? item.levels
        : item.level
          ? [item.level]
          : [];

      // Quick-action "For You" scope matches materials for Everyone OR the signed-in student's school/dept/level
      if (scope === "for-you") {
        if (!currentUser) return false;
        if (item.audience === "targeted") {
          if (itemSchools.length > 0 && !itemSchools.includes(currentUser.schoolCode)) {
            return false;
          }
          if (itemDepts.length > 0 && !itemDepts.includes(currentUser.departmentCode)) {
            return false;
          }
          if (
            itemLevels.length > 0 &&
            currentUser.level &&
            !itemLevels.includes(currentUser.level)
          ) {
            return false;
          }
        }
      }

      if (filterType !== "all" && item.type !== filterType) return false;
      if (filterSchool !== "all" && !itemSchools.includes(filterSchool)) return false;
      if (filterDepartment !== "all" && !itemDepts.includes(filterDepartment)) {
        return false;
      }
      if (filterLevel !== "all" && !itemLevels.map(String).includes(filterLevel)) {
        return false;
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        (item.schoolCode?.toLowerCase().includes(q) ?? false) ||
        (item.departmentCode?.toLowerCase().includes(q) ?? false) ||
        (item.departmentName?.toLowerCase().includes(q) ?? false) ||
        item.uploadedBy.toLowerCase().includes(q)
      );
    });

    return [...matches].sort((a, b) => {
      if (sortBy === "newest") return b.createdAt - a.createdAt;
      if (sortBy === "oldest") return a.createdAt - b.createdAt;
      if (sortBy === "az") return a.title.localeCompare(b.title);
      return b.title.localeCompare(a.title);
    });
  }, [
    currentUser,
    filterDepartment,
    filterLevel,
    filterSchool,
    filterType,
    items,
    query,
    scope,
    sortBy,
  ]);

  const triggerAttachmentDownload = async (
    itemId: string,
    url: string,
    fileName: string
  ) => {
    if (downloadingBusy) return;
    setDownloadError(null);
    setDownloadingBusy(true);
    try {
      const check = await requestLibraryDownloadInSupabase(itemId);
      if (!check.allowed) {
        setDownloadError(
          check.error ||
            "Daily download limit reached. Upgrade to Premium for unlimited downloads."
        );
        return;
      }
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloadingBusy(false);
    }
  };

  const handleDownload = async (item: LibraryItem) => {
    if (downloadingBusy) return;
    setDownloadError(null);
    setDownloadingBusy(true);
    try {
      const check = await requestLibraryDownloadInSupabase(item.id);
      if (!check.allowed) {
        setDownloadError(
          check.error ||
            "Daily download limit reached. Upgrade to Premium for unlimited downloads."
        );
        return;
      }
      if (item.fileUrl) {
        const a = document.createElement("a");
        a.href = item.fileUrl;
        a.download = item.fileName || item.title;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
      if (item.type === "text" && item.textContent) {
        const blob = new Blob([`${item.title}\n\n${item.textContent}`], {
          type: "text/plain;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${item.title.replace(/[^a-z0-9-_]+/gi, "_")}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    } finally {
      setDownloadingBusy(false);
    }
  };

  const handleCopyTextItem = (item: LibraryItem) => {
    const content = item.textContent || item.description;
    if (!content) return;
    const done = () => {
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 1600);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(content).then(done).catch(done);
    } else {
      done();
    }
  };

  return (
    <div className="pointer-events-auto absolute inset-0 z-10 flex flex-col">
      {/* Top Library Header & Controls */}
      <div
        className="mx-auto w-full max-w-[640px] shrink-0 px-4"
        style={{
          paddingTop: "max(1rem, env(safe-area-inset-top))",
        }}
      >
        {/* Title bar aligned with the top-left menu orb */}
        <div className="flex h-12 items-center justify-center">
          <h1 className="text-[17px] font-bold tracking-tight text-foreground">
            Library
          </h1>
        </div>

        {/* Prominent Quick Action Switcher: For You (first) | All */}
        <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-full border border-border-subtle bg-foreground/[0.04] p-1">
          <button
            type="button"
            onClick={() => setScope("for-you")}
            className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 py-2 text-[13.5px] font-semibold transition-all duration-150 active:scale-[0.98] ${
              scope === "for-you"
                ? "bg-foreground text-background shadow-sm"
                : "text-foreground/75 hover:text-foreground"
            }`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z" />
            </svg>
            <span className="truncate">
              For You
              {currentUser?.departmentCode
                ? ` · ${currentUser.departmentCode}${currentUser.level ? ` ${currentUser.level}L` : ""}`
                : ""}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setScope("all")}
            className={`cursor-pointer rounded-full px-3 py-2 text-[13.5px] font-semibold transition-all duration-150 active:scale-[0.98] ${
              scope === "all"
                ? "bg-foreground text-background shadow-sm"
                : "text-foreground/75 hover:text-foreground"
            }`}
          >
            All
          </button>
        </div>

        {/* Search Input + Sort + Filter */}
        <div className="mt-3 flex items-center gap-2">
          <div className="liquid-glass-pill flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full px-3.5">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0 text-foreground/55"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>

            <input
              type="search"
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search materials..."
              aria-label="Search library"
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-foreground/45 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
            />

            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/55 hover:bg-foreground/10 hover:text-foreground"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            )}
          </div>

          {/* Sort Button */}
          <button
            type="button"
            onClick={() => setSortOpen(true)}
            aria-label="Sort materials"
            className="liquid-glass-capsule-btn flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-foreground transition-transform duration-150 active:scale-95"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m3 16 4 4 4-4" />
              <path d="M7 20V4" />
              <path d="m21 8-4-4-4 4" />
              <path d="M17 4v16" />
            </svg>
            <span className="hidden sm:inline">Sort</span>
          </button>

          {/* Filter Button */}
          <button
            type="button"
            onClick={() => setFilterOpen(true)}
            aria-label="Filter materials"
            className={`liquid-glass-capsule-btn relative flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-foreground transition-transform duration-150 active:scale-95 ${
              activeFilterCount > 0 ? "is-active" : ""
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
            </svg>
            <span className="hidden sm:inline">Filter</span>
            {activeFilterCount > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-[10.5px] font-bold text-background">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Active filter pills summary (only visible when filters are set) */}
        {activeFilterCount > 0 && (
          <div className="no-scrollbar mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {filterType !== "all" && (
              <span className="liquid-glass-chip shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-foreground/80">
                {MATERIAL_TYPE_LABELS[filterType as LibraryMaterialType]}
              </span>
            )}
            {filterSchool !== "all" && (
              <span className="liquid-glass-chip shrink-0 rounded-full px-2.5 py-1 font-mono text-[11.5px] font-semibold text-foreground/80">
                {filterSchool}
              </span>
            )}
            {filterDepartment !== "all" && (
              <span className="liquid-glass-chip shrink-0 rounded-full px-2.5 py-1 font-mono text-[11.5px] font-semibold text-foreground/80">
                {filterDepartment}
              </span>
            )}
            {filterLevel !== "all" && (
              <span className="liquid-glass-chip shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-foreground/80">
                {filterLevel}L
              </span>
            )}
            <button
              type="button"
              onClick={resetFilters}
              className="shrink-0 cursor-pointer px-2 py-1 text-[11.5px] font-semibold text-foreground/60 hover:text-foreground"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Materials List (strictly blank when no materials exist yet) */}
      <div
        className="composer-scroll mt-3 flex-1 overflow-y-auto px-4"
        style={{
          paddingBottom: "calc(5.5rem + env(safe-area-inset-bottom))",
        }}
      >
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-2.5">
          {scope === "for-you" && !currentUser ? (
            <div className="liquid-glass-subtle mt-4 flex flex-col items-center rounded-[24px] px-5 py-7 text-center">
              <p className="text-[14.5px] font-semibold text-foreground">
                Sign in to use For You
              </p>
              <p className="mt-1 max-w-[320px] text-[13px] text-foreground/60">
                Log in or sign up so FUTIAN can automatically match materials to your School, Department, and Level.
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenAuth("login")}
                  className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13px] font-semibold text-background transition-transform active:scale-95"
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth("signup")}
                  className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium text-foreground/85 transition-transform hover:text-foreground active:scale-95"
                >
                  Sign up
                </button>
              </div>
            </div>
          ) : filteredItems.length > 0 ? (
            filteredItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedItem(item)}
                className="chat-bubble-user flex w-full cursor-pointer items-center gap-3.5 rounded-[20px] px-4 py-3.5 text-left transition-transform duration-150 hover:scale-[1.005] active:scale-[0.99]"
              >
                <span className="liquid-glass-chip flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-foreground/85">
                  {renderMaterialIcon(item.type)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-foreground">
                    {item.title}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-foreground/55">
                    <span>{MATERIAL_TYPE_LABELS[item.type]}</span>
                    <span>·</span>
                    <span>{formatAudienceLabel(item)}</span>
                    {item.fileSize && (
                      <>
                        <span>·</span>
                        <span>{item.fileSize}</span>
                      </>
                    )}
                  </span>
                </span>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="shrink-0 text-foreground/35"
                  aria-hidden="true"
                >
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
            ))
          ) : null}
        </div>
      </div>

      {/* Sort Liquid Glass Modal */}
      {sortPresence.rendered &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Sort library"
            onClick={() => setSortOpen(false)}
            className={`${
              sortPresence.closing ? "modal-backdrop-exit" : "modal-backdrop-enter"
            } fixed inset-x-0 z-[70] flex items-center justify-center bg-black/32 px-4 py-4 backdrop-blur-[6px]`}
            style={{
              top: "var(--vvt, 0px)",
              height: "var(--vvh, 100dvh)",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`liquid-glass-strong ${
                sortPresence.closing ? "edit-modal-exit" : "edit-modal-enter"
              } w-full max-w-[340px] overflow-hidden rounded-[26px] text-foreground`}
            >
              <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3.5">
                <span className="text-[15.5px] font-semibold text-foreground">
                  Sort by
                </span>
                <button
                  type="button"
                  onClick={() => setSortOpen(false)}
                  className="cursor-pointer rounded-full px-2.5 py-1 text-[13.5px] font-medium text-foreground/65 hover:bg-foreground/8 hover:text-foreground"
                >
                  Close
                </button>
              </div>
              <div className="flex flex-col gap-0.5 p-2">
                {SORT_OPTIONS.map((opt) => {
                  const selected = sortBy === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setSortBy(opt.value);
                        setSortOpen(false);
                      }}
                      className={`flex w-full cursor-pointer items-center justify-between rounded-[14px] px-3 py-2.5 text-left text-[14px] transition-colors ${
                        selected
                          ? "bg-foreground/10 font-semibold text-foreground"
                          : "font-medium text-foreground/85 hover:bg-foreground/6"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {selected && (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Filter Liquid Glass Modal */}
      {filterPresence.rendered &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Filter library"
            onClick={() => setFilterOpen(false)}
            className={`${
              filterPresence.closing ? "modal-backdrop-exit" : "modal-backdrop-enter"
            } fixed inset-x-0 z-[65] flex items-center justify-center bg-black/32 px-4 py-4 backdrop-blur-[6px]`}
            style={{
              top: "var(--vvt, 0px)",
              height: "var(--vvh, 100dvh)",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`liquid-glass-strong ${
                filterPresence.closing ? "edit-modal-exit" : "edit-modal-enter"
              } flex max-h-[min(82%,560px)] w-full max-w-[420px] flex-col overflow-hidden rounded-[26px] text-foreground`}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
                <span className="text-[16px] font-semibold text-foreground">
                  Filter materials
                </span>
                <button
                  type="button"
                  onClick={() => setFilterOpen(false)}
                  className="cursor-pointer rounded-full px-2.5 py-1 text-[13.5px] font-medium text-foreground/65 hover:bg-foreground/8 hover:text-foreground"
                >
                  Close
                </button>
              </div>

              <div className="composer-scroll flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
                <div>
                  <span className="mb-1.5 block text-[12.5px] font-medium text-foreground/75">
                    Material Type
                  </span>
                  <LiquidGlassSelect
                    label="Material Type"
                    placeholder="All types"
                    value={filterType}
                    onChange={setFilterType}
                    options={[
                      { value: "all", label: "All types" },
                      { value: "document", label: "Document / PDF" },
                      { value: "image", label: "Image" },
                      { value: "text", label: "Text" },
                      { value: "video", label: "Video" },
                      { value: "audio", label: "Audio" },
                    ]}
                  />
                </div>

                <div>
                  <span className="mb-1.5 block text-[12.5px] font-medium text-foreground/75">
                    School / Faculty
                  </span>
                  <LiquidGlassSelect
                    label="School / Faculty"
                    placeholder="All schools"
                    value={filterSchool}
                    onChange={(next) => {
                      setFilterSchool(next);
                      setFilterDepartment("all");
                    }}
                    options={[
                      { value: "all", label: "All Schools / Faculties" },
                      ...FUTIA_SCHOOLS.map((s) => ({
                        value: s.code,
                        label: s.name,
                        badge: s.code,
                      })),
                    ]}
                  />
                </div>

                <div>
                  <span className="mb-1.5 block text-[12.5px] font-medium text-foreground/75">
                    Department
                  </span>
                  <LiquidGlassSelect
                    label="Department"
                    placeholder="All departments"
                    value={filterDepartment}
                    disabled={filterSchool === "all"}
                    onChange={setFilterDepartment}
                    options={[
                      { value: "all", label: "All Departments" },
                      ...(selectedSchoolObj?.departments ?? []).map((d) => ({
                        value: d.code,
                        label: d.name,
                        badge: d.code,
                      })),
                    ]}
                  />
                </div>

                <div>
                  <span className="mb-1.5 block text-[12.5px] font-medium text-foreground/75">
                    Level
                  </span>
                  <LiquidGlassSelect
                    label="Level"
                    placeholder="All levels"
                    value={filterLevel}
                    onChange={setFilterLevel}
                    options={[
                      { value: "all", label: "All Levels" },
                      ...STUDENT_LEVELS.map((lvl) => ({
                        value: String(lvl),
                        label: `${lvl} Level`,
                      })),
                    ]}
                  />
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border-subtle px-5 py-3.5">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium text-foreground/80 transition-transform active:scale-95"
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={() => setFilterOpen(false)}
                  className="cursor-pointer rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background transition-transform active:scale-95"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Material Detail Liquid Glass Modal */}
      {detailPresence.rendered &&
        renderedItem &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={renderedItem.title}
            onClick={() => setSelectedItem(null)}
            className={`${
              detailPresence.closing ? "modal-backdrop-exit" : "modal-backdrop-enter"
            } fixed inset-x-0 z-[70] flex items-center justify-center bg-black/32 px-4 py-4 backdrop-blur-[6px]`}
            style={{
              top: "var(--vvt, 0px)",
              height: "var(--vvh, 100dvh)",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`liquid-glass-strong ${
                detailPresence.closing ? "edit-modal-exit" : "edit-modal-enter"
              } flex max-h-[min(82%,560px)] w-full max-w-[460px] flex-col overflow-hidden rounded-[26px] text-foreground`}
            >
              <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle px-5 py-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="liquid-glass-chip flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-foreground">
                    {renderMaterialIcon(renderedItem.type)}
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[16px] font-bold text-foreground">
                      {renderedItem.title}
                    </h2>
                    <p className="text-[12px] text-foreground/55">
                      {MATERIAL_TYPE_LABELS[renderedItem.type]}
                      {renderedItem.fileSize ? ` · ${renderedItem.fileSize}` : ""}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  className="shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-[13.5px] font-medium text-foreground/65 hover:bg-foreground/8 hover:text-foreground"
                >
                  Close
                </button>
              </div>

              <div className="composer-scroll flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
                {/* Blurred image preview (lets students confirm visual content without screenshot bypass) */}
                {(() => {
                  const previewImgUrl =
                    renderedItem.type === "image" && renderedItem.fileUrl
                      ? renderedItem.fileUrl
                      : renderedItem.files?.find((f) => f.type === "image")?.url;
                  if (!previewImgUrl) return null;
                  return (
                    <div className="relative overflow-hidden rounded-[18px] border border-border-subtle bg-foreground/[0.04]">
                      <img
                        src={previewImgUrl}
                        alt=""
                        draggable={false}
                        onContextMenu={(e) => e.preventDefault()}
                        className="pointer-events-none max-h-[190px] w-full scale-105 select-none object-cover blur-[10px]"
                      />
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
                        <span className="liquid-glass-strong rounded-full px-3.5 py-1.5 text-[11.5px] font-semibold text-foreground shadow-sm">
                          Preview blurred · Download for full HD
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {renderedItem.description && (
                  <p className="text-[14px] leading-relaxed text-foreground/85 whitespace-pre-wrap">
                    {renderedItem.description}
                  </p>
                )}

                {/* Single-file info chip (filename + size) when 1 file is attached */}
                {(!renderedItem.files || renderedItem.files.length <= 1) &&
                  renderedItem.fileName && (
                    <div className="flex items-center gap-2.5 rounded-[16px] border border-border-subtle bg-foreground/[0.03] px-3.5 py-2.5">
                      <span className="liquid-glass-chip flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground/80">
                        {renderMaterialIcon(renderedItem.type)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-foreground">
                          {renderedItem.fileName}
                        </p>
                        {renderedItem.fileSize && (
                          <p className="text-[11px] text-foreground/50">
                            {renderedItem.fileSize}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                <div className="grid grid-cols-2 gap-2.5 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-3.5 text-[12.5px]">
                  <div>
                    <span className="block text-[11px] text-foreground/50">
                      For
                    </span>
                    <span className="font-medium text-foreground">
                      {formatAudienceLabel(renderedItem)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-foreground/50">
                      Uploaded by
                    </span>
                    <span className="font-medium text-foreground">
                      {renderedItem.uploadedBy} ({renderedItem.uploaderRole})
                    </span>
                  </div>
                </div>

                {/* Multi-file pack list when more than 1 file is attached */}
                {renderedItem.files && renderedItem.files.length > 1 && (
                  <div className="flex flex-col gap-2">
                    <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-foreground/50">
                      Included Files ({renderedItem.files.length})
                    </p>
                    {renderedItem.files.map((att, idx) => (
                      <div
                        key={`${att.url}-${idx}`}
                        className="flex items-center justify-between gap-2.5 rounded-[16px] border border-border-subtle bg-foreground/[0.03] px-3.5 py-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="liquid-glass-chip flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground/80">
                            {renderMaterialIcon(att.type)}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-foreground">
                              {att.name}
                            </p>
                            {typeof att.sizeBytes === "number" && att.sizeBytes > 0 && (
                              <p className="text-[11px] text-foreground/50">
                                {att.sizeBytes >= 1024 * 1024
                                  ? `${(att.sizeBytes / (1024 * 1024)).toFixed(2)} MB`
                                  : `${Math.max(1, Math.round(att.sizeBytes / 1024))} KB`}
                              </p>
                            )}
                          </div>
                        </div>
                        {(canDownload || (currentUser && freeDailyDownloadLimit > 0)) && (
                          <button
                            type="button"
                            disabled={downloadingBusy}
                            onClick={() =>
                              void triggerAttachmentDownload(
                                renderedItem.id,
                                att.url,
                                att.name
                              )
                            }
                            className="liquid-glass-chip shrink-0 cursor-pointer rounded-full px-3 py-1 text-[12px] font-semibold text-foreground active:scale-95 disabled:opacity-50"
                          >
                            Download
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {downloadError && (
                  <div className="flex flex-col gap-2 rounded-[16px] border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[12.5px] text-red-500">
                    <p className="font-medium">{downloadError}</p>
                    {onOpenSubscription && (
                      <button
                        type="button"
                        onClick={() => {
                          setDownloadError(null);
                          setSelectedItem(null);
                          onOpenSubscription();
                        }}
                        className="self-start cursor-pointer rounded-full bg-foreground px-3.5 py-1 text-[12px] font-semibold text-background"
                      >
                        Upgrade to Premium (₦{premiumFeeNgn.toLocaleString()}/{premiumDays}d)
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border-subtle px-5 py-3.5">
                {renderedItem.type === "text" && (
                  <button
                    type="button"
                    onClick={() => handleCopyTextItem(renderedItem)}
                    className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium text-foreground/85 transition-transform active:scale-95"
                  >
                    {copiedText ? "Copied" : "Copy"}
                  </button>
                )}
                {canDownload ? (
                  <button
                    type="button"
                    disabled={downloadingBusy}
                    onClick={() => {
                      if (renderedItem.files && renderedItem.files.length > 1) {
                        renderedItem.files.forEach((att, idx) => {
                          window.setTimeout(() => {
                            const a = document.createElement("a");
                            a.href = att.url;
                            a.download = att.name;
                            a.target = "_blank";
                            a.rel = "noopener noreferrer";
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                          }, idx * 250);
                        });
                      } else {
                        void handleDownload(renderedItem);
                      }
                    }}
                    className="flex cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background transition-transform active:scale-95 disabled:opacity-50"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    <span>
                      {renderedItem.files && renderedItem.files.length > 1
                        ? `Download All (${renderedItem.files.length})`
                        : "Download"}
                    </span>
                  </button>
                ) : currentUser && freeDailyDownloadLimit > 0 ? (
                  renderedItem.files && renderedItem.files.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedItem(null);
                        onOpenSubscription?.();
                      }}
                      className="flex cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 py-2 text-[12.5px] font-semibold text-background transition-transform active:scale-95"
                    >
                      <span>
                        Premium for Download All ({freeDailyDownloadLimit} free file/day above)
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={downloadingBusy}
                      onClick={() => void handleDownload(renderedItem)}
                      className="flex cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background transition-transform active:scale-95 disabled:opacity-50"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                      </svg>
                      <span>
                        {downloadingBusy
                          ? "Checking…"
                          : `Download (${freeDailyDownloadLimit} free/day)`}
                      </span>
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedItem(null);
                      if (currentUser && onOpenSubscription) {
                        onOpenSubscription();
                      } else {
                        onOpenAuth("signup");
                      }
                    }}
                    className="flex cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 py-2 text-[12.5px] font-semibold text-background transition-transform active:scale-95"
                  >
                    <span>
                      {currentUser
                        ? `Upgrade to Download (₦${premiumFeeNgn.toLocaleString()}/${premiumDays}d)`
                        : "Sign up for 1 free download/day"}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
