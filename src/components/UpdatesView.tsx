"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import LiquidGlassSelect from "@/components/LiquidGlassSelect";
import {
  FUTIA_SCHOOLS,
  STUDENT_LEVELS,
  type FutianUser,
} from "@/lib/futiaSchools";

export type UpdateCategory =
  | "general"
  | "academic"
  | "exams"
  | "memo"
  | "events";

export interface UpdateItem {
  id: string;
  title: string;
  body?: string;
  imageUrl?: string;
  category: UpdateCategory;
  audience: "everyone" | "targeted";
  schoolCode?: string;
  schoolCodes?: string[];
  departmentCode?: string;
  departmentCodes?: string[];
  level?: number;
  levels?: number[];
  postedBy: string;
  posterRole: "Admin" | "Contributor";
  createdAt: number;
  isUrgent?: boolean;
  popupExpiresAt?: string | null;
}

type UpdateSort = "newest" | "oldest" | "unread";
type UpdateScope = "for-you" | "all";

interface UpdatesViewProps {
  items: UpdateItem[];
  readIds: string[];
  currentUser: FutianUser | null;
  initialOpenUpdateId?: string | null;
  onClearInitialOpen?: () => void;
  onMarkRead: (id: string) => void;
  onOpenAuth: (mode: "login" | "signup") => void;
}

const UPDATE_CATEGORY_LABELS: Record<UpdateCategory, string> = {
  general: "General / Campus",
  academic: "Academic / Classes",
  exams: "Exams & Deadlines",
  memo: "Internal Memo",
  events: "Events",
};

const SORT_OPTIONS: { value: UpdateSort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "unread", label: "Unread first" },
];

function formatAudienceLabel(item: UpdateItem): string {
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

function formatUpdateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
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

export default function UpdatesView({
  items,
  readIds,
  currentUser,
  initialOpenUpdateId = null,
  onClearInitialOpen,
  onMarkRead,
  onOpenAuth,
}: UpdatesViewProps) {
  const [scope, setScope] = useState<UpdateScope>(currentUser ? "for-you" : "all");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<UpdateSort>("newest");

  // Filters
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [filterSchool, setFilterSchool] = useState<string>("all");
  const [filterDepartment, setFilterDepartment] = useState<string>("all");
  const [filterLevel, setFilterLevel] = useState<string>("all");

  // Modals
  const [sortOpen, setSortOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [selectedUpdate, setSelectedUpdate] = useState<UpdateItem | null>(null);

  const sortPresence = useModalPresence(sortOpen, 200);
  const filterPresence = useModalPresence(filterOpen, 200);
  const detailPresence = useModalPresence(Boolean(selectedUpdate), 200);

  const [renderedUpdate, setRenderedUpdate] = useState<UpdateItem | null>(null);
  useEffect(() => {
    if (selectedUpdate) {
      setRenderedUpdate(selectedUpdate);
    }
  }, [selectedUpdate]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (selectedUpdate) {
        e.stopPropagation();
        setSelectedUpdate(null);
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
  }, [filterOpen, selectedUpdate, sortOpen]);

  const readSet = useMemo(() => new Set(readIds), [readIds]);

  const selectedSchoolObj = useMemo(
    () => FUTIA_SCHOOLS.find((s) => s.code === filterSchool) ?? null,
    [filterSchool]
  );

  const activeFilterCount =
    (filterStatus !== "all" ? 1 : 0) +
    (filterCategory !== "all" ? 1 : 0) +
    (filterSchool !== "all" ? 1 : 0) +
    (filterDepartment !== "all" ? 1 : 0) +
    (filterLevel !== "all" ? 1 : 0);

  const resetFilters = () => {
    setFilterStatus("all");
    setFilterCategory("all");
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

      const isRead = readSet.has(item.id);
      if (filterStatus === "unread" && isRead) return false;
      if (filterStatus === "read" && !isRead) return false;
      if (filterCategory !== "all" && item.category !== filterCategory) return false;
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
        (item.body?.toLowerCase().includes(q) ?? false) ||
        UPDATE_CATEGORY_LABELS[item.category].toLowerCase().includes(q) ||
        item.postedBy.toLowerCase().includes(q)
      );
    });

    return [...matches].sort((a, b) => {
      if (sortBy === "unread") {
        const aUnread = !readSet.has(a.id);
        const bUnread = !readSet.has(b.id);
        if (aUnread !== bUnread) return aUnread ? -1 : 1;
      }
      if (sortBy === "oldest") return a.createdAt - b.createdAt;
      return b.createdAt - a.createdAt;
    });
  }, [
    currentUser,
    filterCategory,
    filterDepartment,
    filterLevel,
    filterSchool,
    filterStatus,
    items,
    query,
    readSet,
    scope,
    sortBy,
  ]);

  const handleOpenUpdate = (item: UpdateItem) => {
    onMarkRead(item.id);
    setSelectedUpdate(item);
  };

  // Auto-open the exact update modal when tapped from phone/browser notification bar
  useEffect(() => {
    if (!initialOpenUpdateId) return;
    const target = items.find((i) => i.id === initialOpenUpdateId);
    if (!target) return;
    onMarkRead(target.id);
    setSelectedUpdate(target);
    onClearInitialOpen?.();
  }, [initialOpenUpdateId, items, onMarkRead, onClearInitialOpen]);

  return (
    <div className="pointer-events-auto absolute inset-0 z-10 flex flex-col">
      {/* Top Updates Header & Controls */}
      <div
        className="mx-auto w-full max-w-[640px] shrink-0 px-4"
        style={{
          paddingTop: "max(1rem, env(safe-area-inset-top))",
        }}
      >
        {/* Title bar aligned with the top-left menu orb */}
        <div className="flex h-12 items-center justify-center">
          <h1 className="text-[17px] font-bold tracking-tight text-foreground">
            Updates
          </h1>
        </div>

        {/* Quick Action Switcher: For You (first) | All */}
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
              placeholder="Search updates..."
              aria-label="Search updates"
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
            aria-label="Sort updates"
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
            aria-label="Filter updates"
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

        {/* Active filter pills summary */}
        {activeFilterCount > 0 && (
          <div className="no-scrollbar mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {filterStatus !== "all" && (
              <span className="liquid-glass-chip shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium capitalize text-foreground/80">
                {filterStatus}
              </span>
            )}
            {filterCategory !== "all" && (
              <span className="liquid-glass-chip shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-foreground/80">
                {UPDATE_CATEGORY_LABELS[filterCategory as UpdateCategory]}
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

      {/* Scrollable Updates Feed (strictly blank when no updates exist yet) */}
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
                Log in or sign up so FUTIAN can filter updates specifically for your School, Department, and Level.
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
            filteredItems.map((item) => {
              const isUnread = !readSet.has(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleOpenUpdate(item)}
                  className="chat-bubble-user flex w-full cursor-pointer items-center gap-3.5 rounded-[20px] px-4 py-3.5 text-left transition-transform duration-150 hover:scale-[1.005] active:scale-[0.99]"
                >
                  <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full liquid-glass-chip text-foreground/85">
                    {item.imageUrl ? (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="3" y="3" width="18" height="18" rx="3" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <path d="m21 15-5-5L5 21" />
                      </svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                      </svg>
                    )}
                    {isUnread && (
                      <span
                        aria-label="New update"
                        className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-accent ring-2 ring-background"
                      />
                    )}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-semibold text-foreground">
                        {item.title}
                      </span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-foreground/55">
                      <span>{UPDATE_CATEGORY_LABELS[item.category]}</span>
                      <span>·</span>
                      <span>{formatAudienceLabel(item)}</span>
                      <span>·</span>
                      <span>{formatUpdateTime(item.createdAt)}</span>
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
              );
            })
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
            aria-label="Sort updates"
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
            aria-label="Filter updates"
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
              } flex max-h-[min(82%,580px)] w-full max-w-[420px] flex-col overflow-hidden rounded-[26px] text-foreground`}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
                <span className="text-[16px] font-semibold text-foreground">
                  Filter updates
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
                    Status
                  </span>
                  <LiquidGlassSelect
                    label="Status"
                    placeholder="All"
                    value={filterStatus}
                    onChange={setFilterStatus}
                    options={[
                      { value: "all", label: "All updates" },
                      { value: "unread", label: "Unread only" },
                      { value: "read", label: "Read" },
                    ]}
                  />
                </div>

                <div>
                  <span className="mb-1.5 block text-[12.5px] font-medium text-foreground/75">
                    Category
                  </span>
                  <LiquidGlassSelect
                    label="Category"
                    placeholder="All categories"
                    value={filterCategory}
                    onChange={setFilterCategory}
                    options={[
                      { value: "all", label: "All categories" },
                      { value: "general", label: "General / Campus" },
                      { value: "academic", label: "Academic / Classes" },
                      { value: "exams", label: "Exams & Deadlines" },
                      { value: "memo", label: "Internal Memo" },
                      { value: "events", label: "Events" },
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

      {/* Update Detail Liquid Glass Modal (with bottom Close button) */}
      {detailPresence.rendered &&
        renderedUpdate &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={renderedUpdate.title}
            onClick={() => setSelectedUpdate(null)}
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
              } flex max-h-[min(84%,600px)] w-full max-w-[480px] flex-col overflow-hidden rounded-[26px] text-foreground`}
            >
              <div className="shrink-0 border-b border-border-subtle px-5 py-4">
                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] font-medium text-foreground/60">
                  <span className="liquid-glass-chip rounded-full px-2.5 py-0.5 text-foreground/80">
                    {UPDATE_CATEGORY_LABELS[renderedUpdate.category]}
                  </span>
                  <span className="liquid-glass-chip rounded-full px-2.5 py-0.5 text-foreground/80">
                    {formatAudienceLabel(renderedUpdate)}
                  </span>
                </div>
                <h2 className="mt-2 text-[18px] font-bold tracking-tight text-foreground">
                  {renderedUpdate.title}
                </h2>
                <p className="mt-1 text-[12px] text-foreground/55">
                  Posted by {renderedUpdate.postedBy} ({renderedUpdate.posterRole}) ·{" "}
                  {formatUpdateTime(renderedUpdate.createdAt)}
                </p>
              </div>

              <div className="composer-scroll flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
                {renderedUpdate.imageUrl && (
                  <div className="overflow-hidden rounded-[18px] border border-border-subtle bg-background/40">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={renderedUpdate.imageUrl}
                      alt={renderedUpdate.title}
                      className="max-h-[340px] w-full object-contain"
                    />
                  </div>
                )}

                {renderedUpdate.body && (
                  <p className="text-[14.5px] leading-relaxed text-foreground/90 whitespace-pre-wrap">
                    {renderedUpdate.body}
                  </p>
                )}
              </div>

              {/* Bottom Close button */}
              <div className="flex shrink-0 items-center justify-center border-t border-border-subtle px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setSelectedUpdate(null)}
                  className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background transition-transform duration-150 active:scale-[0.98]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
