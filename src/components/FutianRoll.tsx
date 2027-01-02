"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { generateLiquidGlassMaps, type LiquidGlassMaps } from "@/lib/liquidGlass";
import AuthPage, { type AuthViewMode } from "@/components/AuthPage";
import LiquidGlassSelect from "@/components/LiquidGlassSelect";
import LibraryView, { type LibraryItem } from "@/components/LibraryView";
import UpdatesView, { type UpdateItem } from "@/components/UpdatesView";
import EditProfileForm from "@/components/EditProfileForm";
import LegalModal from "@/components/LegalModal";
import PasswordInput from "@/components/PasswordInput";
import ChatMessageContent from "@/components/ChatMessageContent";
import { getGuestDeviceFingerprint } from "@/lib/deviceFingerprint";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import {
  DEFAULT_PLATFORM_SETTINGS,
  changePasswordInSupabase,
  checkCurrentDeviceActiveInSupabase,
  deleteAllUserChatsInSupabase,
  deleteChatSessionInSupabase,
  deleteOwnAccountInSupabase,
  fetchCurrentSupabaseUser,
  insertChatMessageInSupabase,
  isUserPremium,
  loadPlatformSettingsFromSupabase,
  loadUserChatsFromSupabase,
  loadUserReadUpdatesFromSupabase,
  markUpdateReadInSupabase,
  redeemCodeInSupabase,
  signOutFromSupabase,
  syncLocalChatsToSupabase,
  trackAdEventInSupabase,
  updateChatMessageInSupabase,
  upsertChatSessionInSupabase,
  type PlatformPricingSettings,
} from "@/lib/futianDb";
import {
  FUTIAN_INDEPENDENT_DISCLAIMER,
  type LegalDocType,
} from "@/lib/futianLegal";
import {
  formatDobDisplay,
  getUserFirstName,
  getUserFullName,
  getUserMiddleName,
  getUserShortName,
  loadCurrentUser,
  loadStoredAccounts,
  saveCurrentUser,
  saveStoredAccounts,
  validatePassword,
  type FutianUser,
} from "@/lib/futiaSchools";

const TARGET_WORD = "FUTIAN";
const A_CODE = "A".charCodeAt(0);
const Z_CODE = "Z".charCodeAt(0);

const SLOT_HEIGHT_EM = 1.45;
const VIEWPORT_HEIGHT_EM = 2.2;
const CENTER_OFFSET_EM = (VIEWPORT_HEIGHT_EM - SLOT_HEIGHT_EM) / 2;

// Pure-GPU horizontal kerning offsets (in em) applied via translate3d during zoom-out
// (no layout reflow; optically tightens F U T I A N symmetrically around center)
const SLOT_KERN_SHIFT_EM = [0.48, 0.34, 0.2, -0.06, -0.34, -0.48];

const STEPS_PER_SECOND = 11;
const EASE_OUT_STEPS = 1.8;

type NavTab = "chat" | "library" | "update" | "map";
const NAV_TABS: NavTab[] = ["chat", "library", "update", "map"];
type SideMenuId =
  | "search"
  | "new-chat"
  | "portal"
  | "site"
  | "library"
  | "update"
  | "map"
  | "chat-history"
  | "settings"
  | "auth";
interface ChatMessage {
  id: string;
  text: string;
  role?: "user" | "assistant";
}

interface ApprovedAd {
  id: string;
  title: string;
  body?: string;
  imageUrl?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  sponsorName?: string;
  placement: "sidebar" | "welcome-modal" | "both";
}

interface ChatSession {
  id: string;
  title: string;
  pinned: boolean;
  updatedAt: number;
  messages: ChatMessage[];
}

const TITLE_FILLER_RE =
  /^(?:(?:hi|hello|hey|yo|sup|good\s+(?:morning|afternoon|evening)|futian|please|kindly|can\s+you|could\s+you|would\s+you|will\s+you|i\s+want\s+(?:to|you\s+to)|i\s+need\s+(?:to|help\s+with|you\s+to)|help\s+me(?:\s+(?:to|with))?|tell\s+me(?:\s+about)?|show\s+me|explain(?:\s+to\s+me)?|what\s+is|what\s+are|how\s+(?:do\s+i|to|can\s+i)|give\s+me|write(?:\s+me)?|create(?:\s+me)?)\b[\s,.:;!?-]*)+/i;

const TITLE_SMALL_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
]);

function makeChatTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New Chat";

  if (/^(?:hi|hello|hey|yo|sup|hola|howdy)[!.,?\s]*$/i.test(cleaned)) {
    return "Quick Greeting";
  }
  if (/^good\s+morning[!.,?\s]*$/i.test(cleaned)) return "Morning Check-in";
  if (/^good\s+afternoon[!.,?\s]*$/i.test(cleaned)) return "Afternoon Check-in";
  if (/^good\s+evening[!.,?\s]*$/i.test(cleaned)) return "Evening Check-in";

  const stripped = cleaned.replace(TITLE_FILLER_RE, "").trim() || cleaned;
  const firstClause = stripped.split(/[.!?\n;]/)[0]?.trim() || stripped;
  const words = firstClause
    .replace(/^[,:\-\s]+|[,:\-\s]+$/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);

  if (words.length === 0) return "New Chat";

  const title = words
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && idx < words.length - 1 && TITLE_SMALL_WORDS.has(lower)) {
        return lower;
      }
      if (/^[A-Z0-9]{2,}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");

  return title.length > 38 ? `${title.slice(0, 38).trimEnd()}…` : title;
}

type SearchFilter = "all" | "chats" | "library" | "updates" | "map" | "settings";
type SearchCategory = Exclude<SearchFilter, "all">;

type ThemeMode = "light" | "dark" | "system";
type SettingsSection =
  | "appearance"
  | "voice"
  | "data-control"
  | "help"
  | "security"
  | "notification"
  | "account"
  | "subscription"
  | "install"
  | "about";

const SETTINGS_NAV_ITEMS: { id: SettingsSection; label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "voice", label: "Voice & audio" },
  { id: "data-control", label: "Data control" },
  { id: "notification", label: "Notification" },
  { id: "security", label: "Security" },
  { id: "account", label: "Account" },
  { id: "subscription", label: "Subscription" },
  { id: "install", label: "Install App" },
  { id: "help", label: "Help and support" },
  { id: "about", label: "About FUTIAN" },
];

interface GlobalSearchItem {
  id: string;
  category: SearchCategory;
  title: string;
  subtitle: string;
  keywords: string[];
  chatId?: string;
  messageId?: string;
  settingsTarget?: SettingsSection | "ad-center";
}

const SEARCH_FILTERS: { id: SearchFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "chats", label: "Chats" },
  { id: "library", label: "Library" },
  { id: "updates", label: "Updates" },
  { id: "map", label: "Map" },
  { id: "settings", label: "Settings" },
];

const SEARCH_CATEGORY_LABELS: Record<SearchCategory, string> = {
  chats: "Chats",
  library: "Library",
  updates: "Updates",
  map: "Map",
  settings: "Settings",
};

function renderFindHighlightedText(
  text: string,
  query: string,
  activeOccurrenceIndex: number | null
) {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let occurrence = 0;

  while (cursor < text.length) {
    const idx = lower.indexOf(qLower, cursor);
    if (idx === -1) {
      parts.push(text.slice(cursor));
      break;
    }
    if (idx > cursor) {
      parts.push(text.slice(cursor, idx));
    }
    const isActive = activeOccurrenceIndex === occurrence;
    parts.push(
      <mark
        key={`${idx}-${occurrence}`}
        data-find-active={isActive ? "true" : undefined}
        className={`rounded-[4px] px-[1px] transition-colors ${
          isActive
            ? "bg-amber-400/90 text-black"
            : "bg-amber-300/35 text-foreground"
        }`}
      >
        {text.slice(idx, idx + q.length)}
      </mark>
    );
    cursor = idx + q.length;
    occurrence += 1;
  }

  return parts;
}

function renderHighlightedText(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const idx = lower.indexOf(qLower);
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-foreground/14 px-0.5 text-foreground">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}
const VOICE_SILENCE_TIMEOUT_MS = 7_500;

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onsoundstart: ((ev: Event) => void) | null;
  onspeechstart: ((ev: Event) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((ev: Event) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtorLike = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtorLike | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtorLike;
    webkitSpeechRecognition?: SpeechRecognitionCtorLike;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function isIOSDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1)
  );
}

function joinTranscript(base: string, addition: string): string {
  const cleanAdd = addition.trim();
  if (!cleanAdd) return base;
  if (!base) return cleanAdd;
  if (/\s$/.test(base) || /^[.,!?;:)\]]/.test(cleanAdd)) {
    return `${base}${cleanAdd}`;
  }
  return `${base} ${cleanAdd}`;
}

function mergeSpeechChunk(existing: string, incoming: string): string {
  const cleanIn = incoming.trim();
  if (!cleanIn) return existing;
  if (!existing) return cleanIn;

  const exLower = existing.toLowerCase();
  const inLower = cleanIn.toLowerCase();

  // Guard against Android Chrome continuous=true cumulative repetition ("hello" -> "hello world")
  if (
    inLower === exLower ||
    inLower.startsWith(`${exLower} `) ||
    inLower.startsWith(`${exLower},`) ||
    inLower.startsWith(`${exLower}.`)
  ) {
    return cleanIn;
  }

  // Guard against repeated multi-word final chunks at the tail
  if (exLower.endsWith(` ${inLower}`) && cleanIn.split(/\s+/).length >= 2) {
    return existing;
  }

  return joinTranscript(existing, cleanIn);
}

function composeAroundCursor(
  before: string,
  spoken: string,
  after: string
): { text: string; caret: number } {
  const cleanSpoken = spoken.trim();
  if (!cleanSpoken) {
    return { text: `${before}${after}`, caret: before.length };
  }

  const left = joinTranscript(before, cleanSpoken);
  if (!after) {
    return { text: left, caret: left.length };
  }

  if (/^\s/.test(after) || /^[.,!?;:)\]]/.test(after) || /\s$/.test(left)) {
    return { text: `${left}${after}`, caret: left.length };
  }

  return { text: `${left} ${after}`, caret: left.length };
}

function VoiceWave({
  analyserRef,
  speechBoostRef,
}: {
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  speechBoostRef: React.MutableRefObject<number>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let width = 0;
    let height = 0;
    let phase = 0;
    let smoothedAmp = 0.14;
    let timeData: Uint8Array<ArrayBuffer> | null = null;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const draw = () => {
      const analyser = analyserRef.current;
      let micLevel = 0;

      if (analyser) {
        if (!timeData || timeData.length !== analyser.fftSize) {
          timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        }
        analyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const v = (timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        micLevel = Math.min(1, rms * 5.2);
      }

      // Decay speech-event boost smoothly so the wave dances vividly on every spoken syllable
      speechBoostRef.current *= 0.945;
      if (speechBoostRef.current < 0.005) speechBoostRef.current = 0;

      const activeEnergy = Math.max(micLevel, speechBoostRef.current);
      const targetAmp = 0.12 + activeEnergy * 0.88;
      smoothedAmp += (targetAmp - smoothedAmp) * (targetAmp > smoothedAmp ? 0.34 : 0.14);

      phase += 0.09 + smoothedAmp * 0.18;

      ctx.clearRect(0, 0, width, height);
      const color = window.getComputedStyle(canvas).color || "#1d1d1f";
      const midY = height / 2;
      const maxAmp = height * 0.41;

      const strands = [
        { opacity: 0.85, lineWidth: 1.9, freq: 3.2, speed: 1.0, scale: 1.0, shift: 0 },
        { opacity: 0.38, lineWidth: 1.35, freq: 4.6, speed: 1.38, scale: 0.72, shift: 1.4 },
        { opacity: 0.18, lineWidth: 1.05, freq: 6.1, speed: 1.75, scale: 0.48, shift: 2.9 },
      ];

      ctx.strokeStyle = color;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (let s = 0; s < strands.length; s++) {
        const strand = strands[s];
        ctx.globalAlpha = strand.opacity;
        ctx.lineWidth = strand.lineWidth;
        ctx.beginPath();

        const steps = Math.max(40, Math.round(width / 3));
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const x = u * width;
          // Soft Gaussian-like taper at left and right ends so the wave never looks clipped
          const envelope = Math.pow(Math.sin(Math.PI * u), 1.65);

          // Sample real mic time-domain jitter when available, blended with organic harmonics
          let micSample = 0;
          if (timeData && analyser) {
            const idx = Math.min(
              timeData.length - 1,
              Math.floor(u * (timeData.length - 1))
            );
            micSample = ((timeData[idx] - 128) / 128) * 1.9;
          }

          const harmonic =
            Math.sin(u * Math.PI * strand.freq + phase * strand.speed + strand.shift) * 0.62 +
            Math.sin(u * Math.PI * (strand.freq * 1.85) - phase * (strand.speed * 1.25)) * 0.28 +
            Math.cos(u * Math.PI * (strand.freq * 2.7) + phase * (strand.speed * 1.6)) *
              0.18 *
              smoothedAmp;

          const y =
            midY +
            envelope *
              maxAmp *
              strand.scale *
              (harmonic * smoothedAmp + micSample * 0.45);

          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }

      ctx.globalAlpha = 1;
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [analyserRef, speechBoostRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="block h-9 w-full text-foreground"
    />
  );
}

// Pre-spin lead-in so all 6 reels are already rolling at full speed on frame 0
const EXTRA_LEAD_STEPS = 5;
const START_OFFSET_STEPS = 5.5;
const FADE_IN_STEPS = 2.0; // ~180ms smooth materialize while already spinning

const REELS = TARGET_WORD.split("").map((char, index) => {
  const targetAlpha = char.charCodeAt(0) - A_CODE;
  const steps = Z_CODE - char.charCodeAt(0) + EXTRA_LEAD_STEPS;
  const letters = Array.from({ length: steps + 1 }, (_, i) =>
    String.fromCharCode(A_CODE + ((targetAlpha + i) % 26))
  );
  const d = Math.min(EASE_OUT_STEPS, steps);
  const endStep = index + steps + 2 * d;
  return { char, index, steps, letters, endStep };
});

const TOTAL_ANIM_STEPS = Math.max(...REELS.map((r) => r.endStep));
// Begin zooming out just before the second-to-last letters (F & I) settle,
// gliding continuously until the last letter (A) lands.
const SECOND_TO_LAST_END_STEP = Math.max(
  ...REELS.filter((r) => r.endStep < TOTAL_ANIM_STEPS - 0.01).map((r) => r.endStep)
);
const ZOOM_START_STEPS = Math.max(START_OFFSET_STEPS, SECOND_TO_LAST_END_STEP - 2.4);
const ZOOM_OVERLAP_STEPS = Math.max(1, TOTAL_ANIM_STEPS - ZOOM_START_STEPS);

function computeReelProgress(localSteps: number, totalSteps: number): number {
  if (localSteps <= 0) return 0;

  const d = Math.min(EASE_OUT_STEPS, totalSteps);
  const pCruiseEnd = totalSteps - d;
  const decelDuration = 3 * d;
  const sTotal = pCruiseEnd + decelDuration;

  if (localSteps >= sTotal) return totalSteps;
  if (localSteps <= pCruiseEnd) return localSteps;

  const u = (localSteps - pCruiseEnd) / decelDuration;
  return pCruiseEnd + d * (1 - Math.pow(1 - u, 3));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function useAnimatedPresence(isOpen: boolean, durationMs = 200) {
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
    const id = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, durationMs);
    return () => window.clearTimeout(id);
  }, [isOpen, rendered, durationMs]);

  return { rendered, closing };
}

export default function FutianRoll() {
  const stripRefs = useRef<(HTMLDivElement | null)[]>([]);
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const pageSheetInnerRef = useRef<HTMLDivElement | null>(null);
  const wordRef = useRef<HTMLDivElement | null>(null);
  const wordMaskRef = useRef<HTMLDivElement | null>(null);
  const watermarkRef = useRef<HTMLDivElement | null>(null);
  const uiLayerRef = useRef<HTMLDivElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const bottomDockRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatDropdownMaskRef = useRef<HTMLDivElement | null>(null);
  const chatMenuRef = useRef<HTMLDivElement | null>(null);
  const chatDropdownRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const maskTrackRafRef = useRef<number | null>(null);
  const maskTrackUntilRef = useRef(0);
  const lastAppliedMaskRef = useRef<string>("");
  const lastFormWidthRef = useRef(0);
  const textExpandedRef = useRef(false);
  const sessionsHydratedRef = useRef(false);
  const [glassMaps, setGlassMaps] = useState<LiquidGlassMaps | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [desktopTilted, setDesktopTilted] = useState(false);
  const [activeMenuItem, setActiveMenuItem] = useState<SideMenuId | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>("chat");
  const [tabSquish, setTabSquish] = useState({ key: 0, x: 1.3, y: 0.8 });
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyMenuChatId, setHistoryMenuChatId] = useState<string | null>(null);
  const [renamingChat, setRenamingChat] = useState<ChatSession | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deletingChat, setDeletingChat] = useState<ChatSession | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const [findInChatOpen, setFindInChatOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findMatchIndex, setFindMatchIndex] = useState(0);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [isChatPinned, setIsChatPinned] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFilter, setSearchFilter] = useState<SearchFilter>("all");
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>("system");
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [currentUser, setCurrentUser] = useState<FutianUser | null>(null);
  const [platformSettings, setPlatformSettings] = useState<PlatformPricingSettings>(
    DEFAULT_PLATFORM_SETTINGS
  );
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [updateItems, setUpdateItems] = useState<UpdateItem[]>([]);
  const [approvedAds, setApprovedAds] = useState<ApprovedAd[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [dismissedAdIds, setDismissedAdIds] = useState<string[]>([]);
  const [welcomeFinished, setWelcomeFinished] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocType | null>(null);
  const [redeemInput, setRedeemInput] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [redeemSuccess, setRedeemSuccess] = useState<string | null>(null);
  const [paystackBusy, setPaystackBusy] = useState(false);
  const [paystackError, setPaystackError] = useState<string | null>(null);
  const [paystackToast, setPaystackToast] = useState<string | null>(null);
  const [aiQuota, setAiQuota] = useState<{
    used: number;
    limit: number;
    remaining: number;
    tier: string;
  } | null>(null);
  const [quotaPillVisible, setQuotaPillVisible] = useState(false);
  const quotaTimerRef = useRef<number | null>(null);
  const trackedAdImpressionsRef = useRef<Set<string>>(new Set());
  const [nowMs, setNowMs] = useState<number>(0);
  const [suppressedUrgentIds, setSuppressedUrgentIds] = useState<string[]>([]);
  const [urgentHandled, setUrgentHandled] = useState(false);
  const [dontShowUrgentAgain, setDontShowUrgentAgain] = useState(false);
  const [pendingRedirectToUpdates, setPendingRedirectToUpdates] = useState(false);
  const [notifOpenUpdateId, setNotifOpenUpdateId] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<
    "default" | "granted" | "denied" | "unsupported"
  >("default");
  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<
    (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null
  >(null);
  const [isAppInstalled, setIsAppInstalled] = useState(false);
  const [readUpdateIds, setReadUpdateIds] = useState<string[]>([]);
  const hasUnreadUpdates = updateItems.some((u) => !readUpdateIds.includes(u.id));
  const userIsPremium = isUserPremium(currentUser);
  const activeCustom = userIsPremium ? currentUser?.customLimits ?? null : null;
  const canDownloadLibrary =
    !platformSettings.libraryDownloadPremiumOnly ||
    (userIsPremium && (activeCustom?.allowLibraryDownload ?? true));
  const shouldSyncChatsToCloud = Boolean(currentUser);
  const adsAllowedForUser = !(
    userIsPremium &&
    platformSettings.hideAdsForPremium &&
    (activeCustom?.hideAds ?? true)
  );
  const activeSidebarAd = adsAllowedForUser
    ? approvedAds.find(
        (ad) =>
          (ad.placement === "sidebar" || ad.placement === "both") &&
          !dismissedAdIds.includes(ad.id)
      ) ?? null
    : null;
  const activeWelcomeAd = adsAllowedForUser
    ? approvedAds.find(
        (ad) =>
          (ad.placement === "welcome-modal" || ad.placement === "both") &&
          !dismissedAdIds.includes(ad.id)
      ) ?? null
    : null;
  const matchingUrgentUpdates = nowMs
    ? updateItems.filter((u) => {
        if (!u.isUrgent || !u.popupExpiresAt) return false;
        if (new Date(u.popupExpiresAt).getTime() <= nowMs) return false;
        if (suppressedUrgentIds.includes(u.id)) return false;
        if (u.audience === "everyone") return true;
        if (!currentUser) return false;
        const schools =
          u.schoolCodes && u.schoolCodes.length > 0
            ? u.schoolCodes
            : u.schoolCode
              ? [u.schoolCode]
              : [];
        const depts =
          u.departmentCodes && u.departmentCodes.length > 0
            ? u.departmentCodes
            : u.departmentCode
              ? [u.departmentCode]
              : [];
        const lvls =
          u.levels && u.levels.length > 0
            ? u.levels
            : typeof u.level === "number"
              ? [u.level]
              : [];
        if (schools.length > 0 && !schools.includes(currentUser.schoolCode)) return false;
        if (depts.length > 0 && !depts.includes(currentUser.departmentCode)) return false;
        if (lvls.length > 0 && !lvls.includes(currentUser.level)) return false;
        return true;
      })
    : [];
  const activeUrgentUpdate = !urgentHandled ? matchingUrgentUpdates[0] ?? null : null;
  const extraUrgentCount = Math.max(0, matchingUrgentUpdates.length - 1);

  const handleDismissAd = useCallback((id: string) => {
    setDismissedAdIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  // Load live published Library, Updates, and Approved Ads from Supabase
  useEffect(() => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    let cancelled = false;

    void (async () => {
      try {
        const [liveSettings, libRes, updRes, adRes] = await Promise.all([
          loadPlatformSettingsFromSupabase(),
          sb
            .from("library_items")
            .select("*")
            .eq("status", "published")
            .order("created_at", { ascending: false }),
          sb
            .from("updates")
            .select("*")
            .eq("status", "published")
            .order("created_at", { ascending: false }),
          sb
            .from("ads")
            .select("*")
            .eq("status", "approved")
            .order("created_at", { ascending: false }),
        ]);

        if (cancelled) return;
        setPlatformSettings(liveSettings);

        if (!libRes.error && Array.isArray(libRes.data)) {
          setLibraryItems(
            libRes.data.map((row) => ({
              id: String(row.id),
              title: String(row.title ?? ""),
              description: String(row.description ?? ""),
              type: (row.material_type ?? "document") as LibraryItem["type"],
              audience: (row.audience ?? "everyone") as LibraryItem["audience"],
              schoolCode: row.school_code ?? undefined,
              schoolName: row.school_name ?? undefined,
              schoolCodes: Array.isArray(row.school_codes) ? row.school_codes : undefined,
              departmentCode: row.department_code ?? undefined,
              departmentName: row.department_name ?? undefined,
              departmentCodes: Array.isArray(row.department_codes) ? row.department_codes : undefined,
              level: typeof row.level === "number" ? row.level : undefined,
              levels: Array.isArray(row.levels) ? row.levels : undefined,
              uploadedBy: String(row.uploader_name ?? "FUTIAN"),
              uploaderRole: (row.uploader_role === "Contributor"
                ? "Contributor"
                : "Admin") as LibraryItem["uploaderRole"],
              fileUrl: row.file_url ?? undefined,
              fileName: row.file_name ?? undefined,
              files: Array.isArray(row.files) ? row.files : undefined,
              textContent: row.text_content ?? undefined,
              createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
            }))
          );
        }

        if (!updRes.error && Array.isArray(updRes.data)) {
          setUpdateItems(
            updRes.data.map((row) => ({
              id: String(row.id),
              title: String(row.title ?? ""),
              body: row.body ?? undefined,
              imageUrl: row.image_url ?? undefined,
              category: (row.category ?? "general") as UpdateItem["category"],
              audience: (row.audience ?? "everyone") as UpdateItem["audience"],
              schoolCode: row.school_code ?? undefined,
              schoolCodes: Array.isArray(row.school_codes) ? row.school_codes : undefined,
              departmentCode: row.department_code ?? undefined,
              departmentCodes: Array.isArray(row.department_codes) ? row.department_codes : undefined,
              level: typeof row.level === "number" ? row.level : undefined,
              levels: Array.isArray(row.levels) ? row.levels : undefined,
              postedBy: String(row.poster_name ?? "FUTIAN"),
              posterRole: (row.poster_role === "Contributor"
                ? "Contributor"
                : "Admin") as UpdateItem["posterRole"],
              createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
              isUrgent: Boolean(row.is_urgent),
              popupExpiresAt:
                typeof row.popup_expires_at === "string" ? row.popup_expires_at : null,
            }))
          );
        }

        if (!adRes.error && Array.isArray(adRes.data)) {
          setApprovedAds(
            adRes.data.map((row) => ({
              id: String(row.id),
              title: String(row.title ?? ""),
              body: row.body ?? undefined,
              imageUrl: row.image_url ?? undefined,
              ctaLabel: row.cta_label ?? undefined,
              ctaUrl: row.cta_url ?? undefined,
              sponsorName: row.sponsor_name ?? undefined,
              placement:
                row.placement === "both"
                  ? "both"
                  : row.placement === "welcome-modal"
                    ? "welcome-modal"
                    : "sidebar",
            }))
          );
        }
      } catch {
        // Keep clean empty state if offline
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const requestAiReply = useCallback(
    async (chatId: string, history: ChatMessage[]) => {
      setAiLoading(true);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: currentUser?.id ?? null,
            deviceFp: getGuestDeviceFingerprint(),
            messages: history.map((m) => ({
              role: m.role === "assistant" ? "assistant" : "user",
              content: m.text,
            })),
            studentContext: currentUser
              ? {
                  school: currentUser.schoolName,
                  department: currentUser.departmentName,
                  level: currentUser.level,
                }
              : null,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          reply?: string;
          error?: string;
          quota?: { used: number; limit: number; remaining: number; tier: string } | null;
        };
        if (data.quota) {
          setAiQuota(data.quota);
          setQuotaPillVisible(true);
          if (quotaTimerRef.current) window.clearTimeout(quotaTimerRef.current);
          if (data.quota.remaining > 2) {
            quotaTimerRef.current = window.setTimeout(() => {
              setQuotaPillVisible(false);
            }, 5500);
          }
        }
        const replyText =
          res.ok && data.reply
            ? data.reply
            : data.error || "FUTIAN AI could not respond right now. Tap Retry to try again.";

        const aiMsg: ChatMessage = {
          id:
            typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
              ? crypto.randomUUID()
              : `ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          role: "assistant",
          text: replyText,
        };

        const updatedHistory = [...history, aiMsg];
        setMessages((curr) => (curr.length === history.length ? updatedHistory : [...curr, aiMsg]));
        setSessions((prev) =>
          prev.map((s) =>
            s.id === chatId
              ? { ...s, messages: updatedHistory, updatedAt: Date.now() }
              : s
          )
        );
        if (shouldSyncChatsToCloud && currentUser) {
          void insertChatMessageInSupabase(currentUser.id, chatId, aiMsg);
        }
      } catch {
        const errMsg: ChatMessage = {
          id: `ai-err-${Date.now()}`,
          role: "assistant",
          text: "Could not reach FUTIAN AI. Check your connection and tap Retry.",
        };
        const updatedHistory = [...history, errMsg];
        setMessages(updatedHistory);
        setSessions((prev) =>
          prev.map((s) =>
            s.id === chatId
              ? { ...s, messages: updatedHistory, updatedAt: Date.now() }
              : s
          )
        );
      } finally {
        setAiLoading(false);
      }
    },
    [currentUser]
  );

  const handleRetryAssistantMessage = useCallback(
    (msg: ChatMessage) => {
      if (aiLoading || !activeChatId) return;
      const idx = messages.findIndex((m) => m.id === msg.id);
      if (idx <= 0) return;
      const trimmedHistory = messages.slice(0, idx);
      setMessages(trimmedHistory);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeChatId
            ? { ...s, messages: trimmedHistory, updatedAt: Date.now() }
            : s
        )
      );
      void requestAiReply(activeChatId, trimmedHistory);
    },
    [activeChatId, aiLoading, messages, requestAiReply]
  );
  const handleMarkUpdateRead = useCallback(
    (id: string) => {
      setReadUpdateIds((prev) => {
        if (prev.includes(id)) return prev;
        const next = [...prev, id];
        try {
          window.localStorage.setItem("futian-read-updates", JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
      if (currentUser) {
        void markUpdateReadInSupabase(currentUser.id, id);
      }
    },
    [currentUser]
  );
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthViewMode>("login");
  const [secCurrentPass, setSecCurrentPass] = useState("");
  const [secNewPass, setSecNewPass] = useState("");
  const [secConfirmPass, setSecConfirmPass] = useState("");
  const [secError, setSecError] = useState<string | null>(null);
  const [secSuccess, setSecSuccess] = useState<string | null>(null);
  const [supportEmailCopied, setSupportEmailCopied] = useState(false);
  const [showWatermark, setShowWatermark] = useState(true);
  const [voiceLang, setVoiceLang] = useState("auto");
  const [voiceSilenceMs, setVoiceSilenceMs] = useState(VOICE_SILENCE_TIMEOUT_MS);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const voiceLangRef = useRef("auto");
  const voiceSilenceMsRef = useRef(VOICE_SILENCE_TIMEOUT_MS);
  voiceLangRef.current = voiceLang;
  voiceSilenceMsRef.current = voiceSilenceMs;
  const [notifPrefs, setNotifPrefs] = useState({
    campusUpdates: true,
    chatResponses: true,
    soundEffects: false,
    deviceAlerts: false,
  });
  const searchPresence = useAnimatedPresence(searchOpen, 200);
  const historyPresence = useAnimatedPresence(historyOpen, 200);
  const settingsPresence = useAnimatedPresence(settingsOpen, 200);
  const findPresence = useAnimatedPresence(findInChatOpen, 200);
  const authPresence = useAnimatedPresence(authOpen, 200);
  const [textExpanded, setTextExpanded] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  // Voice dictation & live waveform refs
  const isListeningRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const speechBoostRef = useRef(0);
  const silenceTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const rapidEndCountRef = useRef(0);
  const lastRecStartRef = useRef(0);
  const beforeCursorRef = useRef("");
  const afterCursorRef = useRef("");
  const dictatedFinalRef = useRef("");
  const sessionFinalRef = useRef("");
  const interimTextRef = useRef("");
  const lastEmittedRef = useRef("");
  const cursorPosRef = useRef<{ start: number; end: number } | null>(null);
  const pendingVoiceCaretRef = useRef<number | null>(null);
  const programmaticFocusRef = useRef(false);
  const promptRef = useRef("");
  promptRef.current = prompt;
  textExpandedRef.current = textExpanded;

  const isComposerExpanded = isListening || textExpanded;

  const syncCursorPosFromTextarea = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    cursorPosRef.current = {
      start: ta.selectionStart ?? promptRef.current.length,
      end: ta.selectionEnd ?? promptRef.current.length,
    };
  }, []);

  // Keep the real blinking cursor visibly positioned & moving live as voice dictation types
  useLayoutEffect(() => {
    const caret = pendingVoiceCaretRef.current;
    if (caret === null) return;
    pendingVoiceCaretRef.current = null;
    const ta = textareaRef.current;
    if (!ta || !isListeningRef.current) return;
    if (document.activeElement !== ta) {
      programmaticFocusRef.current = true;
      ta.inputMode = "none";
      ta.focus({ preventScroll: true });
      programmaticFocusRef.current = false;
    }
    try {
      ta.setSelectionRange(caret, caret);
    } catch {
      // ignore if browser blocks selection update
    }
  }, [prompt]);

  const clearVoiceTimers = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const teardownAudioMonitor = useCallback(() => {
    analyserRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const stopListening = useCallback(() => {
    isListeningRef.current = false;
    setIsListening(false);
    clearVoiceTimers();
    speechBoostRef.current = 0;
    pendingVoiceCaretRef.current = null;

    const ta = textareaRef.current;
    if (ta) {
      ta.inputMode = "text";
    }

    const pendingSegment = joinTranscript(
      sessionFinalRef.current,
      interimTextRef.current
    );
    if (pendingSegment) {
      dictatedFinalRef.current = mergeSpeechChunk(
        dictatedFinalRef.current,
        pendingSegment
      );
      sessionFinalRef.current = "";
      interimTextRef.current = "";
    }

    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onspeechstart = null;
      rec.onsoundstart = null;
      // iOS Safari keeps the old recognizer's audio session alive after stop(); abort() frees it
      // immediately so the next mic press can start a fresh, working session.
      try {
        if (isIOSDevice()) {
          rec.abort();
        } else {
          rec.stop();
        }
      } catch {
        try {
          rec.abort();
        } catch {
          // ignore
        }
      }
    }

    teardownAudioMonitor();
  }, [clearVoiceTimers, teardownAudioMonitor]);

  const resetSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
    }
    silenceTimerRef.current = window.setTimeout(() => {
      if (isListeningRef.current) {
        stopListening();
      }
    }, voiceSilenceMsRef.current);
  }, [stopListening]);

  const startRecognitionInstance = useCallback(() => {
    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor || !isListeningRef.current) return;

    const recognition = new SpeechRecognitionCtor();
    recognition.interimResults = true;
    // Android/desktop keep one continuous session; iOS Safari's continuous mode silently dies,
    // so it uses short sessions that are transparently restarted instead.
    const onIOS = isIOSDevice();
    recognition.continuous = !onIOS;
    lastRecStartRef.current = performance.now();
    recognition.lang =
      voiceLangRef.current === "auto"
        ? navigator.language || "en-US"
        : voiceLangRef.current;

    sessionFinalRef.current = "";
    interimTextRef.current = "";
    recognitionRef.current = recognition;

    recognition.onsoundstart = () => {
      if (!isListeningRef.current) return;
      speechBoostRef.current = Math.max(speechBoostRef.current, 0.55);
    };

    recognition.onspeechstart = () => {
      if (!isListeningRef.current) return;
      speechBoostRef.current = 1;
      resetSilenceTimer();
    };

    recognition.onresult = (event) => {
      if (!isListeningRef.current) return;

      let instanceFinal = "";
      let instanceInterim = "";
      rapidEndCountRef.current = 0;

      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = (res[0]?.transcript ?? "").trim();
        if (!transcript) continue;

        if (res.isFinal) {
          instanceFinal = mergeSpeechChunk(instanceFinal, transcript);
        } else {
          instanceInterim = mergeSpeechChunk(instanceInterim, transcript);
        }
      }

      sessionFinalRef.current = instanceFinal;
      interimTextRef.current = instanceInterim;

      const currentSessionSpoken = mergeSpeechChunk(instanceFinal, instanceInterim);
      const totalSpoken = mergeSpeechChunk(
        dictatedFinalRef.current,
        currentSessionSpoken
      );
      const { text: combined, caret } = composeAroundCursor(
        beforeCursorRef.current,
        totalSpoken,
        afterCursorRef.current
      );

      if (combined !== lastEmittedRef.current) {
        lastEmittedRef.current = combined;
        speechBoostRef.current = 1;
        resetSilenceTimer();
      }

      cursorPosRef.current = { start: caret, end: caret };
      pendingVoiceCaretRef.current = caret;
      setPrompt(combined);

      if (afterCursorRef.current.length === 0) {
        requestAnimationFrame(() => {
          const ta = textareaRef.current;
          if (ta) {
            ta.scrollTop = ta.scrollHeight;
          }
        });
      }
    };

    recognition.onerror = (event) => {
      if (!isListeningRef.current) return;
      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed" ||
        event.error === "audio-capture"
      ) {
        stopListening();
      }
    };

    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;

      // Commit everything captured in this session before deciding whether to continue
      const finishedSegment = mergeSpeechChunk(
        sessionFinalRef.current,
        interimTextRef.current
      );
      if (finishedSegment) {
        dictatedFinalRef.current = mergeSpeechChunk(
          dictatedFinalRef.current,
          finishedSegment
        );
      }
      sessionFinalRef.current = "";
      interimTextRef.current = "";

      if (isListeningRef.current) {
        // Guard against endless instant start/end loops (e.g. mic blocked by the OS)
        if (performance.now() - lastRecStartRef.current < 700) {
          rapidEndCountRef.current += 1;
        } else {
          rapidEndCountRef.current = 0;
        }
        if (rapidEndCountRef.current >= 6) {
          stopListening();
          return;
        }
        restartTimerRef.current = window.setTimeout(
          () => {
            restartTimerRef.current = null;
            if (isListeningRef.current) {
              startRecognitionInstance();
            }
          },
          onIOS ? 280 : 160
        );
      }
    };

    try {
      recognition.start();
    } catch {
      stopListening();
    }
  }, [resetSilenceTimer, stopListening]);

  const startListening = useCallback(() => {
    const SpeechRecognitionCtor = getSpeechRecognitionCtor();
    if (!SpeechRecognitionCtor) return;

    const currentText = promptRef.current;
    const ta = textareaRef.current;
    const savedPos = cursorPosRef.current;

    // Insert voice dictation at the user's current cursor position (or end if none placed)
    let start = currentText.length;
    let end = currentText.length;
    if (ta && document.activeElement === ta && ta.selectionStart !== null) {
      start = ta.selectionStart;
      end = ta.selectionEnd ?? start;
    } else if (savedPos) {
      start = Math.min(savedPos.start, currentText.length);
      end = Math.min(Math.max(savedPos.end, start), currentText.length);
    }

    beforeCursorRef.current = currentText.slice(0, start);
    afterCursorRef.current = currentText.slice(end);
    dictatedFinalRef.current = "";
    sessionFinalRef.current = "";
    interimTextRef.current = "";
    lastEmittedRef.current = currentText;
    cursorPosRef.current = { start, end: start };

    rapidEndCountRef.current = 0;
    isListeningRef.current = true;
    setIsListening(true);
    resetSilenceTimer();
    startRecognitionInstance();

    // Keep the blinking cursor visible at the insertion point without popping up the mobile keyboard
    if (ta) {
      const wasFocused = document.activeElement === ta;
      ta.inputMode = "none";
      if (wasFocused) {
        // Brief blur + refocus with inputMode="none" dismisses an open mobile keyboard while keeping the cursor visible
        ta.blur();
      }
      requestAnimationFrame(() => {
        if (!isListeningRef.current || !textareaRef.current) return;
        const el = textareaRef.current;
        programmaticFocusRef.current = true;
        el.inputMode = "none";
        el.focus({ preventScroll: true });
        try {
          el.setSelectionRange(start, start);
        } catch {
          // ignore
        }
        programmaticFocusRef.current = false;
      });
    }

    // On non-Android devices, also tap the live mic stream for real-time audio-level wave reactivity
    // (skipped on Android so Chrome's AudioRecord never contends with Android's system SpeechRecognizer)
    // (also skipped on iOS: a parallel getUserMedia stream steals Safari's audio session and leaves
    // SpeechRecognition showing "listening" while deaf)
    const isAndroid = /Android/i.test(navigator.userAgent);
    if (!isAndroid && !isIOSDevice() && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (!isListeningRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          mediaStreamRef.current = stream;
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;
          if (!AudioCtx) return;
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.72;
          source.connect(analyser);
          analyserRef.current = analyser;
        })
        .catch(() => {
          // SpeechRecognition still works and drives the wave via speech events
        });
    }
  }, [resetSilenceTimer, startRecognitionInstance]);

  const toggleVoiceInput = useCallback(() => {
    if (isListeningRef.current) {
      stopListening();
    } else {
      startListening();
    }
  }, [startListening, stopListening]);

  // Ensure microphone & speech recognition stop cleanly on unmount
  useEffect(() => {
    return () => {
      stopListening();
    };
  }, [stopListening]);

  const sendPromptMessage = useCallback(() => {
    const trimmed = promptRef.current.trim();
    if (!trimmed || aiLoading) return;
    if (isListeningRef.current) stopListening();

    const msgId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const newMsg: ChatMessage = { id: msgId, role: "user", text: trimmed };
    const nextMessages = [...messages, newMsg];
    setMessages(nextMessages);

    let targetChatId = activeChatId;
    if (activeChatId) {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeChatId
            ? { ...s, messages: nextMessages, updatedAt: Date.now() }
            : s
        )
      );
    } else {
      const chatId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      targetChatId = chatId;
      const newSession: ChatSession = {
        id: chatId,
        title: makeChatTitle(trimmed),
        pinned: isChatPinned,
        updatedAt: Date.now(),
        messages: nextMessages,
      };
      setActiveChatId(chatId);
      setSessions((prev) => [newSession, ...prev]);
    }

    beforeCursorRef.current = "";
    afterCursorRef.current = "";
    dictatedFinalRef.current = "";
    sessionFinalRef.current = "";
    interimTextRef.current = "";
    lastEmittedRef.current = "";
    cursorPosRef.current = null;
    setPrompt("");

    if (targetChatId) {
      if (shouldSyncChatsToCloud && currentUser) {
        const sessionTitle =
          sessions.find((s) => s.id === targetChatId)?.title || makeChatTitle(trimmed);
        void (async () => {
          await upsertChatSessionInSupabase(currentUser.id, {
            id: targetChatId!,
            title: sessionTitle,
            pinned: isChatPinned,
          });
          await insertChatMessageInSupabase(currentUser.id, targetChatId!, newMsg);
        })();
      }
      void requestAiReply(targetChatId, nextMessages);
    }
  }, [activeChatId, aiLoading, currentUser, isChatPinned, messages, requestAiReply, sessions, stopListening]);

  const handleCopyMessage = useCallback((msg: ChatMessage) => {
    const finishCopied = () => {
      setCopiedMessageId(msg.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedMessageId((curr) => (curr === msg.id ? null : curr));
        copyTimerRef.current = null;
      }, 1600);
    };

    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(msg.text)
        .then(finishCopied)
        .catch(() => {
          const el = document.createElement("textarea");
          el.value = msg.text;
          el.style.position = "fixed";
          el.style.opacity = "0";
          document.body.appendChild(el);
          el.select();
          try {
            document.execCommand("copy");
          } catch {
            // ignore
          }
          document.body.removeChild(el);
          finishCopied();
        });
    } else {
      const el = document.createElement("textarea");
      el.value = msg.text;
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.appendChild(el);
      el.select();
      try {
        document.execCommand("copy");
      } catch {
        // ignore
      }
      document.body.removeChild(el);
      finishCopied();
    }
  }, []);

  const handleOpenEdit = useCallback((msg: ChatMessage) => {
    setEditingMessage(msg);
    setEditDraft(msg.text);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingMessage(null);
    setEditDraft("");
  }, []);

  const handleSaveEdit = useCallback(() => {
    if (!editingMessage) return;
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    const nextMessages = messages.map((m) =>
      m.id === editingMessage.id ? { ...m, text: trimmed } : m
    );
    setMessages(nextMessages);
    if (activeChatId) {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeChatId
            ? { ...s, messages: nextMessages, updatedAt: Date.now() }
            : s
        )
      );
      if (currentUser) {
        void updateChatMessageInSupabase(editingMessage.id, trimmed);
      }
    }
    setEditingMessage(null);
    setEditDraft("");
  }, [activeChatId, currentUser, editingMessage, editDraft, messages]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Auto-scroll to the newest chat bubble when a message is sent
  useEffect(() => {
    if (messages.length === 0) return;
    requestAnimationFrame(() => {
      const el = chatScrollRef.current;
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      }
    });
  }, [messages.length]);

  // Focus & place caret at the end of the text when the Edit modal opens
  useEffect(() => {
    if (!editingMessage) return;
    requestAnimationFrame(() => {
      const ta = editTextareaRef.current;
      if (!ta) return;
      ta.focus();
      const len = ta.value.length;
      try {
        ta.setSelectionRange(len, len);
      } catch {
        // ignore
      }
    });
  }, [editingMessage]);

  // Fade ONLY the exact vertical portion of the foreground "FUTIAN" word covered by the chat input bubble
  // so covered pixels match the faint watermark while uncovered pixels stay 100% bold & solid.
  const syncWordOverlapMask = useCallback(() => {
    const maskEl = wordMaskRef.current;
    const formEl = formRef.current;
    if (!maskEl || !formEl) return;

    const wordRect = maskEl.getBoundingClientRect();
    const formRect = formEl.getBoundingClientRect();

    if (wordRect.height <= 0 || formRect.height <= 0) return;

    // Chat bubbles, Copy/Edit pills, and the composer covering the word: fade exactly the covered regions
    const bubbleEls = document.querySelectorAll<HTMLElement>("[data-chat-bubble]");
    const actionEls = document.querySelectorAll<HTMLElement>("[data-chat-action]");
    if (bubbleEls.length > 0 || actionEls.length > 0) {
      const W = Math.round(wordRect.width);
      const H = Math.round(wordRect.height);
      const scrollRect = chatScrollRef.current?.getBoundingClientRect() ?? null;
      const holes: string[] = [];
      const addHole = (r: DOMRect, rx: number, clipToScroll = true) => {
        let left = r.left;
        let right = r.right;
        let top = r.top;
        let bottom = r.bottom;
        if (clipToScroll && scrollRect) {
          top = Math.max(top, scrollRect.top);
          bottom = Math.min(bottom, scrollRect.bottom);
        }
        left = Math.max(left, wordRect.left);
        right = Math.min(right, wordRect.right);
        top = Math.max(top, wordRect.top);
        bottom = Math.min(bottom, wordRect.bottom);
        if (right <= left || bottom <= top) return;
        holes.push(
          `<rect x='${(left - wordRect.left).toFixed(1)}' y='${(top - wordRect.top).toFixed(1)}' width='${(right - left).toFixed(1)}' height='${(bottom - top).toFixed(1)}' rx='${rx}' fill='rgb(23,23,23)'/>`
        );
      };
      bubbleEls.forEach((el) => addHole(el.getBoundingClientRect(), 22));
      actionEls.forEach((el) => addHole(el.getBoundingClientRect(), 14));
      addHole(formRect, 26, false);

      let svgMask = "";
      if (holes.length > 0) {
        const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}' viewBox='0 0 ${W} ${H}'><defs><mask id='m'><rect width='${W}' height='${H}' fill='white'/>${holes.join("")}</mask></defs><rect width='${W}' height='${H}' fill='black' mask='url(#m)'/></svg>`;
        svgMask = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
      }
      if (lastAppliedMaskRef.current !== svgMask) {
        lastAppliedMaskRef.current = svgMask;
        maskEl.style.maskImage = svgMask;
        maskEl.style.webkitMaskImage = svgMask;
        maskEl.style.maskSize = "100% 100%";
        maskEl.style.maskRepeat = "no-repeat";
      }
      return;
    }
    const overlapsHorizontally =
      formRect.right > wordRect.left && formRect.left < wordRect.right;

    // Percentage stops are completely invariant to DPR, browser zoom, and 3D transforms
    const topPct = ((formRect.top - wordRect.top) / wordRect.height) * 100;
    const bottomPct = ((formRect.bottom - wordRect.top) / wordRect.height) * 100;
    const featherPct = (1.5 / wordRect.height) * 100;

    let nextMask = "";
    if (!overlapsHorizontally || topPct >= 100 || bottomPct <= 0) {
      nextMask = "";
    } else if (topPct <= 0 && bottomPct >= 100) {
      nextMask = "linear-gradient(to bottom, rgba(0,0,0,0.09), rgba(0,0,0,0.09))";
    } else {
      const stops: string[] = [];
      if (topPct > 0) {
        const t1 = Math.max(0, topPct).toFixed(2);
        const t2 = Math.min(100, topPct + featherPct).toFixed(2);
        stops.push(
          `rgba(0,0,0,1) 0%`,
          `rgba(0,0,0,1) ${t1}%`,
          `rgba(0,0,0,0.09) ${t2}%`
        );
      } else {
        stops.push(`rgba(0,0,0,0.09) 0%`);
      }

      if (bottomPct < 100) {
        const b1 = Math.max(0, bottomPct - featherPct).toFixed(2);
        const b2 = Math.min(100, bottomPct).toFixed(2);
        stops.push(
          `rgba(0,0,0,0.09) ${b1}%`,
          `rgba(0,0,0,1) ${b2}%`,
          `rgba(0,0,0,1) 100%`
        );
      } else {
        stops.push(`rgba(0,0,0,0.09) 100%`);
      }

      nextMask = `linear-gradient(to bottom, ${stops.join(", ")})`;
    }

    if (lastAppliedMaskRef.current !== nextMask) {
      lastAppliedMaskRef.current = nextMask;
      maskEl.style.maskImage = nextMask;
      maskEl.style.webkitMaskImage = nextMask;
    }
  }, []);

  // Track the overlap mask frame-by-frame across CSS transitions, keyboard animations, and screen rotations
  const scheduleMaskTracking = useCallback(
    (durationMs = 450) => {
      syncWordOverlapMask();
      const targetEnd = performance.now() + durationMs;
      if (targetEnd > maskTrackUntilRef.current) {
        maskTrackUntilRef.current = targetEnd;
      }
      if (maskTrackRafRef.current !== null) return;

      const step = (now: number) => {
        syncWordOverlapMask();
        if (now < maskTrackUntilRef.current) {
          maskTrackRafRef.current = requestAnimationFrame(step);
        } else {
          maskTrackRafRef.current = null;
        }
      };

      maskTrackRafRef.current = requestAnimationFrame(step);
    },
    [syncWordOverlapMask]
  );

  useEffect(() => {
    return () => {
      if (maskTrackRafRef.current !== null) {
        cancelAnimationFrame(maskTrackRafRef.current);
        maskTrackRafRef.current = null;
      }
    };
  }, []);

  // Re-measure composer expansion & textarea height (runs on typing AND width/orientation changes)
  const syncComposerLayout = useCallback(() => {
    const ta = textareaRef.current;
    const form = formRef.current;
    if (!ta || !form) return;

    const currentPrompt = promptRef.current;
    if (!currentPrompt) {
      setTextExpanded(false);
      ta.style.overflowY = "hidden";
      ta.style.height = "auto";
      ta.scrollLeft = 0;
      scheduleMaskTracking(320);
      return;
    }

    const formWidth = form.clientWidth;
    // Available width on the single-line pill before hitting the mic + send buttons
    const singleLineLimit = Math.max(120, formWidth - 132);

    let shouldExpand = currentPrompt.includes("\n");
    if (!shouldExpand) {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const computed = window.getComputedStyle(ta);
        ctx.font = `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
        const textWidth = ctx.measureText(currentPrompt).width;
        // Small hysteresis (14px) prevents flickering right at the boundary
        const threshold = textExpandedRef.current
          ? singleLineLimit - 14
          : singleLineLimit;
        shouldExpand = textWidth >= threshold;
      }
    }

    setTextExpanded(shouldExpand);

    // Auto-grow height up to ~6 lines (144px), then scroll vertically only.
    // Hide overflow while measuring so a temporary scrollbar never shrinks clientWidth and
    // causes false extra line-wraps (which would leave a blank empty line below the text).
    const fitHeight = () => {
      const el = textareaRef.current;
      if (!el) return;
      el.scrollLeft = 0;
      el.style.overflowY = "hidden";
      el.style.height = "0px";
      const measured = el.scrollHeight;
      if (measured > 144) {
        el.style.height = "144px";
        el.style.overflowY = "auto";
      } else {
        el.style.height = `${measured}px`;
      }
    };
    fitHeight();
    // Re-fit once the browser has applied the new (expanded/full-width) layout
    requestAnimationFrame(() => {
      fitHeight();
      scheduleMaskTracking(320);
    });
    scheduleMaskTracking(320);
  }, [scheduleMaskTracking]);

  // Expand chat input into a 2-row auto-growing card before text reaches the mic button,
  // and auto-grow textarea height smoothly across multiple lines without losing focus.
  useLayoutEffect(() => {
    syncComposerLayout();
  }, [prompt, textExpanded, isListening, syncComposerLayout]);

  // Keep overlap mask synced smoothly across keyboard open/close, menu tilt, and composer state changes
  useLayoutEffect(() => {
    scheduleMaskTracking(750);
  }, [keyboardOpen, menuOpen, desktopTilted, textExpanded, isListening, messages, scheduleMaskTracking]);

  // Keep overlap mask & textarea height synced whenever page container, chat bubble, or screen orientation changes
  useEffect(() => {
    const formEl = formRef.current;
    const maskEl = wordMaskRef.current;
    const innerEl = pageSheetInnerRef.current;
    const dockEl = bottomDockRef.current;
    if (!formEl || !maskEl) return;

    lastFormWidthRef.current = formEl.clientWidth;

    const syncDockHeight = () => {
      if (innerEl && dockEl) {
        innerEl.style.setProperty("--dock-h", `${dockEl.offsetHeight}px`);
      }
    };
    syncDockHeight();

    const handleResizeOrRotate = () => {
      syncDockHeight();
      syncComposerLayout();
      scheduleMaskTracking(750);
    };

    const handleTransitionEnd = () => {
      syncDockHeight();
      syncWordOverlapMask();
    };

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            syncDockHeight();
            if (formEl.clientWidth !== lastFormWidthRef.current) {
              lastFormWidthRef.current = formEl.clientWidth;
              syncComposerLayout();
            }
            scheduleMaskTracking(450);
          })
        : null;

    const handleFocusChange = () => {
      scheduleMaskTracking(600);
    };

    ro?.observe(formEl);
    ro?.observe(maskEl);
    if (dockEl) {
      ro?.observe(dockEl);
    }
    if (innerEl) {
      ro?.observe(innerEl);
      innerEl.addEventListener("transitionend", handleTransitionEnd);
    }
    formEl.addEventListener("transitionend", handleTransitionEnd);
    formEl.addEventListener("focusin", handleFocusChange);
    formEl.addEventListener("focusout", handleFocusChange);
    window.addEventListener("resize", handleResizeOrRotate);
    window.addEventListener("orientationchange", handleResizeOrRotate);
    const screenOrientation = window.screen?.orientation;
    screenOrientation?.addEventListener?.("change", handleResizeOrRotate);
    scheduleMaskTracking(350);

    return () => {
      ro?.disconnect();
      if (innerEl) {
        innerEl.removeEventListener("transitionend", handleTransitionEnd);
      }
      formEl.removeEventListener("transitionend", handleTransitionEnd);
      formEl.removeEventListener("focusin", handleFocusChange);
      formEl.removeEventListener("focusout", handleFocusChange);
      window.removeEventListener("resize", handleResizeOrRotate);
      window.removeEventListener("orientationchange", handleResizeOrRotate);
      screenOrientation?.removeEventListener?.("change", handleResizeOrRotate);
    };
  }, [syncComposerLayout, syncWordOverlapMask, scheduleMaskTracking]);

  const handleSelectTab = useCallback(
    (next: NavTab) => {
      if (next === activeTab) return;
      const fromIdx = NAV_TABS.indexOf(activeTab);
      const toIdx = NAV_TABS.indexOf(next);
      const dist = Math.abs(toIdx - fromIdx);
      const stretchX = dist === 1 ? 1.28 : dist === 2 ? 1.42 : 1.54;
      const stretchY = dist === 1 ? 0.8 : dist === 2 ? 0.75 : 0.71;
      setActiveTab(next);
      setTabSquish((prev) => ({ key: prev.key + 1, x: stretchX, y: stretchY }));
      try {
        window.sessionStorage.setItem("futian-active-tab", next);
      } catch {
        // ignore storage errors
      }
    },
    [activeTab]
  );

  const activeTabIndex = NAV_TABS.indexOf(activeTab);

  // Keep layout auto-fitted to the visual viewport when the mobile keyboard opens/closes or screen rotates
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const getOrientationKey = (): "portrait" | "landscape" =>
      window.innerWidth > window.innerHeight ? "landscape" : "portrait";

    const maxHeightByOrientation: Record<"portrait" | "landscape", number> = {
      portrait: 0,
      landscape: 0,
    };
    let lastOrientation = getOrientationKey();
    maxHeightByOrientation[lastOrientation] = Math.max(window.innerHeight, vv.height);

    const syncViewport = () => {
      const orientation = getOrientationKey();
      const currentFullHeight = Math.max(window.innerHeight, vv.height);

      if (orientation !== lastOrientation) {
        lastOrientation = orientation;
        if (
          maxHeightByOrientation[orientation] === 0 ||
          currentFullHeight > maxHeightByOrientation[orientation]
        ) {
          maxHeightByOrientation[orientation] = currentFullHeight;
        }
      } else if (vv.height > maxHeightByOrientation[orientation]) {
        maxHeightByOrientation[orientation] = vv.height;
      }

      document.documentElement.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
      document.documentElement.style.setProperty("--vvt", `${Math.round(vv.offsetTop)}px`);

      const baselineHeight = maxHeightByOrientation[orientation];
      const heightDrop = baselineHeight - vv.height;
      const taFocusedWithKb =
        document.activeElement === textareaRef.current && !isListeningRef.current;
      const kbThreshold = orientation === "landscape" ? 100 : 140;
      const isKb =
        heightDrop > kbThreshold ||
        (orientation === "landscape" && taFocusedWithKb && vv.height < 260);

      setKeyboardOpen(isKb);
      scheduleMaskTracking(700);
    };

    syncViewport();
    vv.addEventListener("resize", syncViewport);
    vv.addEventListener("scroll", syncViewport);
    window.addEventListener("orientationchange", syncViewport);
    const screenOrientation = window.screen?.orientation;
    screenOrientation?.addEventListener?.("change", syncViewport);
    return () => {
      vv.removeEventListener("resize", syncViewport);
      vv.removeEventListener("scroll", syncViewport);
      window.removeEventListener("orientationchange", syncViewport);
      screenOrientation?.removeEventListener?.("change", syncViewport);
      document.documentElement.style.removeProperty("--vvh");
      document.documentElement.style.removeProperty("--vvt");
    };
  }, [scheduleMaskTracking]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setDesktopTilted(false);
  }, []);

  const startNewChat = useCallback(() => {
    if (isListeningRef.current) {
      stopListening();
    }
    setActiveChatId(null);
    setMessages([]);
    setPrompt("");
    setEditingMessage(null);
    setEditDraft("");
    setChatMenuOpen(false);
    setIsChatPinned(false);
    setFindInChatOpen(false);
    setFindQuery("");
    setFindMatchIndex(0);
    beforeCursorRef.current = "";
    afterCursorRef.current = "";
    dictatedFinalRef.current = "";
    sessionFinalRef.current = "";
    interimTextRef.current = "";
    lastEmittedRef.current = "";
    cursorPosRef.current = null;
  }, [stopListening]);

  const handleOpenChatSession = useCallback(
    (session: ChatSession) => {
      if (isListeningRef.current) stopListening();
      setActiveChatId(session.id);
      setMessages(session.messages);
      setIsChatPinned(session.pinned);
      setPrompt("");
      setChatMenuOpen(false);
      setHistoryMenuChatId(null);
      setHistoryOpen(false);
      handleSelectTab("chat");
      closeMenu();
    },
    [closeMenu, handleSelectTab, stopListening]
  );

  const handleTogglePinChat = useCallback(
    (chatId: string) => {
      let nextPinned = false;
      let targetTitle = "Chat";
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id === chatId) {
            nextPinned = !s.pinned;
            targetTitle = s.title;
            return { ...s, pinned: nextPinned };
          }
          return s;
        })
      );
      if (chatId === activeChatId) {
        setIsChatPinned((prev) => !prev);
      }
      if (currentUser) {
        void upsertChatSessionInSupabase(currentUser.id, {
          id: chatId,
          title: targetTitle,
          pinned: nextPinned,
        });
      }
      setHistoryMenuChatId(null);
    },
    [activeChatId, currentUser]
  );

  const handleOpenRenameChat = useCallback((session: ChatSession) => {
    setHistoryMenuChatId(null);
    setChatMenuOpen(false);
    setRenamingChat(session);
    setRenameDraft(session.title);
  }, []);

  const handleSaveRenameChat = useCallback(() => {
    if (!renamingChat) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setSessions((prev) =>
      prev.map((s) => (s.id === renamingChat.id ? { ...s, title: trimmed } : s))
    );
    if (currentUser) {
      void upsertChatSessionInSupabase(currentUser.id, {
        id: renamingChat.id,
        title: trimmed,
        pinned: renamingChat.pinned,
      });
    }
    setRenamingChat(null);
    setRenameDraft("");
  }, [currentUser, renameDraft, renamingChat]);

  const handleConfirmDeleteChat = useCallback(() => {
    if (!deletingChat) return;
    const targetId = deletingChat.id;
    setSessions((prev) => prev.filter((s) => s.id !== targetId));
    if (currentUser) {
      void deleteChatSessionInSupabase(targetId);
    }
    if (targetId === activeChatId) {
      startNewChat();
    }
    setDeletingChat(null);
    setHistoryMenuChatId(null);
  }, [activeChatId, currentUser, deletingChat, startNewChat]);

  const handleCloseHistory = useCallback(() => {
    setHistoryMenuChatId(null);
    setHistoryOpen(false);
  }, []);

  useEffect(() => {
    if (!renamingChat) return;
    requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    });
  }, [renamingChat]);

  // Compute all inline matches for "Find in chat"
  const findMatches = (() => {
    const q = findQuery.trim().toLowerCase();
    if (!findInChatOpen || !q) return [] as { msgId: string; occurrence: number }[];
    const list: { msgId: string; occurrence: number }[] = [];
    for (const msg of messages) {
      const lower = msg.text.toLowerCase();
      let cursor = 0;
      let occurrence = 0;
      while (cursor < lower.length) {
        const idx = lower.indexOf(q, cursor);
        if (idx === -1) break;
        list.push({ msgId: msg.id, occurrence });
        cursor = idx + q.length;
        occurrence += 1;
      }
    }
    return list;
  })();

  const safeFindMatchIndex =
    findMatches.length > 0 ? findMatchIndex % findMatches.length : 0;
  const activeFindMatch = findMatches[safeFindMatchIndex] ?? null;

  useEffect(() => {
    if (!findInChatOpen) return;
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
    });
  }, [findInChatOpen]);

  useEffect(() => {
    if (!findInChatOpen || !activeFindMatch) return;
    requestAnimationFrame(() => {
      const activeMark = document.querySelector<HTMLElement>(
        '[data-find-active="true"]'
      );
      if (activeMark) {
        activeMark.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  }, [findInChatOpen, activeFindMatch?.msgId, activeFindMatch?.occurrence]);

  const handleCloseFindInChat = useCallback(() => {
    setFindInChatOpen(false);
    setFindQuery("");
    setFindMatchIndex(0);
  }, []);

  const handleStepFindMatch = useCallback(
    (delta: number) => {
      if (findMatches.length === 0) return;
      setFindMatchIndex((prev) => {
        const len = findMatches.length;
        return ((prev + delta) % len + len) % len;
      });
    },
    [findMatches.length]
  );

  // Load saved theme preference and signed-in user once on mount
  useEffect(() => {
    // One-time factory reset of stale local browser data (runs once per browser)
    try {
      if (window.localStorage.getItem("futian-factory-reset-v1") !== "done") {
        const keepKeys = new Set(["futian-theme", "futian-watermark"]);
        for (let i = window.localStorage.length - 1; i >= 0; i--) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith("futian-") && !keepKeys.has(k)) {
            window.localStorage.removeItem(k);
          }
        }
        window.sessionStorage.removeItem("futian-auth-view");
        window.sessionStorage.removeItem("futian-active-tab");
        window.localStorage.setItem("futian-factory-reset-v1", "done");
        setSessions([]);
        setMessages([]);
        setActiveChatId(null);
        setReadUpdateIds([]);
      }
    } catch {
      // ignore storage errors
    }

    // Client-side timestamp & suppressed urgent updates (Next.js 16 prerender safe)
    setNowMs(Date.now());
    try {
      const rawSuppressed = window.localStorage.getItem(
        "futian-suppressed-urgent-updates"
      );
      if (rawSuppressed) {
        const parsed = JSON.parse(rawSuppressed);
        if (Array.isArray(parsed)) {
          setSuppressedUrgentIds(parsed.filter((x): x is string => typeof x === "string"));
        }
      }
    } catch {
      // ignore
    }

    try {
      const saved = window.localStorage.getItem("futian-theme");
      if (saved === "light" || saved === "dark" || saved === "system") {
        setThemeMode(saved);
      }
    } catch {
      // ignore storage errors
    }
    void (async () => {
      const [sbUser, liveSettings] = await Promise.all([
        fetchCurrentSupabaseUser(),
        loadPlatformSettingsFromSupabase(),
      ]);
      setPlatformSettings(liveSettings);
      // Keep Admin Console sessions separate so Admin never appears as a student on "/"
      if (!sbUser || sbUser.role === "admin") return;
      setCurrentUser(sbUser);
      const [dbChats, dbReads] = await Promise.all([
        loadUserChatsFromSupabase(sbUser.id),
        loadUserReadUpdatesFromSupabase(sbUser.id),
      ]);
      if (dbChats.length > 0) {
        setSessions(dbChats);
      }
      if (dbReads.length > 0) {
        setReadUpdateIds((prev) => Array.from(new Set([...prev, ...dbReads])));
      }
    })();
    try {
      const rawNotifs = window.localStorage.getItem("futian-notifications");
      if (rawNotifs) {
        const parsed = JSON.parse(rawNotifs);
        if (parsed && typeof parsed === "object") {
          setNotifPrefs({
            campusUpdates: Boolean(parsed.campusUpdates ?? true),
            chatResponses: Boolean(parsed.chatResponses ?? true),
            soundEffects: Boolean(parsed.soundEffects ?? false),
            deviceAlerts: Boolean(parsed.deviceAlerts ?? false),
          });
        }
      }
      const savedWm = window.localStorage.getItem("futian-watermark");
      if (savedWm === "false") setShowWatermark(false);
      const savedVoiceLang = window.localStorage.getItem("futian-voice-lang");
      if (savedVoiceLang) setVoiceLang(savedVoiceLang);
      const savedSilence = Number(
        window.localStorage.getItem("futian-voice-silence")
      );
      if ([5000, 7500, 10000, 15000].includes(savedSilence)) {
        setVoiceSilenceMs(savedSilence);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleToggleWatermark = useCallback(() => {
    setShowWatermark((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("futian-watermark", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleChangeVoiceLang = useCallback((lang: string) => {
    setVoiceLang(lang);
    try {
      window.localStorage.setItem("futian-voice-lang", lang);
    } catch {
      // ignore
    }
  }, []);

  const handleChangeVoiceSilence = useCallback((msStr: string) => {
    const ms = Number(msStr);
    if (!Number.isFinite(ms)) return;
    setVoiceSilenceMs(ms);
    try {
      window.localStorage.setItem("futian-voice-silence", String(ms));
    } catch {
      // ignore
    }
  }, []);

  const handleExportChatHistory = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: "FUTIAN",
      sessions:
        sessions.length > 0
          ? sessions
          : messages.length > 0
            ? [{ id: "current", title: "Current Chat", pinned: isChatPinned, messages }]
            : [],
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `futian-chat-history-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [isChatPinned, messages, sessions]);

  const handleDeleteAccount = useCallback(async () => {
    if (!currentUser) return;
    const res = await deleteOwnAccountInSupabase();
    if (!res.ok) {
      setSecError(res.error || "Could not delete account.");
      return;
    }
    saveCurrentUser(null);
    setCurrentUser(null);
    setSessions([]);
    startNewChat();
    setConfirmDeleteAccount(false);
    setSecCurrentPass("");
    setSecNewPass("");
    setSecConfirmPass("");
    setSecError(null);
    setSecSuccess(null);
  }, [currentUser, startNewChat]);

  const toggleNotifPref = useCallback(
    (key: "campusUpdates" | "chatResponses" | "soundEffects") => {
      setNotifPrefs((prev) => {
        const next = { ...prev, [key]: !prev[key] };
        try {
          window.localStorage.setItem("futian-notifications", JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    []
  );

  const handleCopySupportEmail = useCallback(() => {
    const emailText = "hellofutian@gmail.com";
    const done = () => {
      setSupportEmailCopied(true);
      window.setTimeout(() => setSupportEmailCopied(false), 1600);
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(emailText).then(done).catch(done);
    } else {
      done();
    }
  }, []);

  const handleOpenAuth = useCallback((mode: AuthViewMode) => {
    setAuthMode(mode);
    setAuthOpen(true);
    try {
      window.sessionStorage.setItem("futian-auth-view", mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleAuthModeChange = useCallback((mode: AuthViewMode) => {
    setAuthMode(mode);
    try {
      window.sessionStorage.setItem("futian-auth-view", mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleCloseAuth = useCallback(() => {
    setAuthOpen(false);
    try {
      window.sessionStorage.removeItem("futian-auth-view");
    } catch {
      // ignore storage errors
    }
  }, []);

  // Fetch live daily AI usage quota whenever user/plan changes
  useEffect(() => {
    const qs = new URLSearchParams();
    if (currentUser?.id) qs.set("userId", currentUser.id);
    const fp = getGuestDeviceFingerprint();
    if (fp) qs.set("deviceFp", fp);
    const queryStr = qs.toString() ? `?${qs.toString()}` : "";
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/chat${queryStr}`);
        if (!res.ok || cancelled) return;
        const q = (await res.json()) as {
          used?: number;
          limit?: number;
          remaining?: number;
          tier?: string;
        };
        if (!cancelled && typeof q.limit === "number") {
          setAiQuota({
            used: Number(q.used ?? 0),
            limit: q.limit,
            remaining: Number(q.remaining ?? Math.max(0, q.limit - Number(q.used ?? 0))),
            tier: String(q.tier ?? "guest"),
          });
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id, currentUser?.plan, currentUser?.planExpiresAt]);

  // Verify Paystack redirect callback (?paystack_verify=1&reference=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const ref = params.get("reference") || params.get("trxref");
    if (!params.get("paystack_verify") || !ref) return;

    void (async () => {
      try {
        const sb = getSupabaseBrowserClient();
        const sess = sb ? await sb.auth.getSession() : null;
        const token = sess?.data?.session?.access_token;
        if (!token) return;

        const res = await fetch("/api/paystack/verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ reference: ref }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          days?: number;
          error?: string;
        };
        window.history.replaceState(null, "", window.location.pathname);
        if (res.ok && data.ok) {
          const refreshed = await fetchCurrentSupabaseUser();
          if (refreshed) setCurrentUser(refreshed);
          setPaystackToast(
            `FUTIAN Premium activated for ${data.days ?? platformSettings.premiumDays} days!`
          );
          window.setTimeout(() => setPaystackToast(null), 5000);
        } else {
          setPaystackToast(data.error || "Could not verify Paystack payment.");
          window.setTimeout(() => setPaystackToast(null), 5000);
        }
      } catch {
        // ignore
      }
    })();
  }, [platformSettings.premiumDays]);

  // Register Service Worker, listen for notification clicks, and subscribe to Realtime Campus Updates
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("Notification" in window)) {
      setNotifPermission("unsupported");
    } else {
      setNotifPermission(window.Notification.permission);
    }

    // Open Updates tab (and exact update modal) when launched via notification click
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === "update") {
      setActiveTab("update");
      const uidParam = params.get("updateId");
      if (uidParam) setNotifOpenUpdateId(uidParam);
      window.history.replaceState(null, "", window.location.pathname);
    }

    // Detect installed standalone PWA mode & capture native Chrome/Android install prompt
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
    setIsAppInstalled(standalone);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(
        e as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
      );
    };
    const onAppInstalled = () => {
      setIsAppInstalled(true);
      setDeferredInstallPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => {
          swRegRef.current = reg;
        })
        .catch(() => {});

      const onSwMessage = (ev: MessageEvent) => {
        if (ev.data?.type === "FUTIAN_OPEN_UPDATES") {
          setActiveTab("update");
          if (typeof ev.data.updateId === "string" && ev.data.updateId) {
            setNotifOpenUpdateId(ev.data.updateId);
          }
        }
      };
      navigator.serviceWorker.addEventListener("message", onSwMessage);
      return () => {
        navigator.serviceWorker.removeEventListener("message", onSwMessage);
        window.removeEventListener("beforeinstallprompt", onBeforeInstall);
        window.removeEventListener("appinstalled", onAppInstalled);
      };
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  const triggerNativeNotification = useCallback(
    async (title: string, body: string, tag: string, updateId?: string) => {
      if (typeof window === "undefined" || !("Notification" in window)) return;
      if (window.Notification.permission !== "granted") return;
      const targetUrl = updateId
        ? `/?tab=update&updateId=${encodeURIComponent(updateId)}`
        : "/?tab=update";
      try {
        const reg =
          swRegRef.current ||
          ("serviceWorker" in navigator
            ? await navigator.serviceWorker.ready.catch(() => null)
            : null);
        if (reg && typeof reg.showNotification === "function") {
          await reg.showNotification(title, {
            body,
            tag,
            data: { url: targetUrl, updateId: updateId ?? null },
          });
          return;
        }
        const n = new window.Notification(title, { body, tag });
        n.onclick = () => {
          window.focus();
          setActiveTab("update");
          if (updateId) setNotifOpenUpdateId(updateId);
        };
      } catch {
        // ignore OS notification errors
      }
    },
    []
  );

  const handleToggleDeviceAlerts = useCallback(async () => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotifPermission("unsupported");
      return;
    }
    if (notifPrefs.deviceAlerts) {
      // Turn OFF device notification bar alerts
      setNotifPrefs((prev) => {
        const next = { ...prev, deviceAlerts: false };
        try {
          window.localStorage.setItem("futian-notifications", JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      return;
    }

    // Turn ON: request permission if not already granted
    let perm = window.Notification.permission;
    if (perm === "default") {
      try {
        perm = await window.Notification.requestPermission();
      } catch {
        return;
      }
    }
    setNotifPermission(perm);
    if (perm === "granted") {
      setNotifPrefs((prev) => {
        const next = { ...prev, deviceAlerts: true };
        try {
          window.localStorage.setItem("futian-notifications", JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      void triggerNativeNotification(
        "FUTIAN Alerts Enabled",
        "Campus updates will now appear in your notification bar. You can turn this off anytime in Settings.",
        "futian-notif-enabled"
      );
    }
  }, [notifPrefs.deviceAlerts, triggerNativeNotification]);

  // Live Supabase Realtime listener for newly published Campus Updates
  useEffect(() => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const channel = sb
      .channel("futian-live-updates")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "updates" },
        (payload) => {
          const row = payload.new as Record<string, unknown>;
          if (!row || row.status !== "published") return;
          const mapped: UpdateItem = {
            id: String(row.id),
            title: String(row.title ?? ""),
            body: typeof row.body === "string" ? row.body : undefined,
            imageUrl: typeof row.image_url === "string" ? row.image_url : undefined,
            category: (row.category ?? "general") as UpdateItem["category"],
            audience: (row.audience ?? "everyone") as UpdateItem["audience"],
            schoolCode: typeof row.school_code === "string" ? row.school_code : undefined,
            schoolCodes: Array.isArray(row.school_codes) ? (row.school_codes as string[]) : undefined,
            departmentCode:
              typeof row.department_code === "string" ? row.department_code : undefined,
            departmentCodes: Array.isArray(row.department_codes)
              ? (row.department_codes as string[])
              : undefined,
            level: typeof row.level === "number" ? row.level : undefined,
            levels: Array.isArray(row.levels) ? (row.levels as number[]) : undefined,
            postedBy: String(row.poster_name ?? "FUTIAN"),
            posterRole: (row.poster_role === "Contributor"
              ? "Contributor"
              : "Admin") as UpdateItem["posterRole"],
            createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
            isUrgent: Boolean(row.is_urgent),
            popupExpiresAt:
              typeof row.popup_expires_at === "string" ? row.popup_expires_at : null,
          };

          setUpdateItems((prev) =>
            prev.some((u) => u.id === mapped.id) ? prev : [mapped, ...prev]
          );

          // Check if update matches this user's School/Dept/Level before alerting
          let matchesUser = mapped.audience === "everyone";
          if (!matchesUser && currentUser) {
            const schools =
              mapped.schoolCodes && mapped.schoolCodes.length > 0
                ? mapped.schoolCodes
                : mapped.schoolCode
                  ? [mapped.schoolCode]
                  : [];
            const depts =
              mapped.departmentCodes && mapped.departmentCodes.length > 0
                ? mapped.departmentCodes
                : mapped.departmentCode
                  ? [mapped.departmentCode]
                  : [];
            const lvls =
              mapped.levels && mapped.levels.length > 0
                ? mapped.levels
                : typeof mapped.level === "number"
                  ? [mapped.level]
                  : [];
            matchesUser =
              (schools.length === 0 || schools.includes(currentUser.schoolCode)) &&
              (depts.length === 0 || depts.includes(currentUser.departmentCode)) &&
              (lvls.length === 0 || lvls.includes(currentUser.level));
          }

          if (matchesUser && notifPrefs.campusUpdates && notifPrefs.deviceAlerts) {
            void triggerNativeNotification(
              mapped.isUrgent ? `Urgent: ${mapped.title}` : `FUTIAN Update: ${mapped.title}`,
              mapped.body || "Tap to view the new campus update in FUTIAN.",
              `futian-upd-${mapped.id}`,
              mapped.id
            );
          }
        }
      )
      .subscribe();

    return () => {
      void sb.removeChannel(channel);
    };
  }, [currentUser, notifPrefs.campusUpdates, notifPrefs.deviceAlerts, triggerNativeNotification]);

  // Auto-logout this device if a 3rd device logged in and evicted it (max 2 devices)
  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    const verifyDevice = async () => {
      const stillActive = await checkCurrentDeviceActiveInSupabase();
      if (!active || stillActive) return;
      await signOutFromSupabase();
      saveCurrentUser(null);
      setCurrentUser(null);
      setSessions([]);
      setMessages([]);
      setActiveChatId(null);
      setPaystackToast(
        "Signed out: your account was logged in on another device (max 2 active devices)."
      );
      window.setTimeout(() => setPaystackToast(null), 6000);
    };
    void verifyDevice();
    const onFocus = () => void verifyDevice();
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => void verifyDevice(), 90_000);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [currentUser]);

  // Track Ad impressions once per ad per session
  useEffect(() => {
    if (menuOpen && activeSidebarAd && !trackedAdImpressionsRef.current.has(activeSidebarAd.id)) {
      trackedAdImpressionsRef.current.add(activeSidebarAd.id);
      void trackAdEventInSupabase(activeSidebarAd.id, "impression");
    }
  }, [menuOpen, activeSidebarAd]);

  useEffect(() => {
    if (
      welcomeFinished &&
      !activeUrgentUpdate &&
      activeWelcomeAd &&
      !authOpen &&
      !trackedAdImpressionsRef.current.has(activeWelcomeAd.id)
    ) {
      trackedAdImpressionsRef.current.add(activeWelcomeAd.id);
      void trackAdEventInSupabase(activeWelcomeAd.id, "impression");
    }
  }, [welcomeFinished, activeUrgentUpdate, activeWelcomeAd, authOpen]);

  const handleStartPaystackCheckout = useCallback(async () => {
    if (paystackBusy) return;
    setPaystackError(null);
    if (!currentUser) {
      setSettingsOpen(false);
      handleOpenAuth("login");
      return;
    }
    setPaystackBusy(true);
    try {
      const sb = getSupabaseBrowserClient();
      const sess = sb ? await sb.auth.getSession() : null;
      const token = sess?.data?.session?.access_token;
      if (!token) {
        setPaystackError("Please log in again to continue.");
        return;
      }
      const res = await fetch("/api/paystack/initialize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });
      const data = (await res.json().catch(() => ({}))) as {
        authorizationUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.authorizationUrl) {
        setPaystackError(data.error || "Could not start Paystack checkout.");
        return;
      }
      window.location.href = data.authorizationUrl;
    } catch {
      setPaystackError("Network error while connecting to Paystack.");
    } finally {
      setPaystackBusy(false);
    }
  }, [currentUser, handleOpenAuth, paystackBusy]);

  const handleAuthSuccess = useCallback(
    (user: FutianUser) => {
      setCurrentUser(user);
      setAuthOpen(false);
      try {
        window.sessionStorage.removeItem("futian-auth-view");
      } catch {
        // ignore storage errors
      }
      closeMenu();
      void (async () => {
        const [dbChats, dbReads] = await Promise.all([
          loadUserChatsFromSupabase(user.id),
          loadUserReadUpdatesFromSupabase(user.id),
        ]);
        const dbIds = new Set(dbChats.map((c) => c.id));
        const localOnly = sessions.filter((s) => !dbIds.has(s.id) && s.messages.length > 0);
        const uploadedLocal =
          localOnly.length > 0
            ? await syncLocalChatsToSupabase(user.id, localOnly)
            : [];
        const merged = [...uploadedLocal, ...dbChats].sort(
          (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt
        );
        if (merged.length > 0) {
          setSessions(merged);
        }
        if (dbReads.length > 0) {
          setReadUpdateIds((prev) => Array.from(new Set([...prev, ...dbReads])));
        }
      })();
    },
    [closeMenu, sessions]
  );

  const handleLogout = useCallback(() => {
    void signOutFromSupabase();
    saveCurrentUser(null);
    setCurrentUser(null);
    setSessions([]);
    startNewChat();
    setSecCurrentPass("");
    setSecNewPass("");
    setSecConfirmPass("");
    setSecError(null);
    setSecSuccess(null);
  }, [startNewChat]);

  const handleChangePassword = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!currentUser) return;
      setSecError(null);
      setSecSuccess(null);

      if (!secCurrentPass) {
        setSecError("Please enter your current password.");
        return;
      }
      const passErr = validatePassword(secNewPass);
      if (passErr) {
        setSecError(passErr);
        return;
      }
      if (secNewPass !== secConfirmPass) {
        setSecError("New passwords do not match.");
        return;
      }

      const res = await changePasswordInSupabase(
        currentUser.email,
        secCurrentPass,
        secNewPass
      );
      if (!res.ok) {
        setSecError(res.error || "Could not update password.");
        return;
      }

      setSecCurrentPass("");
      setSecNewPass("");
      setSecConfirmPass("");
      setSecSuccess("Password updated.");
    },
    [currentUser, secConfirmPass, secCurrentPass, secNewPass]
  );

  useEffect(() => {
    const root = document.documentElement;
    if (themeMode === "system") {
      delete root.dataset.theme;
    } else {
      root.dataset.theme = themeMode;
    }
    try {
      window.localStorage.setItem("futian-theme", themeMode);
    } catch {
      // ignore storage errors
    }
  }, [themeMode]);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
    setConfirmClearAll(false);
  }, []);

  const handleSelectMenuItem = useCallback(
    (id: SideMenuId) => {
      setActiveMenuItem(id);
      if (id === "search") {
        // Keep side menu open and tilted exactly as it is while Global Search opens on top
        setSearchOpen(true);
      } else if (id === "chat-history") {
        // Keep side menu open and tilted while Chat History modal opens on top
        setHistoryMenuChatId(null);
        setHistoryOpen(true);
      } else if (id === "settings") {
        // Keep side menu open and tilted while Settings and More modal opens on top
        setSettingsSection(null);
        setConfirmClearAll(false);
        setSecError(null);
        setSecSuccess(null);
        setSettingsOpen(true);
      } else if (id === "auth") {
        if (currentUser) {
          setSettingsSection("account");
          setConfirmClearAll(false);
          setSettingsOpen(true);
        } else {
          handleOpenAuth("login");
        }
      } else if (id === "new-chat") {
        startNewChat();
        handleSelectTab("chat");
        closeMenu();
      } else if (id === "portal") {
        window.open("https://portal.futia.edu.ng", "_blank", "noopener,noreferrer");
      } else if (id === "site") {
        window.open("https://futia.edu.ng", "_blank", "noopener,noreferrer");
      } else if (id === "library" || id === "update" || id === "map") {
        handleSelectTab(id);
        closeMenu();
      }
    },
    [closeMenu, currentUser, handleOpenAuth, handleSelectTab, startNewChat]
  );

  const handleCloseSearch = useCallback(() => {
    setSearchOpen(false);
  }, []);

  const handleSelectSearchResult = useCallback(
    (item: GlobalSearchItem) => {
      setSearchOpen(false);
      if (item.category === "chats") {
        handleSelectTab("chat");
        // Always straighten the main page back to full screen when jumping to a result
        closeMenu();

        if (item.chatId && item.chatId !== activeChatId) {
          const targetSession = sessions.find((s) => s.id === item.chatId);
          if (targetSession) {
            setActiveChatId(targetSession.id);
            setMessages(targetSession.messages);
            setIsChatPinned(targetSession.pinned);
          }
        }

        const targetId = item.messageId;
        if (targetId) {
          window.setTimeout(() => {
            const el = document.querySelector<HTMLElement>(
              `[data-chat-msg-id="${targetId}"]`
            );
            if (el) {
              el.scrollIntoView({ behavior: "smooth", block: "center" });
            }
            setHighlightedMessageId(targetId);
            if (pulseTimerRef.current !== null) {
              window.clearTimeout(pulseTimerRef.current);
            }
            pulseTimerRef.current = window.setTimeout(() => {
              setHighlightedMessageId((curr) => (curr === targetId ? null : curr));
              pulseTimerRef.current = null;
            }, 1400);
          }, 120);
        }
      } else if (item.category === "library") {
        setActiveMenuItem("library");
        handleSelectTab("library");
        closeMenu();
      } else if (item.category === "updates") {
        setActiveMenuItem("update");
        handleSelectTab("update");
        closeMenu();
      } else if (item.category === "map") {
        setActiveMenuItem("map");
        handleSelectTab("map");
        closeMenu();
      } else if (item.category === "settings") {
        if (item.settingsTarget === "ad-center") {
          window.location.href = "/ad-center";
          return;
        }
        setActiveMenuItem("settings");
        setEditingProfile(false);
        setSettingsSection(item.settingsTarget ?? null);
        setSettingsOpen(true);
      }
    },
    [activeChatId, closeMenu, handleSelectTab, sessions]
  );

  // Auto-focus search input when Global Search modal opens
  useEffect(() => {
    if (!searchOpen) return;
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, [searchOpen]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  const toggleMenu = useCallback(() => {
    setMenuOpen((prev) => {
      const next = !prev;
      setDesktopTilted(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!chatMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (chatMenuRef.current?.contains(e.target as Node)) return;
      setChatMenuOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [chatMenuOpen]);

  // Fade any chat bubble text directly underneath the open top-right options dropdown
  useLayoutEffect(() => {
    const maskEl = chatDropdownMaskRef.current;
    if (!maskEl) return;

    if (!chatMenuOpen) {
      maskEl.style.maskImage = "";
      maskEl.style.webkitMaskImage = "";
      return;
    }

    const syncDropdownMask = () => {
      const menuEl = chatMenuRef.current;
      const dropEl = chatDropdownRef.current;
      const targetMask = chatDropdownMaskRef.current;
      if (!menuEl || !dropEl || !targetMask) return;

      const wrapRect = targetMask.getBoundingClientRect();
      const menuRect = menuEl.getBoundingClientRect();
      const dw = dropEl.offsetWidth;
      const dh = dropEl.offsetHeight;
      if (wrapRect.width <= 0 || wrapRect.height <= 0 || dw <= 0 || dh <= 0) return;

      const x = menuRect.right - wrapRect.left - dw;
      const y = menuRect.bottom + 10 - wrapRect.top;
      const W = Math.round(wrapRect.width);
      const H = Math.round(wrapRect.height);

      const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}' viewBox='0 0 ${W} ${H}'><defs><mask id='m'><rect width='${W}' height='${H}' fill='white'/><rect x='${x.toFixed(1)}' y='${y.toFixed(1)}' width='${dw}' height='${dh}' rx='20' fill='rgb(23,23,23)'/></mask></defs><rect width='${W}' height='${H}' fill='black' mask='url(#m)'/></svg>`;
      const maskUrl = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
      targetMask.style.maskImage = maskUrl;
      targetMask.style.webkitMaskImage = maskUrl;
    };

    syncDropdownMask();
    const rafId = requestAnimationFrame(syncDropdownMask);
    window.addEventListener("resize", syncDropdownMask);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", syncDropdownMask);
    };
  }, [chatMenuOpen, messages.length, menuOpen, desktopTilted]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape") {
        if (authOpen) {
          handleCloseAuth();
        } else if (renamingChat) {
          setRenamingChat(null);
          setRenameDraft("");
        } else if (deletingChat) {
          setDeletingChat(null);
        } else if (historyMenuChatId) {
          setHistoryMenuChatId(null);
        } else if (editingMessage) {
          handleCancelEdit();
        } else if (historyOpen) {
          handleCloseHistory();
        } else if (settingsOpen) {
          handleCloseSettings();
        } else if (searchOpen) {
          // Close only Global Search so the side menu stays open & tilted as it was
          setSearchOpen(false);
        } else if (findInChatOpen) {
          handleCloseFindInChat();
        } else if (chatMenuOpen) {
          setChatMenuOpen(false);
        } else if (menuOpen) {
          closeMenu();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authOpen, menuOpen, editingMessage, renamingChat, deletingChat, historyMenuChatId, historyOpen, settingsOpen, searchOpen, findInChatOpen, chatMenuOpen, closeMenu, handleCancelEdit, handleCloseAuth, handleCloseFindInChat, handleCloseHistory, handleCloseSettings]);

  useEffect(() => {
    setGlassMaps(
      generateLiquidGlassMaps({
        size: 48,
        bezelWidth: 12,
        glassThickness: 200,
        refractionScale: 1.5,
        specularOpacity: 0.72,
      })
    );
  }, []);

  const clearScheduled = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const applyFrame = useCallback((elapsedSteps: number) => {
    let allDone = true;

    // Frame-locked zoom-out, spacing tightening, and watermark reveal (GPU transform + opacity only)
    const rawZoom = Math.min(
      1,
      Math.max(0, (elapsedSteps - ZOOM_START_STEPS) / ZOOM_OVERLAP_STEPS)
    );
    const easedZoom = easeInOutCubic(rawZoom);

    for (let i = 0; i < REELS.length; i++) {
      const reel = REELS[i];
      const stripEl = stripRefs.current[i];
      if (stripEl) {
        const localSteps = elapsedSteps - i;
        const progress = computeReelProgress(localSteps, reel.steps);
        if (progress < reel.steps) {
          allDone = false;
        }

        const currentIndex = reel.steps - progress;
        const yEm = CENTER_OFFSET_EM - currentIndex * SLOT_HEIGHT_EM;
        stripEl.style.transform = `translate3d(0, ${yEm}em, 0)`;
      }

      const slotEl = slotRefs.current[i];
      if (slotEl) {
        const xEm = SLOT_KERN_SHIFT_EM[i] * easedZoom;
        slotEl.style.transform = `translate3d(${xEm.toFixed(4)}em, 0, 0)`;
      }
    }

    // Quick soft fade-in while already spinning
    const fadeT = Math.min(
      1,
      Math.max(0, (elapsedSteps - START_OFFSET_STEPS) / FADE_IN_STEPS)
    );

    if (wordRef.current) {
      const wordScale = 1 - 0.2 * easedZoom; // 1 -> 0.80
      // Start at dead center of the blank screen, then glide smoothly into exact center above the bottom bar
      const introLiftPx = (1 - easedZoom) * 64;
      wordRef.current.style.opacity = fadeT.toFixed(4);
      wordRef.current.style.transform = `translate3d(0, ${introLiftPx.toFixed(2)}px, 0) scale3d(${wordScale.toFixed(5)}, ${wordScale.toFixed(5)}, 1)`;
    }

    const wmScale = 1.16 - 0.16 * easedZoom; // 1.16 -> 1.0 (pure GPU, no blur)
    const planeScale = `scale3d(${wmScale.toFixed(5)}, ${wmScale.toFixed(5)}, 1)`;
    const planeOpacity = easedZoom.toFixed(4);

    if (watermarkRef.current) {
      watermarkRef.current.style.opacity = planeOpacity;
      watermarkRef.current.style.transform = planeScale;
    }

    if (uiLayerRef.current) {
      uiLayerRef.current.style.opacity = planeOpacity;
      uiLayerRef.current.style.transform = rawZoom >= 1 ? "" : planeScale;
    }

    if (menuButtonRef.current) {
      menuButtonRef.current.style.pointerEvents = rawZoom >= 1 ? "auto" : "none";
    }

    if (bottomDockRef.current) {
      bottomDockRef.current.style.pointerEvents = rawZoom >= 1 ? "auto" : "none";
    }

    return allDone && rawZoom >= 1;
  }, []);

  const startAnimation = useCallback(() => {
    clearScheduled();

    // Start immediately already mid-spin
    applyFrame(START_OFFSET_STEPS);
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsedSec = (now - startTime) / 1000;
      const elapsedSteps = START_OFFSET_STEPS + elapsedSec * STEPS_PER_SECOND;
      const done = applyFrame(elapsedSteps);

      if (!done) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        scheduleMaskTracking(250);
        setWelcomeFinished(true);
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [applyFrame, clearScheduled, scheduleMaskTracking]);

  // Persist chats & active chat in sessionStorage so refreshing while in an active chat keeps you there
  useEffect(() => {
    if (!sessionsHydratedRef.current) return;
    try {
      window.sessionStorage.setItem("futian-sessions", JSON.stringify(sessions));
      if (activeChatId) {
        window.sessionStorage.setItem("futian-active-chat", activeChatId);
      } else {
        window.sessionStorage.removeItem("futian-active-chat");
      }
    } catch {
      // ignore storage errors
    }
  }, [sessions, activeChatId]);

  useEffect(() => {
    let hasActiveChat = false;
    let hasSavedAuthView = false;
    let hasSavedNonChatTab = false;
    try {
      const savedTab = window.sessionStorage.getItem("futian-active-tab");
      if (
        savedTab === "chat" ||
        savedTab === "library" ||
        savedTab === "update" ||
        savedTab === "map"
      ) {
        setActiveTab(savedTab);
        if (savedTab !== "chat") {
          hasSavedNonChatTab = true;
        }
      }

      const savedAuthView = window.sessionStorage.getItem("futian-auth-view");
      if (
        savedAuthView === "login" ||
        savedAuthView === "signup" ||
        savedAuthView === "forgot"
      ) {
        setAuthMode(savedAuthView);
        setAuthOpen(true);
        hasSavedAuthView = true;
      }

      const rawReadUpdates = window.localStorage.getItem("futian-read-updates");
      if (rawReadUpdates) {
        const parsedRead = JSON.parse(rawReadUpdates) as string[];
        if (Array.isArray(parsedRead)) {
          setReadUpdateIds(parsedRead.filter((id) => typeof id === "string"));
        }
      }

      const rawSessions = window.sessionStorage.getItem("futian-sessions");
      const savedActiveId = window.sessionStorage.getItem("futian-active-chat");
      if (rawSessions) {
        const parsed = JSON.parse(rawSessions) as ChatSession[];
        if (Array.isArray(parsed)) {
          setSessions(parsed);
          if (savedActiveId) {
            const active = parsed.find((s) => s.id === savedActiveId);
            if (active && Array.isArray(active.messages) && active.messages.length > 0) {
              setActiveChatId(active.id);
              setMessages(active.messages);
              setIsChatPinned(Boolean(active.pinned));
              hasActiveChat = true;
            }
          }
        }
      }
    } catch {
      // ignore malformed storage
    }
    sessionsHydratedRef.current = true;

    if (hasActiveChat || hasSavedAuthView || hasSavedNonChatTab) {
      // Skip the rolling welcome screen completely when resuming an active chat, Auth view, or non-chat tab
      clearScheduled();
      applyFrame(TOTAL_ANIM_STEPS);
      scheduleMaskTracking(250);
    } else {
      startAnimation();
    }
    return clearScheduled;
  }, [applyFrame, clearScheduled, scheduleMaskTracking, startAnimation]);

  return (
    <div className="menu-stage select-none text-foreground">
      {/* Optical Liquid Glass SVG filter: 1.0px blur, Convex Squircle lens bending, subtle chromatic dispersion, razor-sharp specular rim */}
      <svg
        aria-hidden="true"
        width="48"
        height="48"
        className="pointer-events-none fixed -left-[9999px] -top-[9999px] opacity-0"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <filter
            id="liquid-glass-refract"
            filterUnits="userSpaceOnUse"
            primitiveUnits="userSpaceOnUse"
            x="0"
            y="0"
            width="48"
            height="48"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur in="SourceGraphic" stdDeviation="0.45" result="blurred" />
            {glassMaps && (
              <>
                <feImage
                  href={glassMaps.displacementUrl}
                  x="0"
                  y="0"
                  width="48"
                  height="48"
                  preserveAspectRatio="none"
                  result="dispMap"
                />
                {/* Crisp RGB chromatic dispersion like real thick crystal glass */}
                <feDisplacementMap
                  in="blurred"
                  in2="dispMap"
                  scale={glassMaps.scale * 0.9}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispR"
                />
                <feColorMatrix
                  in="dispR"
                  type="matrix"
                  values="1.15 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
                  result="chanR"
                />
                <feDisplacementMap
                  in="blurred"
                  in2="dispMap"
                  scale={glassMaps.scale}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispG"
                />
                <feColorMatrix
                  in="dispG"
                  type="matrix"
                  values="0 0 0 0 0  0 1.15 0 0 0  0 0 0 0 0  0 0 0 1 0"
                  result="chanG"
                />
                <feDisplacementMap
                  in="blurred"
                  in2="dispMap"
                  scale={glassMaps.scale * 1.12}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="dispB"
                />
                <feColorMatrix
                  in="dispB"
                  type="matrix"
                  values="0 0 0 0 0  0 0 0 0 0  0 0 1.15 0 0  0 0 0 1 0"
                  result="chanB"
                />
                <feBlend in="chanR" in2="chanG" mode="screen" result="rg" />
                <feBlend in="rg" in2="chanB" mode="screen" result="chromatic" />
                <feImage
                  href={glassMaps.specularUrl}
                  x="0"
                  y="0"
                  width="48"
                  height="48"
                  preserveAspectRatio="none"
                  result="specMap"
                />
                <feBlend in="specMap" in2="chromatic" mode="screen" />
              </>
            )}
          </filter>
        </defs>
      </svg>

      {/* Menu layer behind the main page container */}
      <aside
        aria-label="Menu"
        aria-hidden={!menuOpen}
        className={`absolute inset-y-0 left-0 z-0 menu-panel flex flex-col overflow-hidden ${
          menuOpen ? "is-open pointer-events-auto" : "pointer-events-none"
        }`}
        style={{
          paddingTop: "max(1.25rem, env(safe-area-inset-top))",
          paddingBottom: "max(1.15rem, env(safe-area-inset-bottom))",
          paddingLeft: "max(0.85rem, env(safe-area-inset-left))",
          paddingRight: "0.85rem",
        }}
      >
        <nav
          aria-label="Side panel menu"
          className="composer-scroll flex h-full w-full flex-col gap-1.5 overflow-y-auto pr-0.5"
        >
          {(
            [
              {
                id: "search" as SideMenuId,
                label: "Search",
                icon: (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                ),
              },
              {
                id: "new-chat" as SideMenuId,
                label: "New Chat",
                icon: (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                    <path d="M18.375 2.625a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z" />
                  </svg>
                ),
              },
              {
                id: "portal" as SideMenuId,
                label: "Portal",
                icon: (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
                    <rect
                      x="14.1"
                      y="4.1"
                      width="5.8"
                      height="5.8"
                      rx="1.5"
                      transform="rotate(45 17 7)"
                    />
                    <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
                    <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
                  </svg>
                ),
              },
              {
                id: "site" as SideMenuId,
                label: "Site",
                icon: (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="9" />
                    <path d="M3.6 9h16.8" />
                    <path d="M3.6 15h16.8" />
                    <path d="M12 3a13.5 13.5 0 0 1 0 18" />
                    <path d="M12 3a13.5 13.5 0 0 0 0 18" />
                  </svg>
                ),
              },
              {
                id: "library" as SideMenuId,
                label: "Library",
                icon: (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                    <path d="M8 7h6" />
                    <path d="M8 11h8" />
                  </svg>
                ),
              },
              {
                id: "update" as SideMenuId,
                label: "Update",
                icon: (
                  <span className="relative inline-flex items-center justify-center">
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                    </svg>
                    {hasUnreadUpdates && (
                      <span
                        aria-label="New updates available"
                        className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-accent ring-2 ring-background"
                      />
                    )}
                  </span>
                ),
              },
              {
                id: "map" as SideMenuId,
                label: "Map",
                icon: (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
                    <line x1="9" y1="3" x2="9" y2="18" />
                    <line x1="15" y1="6" x2="15" y2="21" />
                  </svg>
                ),
              },
              {
                id: "chat-history" as SideMenuId,
                label: "Chat History",
                icon: (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                    <path d="M12 7v5l3 2" />
                  </svg>
                ),
              },
            ] as const
          ).map((item, idx) => {
            const isSelected =
              item.id === "search"
                ? searchOpen
                : item.id === "chat-history"
                  ? historyOpen
                  : item.id === "library" ||
                      item.id === "update" ||
                      item.id === "map"
                    ? activeTab === item.id &&
                      !searchOpen &&
                      !historyOpen &&
                      !settingsOpen
                    : false;
            return (
              <button
                key={item.id}
                type="button"
                tabIndex={menuOpen ? 0 : -1}
                onClick={() => handleSelectMenuItem(item.id)}
                aria-current={isSelected ? "page" : undefined}
                className={`menu-item-btn flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[14px] font-medium tracking-tight active:scale-[0.98] ${
                  isSelected
                    ? "is-active text-foreground"
                    : "text-foreground/78 hover:text-foreground"
                }`}
                style={
                  {
                    opacity: menuOpen ? 1 : 0,
                    transform: menuOpen ? "translate3d(0, 0, 0)" : "translate3d(-12px, 0, 0)",
                    "--reveal-delay": menuOpen ? `${50 + idx * 28}ms` : "0ms",
                  } as React.CSSProperties
                }
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center opacity-85">
                  {item.icon}
                </span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}

          {/* Approved Sidebar Ad Slot (only shown when an admin-approved sidebar ad exists) */}
          {activeSidebarAd && (
            <div
              className="mt-3 transition-all duration-200"
              style={{
                opacity: menuOpen ? 1 : 0,
                transform: menuOpen ? "translate3d(0, 0, 0)" : "translate3d(-10px, 0, 0)",
              }}
            >
              <div className="liquid-glass relative overflow-hidden rounded-[20px] p-3">
                <button
                  type="button"
                  tabIndex={menuOpen ? 0 : -1}
                  onClick={() => handleDismissAd(activeSidebarAd.id)}
                  aria-label="Close ad"
                  className="absolute right-2 top-2 z-10 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-background/75 text-foreground/70 backdrop-blur-md transition-colors hover:text-foreground active:scale-90"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M18 6 6 18" />
                    <path d="m6 6 12 12" />
                  </svg>
                </button>
                <span className="inline-block rounded-full bg-foreground/8 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-foreground/55">
                  Sponsored
                </span>
                {activeSidebarAd.imageUrl && (
                  <div className="mt-2 overflow-hidden rounded-[12px] border border-border-subtle bg-foreground/[0.04]">
                    <img
                      src={activeSidebarAd.imageUrl}
                      alt={activeSidebarAd.title}
                      className="max-h-[160px] w-full object-contain"
                    />
                  </div>
                )}
                <p className="mt-2 pr-5 text-[13px] font-semibold leading-snug text-foreground">
                  {activeSidebarAd.title}
                </p>
                {activeSidebarAd.body && (
                  <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-foreground/65">
                    {activeSidebarAd.body}
                  </p>
                )}
                {activeSidebarAd.ctaUrl && (
                  <a
                    href={activeSidebarAd.ctaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    tabIndex={menuOpen ? 0 : -1}
                    onClick={() => void trackAdEventInSupabase(activeSidebarAd.id, "click")}
                    className="mt-2.5 inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1 text-[11.5px] font-semibold text-background transition-transform active:scale-95"
                  >
                    {activeSidebarAd.ctaLabel || "Learn more"}
                  </a>
                )}
              </div>
            </div>
          )}

          <div className="mt-auto flex flex-col gap-1.5 border-t border-border-subtle pt-3">
            <button
              type="button"
              tabIndex={menuOpen ? 0 : -1}
              onClick={() => handleSelectMenuItem("settings")}
              aria-current={settingsOpen ? "page" : undefined}
              className={`menu-item-btn flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[14px] font-medium tracking-tight active:scale-[0.98] ${
                settingsOpen
                  ? "is-active text-foreground"
                  : "text-foreground/78 hover:text-foreground"
              }`}
              style={
                {
                  opacity: menuOpen ? 1 : 0,
                  transform: menuOpen ? "translate3d(0, 0, 0)" : "translate3d(-12px, 0, 0)",
                  "--reveal-delay": menuOpen ? "274ms" : "0ms",
                } as React.CSSProperties
              }
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center opacity-85">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 .99 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </span>
              <span className="truncate">Settings and More</span>
            </button>

            <button
              type="button"
              tabIndex={menuOpen ? 0 : -1}
              onClick={() => handleSelectMenuItem("auth")}
              className="menu-item-btn flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left text-[14px] font-medium tracking-tight text-foreground/78 hover:text-foreground active:scale-[0.98]"
              style={
                {
                  opacity: menuOpen ? 1 : 0,
                  transform: menuOpen ? "translate3d(0, 0, 0)" : "translate3d(-12px, 0, 0)",
                  "--reveal-delay": menuOpen ? "302ms" : "0ms",
                } as React.CSSProperties
              }
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center opacity-90">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="8" r="4" />
                  <path d="M5 20a7 7 0 0 1 14 0" />
                </svg>
              </span>
              {currentUser ? (
                <span className="min-w-0 flex-1">
                  <span className="block truncate leading-tight text-foreground">
                    {getUserShortName(currentUser)}
                  </span>
                  <span className="block truncate font-mono text-[11px] text-foreground/50">
                    {currentUser.regNumber}
                    {currentUser.level ? ` · ${currentUser.level}L` : ""}
                  </span>
                </span>
              ) : (
                <span className="truncate">Login or Sign Up</span>
              )}
            </button>
          </div>
        </nav>
      </aside>

      {/* Main page container sitting on top; slides right & tilts in 3D when open */}
      <main
        aria-label="FUTIAN"
        onPointerDownCapture={(e) => {
          if (!menuOpen || !desktopTilted) return;
          if (menuButtonRef.current?.contains(e.target as Node)) return;
          if (window.matchMedia("(min-width: 701px)").matches) {
            setDesktopTilted(false);
          }
        }}
        onWheel={() => {
          if (!menuOpen || !desktopTilted) return;
          if (window.matchMedia("(min-width: 701px)").matches) {
            setDesktopTilted(false);
          }
        }}
        onScrollCapture={() => {
          if (!menuOpen || !desktopTilted) return;
          if (window.matchMedia("(min-width: 701px)").matches) {
            setDesktopTilted(false);
          }
        }}
        onClick={() => {
          if (!menuOpen) return;
          if (!window.matchMedia("(min-width: 701px)").matches) {
            closeMenu();
          }
        }}
        className={`page-sheet${menuOpen ? " is-open" : ""}${
          menuOpen && desktopTilted ? " is-tilted" : ""
        }`}
      >
        {/* Inner content ignores clicks while pushed over; padding balances vertical center above bottom dock */}
        <div
          ref={pageSheetInnerRef}
          className="page-sheet-inner relative flex h-full w-full items-center justify-center overflow-hidden transition-[padding] duration-200"
          style={{
            paddingTop: "env(safe-area-inset-top)",
            paddingBottom: keyboardOpen
              ? "4rem"
              : "calc(8.25rem + env(safe-area-inset-bottom))",
          }}
        >
          {/* Full-page UI plane locked to the exact same zoom-out & fade as the watermark */}
          <div
            ref={uiLayerRef}
            className="pointer-events-none absolute inset-0 z-20"
            style={{
              opacity: 0,
              transform: "scale3d(1.16, 1.16, 1)",
              willChange: "transform, opacity",
            }}
          >
            <button
              ref={menuButtonRef}
              type="button"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              onClick={(e) => {
                e.stopPropagation();
                toggleMenu();
              }}
              className="liquid-glass-orb flex h-12 w-12 cursor-pointer items-center justify-center rounded-full text-foreground transition-transform duration-150 active:scale-95"
              style={{
                position: "absolute",
                top: "max(1rem, env(safe-area-inset-top))",
                left: "max(1rem, env(safe-area-inset-left))",
                pointerEvents: "none",
              }}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <line
                  x1="3.5"
                  y1="7.25"
                  x2="16.5"
                  y2="7.25"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
                <line
                  x1="3.5"
                  y1="12.75"
                  x2="11.25"
                  y2="12.75"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
              </svg>
            </button>

            {/* Top-right Guest Auth capsule (shows full Log in + Sign up on Chat; compact single pill on Library/Updates/Map so it never touches centered titles on mobile) */}
            {!currentUser && !(activeTab === "chat" && messages.length > 0) && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="chat-bubble-enter pointer-events-auto flex items-center gap-1.5"
                style={{
                  position: "absolute",
                  top: "max(1rem, env(safe-area-inset-top))",
                  right: "max(1rem, env(safe-area-inset-right))",
                }}
              >
                {activeTab === "chat" ? (
                  <>
                    <button
                      key="guest-login-btn"
                      type="button"
                      onClick={() => handleOpenAuth("login")}
                      className="liquid-glass-chip h-10 cursor-pointer whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium text-foreground/85 transition-transform hover:text-foreground active:scale-95"
                    >
                      Log in
                    </button>
                    <button
                      key="guest-signup-btn"
                      type="button"
                      onClick={() => handleOpenAuth("signup")}
                      className="h-10 cursor-pointer whitespace-nowrap rounded-full bg-foreground px-4 text-[13px] font-semibold text-background shadow-sm transition-transform active:scale-95"
                    >
                      Sign up
                    </button>
                  </>
                ) : (
                  <button
                    key="guest-signin-compact-btn"
                    type="button"
                    onClick={() => handleOpenAuth("login")}
                    className="h-10 cursor-pointer whitespace-nowrap rounded-full bg-foreground px-3.5 text-[12.5px] font-semibold text-background shadow-sm transition-transform active:scale-95"
                  >
                    Sign in
                  </button>
                )}
              </div>
            )}

            {/* Top-right split Liquid Glass capsule (appears on Chat tab once a message is sent) */}
            {activeTab === "chat" && messages.length > 0 && (
              <div
                ref={chatMenuRef}
                onClick={(e) => e.stopPropagation()}
                className="chat-bubble-enter pointer-events-auto flex items-center gap-2"
                style={{
                  position: "absolute",
                  top: "max(1rem, env(safe-area-inset-top))",
                  right: "max(1rem, env(safe-area-inset-right))",
                }}
              >
                {!currentUser && (
                  <button
                    type="button"
                    onClick={() => handleOpenAuth("signup")}
                    className="h-10 cursor-pointer rounded-full bg-foreground px-3.5 text-[12.5px] font-semibold text-background shadow-sm transition-transform active:scale-95"
                  >
                    Sign up
                  </button>
                )}
                <div className="flex items-center gap-[3px]">
                  {/* Left half of capsule: New Chat */}
                  <button
                    type="button"
                    aria-label="New chat"
                    onClick={() => {
                      startNewChat();
                      handleSelectTab("chat");
                    }}
                    className="liquid-glass-capsule-btn flex h-12 w-12 cursor-pointer items-center justify-center rounded-l-full rounded-r-[4px] text-foreground transition-[border-radius,transform,background-color] duration-250 ease-out active:scale-95"
                  >
                    <svg
                      width="19"
                      height="19"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                      <path d="M18.375 2.625a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z" />
                    </svg>
                  </button>

                  {/* Right half of capsule: Vertical 3 dots -> morphs in-place immediately as dropdown opens */}
                  <button
                    type="button"
                    aria-label="Chat options"
                    aria-haspopup="menu"
                    aria-expanded={chatMenuOpen}
                    onClick={() => setChatMenuOpen((prev) => !prev)}
                    className={`liquid-glass-capsule-btn flex h-12 w-12 cursor-pointer items-center justify-center text-foreground transition-[border-radius,transform,background-color,border-color] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 ${
                      chatMenuOpen
                        ? "is-active rounded-[14px]"
                        : "rounded-l-[4px] rounded-r-[24px]"
                    }`}
                  >
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="5.5" r="1.75" />
                      <circle cx="12" cy="12" r="1.75" />
                      <circle cx="12" cy="18.5" r="1.75" />
                    </svg>
                  </button>
                </div>

                {/* Dropdown menu under the 3-dots button (strictly absolute so buttons never shift) */}
                {chatMenuOpen && (
                  <div
                    ref={chatDropdownRef}
                    role="menu"
                    aria-label="Chat options"
                    className="liquid-glass-strong chat-dropdown-enter z-30 flex min-w-[186px] flex-col gap-0.5 rounded-[20px] p-1.5 text-foreground"
                    style={{
                      position: "absolute",
                      right: 0,
                      top: "calc(100% + 10px)",
                    }}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        if (activeChatId) {
                          handleTogglePinChat(activeChatId);
                        } else {
                          setIsChatPinned((prev) => !prev);
                        }
                        setChatMenuOpen(false);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-[13px] px-3 py-2 text-left text-[13.5px] font-medium text-foreground/88 transition-colors duration-150 hover:bg-foreground/8 hover:text-foreground active:scale-[0.98]"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path
                          fill={isChatPinned ? "currentColor" : "none"}
                          d="M15.5 4.5 11 9c-1.6-.4-3.5.1-4.8 1.4l7.4 7.4c1.3-1.3 1.8-3.2 1.4-4.8l4.5-4.5"
                        />
                        <path d="m14.5 3.5 6 6" />
                        <path d="M9.9 14.1 4 20" />
                      </svg>
                      <span>{isChatPinned ? "Unpin" : "Pin"}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const activeSession = sessions.find((s) => s.id === activeChatId);
                        if (activeSession) {
                          handleOpenRenameChat(activeSession);
                        } else {
                          setChatMenuOpen(false);
                        }
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-[13px] px-3 py-2 text-left text-[13.5px] font-medium text-foreground/88 transition-colors duration-150 hover:bg-foreground/8 hover:text-foreground active:scale-[0.98]"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 20h9" />
                        <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                      </svg>
                      <span>Rename</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setChatMenuOpen(false);
                        setFindInChatOpen(true);
                        setFindMatchIndex(0);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-[13px] px-3 py-2 text-left text-[13.5px] font-medium text-foreground/88 transition-colors duration-150 hover:bg-foreground/8 hover:text-foreground active:scale-[0.98]"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <circle cx="11" cy="11" r="7" />
                        <path d="m20 20-3.5-3.5" />
                      </svg>
                      <span>Find in chat</span>
                    </button>

                    <div className="my-1 h-px bg-border-subtle" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setChatMenuOpen(false);
                        const activeSession = sessions.find((s) => s.id === activeChatId);
                        if (activeSession) {
                          setDeletingChat(activeSession);
                        } else {
                          startNewChat();
                        }
                      }}
                      className="danger-text flex w-full cursor-pointer items-center gap-2.5 rounded-[13px] px-3 py-2 text-left text-[13.5px] font-medium transition-colors duration-150 hover:bg-red-500/10 active:scale-[0.98]"
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M3 6h18" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                        <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        <line x1="10" y1="11" x2="10" y2="17" />
                        <line x1="14" y1="11" x2="14" y2="17" />
                      </svg>
                      <span>Delete</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Floating Liquid Glass "Find in chat" bar */}
            {activeTab === "chat" && findPresence.rendered && messages.length > 0 && (
              <div
                onClick={(e) => e.stopPropagation()}
                className={`${
                  findPresence.closing ? "edit-modal-exit" : "edit-modal-enter"
                } pointer-events-auto inset-x-0 mx-auto w-[min(calc(100%-2rem),460px)]`}
                style={{
                  position: "absolute",
                  top: "calc(max(1rem, env(safe-area-inset-top)) + 3.65rem)",
                  zIndex: 25,
                }}
              >
                <div className="liquid-glass-strong flex items-center gap-1.5 rounded-full py-1.5 pl-3.5 pr-1.5 text-foreground">
                  <svg
                    width="15"
                    height="15"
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
                    ref={findInputRef}
                    type="search"
                    enterKeyHint="search"
                    value={findQuery}
                    onChange={(e) => {
                      setFindQuery(e.target.value);
                      setFindMatchIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleStepFindMatch(e.shiftKey ? -1 : 1);
                      }
                    }}
                    placeholder="Find in chat..."
                    aria-label="Find in chat"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-foreground/45 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                  />

                  {findQuery.trim() && (
                    <span className="shrink-0 px-1 text-[11.5px] font-medium tabular-nums text-foreground/60">
                      {findMatches.length > 0
                        ? `${safeFindMatchIndex + 1}/${findMatches.length}`
                        : "0/0"}
                    </span>
                  )}

                  <button
                    type="button"
                    aria-label="Previous match"
                    disabled={findMatches.length === 0}
                    onClick={() => handleStepFindMatch(-1)}
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-colors hover:bg-foreground/10 hover:text-foreground active:scale-95 disabled:opacity-30"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m18 15-6-6-6 6" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    aria-label="Next match"
                    disabled={findMatches.length === 0}
                    onClick={() => handleStepFindMatch(1)}
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-colors hover:bg-foreground/10 hover:text-foreground active:scale-95 disabled:opacity-30"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    aria-label="Close find in chat"
                    onClick={handleCloseFindInChat}
                    className="liquid-glass-chip flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-transform hover:text-foreground active:scale-95"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                      <path d="M18 6 6 18" />
                      <path d="m6 6 12 12" />
                    </svg>
                  </button>
                </div>
              </div>
            )}

            {/* Bottom Liquid Glass chat input + 4 menu buttons (Chat, Library, Update, Map) */}
            <div
              ref={bottomDockRef}
              onClick={(e) => e.stopPropagation()}
              className="absolute inset-x-0 bottom-0 mx-auto flex w-full max-w-[540px] flex-col gap-3 px-4"
              style={{
                paddingBottom: keyboardOpen
                  ? "0.65rem"
                  : "max(0.85rem, env(safe-area-inset-bottom))",
                pointerEvents: "none",
              }}
            >
              {/* Liquid Glass chat input bar (Chat tab only; hides on Library, Update, and Map) */}
              {/* Subtle floating Daily AI Usage Pill (appears right after sending, or stays pinned when <= 2 left) */}
              {activeTab === "chat" &&
                aiQuota &&
                (aiQuota.remaining <= 2 || quotaPillVisible) && (
                  <div className="mb-2 flex justify-center">
                    <div
                      className={`liquid-glass-chip flex items-center gap-2 rounded-full px-3.5 py-1 text-[12px] font-medium shadow-sm transition-all ${
                        aiQuota.remaining === 0
                          ? "border-red-500/35 text-red-500"
                          : aiQuota.remaining <= 2
                            ? "border-amber-500/35 text-amber-600 dark:text-amber-400"
                            : "text-foreground/75"
                      }`}
                    >
                      <span>
                        {aiQuota.remaining === 0
                          ? `Daily limit reached (${aiQuota.used}/${aiQuota.limit}) · Resets at midnight`
                          : `${aiQuota.remaining} of ${aiQuota.limit} ${
                              aiQuota.remaining === 1 ? "question" : "questions"
                            } left today`}
                      </span>
                      {aiQuota.remaining <= 2 && !userIsPremium && (
                        <button
                          type="button"
                          onClick={() => {
                            if (currentUser) {
                              setSettingsSection("subscription");
                              setSettingsOpen(true);
                            } else {
                              handleOpenAuth("signup");
                            }
                          }}
                          className="cursor-pointer rounded-full bg-foreground px-2.5 py-0.5 text-[11px] font-semibold text-background active:scale-95"
                        >
                          {currentUser ? "Upgrade" : "Sign up"}
                        </button>
                      )}
                    </div>
                  </div>
                )}

              <form
                ref={formRef}
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendPromptMessage();
                }}
                className={`liquid-glass-pill flex w-full min-w-0 overflow-hidden pb-1.5 pl-4 pr-1.5 transition-[border-radius,padding] duration-200 ${
                  activeTab !== "chat" ? "hidden" : ""
                } ${
                  isComposerExpanded
                    ? "flex-col items-stretch gap-2 rounded-[26px] pt-3"
                    : "flex-row items-center gap-2 rounded-[26px] pt-1.5"
                }`}
              >
                <textarea
                  ref={textareaRef}
                  rows={1}
                  wrap="soft"
                  value={prompt}
                  onPointerDown={() => {
                    // Touching anywhere in the input while voice mode is active stops voice typing & restores keyboard
                    if (isListeningRef.current) {
                      stopListening();
                    }
                  }}
                  onMouseMove={(e) => {
                    const ta = e.currentTarget;
                    if (ta.scrollHeight <= ta.clientHeight) {
                      if (ta.style.cursor) ta.style.cursor = "";
                      return;
                    }
                    const rect = ta.getBoundingClientRect();
                    const sbWidth = Math.max(ta.offsetWidth - ta.clientWidth, 10);
                    ta.style.cursor =
                      e.clientX >= rect.right - sbWidth ? "default" : "text";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.cursor = "";
                  }}
                  onFocus={() => {
                    if (programmaticFocusRef.current) return;
                    if (isListeningRef.current) {
                      stopListening();
                    }
                    syncCursorPosFromTextarea();
                  }}
                  onClick={() => {
                    if (isListeningRef.current) {
                      stopListening();
                    }
                    syncCursorPosFromTextarea();
                  }}
                  onSelect={() => {
                    if (isListeningRef.current || programmaticFocusRef.current) return;
                    syncCursorPosFromTextarea();
                  }}
                  onKeyUp={syncCursorPosFromTextarea}
                  onTouchEnd={() => {
                    if (isListeningRef.current) return;
                    syncCursorPosFromTextarea();
                  }}
                  onBlur={() => {
                    if (isListeningRef.current || programmaticFocusRef.current) return;
                    syncCursorPosFromTextarea();
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (isListeningRef.current) {
                      stopListening();
                    }
                    cursorPosRef.current = {
                      start: e.target.selectionStart ?? nextVal.length,
                      end: e.target.selectionEnd ?? nextVal.length,
                    };
                    setPrompt(nextVal);
                  }}
                  onKeyDown={(e) => {
                    if (isListeningRef.current) {
                      stopListening();
                    }
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      const isMobileKeyboard =
                        window.matchMedia("(pointer: coarse)").matches ||
                        /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
                      if (isMobileKeyboard) {
                        // On mobile phones, Enter inserts a new line / paragraph instead of sending
                        return;
                      }
                      e.preventDefault();
                      sendPromptMessage();
                    }
                  }}
                  placeholder={isListening ? "Listening..." : "Ask FUTIAN"}
                  aria-label="Ask FUTIAN"
                  autoComplete="off"
                  autoCorrect="on"
                  autoCapitalize="sentences"
                  enterKeyHint="enter"
                  inputMode={isListening ? "none" : "text"}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-form-type="other"
                  className={`composer-scroll max-h-36 min-w-0 resize-none touch-pan-y overflow-x-hidden overflow-y-auto overscroll-x-none whitespace-pre-wrap break-words [overflow-wrap:anywhere] bg-transparent text-[16px] font-normal leading-[22px] text-foreground outline-none placeholder:text-foreground/45 ${
                    isComposerExpanded ? "w-full py-0.5 pr-2.5" : "flex-1 py-2"
                  }`}
                />

                <div
                  className={`flex items-center gap-2 ${
                    isComposerExpanded ? "w-full justify-between" : "shrink-0"
                  }`}
                >
                  {isComposerExpanded && (
                    <div className="flex h-10 min-w-0 flex-1 items-center pr-1">
                      {isListening && (
                        <VoiceWave
                          analyserRef={analyserRef}
                          speechBoostRef={speechBoostRef}
                        />
                      )}
                    </div>
                  )}

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleVoiceInput}
                      aria-label={isListening ? "Pause voice input" : "Voice input"}
                      aria-pressed={isListening}
                      className="liquid-glass-chip flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-transform duration-150 active:scale-95"
                    >
                      {isListening ? (
                        <svg
                          width="17"
                          height="17"
                          viewBox="0 0 24 24"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <rect x="6" y="4.5" width="4.2" height="15" rx="1.6" />
                          <rect x="13.8" y="4.5" width="4.2" height="15" rx="1.6" />
                        </svg>
                      ) : (
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.9"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <rect x="9" y="3" width="6" height="11" rx="3" />
                          <path d="M5 11a7 7 0 0 0 14 0" />
                          <path d="M12 18v3" />
                        </svg>
                      )}
                    </button>

                    <button
                      type="submit"
                      aria-label="Send message"
                      onMouseDown={(e) => e.preventDefault()}
                      className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-transform duration-150 active:scale-95"
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M12 19V5" />
                        <path d="m5 12 7-7 7 7" />
                      </svg>
                    </button>
                  </div>
                </div>
              </form>

              {/* 4 Bottom Menu Buttons: Chat, Library, Update, Map (tuck away when keyboard is open) */}
              {!keyboardOpen && (
                <nav
                  aria-label="Primary navigation"
                  className="relative grid grid-cols-4 items-center"
                >
                  {/* Sliding Liquid Glass bubble with squash-and-stretch physics */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 left-0 z-0 w-1/4 px-0.5"
                    style={{
                      transform: `translate3d(${activeTabIndex * 100}%, 0, 0)`,
                      transition: "transform 460ms cubic-bezier(0.32, 1.24, 0.42, 1)",
                      willChange: "transform",
                    }}
                  >
                    <div
                      key={tabSquish.key}
                      className={`liquid-glass-tab-active h-full w-full rounded-full${
                        tabSquish.key > 0 ? " tab-bubble-squish" : ""
                      }`}
                      style={
                        {
                          "--squish-x": tabSquish.x,
                          "--squish-y": tabSquish.y,
                          willChange: "transform",
                        } as React.CSSProperties
                      }
                    />
                  </div>

                {/* Chat (two overlapping speech bubbles matching reference) */}
                <button
                  type="button"
                  onClick={() => handleSelectTab("chat")}
                  aria-current={activeTab === "chat" ? "page" : undefined}
                  className={`relative z-10 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-full py-2 transition-colors duration-200 active:scale-95 ${
                    activeTab === "chat"
                      ? "text-foreground"
                      : "text-foreground/60 hover:text-foreground"
                  }`}
                >
                  {activeTab === "chat" ? (
                    <svg
                      width="22"
                      height="22"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <defs>
                        <mask id="chat-bubble-cutout">
                          <rect width="24" height="24" fill="white" />
                          <circle cx="15.4" cy="15.2" r="7.3" fill="black" />
                        </mask>
                      </defs>
                      {/* Back top-left bubble with clean crescent cutout */}
                      <g mask="url(#chat-bubble-cutout)">
                        <circle cx="10" cy="9.6" r="7.2" />
                        <path d="M 4.4 13.8 L 3.0 16.1 C 2.8 16.45 3.05 16.8 3.45 16.8 L 10 16.8 Z" />
                      </g>
                      {/* Front bottom-right round bubble */}
                      <circle cx="15.4" cy="15.2" r="5.3" />
                      <path d="M 19.5 18.1 L 20.8 19.9 C 21.0 20.2 20.8 20.5 20.45 20.5 L 15.4 20.5 Z" />
                    </svg>
                  ) : (
                    <svg
                      width="22"
                      height="22"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <defs>
                        <mask id="chat-bubble-outline-cutout">
                          <rect width="24" height="24" fill="white" />
                          <circle cx="15.4" cy="15.2" r="7.1" fill="black" />
                        </mask>
                      </defs>
                      <path
                        mask="url(#chat-bubble-outline-cutout)"
                        d="M 4.35 13.56 A 6.9 6.9 0 1 1 10 16.5 L 3.3 16.5 Z"
                      />
                      <path d="M 15.4 20.2 A 5 5 0 1 1 19.5 18.07 L 20.6 20.2 Z" />
                    </svg>
                  )}
                  <span className="text-[11px] font-medium leading-none tracking-tight">
                    Chat
                  </span>
                </button>

                {/* Library */}
                <button
                  type="button"
                  onClick={() => handleSelectTab("library")}
                  aria-current={activeTab === "library" ? "page" : undefined}
                  className={`relative z-10 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-full py-2 transition-colors duration-200 active:scale-95 ${
                    activeTab === "library"
                      ? "text-foreground"
                      : "text-foreground/60 hover:text-foreground"
                  }`}
                >
                  <svg
                    width="21"
                    height="21"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={activeTab === "library" ? "2.1" : "1.8"}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                    <path d="M8 7h6" />
                    <path d="M8 11h8" />
                  </svg>
                  <span className="text-[11px] font-medium leading-none tracking-tight">
                    Library
                  </span>
                </button>

                {/* Update */}
                <button
                  type="button"
                  onClick={() => handleSelectTab("update")}
                  aria-current={activeTab === "update" ? "page" : undefined}
                  className={`relative z-10 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-full py-2 transition-colors duration-200 active:scale-95 ${
                    activeTab === "update"
                      ? "text-foreground"
                      : "text-foreground/60 hover:text-foreground"
                  }`}
                >
                  <span className="relative inline-flex items-center justify-center">
                    <svg
                      width="21"
                      height="21"
                      viewBox="0 0 24 24"
                      fill={activeTab === "update" ? "currentColor" : "none"}
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                    </svg>
                    {hasUnreadUpdates && (
                      <span
                        aria-label="New updates available"
                        className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-accent ring-2 ring-background"
                      />
                    )}
                  </span>
                  <span className="text-[11px] font-medium leading-none tracking-tight">
                    Update
                  </span>
                </button>

                {/* Map */}
                <button
                  type="button"
                  onClick={() => handleSelectTab("map")}
                  aria-current={activeTab === "map" ? "page" : undefined}
                  className={`relative z-10 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-full py-2 transition-colors duration-200 active:scale-95 ${
                    activeTab === "map"
                      ? "text-foreground"
                      : "text-foreground/60 hover:text-foreground"
                  }`}
                >
                  <svg
                    width="21"
                    height="21"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={activeTab === "map" ? "2.1" : "1.8"}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
                    <line x1="9" y1="3" x2="9" y2="18" />
                    <line x1="15" y1="6" x2="15" y2="21" />
                  </svg>
                  <span className="text-[11px] font-medium leading-none tracking-tight">
                    Map
                  </span>
                </button>
              </nav>
              )}
            </div>
          </div>

          {/* Single-element repeating SVG 45-degree watermark (GPU transform + opacity only) */}
          <div
            aria-hidden="true"
            className={`watermark-mask pointer-events-none absolute inset-0 z-0 overflow-hidden transition-opacity duration-300 ${
              showWatermark ? "opacity-100" : "opacity-0"
            }`}
          >
            <div
              ref={watermarkRef}
              className="absolute inset-[-18%]"
              style={{
                opacity: 0,
                transform: "scale3d(1.16, 1.16, 1)",
                willChange: "transform, opacity",
              }}
            >
              <svg
                className="watermark-breathe h-full w-full text-foreground"
                xmlns="http://www.w3.org/2000/svg"
              >
                <defs>
                  <pattern
                    id="futian-watermark-pattern"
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
                <rect width="100%" height="100%" fill="url(#futian-watermark-pattern)" />
              </svg>
            </div>
          </div>

          {/* Library tab view (empty by default until connected to database) */}
          {activeTab === "library" && (
            <LibraryView
              items={libraryItems}
              currentUser={currentUser}
              canDownload={userIsPremium && (activeCustom?.allowLibraryDownload ?? true)}
              freeDailyDownloadLimit={platformSettings.freeDailyDownloadLimit}
              premiumFeeNgn={platformSettings.premiumFeeNgn}
              premiumDays={platformSettings.premiumDays}
              onOpenAuth={handleOpenAuth}
              onOpenSubscription={() => {
                setSettingsSection("subscription");
                setSettingsOpen(true);
              }}
            />
          )}

          {/* Updates tab view (empty by default until connected to database) */}
          {activeTab === "update" && (
            <UpdatesView
              items={updateItems}
              readIds={readUpdateIds}
              currentUser={currentUser}
              initialOpenUpdateId={notifOpenUpdateId}
              onClearInitialOpen={() => setNotifOpenUpdateId(null)}
              onMarkRead={handleMarkUpdateRead}
              onOpenAuth={handleOpenAuth}
            />
          )}

          {/* Temporary in-memory chat messages (Chat tab only); masked to fade behind top bar, bottom dock, and open options dropdown */}
          {activeTab === "chat" && messages.length > 0 && (
            <div className="chat-thread-mask pointer-events-none absolute inset-0 z-10">
              <div
                ref={chatDropdownMaskRef}
                className="pointer-events-none h-full w-full"
              >
                <div
                  ref={chatScrollRef}
                  onScroll={syncWordOverlapMask}
                  className="composer-scroll pointer-events-auto h-full w-full overflow-y-auto px-4 select-text"
                  style={{
                    paddingTop: "calc(max(1rem, env(safe-area-inset-top)) + 4.5rem)",
                    paddingBottom: "calc(var(--dock-h, 140px) + 1.25rem)",
                  }}
                >
                  <div className="mx-auto flex w-full max-w-[540px] flex-col gap-4">
                {messages.map((msg) => {
                  const isCopied = copiedMessageId === msg.id;
                  const isAssistant = msg.role === "assistant";
                  return (
                    <div
                      key={msg.id}
                      className={`chat-bubble-enter flex flex-col gap-1.5 ${
                        isAssistant ? "items-start" : "items-end"
                      }`}
                    >
                      <div
                        data-chat-bubble
                        data-chat-msg-id={msg.id}
                        className={`chat-bubble-user max-w-[88%] rounded-[22px] px-4 py-2.5 text-[15px] leading-[1.45] text-foreground break-words [overflow-wrap:anywhere] ${
                          findInChatOpen && findQuery.trim() ? "whitespace-pre-wrap " : ""
                        }${
                          isAssistant ? "rounded-bl-[6px]" : "rounded-br-[6px]"
                        }${
                          highlightedMessageId === msg.id ? " chat-bubble-pulse" : ""
                        }`}>
                        {findInChatOpen && findQuery.trim()
                          ? renderFindHighlightedText(
                              msg.text,
                              findQuery,
                              activeFindMatch?.msgId === msg.id
                                ? activeFindMatch.occurrence
                                : null
                            )
                          : (
                              <ChatMessageContent
                                text={msg.text}
                                isAssistant={isAssistant}
                              />
                            )}
                      </div>

                      <div
                        className={`flex items-center gap-1.5 ${
                          isAssistant ? "pl-0.5" : "pr-0.5"
                        }`}
                      >
                        <button
                          type="button"
                          data-chat-action
                          onClick={() => handleCopyMessage(msg)}
                          aria-label="Copy message"
                          className="liquid-glass-chip flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-foreground/85 backdrop-blur-[8px] transition-all duration-150 hover:text-foreground active:scale-95"
                        >
                          {isCopied ? (
                            <svg
                              width="13.5"
                              height="13.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          ) : (
                            <svg
                              width="13.5"
                              height="13.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.9"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <rect x="9" y="9" width="13" height="13" rx="2.5" />
                              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                          )}
                          <span>{isCopied ? "Copied" : "Copy"}</span>
                        </button>

                        {isAssistant ? (
                          <button
                            type="button"
                            data-chat-action
                            onClick={() => handleRetryAssistantMessage(msg)}
                            aria-label="Retry response"
                            className="liquid-glass-chip flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-foreground/85 backdrop-blur-[8px] transition-all duration-150 hover:text-foreground active:scale-95"
                          >
                            <svg
                              width="13.5"
                              height="13.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.9"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                              <path d="M3 3v5h5" />
                            </svg>
                            <span>Retry</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            data-chat-action
                            onClick={() => handleOpenEdit(msg)}
                            aria-label="Edit message"
                            className="liquid-glass-chip flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-foreground/85 backdrop-blur-[8px] transition-all duration-150 hover:text-foreground active:scale-95"
                          >
                            <svg
                              width="13.5"
                              height="13.5"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.9"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M12 20h9" />
                              <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                            </svg>
                            <span>Edit</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {aiLoading && (
                  <div className="chat-bubble-enter flex flex-col items-start gap-1.5">
                    <div
                      data-chat-bubble
                      className="chat-bubble-user flex items-center gap-1.5 rounded-[22px] rounded-bl-[6px] px-4 py-3 text-foreground/65"
                      aria-label="FUTIAN is thinking"
                    >
                      <span className="h-2 w-2 animate-pulse rounded-full bg-foreground/50 [animation-delay:0ms]" />
                      <span className="h-2 w-2 animate-pulse rounded-full bg-foreground/50 [animation-delay:180ms]" />
                      <span className="h-2 w-2 animate-pulse rounded-full bg-foreground/50 [animation-delay:360ms]" />
                    </div>
                  </div>
                )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Foreground thick bold FUTIAN rolling text (Chat tab only; full bold; only areas covered by bubbles/Copy/Edit/composer fade) */}
          <div
            ref={wordMaskRef}
            className={`pointer-events-none relative z-[5] flex items-center justify-center ${
              activeTab !== "chat" ? "hidden" : ""
            }`}
          >
            <div
              ref={wordRef}
              aria-hidden="true"
              className="flex items-center justify-center font-sans font-black tracking-tight"
              style={{
                fontSize: "clamp(2.4rem, 12vw, 7.5rem)",
                fontWeight: 900,
                lineHeight: 1,
                opacity: 0,
                transform: "scale3d(1, 1, 1)",
                willChange: "transform, opacity",
              }}
            >
              {REELS.map((reel, i) => {
                const startProgress = computeReelProgress(START_OFFSET_STEPS - i, reel.steps);
                const initialY = CENTER_OFFSET_EM - (reel.steps - startProgress) * SLOT_HEIGHT_EM;
                return (
                  <div
                    key={reel.index}
                    ref={(el) => {
                      slotRefs.current[i] = el;
                    }}
                    className="reel-mask relative overflow-hidden will-change-transform"
                    style={{
                      width: "0.98em",
                      height: `${VIEWPORT_HEIGHT_EM}em`,
                    }}
                  >
                    <div
                      ref={(el) => {
                        stripRefs.current[i] = el;
                      }}
                      className="absolute inset-x-0 top-0 flex flex-col items-center will-change-transform"
                      style={{
                        transform: `translate3d(0, ${initialY}em, 0)`,
                      }}
                    >
                      {reel.letters.map((letter, idx) => (
                        <span
                          key={idx}
                          className="flex w-full items-center justify-center"
                          style={{
                            height: `${SLOT_HEIGHT_EM}em`,
                          }}
                        >
                          {letter}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </main>

      {/* Global Search Liquid Glass modal (keeps side menu open & tilted underneath) */}
      {searchPresence.rendered && (() => {
        const q = searchQuery.trim().toLowerCase();

        const chatItems: GlobalSearchItem[] = [];
        if (sessions.length > 0) {
          sessions.forEach((session) => {
            session.messages.forEach((m, idx) => {
              chatItems.push({
                id: `chat-${session.id}-${m.id}`,
                category: "chats",
                title: m.text.length > 72 ? `${m.text.slice(0, 72)}…` : m.text,
                subtitle: `${session.title} · Message #${idx + 1}`,
                keywords: [m.text, session.title],
                chatId: session.id,
                messageId: m.id,
              });
            });
          });
        } else {
          messages.forEach((m, idx) => {
            chatItems.push({
              id: `chat-${m.id}`,
              category: "chats",
              title: m.text.length > 72 ? `${m.text.slice(0, 72)}…` : m.text,
              subtitle: `Current chat · Message #${idx + 1}`,
              keywords: [m.text],
              messageId: m.id,
            });
          });
        }

        const librarySearchItems: GlobalSearchItem[] = libraryItems.map((item) => ({
          id: `lib-${item.id}`,
          category: "library",
          title: item.title,
          subtitle: item.description || "Library material",
          keywords: [
            item.title,
            item.description,
            item.type,
            item.schoolCode ?? "",
            item.departmentCode ?? "",
            item.level ? `${item.level} level` : "",
          ],
        }));

        const updateSearchItems: GlobalSearchItem[] = updateItems.map((item) => ({
          id: `upd-${item.id}`,
          category: "updates",
          title: item.title,
          subtitle: item.body || "Campus update",
          keywords: [
            item.title,
            item.body ?? "",
            item.category,
            item.schoolCode ?? "",
            item.departmentCode ?? "",
          ],
        }));

        // Settings shortcuts only appear when the user actively types a query (never as readymade defaults)
        const settingsSearchItems: GlobalSearchItem[] = q
          ? [
              {
                id: "set-appearance",
                category: "settings",
                title: "Appearance",
                subtitle: "Theme (System, Light, Dark) & background watermark",
                keywords: ["theme", "dark", "light", "system", "watermark", "appearance"],
                settingsTarget: "appearance",
              },
              {
                id: "set-voice",
                category: "settings",
                title: "Voice & audio",
                subtitle: "Dictation language & auto-stop silence timer",
                keywords: ["voice", "mic", "microphone", "speech", "audio", "dictation"],
                settingsTarget: "voice",
              },
              {
                id: "set-data",
                category: "settings",
                title: "Data control",
                subtitle: "Export or clear chat history",
                keywords: ["data", "clear", "delete", "export", "history", "privacy"],
                settingsTarget: "data-control",
              },
              {
                id: "set-notification",
                category: "settings",
                title: "Notification",
                subtitle: "Campus updates, chat responses & sound effects",
                keywords: ["notification", "alerts", "sound", "updates"],
                settingsTarget: "notification",
              },
              {
                id: "set-security",
                category: "settings",
                title: "Security",
                subtitle: "Password & account security",
                keywords: ["security", "password", "change password"],
                settingsTarget: "security",
              },
              {
                id: "set-account",
                category: "settings",
                title: "Account",
                subtitle: "Student profile, edit profile, log out",
                keywords: ["account", "profile", "edit", "reg number", "level", "department"],
                settingsTarget: "account",
              },
              {
                id: "set-subscription",
                category: "settings",
                title: "Subscription",
                subtitle: "Plan & premium features",
                keywords: ["subscription", "premium", "plan", "billing", "payment", "upgrade"],
                settingsTarget: "subscription",
              },
              {
                id: "set-help",
                category: "settings",
                title: "Help and support",
                subtitle: "Contact FUTIAN support (hellofutian@gmail.com)",
                keywords: ["help", "support", "contact", "email", "hellofutian"],
                settingsTarget: "help",
              },
              {
                id: "set-about",
                category: "settings",
                title: "About FUTIAN",
                subtitle: "Version, disclaimer & official links",
                keywords: ["about", "disclaimer", "version", "futian", "legal"],
                settingsTarget: "about",
              },
              {
                id: "set-ad-center",
                category: "settings",
                title: "Ad Center",
                subtitle: "Open the FUTIAN Advertiser Portal",
                keywords: ["ad", "ads", "advertise", "ad center", "sponsor", "campaign"],
                settingsTarget: "ad-center",
              },
            ]
          : [];

        const allItems = [
          ...chatItems,
          ...librarySearchItems,
          ...updateSearchItems,
          ...settingsSearchItems,
        ];
        const filtered = allItems.filter((item) => {
          if (searchFilter !== "all" && item.category !== searchFilter) return false;
          if (!q) return true;
          return (
            item.title.toLowerCase().includes(q) ||
            item.subtitle.toLowerCase().includes(q) ||
            item.category.includes(q) ||
            item.keywords.some((k) => k.toLowerCase().includes(q))
          );
        });

        const categoryOrder: SearchCategory[] = [
          "chats",
          "library",
          "updates",
          "map",
          "settings",
        ];
        const grouped = categoryOrder
          .map((cat) => ({
            category: cat,
            items: filtered.filter((i) => i.category === cat),
          }))
          .filter((g) => g.items.length > 0);

        const renderCategoryIcon = (cat: SearchCategory) => {
          switch (cat) {
            case "chats":
              return (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
              );
            case "library":
              return (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
                  <path d="M8 7h6" />
                  <path d="M8 11h8" />
                </svg>
              );
            case "updates":
              return (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
              );
            case "map":
              return (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
                  <line x1="9" y1="3" x2="9" y2="18" />
                  <line x1="15" y1="6" x2="15" y2="21" />
                </svg>
              );
            case "settings":
              return (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 .99 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              );
          }
        };

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Global Search"
            onClick={handleCloseSearch}
            className={`${
              searchPresence.closing ? "modal-backdrop-exit" : "modal-backdrop-enter"
            } fixed inset-x-0 z-50 flex items-center justify-center bg-black/28 px-3.5 py-3 backdrop-blur-[5px]`}
            style={{
              top: "var(--vvt, 0px)",
              height: "var(--vvh, 100dvh)",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`liquid-glass-strong ${
                searchPresence.closing ? "edit-modal-exit" : "edit-modal-enter"
              } flex max-h-[min(86%,560px)] w-full max-w-[540px] flex-col overflow-hidden rounded-[28px] text-foreground`}
            >
              {/* Search input header */}
              <div className="flex shrink-0 items-center gap-2.5 border-b border-border-subtle px-4 py-3">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="shrink-0 text-foreground/60"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>

                <input
                  ref={searchInputRef}
                  type="search"
                  role="searchbox"
                  enterKeyHint="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search chats, library, updates, map, settings..."
                  aria-label="Global search"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-lpignore="true"
                  data-1p-ignore="true"
                  data-form-type="other"
                  className="min-w-0 flex-1 bg-transparent text-[16px] font-normal text-foreground outline-none placeholder:text-foreground/45 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
                />

                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Clear search"
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/55 transition-colors hover:bg-foreground/10 hover:text-foreground active:scale-95"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                      <path d="M18 6 6 18" />
                      <path d="m6 6 12 12" />
                    </svg>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCloseSearch}
                  aria-label="Close search"
                  className="liquid-glass-chip flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-transform duration-150 hover:text-foreground active:scale-95"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                    <path d="M18 6 6 18" />
                    <path d="m6 6 12 12" />
                  </svg>
                </button>
              </div>

              {/* Category filter pills */}
              <div className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-subtle px-3.5 py-2.5">
                {SEARCH_FILTERS.map((f) => {
                  const active = searchFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setSearchFilter(f.id)}
                      className={`shrink-0 cursor-pointer rounded-full px-3 py-1.5 text-[12.5px] font-medium transition-all duration-150 active:scale-95 ${
                        active
                          ? "bg-foreground text-background shadow-sm"
                          : "liquid-glass-chip text-foreground/75 hover:text-foreground"
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>

              {/* Grouped search results */}
              <div
                className={`composer-scroll min-h-0 flex-1 overflow-y-auto px-2.5 py-2 ${
                  keyboardOpen ? "min-h-[88px]" : "min-h-[180px]"
                }`}
              >
                {grouped.length === 0 ? (
                  q ? (
                    <div className="flex items-center justify-center px-4 py-12 text-center">
                      <p className="text-[14px] text-foreground/50">
                        No results for &ldquo;{searchQuery.trim()}&rdquo;
                      </p>
                    </div>
                  ) : null
                ) : (
                  <div className="flex flex-col gap-3 pb-1">
                    {grouped.map((group) => (
                      <div key={group.category} className="flex flex-col gap-0.5">
                        <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-foreground/45">
                          {SEARCH_CATEGORY_LABELS[group.category]}
                        </div>
                        {group.items.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => handleSelectSearchResult(item)}
                            className="flex w-full cursor-pointer items-center gap-3 rounded-[16px] px-2.5 py-2.5 text-left transition-colors duration-150 hover:bg-foreground/8 active:scale-[0.99]"
                          >
                            <span className="liquid-glass-chip flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground/80">
                              {renderCategoryIcon(item.category)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[14px] font-medium text-foreground">
                                {renderHighlightedText(item.title, searchQuery)}
                              </span>
                              <span className="block truncate text-[12px] text-foreground/55">
                                {renderHighlightedText(item.subtitle, searchQuery)}
                              </span>
                            </span>
                            <svg
                              width="15"
                              height="15"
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
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Settings and More Liquid Glass modal (keeps side menu open & tilted underneath) */}
      {settingsPresence.rendered && (() => {
        const renderSettingsIcon = (id: SettingsSection) => {
          switch (id) {
            case "appearance":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                  <path d="M19 3v2" />
                  <path d="M21 5h-2" />
                </svg>
              );
            case "voice":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="9" y="3" width="6" height="11" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0" />
                  <path d="M12 18v3" />
                </svg>
              );
            case "install":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="6" y="2" width="12" height="20" rx="2.5" />
                  <path d="M12 10v5" />
                  <path d="m9.5 12.5 2.5 2.5 2.5-2.5" />
                </svg>
              );
            case "about":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 16v-4" />
                  <path d="M12 8h.01" />
                </svg>
              );
            case "data-control":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
                  <circle cx="12" cy="13" r="2.2" />
                </svg>
              );
            case "help":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
                  <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                  <path d="M12 17h.01" />
                </svg>
              );
            case "security":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="7.5" cy="15.5" r="4.5" />
                  <path d="m21 2-9.6 9.6" />
                  <path d="m15.5 7.5 3 3L22 7l-3-3" />
                </svg>
              );
            case "notification":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                </svg>
              );
            case "account":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M5 20a7 7 0 0 1 14 0" />
                </svg>
              );
            case "subscription":
              return (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="5" width="20" height="14" rx="2.5" />
                  <path d="M2 10h20" />
                </svg>
              );
          }
        };

        const renderSectionContent = () => {
          if (settingsSection === "appearance") {
            const options: { id: ThemeMode; label: string; icon: React.ReactNode }[] = [
              {
                id: "system",
                label: "System",
                icon: (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="2" y="4" width="14" height="10" rx="2" />
                    <path d="M6 18h6" />
                    <path d="M9 14v4" />
                    <rect x="18" y="8" width="4" height="10" rx="1" />
                  </svg>
                ),
              },
              {
                id: "light",
                label: "Light",
                icon: (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2" />
                    <path d="M12 20v2" />
                    <path d="m4.93 4.93 1.41 1.41" />
                    <path d="m17.66 17.66 1.41 1.41" />
                    <path d="M2 12h2" />
                    <path d="M20 12h2" />
                    <path d="m6.34 17.66-1.41 1.41" />
                    <path d="m19.07 4.93-1.41 1.41" />
                  </svg>
                ),
              },
              {
                id: "dark",
                label: "Dark",
                icon: (
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                    <path d="M19 3v2" />
                    <path d="M21 5h-2" />
                  </svg>
                ),
              },
            ];

            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  Appearance
                </h3>
                <p className="mt-1 text-[13.5px] text-foreground/60">
                  Choose how FUTIAN looks to you
                </p>

                <div className="mt-6 grid grid-cols-3 gap-2.5 sm:gap-3">
                  {options.map((opt) => {
                    const active = themeMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setThemeMode(opt.id)}
                        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[14px] border px-2 py-4 text-[13px] font-medium transition-all duration-150 active:scale-[0.97] ${
                          active
                            ? "border-foreground/35 bg-foreground/10 text-foreground shadow-sm"
                            : "border-transparent bg-transparent text-foreground/75 hover:bg-foreground/6 hover:text-foreground"
                        }`}
                      >
                        <span className="flex h-6 w-6 items-center justify-center">
                          {opt.icon}
                        </span>
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-5 flex items-center justify-between gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] px-4 py-3.5">
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-foreground">
                      Background watermark
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-foreground/55">
                      Show subtle 45° FUTIAN watermark pattern
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showWatermark}
                    aria-label="Background watermark"
                    onClick={handleToggleWatermark}
                    className={`relative h-7 w-12 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ${
                      showWatermark ? "bg-foreground" : "bg-foreground/20"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-background shadow-sm transition-transform duration-200 ${
                        showWatermark ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>
            );
          }

          if (settingsSection === "voice") {
            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  Voice &amp; audio
                </h3>
                <p className="mt-1 text-[13.5px] text-foreground/60">
                  Customize speech-to-text dictation behavior
                </p>

                <div className="mt-5 flex flex-col gap-4 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <div>
                    <label
                      htmlFor="futian-voice-lang"
                      className="mb-1.5 block text-[13px] font-medium text-foreground/80"
                    >
                      Dictation language
                    </label>
                    <LiquidGlassSelect
                      id="futian-voice-lang"
                      label="Dictation language"
                      placeholder="Select language"
                      value={voiceLang}
                      onChange={handleChangeVoiceLang}
                      options={[
                        { value: "auto", label: "Device Default" },
                        { value: "en-NG", label: "English (Nigeria)" },
                        { value: "en-US", label: "English (United States)" },
                        { value: "en-GB", label: "English (United Kingdom)" },
                      ]}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="futian-voice-silence"
                      className="mb-1.5 block text-[13px] font-medium text-foreground/80"
                    >
                      Auto-stop after silence
                    </label>
                    <LiquidGlassSelect
                      id="futian-voice-silence"
                      label="Auto-stop after silence"
                      placeholder="Select duration"
                      value={String(voiceSilenceMs)}
                      onChange={handleChangeVoiceSilence}
                      options={[
                        { value: "5000", label: "5 seconds" },
                        { value: "7500", label: "7.5 seconds (Default)" },
                        { value: "10000", label: "10 seconds" },
                        { value: "15000", label: "15 seconds" },
                      ]}
                    />
                  </div>
                </div>
              </div>
            );
          }

          if (settingsSection === "install") {
            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  Install FUTIAN App
                </h3>
                <p className="mt-1 text-[13.5px] text-foreground/60">
                  Add FUTIAN to your Home Screen for a full-screen app experience and faster access on iOS, Android, or desktop.
                </p>

                {isAppInstalled ? (
                  <div className="mt-5 rounded-[18px] border border-emerald-500/30 bg-emerald-500/10 p-4 text-[13.5px] font-medium text-emerald-700 dark:text-emerald-300">
                    FUTIAN is already installed on this device.
                  </div>
                ) : (
                  <>
                    {deferredInstallPrompt && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await deferredInstallPrompt.prompt();
                            const choice = await deferredInstallPrompt.userChoice;
                            if (choice.outcome === "accepted") {
                              setIsAppInstalled(true);
                            }
                            setDeferredInstallPrompt(null);
                          } catch {
                            // ignore
                          }
                        }}
                        className="mt-5 w-full cursor-pointer rounded-full bg-foreground py-3 text-[14px] font-semibold text-background transition-transform active:scale-[0.98]"
                      >
                        Install FUTIAN Now
                      </button>
                    )}

                    <div className="mt-5 flex flex-col gap-3">
                      <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                        <p className="text-[13.5px] font-semibold text-foreground">
                          iPhone &amp; iPad (Safari)
                        </p>
                        <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[12.5px] leading-relaxed text-foreground/70">
                          <li>Tap the <strong>Share</strong> icon (square with arrow) at the bottom of Safari.</li>
                          <li>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
                        </ol>
                      </div>

                      <div className="rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                        <p className="text-[13.5px] font-semibold text-foreground">
                          Android (Chrome)
                        </p>
                        <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[12.5px] leading-relaxed text-foreground/70">
                          <li>Tap the <strong>⋮</strong> menu in the top-right corner of Chrome.</li>
                          <li>Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>) and confirm.</li>
                        </ol>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          }

          if (settingsSection === "about") {
            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  About FUTIAN
                </h3>
                <p className="mt-1 text-[13.5px] text-foreground/60">
                  Federal University of Technology Intelligent Assistant Network
                </p>

                <div className="mt-5 flex flex-col gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4 text-[13.5px]">
                  <div className="flex items-center justify-between">
                    <span className="text-foreground/60">App</span>
                    <span className="font-semibold tracking-wider text-foreground">
                      FUTIAN
                    </span>
                  </div>
                  <div className="h-px bg-border-subtle" />
                  <div className="flex items-center justify-between">
                    <span className="text-foreground/60">Version</span>
                    <span className="font-mono text-[12.5px] font-medium text-foreground">
                      1.0.0-beta
                    </span>
                  </div>
                  <div className="h-px bg-border-subtle" />
                  <div className="flex items-center justify-between">
                    <span className="text-foreground/60">Storage</span>
                    <span className="text-foreground/85">Supabase Cloud</span>
                  </div>
                  <div className="h-px bg-border-subtle" />
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a
                      href="https://portal.futia.edu.ng"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="liquid-glass-chip rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-colors hover:text-foreground"
                    >
                      FUTIA Portal ↗
                    </a>
                    <a
                      href="https://futia.edu.ng"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="liquid-glass-chip rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-colors hover:text-foreground"
                    >
                      FUTIA Website ↗
                    </a>
                  </div>
                </div>

                <div className="mt-4 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-foreground/55">
                    Independent Platform Disclaimer
                  </p>
                  <p className="mt-1.5 text-[12.5px] leading-relaxed text-foreground/65">
                    {FUTIAN_INDEPENDENT_DISCLAIMER}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setLegalDoc("terms")}
                      className="liquid-glass-chip cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-all hover:text-foreground active:scale-95"
                    >
                      Terms of Use
                    </button>
                    <button
                      type="button"
                      onClick={() => setLegalDoc("privacy")}
                      className="liquid-glass-chip cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-all hover:text-foreground active:scale-95"
                    >
                      Privacy Policy
                    </button>
                  </div>
                </div>
              </div>
            );
          }

          if (settingsSection === "subscription") {
            const activeAiLimit = userIsPremium
              ? activeCustom?.dailyAiLimit ?? platformSettings.premiumDailyAiLimit
              : currentUser
                ? platformSettings.freeDailyAiLimit
                : platformSettings.guestDailyAiLimit;

            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  Subscription
                </h3>
                <p className="mt-1 text-[13.5px] text-foreground/60">
                  Manage your FUTIAN plan and redemption codes
                </p>

                <div className="mt-5 flex flex-col gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4 text-[13.5px]">
                  <div className="flex items-center justify-between">
                    <span className="text-foreground/60">Current Plan</span>
                    <span className="rounded-full bg-foreground px-3 py-0.5 text-[12px] font-semibold text-background">
                      {userIsPremium ? "Premium" : "Free"}
                    </span>
                  </div>
                  {userIsPremium && currentUser?.planExpiresAt && (
                    <>
                      <div className="h-px bg-border-subtle" />
                      <div className="flex items-center justify-between">
                        <span className="text-foreground/60">Active Until</span>
                        <span className="font-medium text-foreground">
                          {new Date(currentUser.planExpiresAt).toLocaleDateString()}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="h-px bg-border-subtle" />
                  <div className="flex items-center justify-between">
                    <span className="text-foreground/60">Your Daily AI Limit</span>
                    <span className="font-semibold text-foreground">
                      {aiQuota
                        ? `${aiQuota.used} / ${aiQuota.limit} used today (${aiQuota.remaining} left)`
                        : `${activeAiLimit} questions / day`}
                    </span>
                  </div>
                  {aiQuota && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/10">
                      <div
                        className="h-full rounded-full bg-foreground transition-all duration-300"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((aiQuota.used / Math.max(1, aiQuota.limit)) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                  <div className="h-px bg-border-subtle" />
                  <div className="flex items-center justify-between">
                    <span className="text-foreground/60">Premium Price</span>
                    <span className="font-semibold text-foreground">
                      ₦{platformSettings.premiumFeeNgn.toLocaleString()} / {platformSettings.premiumDays} days
                    </span>
                  </div>
                  <div className="h-px bg-border-subtle" />
                  <ul className="flex flex-col gap-1.5 text-[12.5px] text-foreground/75">
                    <li>• {platformSettings.premiumDailyAiLimit} AI questions/day (vs {platformSettings.freeDailyAiLimit} free / {platformSettings.guestDailyAiLimit} guest)</li>
                    <li>• Unlimited Library downloads + Download All (vs {platformSettings.freeDailyDownloadLimit} free/day)</li>
                    <li>• Ad-free experience across FUTIAN</li>
                  </ul>

                  {paystackError && (
                    <p className="text-[12.5px] font-medium text-red-500">
                      {paystackError}
                    </p>
                  )}

                  <button
                    type="button"
                    disabled={paystackBusy}
                    onClick={() => void handleStartPaystackCheckout()}
                    className="mt-1 w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[13.5px] font-semibold text-background transition-transform active:scale-[0.98] disabled:opacity-50"
                  >
                    {paystackBusy
                      ? "Connecting to Paystack…"
                      : !currentUser
                        ? "Log in to Upgrade"
                        : userIsPremium
                          ? `Extend Premium (+${platformSettings.premiumDays}d · ₦${platformSettings.premiumFeeNgn.toLocaleString()})`
                          : `Pay ₦${platformSettings.premiumFeeNgn.toLocaleString()} with Paystack`}
                  </button>
                </div>

                {/* One-time Redemption Code box */}
                <div className="mt-4 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <p className="text-[13.5px] font-semibold text-foreground">
                    Redeem a Code
                  </p>
                  <p className="mt-0.5 text-[12px] text-foreground/55">
                    Have a one-time access code from FUTIAN? Paste it below.
                  </p>

                  {redeemError && (
                    <p className="mt-2 text-[12.5px] font-medium text-red-500">
                      {redeemError}
                    </p>
                  )}
                  {redeemSuccess && (
                    <p className="mt-2 text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400">
                      {redeemSuccess}
                    </p>
                  )}

                  {currentUser ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (redeemBusy || !redeemInput.trim()) return;
                        setRedeemError(null);
                        setRedeemSuccess(null);
                        setRedeemBusy(true);
                        try {
                          const res = await redeemCodeInSupabase(redeemInput);
                          if (!res.ok) {
                            setRedeemError(res.error || "Invalid code.");
                            return;
                          }
                          if (res.user) setCurrentUser(res.user);
                          setRedeemInput("");
                          setRedeemSuccess(
                            `Code redeemed! Access unlocked for ${res.durationDays} days.`
                          );
                        } finally {
                          setRedeemBusy(false);
                        }
                      }}
                      className="mt-3 flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={redeemInput}
                        onChange={(e) =>
                          setRedeemInput(e.target.value.toUpperCase())
                        }
                        placeholder="FUTIAN-XXXX-XXXX"
                        className="min-w-0 flex-1 rounded-[14px] border border-border-subtle bg-background/60 px-3 py-2 font-mono text-[13.5px] uppercase tracking-wider text-foreground outline-none focus:border-foreground/30"
                      />
                      <button
                        type="submit"
                        disabled={redeemBusy || !redeemInput.trim()}
                        className="shrink-0 cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13px] font-semibold text-background transition-transform active:scale-95 disabled:opacity-45"
                      >
                        {redeemBusy ? "Applying…" : "Redeem"}
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        handleCloseSettings();
                        handleOpenAuth("login");
                      }}
                      className="mt-3 cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13px] font-semibold text-background active:scale-95"
                    >
                      Log in to redeem code
                    </button>
                  )}
                </div>
              </div>
            );
          }

          if (settingsSection === "data-control") {
            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  Data control
                </h3>
                <p className="mt-1 text-[13.5px] text-foreground/60">
                  {currentUser
                    ? "Manage your cloud-synced chat history across devices"
                    : "Manage your temporary chat data on this device"}
                </p>

                <div className="mt-6 flex flex-col gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-[14px] font-medium text-foreground">
                      Delete all chat history
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-foreground/55">
                      {sessions.length > 0 || messages.length > 0
                        ? `Remove all ${sessions.length || 1} saved temporary ${
                            (sessions.length || 1) === 1 ? "chat" : "chats"
                          } from this session.`
                        : "No temporary chat messages to delete right now."}
                    </p>
                  </div>

                  {confirmClearAll ? (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmClearAll(false)}
                        className="liquid-glass-chip cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/80 transition-transform active:scale-95"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSessions([]);
                          startNewChat();
                          setConfirmClearAll(false);
                          if (currentUser) {
                            void deleteAllUserChatsInSupabase(currentUser.id);
                          }
                        }}
                        className="cursor-pointer rounded-full bg-red-600 px-3.5 py-1.5 text-[12.5px] font-medium text-white transition-transform hover:bg-red-700 active:scale-95"
                      >
                        Delete
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={sessions.length === 0 && messages.length === 0}
                      onClick={() => setConfirmClearAll(true)}
                      className="danger-text shrink-0 cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-4 py-1.5 text-[12.5px] font-medium transition-all hover:bg-red-500/15 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Delete all
                    </button>
                  )}
                </div>

                <div className="mt-3 flex flex-col gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-[14px] font-medium text-foreground">
                      Export chat history
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-foreground/55">
                      Download your current session conversations as a JSON file.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={sessions.length === 0 && messages.length === 0}
                    onClick={handleExportChatHistory}
                    className="liquid-glass-chip shrink-0 cursor-pointer rounded-full px-4 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-all hover:text-foreground active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Export JSON
                  </button>
                </div>
              </div>
            );
          }

          if (settingsSection === "security") {
            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  Security
                </h3>
                {currentUser ? (
                  <form
                    onSubmit={handleChangePassword}
                    noValidate
                    className="mt-5 flex flex-col gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4"
                  >
                    <p className="text-[14px] font-medium text-foreground">
                      Change password
                    </p>
                    {secError && (
                      <p className="danger-text text-[12.5px] font-medium">
                        {secError}
                      </p>
                    )}
                    {secSuccess && (
                      <p className="text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400">
                        {secSuccess}
                      </p>
                    )}
                    <PasswordInput
                      value={secCurrentPass}
                      onChange={(e) => setSecCurrentPass(e.target.value)}
                      placeholder="Current password"
                      autoComplete="current-password"
                      className="w-full rounded-[14px] border border-border-subtle bg-background/60 px-3 py-2 text-[14px] text-foreground outline-none focus:border-foreground/30"
                    />
                    <PasswordInput
                      value={secNewPass}
                      onChange={(e) => setSecNewPass(e.target.value)}
                      placeholder="New password (min. 6 characters)"
                      autoComplete="new-password"
                      className="w-full rounded-[14px] border border-border-subtle bg-background/60 px-3 py-2 text-[14px] text-foreground outline-none focus:border-foreground/30"
                    />
                    <PasswordInput
                      value={secConfirmPass}
                      onChange={(e) => setSecConfirmPass(e.target.value)}
                      placeholder="Retype new password"
                      autoComplete="new-password"
                      className="w-full rounded-[14px] border border-border-subtle bg-background/60 px-3 py-2 text-[14px] text-foreground outline-none focus:border-foreground/30"
                    />
                    <div className="mt-1 flex items-center justify-end gap-2">
                      <button
                        type="submit"
                        className="cursor-pointer rounded-full bg-foreground px-4 py-1.5 text-[13px] font-medium text-background transition-transform active:scale-95"
                      >
                        Update password
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="mt-6 flex flex-col items-start gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-5">
                    <p className="text-[14px] font-medium text-foreground">
                      Account required
                    </p>
                    <p className="text-[13px] leading-relaxed text-foreground/60">
                      Sign up or log in to manage security settings for your FUTIAN account.
                    </p>
                    <div className="mt-1 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          handleCloseSettings();
                          handleOpenAuth("signup");
                        }}
                        className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13px] font-medium text-background transition-transform active:scale-95"
                      >
                        Sign up
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleCloseSettings();
                          handleOpenAuth("login");
                        }}
                        className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium text-foreground/85 transition-transform hover:text-foreground active:scale-95"
                      >
                        Log in
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          }

          if (settingsSection === "help") {
            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  Help and support
                </h3>
                <p className="mt-1 text-[13.5px] text-foreground/60">
                  Have a question, feedback, or need help with FUTIAN?
                </p>

                <div className="mt-6 flex flex-col gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-[12px] font-medium text-foreground/55">
                      Support Email
                    </p>
                    <a
                      href="mailto:hellofutian@gmail.com"
                      className="mt-0.5 block truncate text-[14.5px] font-semibold text-foreground underline-offset-2 hover:underline"
                    >
                      hellofutian@gmail.com
                    </a>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopySupportEmail}
                      className="liquid-glass-chip cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-transform hover:text-foreground active:scale-95"
                    >
                      {supportEmailCopied ? "Copied" : "Copy"}
                    </button>
                    <a
                      href="mailto:hellofutian@gmail.com"
                      className="cursor-pointer rounded-full bg-foreground px-4 py-1.5 text-[12.5px] font-medium text-background transition-transform active:scale-95"
                    >
                      Email us
                    </a>
                  </div>
                </div>
              </div>
            );
          }

          if (settingsSection === "notification") {
            const items: {
              key: "campusUpdates" | "chatResponses" | "soundEffects";
              title: string;
              desc: string;
            }[] = [
              {
                key: "campusUpdates",
                title: "Campus updates",
                desc: "Alerts for FUTIA announcements, notices, and deadlines",
              },
              {
                key: "chatResponses",
                title: "Chat responses",
                desc: "Notify when a reply finishes while you are away",
              },
              {
                key: "soundEffects",
                title: "Sound effects",
                desc: "Subtle notification and interaction sounds",
              },
            ];

            return (
              <div className="flex flex-col">
                <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                  Notification
                </h3>
                <p className="mt-1 text-[13.5px] text-foreground/60">
                  Choose which alerts you want from FUTIAN
                </p>

                {/* Native Phone / Desktop Notification Bar Toggle Card */}
                <div className="mt-4 flex items-center justify-between gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.04] p-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold text-foreground">
                      Phone &amp; Browser Notification Bar
                    </p>
                    <p className="mt-0.5 text-[12px] text-foreground/60">
                      {notifPermission === "denied"
                        ? "Blocked in browser settings. Allow notifications for FUTIAN in your browser site settings."
                        : notifPermission === "unsupported"
                          ? "This browser does not support OS notification bar alerts."
                          : notifPrefs.deviceAlerts && notifPermission === "granted"
                            ? "On — campus updates appear in your phone/desktop notification bar."
                            : "Off — toggle on to receive updates in your phone/desktop notification bar."}
                    </p>
                  </div>
                  {notifPermission !== "unsupported" && notifPermission !== "denied" && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={notifPrefs.deviceAlerts && notifPermission === "granted"}
                      aria-label="Toggle phone and browser notification bar alerts"
                      onClick={() => void handleToggleDeviceAlerts()}
                      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ${
                        notifPrefs.deviceAlerts && notifPermission === "granted"
                          ? "bg-foreground"
                          : "bg-foreground/20"
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full bg-background shadow-sm transition-transform duration-200 ${
                          notifPrefs.deviceAlerts && notifPermission === "granted"
                            ? "translate-x-6"
                            : "translate-x-1"
                        }`}
                      />
                    </button>
                  )}
                </div>

                <div className="mt-4 flex flex-col divide-y divide-border-subtle rounded-[18px] border border-border-subtle bg-foreground/[0.03] px-4">
                  {items.map((item) => {
                    const enabled = notifPrefs[item.key];
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-3 py-3.5"
                      >
                        <div className="min-w-0">
                          <p className="text-[14px] font-medium text-foreground">
                            {item.title}
                          </p>
                          <p className="mt-0.5 text-[12.5px] text-foreground/55">
                            {item.desc}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          aria-label={item.title}
                          onClick={() => toggleNotifPref(item.key)}
                          className={`relative h-7 w-12 shrink-0 cursor-pointer rounded-full transition-colors duration-200 ${
                            enabled ? "bg-foreground" : "bg-foreground/20"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-background shadow-sm transition-transform duration-200 ${
                              enabled ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          }

          if (settingsSection === "account") {
            if (!currentUser) {
              return (
                <div className="flex flex-col">
                  <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                    Account
                  </h3>
                  <div className="mt-6 flex flex-col items-start gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-5">
                    <p className="text-[14px] font-medium text-foreground">
                      Not signed in
                    </p>
                    <p className="text-[13px] leading-relaxed text-foreground/60">
                      Log in or create a FUTIAN student account to view your profile, school, department, and registration number here.
                    </p>
                    <div className="mt-1 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          handleCloseSettings();
                          handleOpenAuth("signup");
                        }}
                        className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13px] font-medium text-background transition-transform active:scale-95"
                      >
                        Sign up
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleCloseSettings();
                          handleOpenAuth("login");
                        }}
                        className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium text-foreground/85 transition-transform hover:text-foreground active:scale-95"
                      >
                        Log in
                      </button>
                    </div>
                  </div>
                </div>
              );
            }
            if (editingProfile) {
              return (
                <div className="flex flex-col">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                        Edit Profile
                      </h3>
                      <p className="mt-0.5 text-[13px] text-foreground/60">
                        Update your student details and academic info
                      </p>
                    </div>
                  </div>
                  <EditProfileForm
                    user={currentUser}
                    onCancel={() => setEditingProfile(false)}
                    onSaved={(updated) => {
                      setCurrentUser(updated);
                      setEditingProfile(false);
                    }}
                  />
                </div>
              );
            }

            return (
              <div className="flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[20px] font-semibold tracking-tight text-foreground">
                      Account
                    </h3>
                    <p className="mt-1 text-[13.5px] text-foreground/60">
                      Your FUTIAN student profile
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteAccount(false);
                      setEditingProfile(true);
                    }}
                    className="liquid-glass-chip shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-all hover:text-foreground active:scale-95"
                  >
                    Edit profile
                  </button>
                </div>

                <div className="mt-5 flex flex-col gap-3 rounded-[18px] border border-border-subtle bg-foreground/[0.03] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
                    <div>
                      <p className="text-[15.5px] font-semibold text-foreground">
                        {getUserFullName(currentUser)}
                      </p>
                      <p className="text-[12.5px] text-foreground/55">
                        {currentUser.email}
                      </p>
                    </div>
                    <span className="liquid-glass-chip rounded-full px-3 py-1 font-mono text-[12px] font-semibold text-foreground">
                      {currentUser.regNumber}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 text-[13px] sm:grid-cols-2">
                    <div>
                      <span className="block text-[11.5px] text-foreground/50">
                        Surname
                      </span>
                      <span className="font-medium text-foreground">
                        {currentUser.surname}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11.5px] text-foreground/50">
                        First Name
                      </span>
                      <span className="font-medium text-foreground">
                        {getUserFirstName(currentUser) || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11.5px] text-foreground/50">
                        Middle Name
                      </span>
                      <span className="font-medium text-foreground">
                        {getUserMiddleName(currentUser) || "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11.5px] text-foreground/50">
                        School / Faculty
                      </span>
                      <span className="font-medium text-foreground">
                        {currentUser.schoolName} ({currentUser.schoolCode})
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11.5px] text-foreground/50">
                        Department
                      </span>
                      <span className="font-medium text-foreground">
                        {currentUser.departmentName} ({currentUser.departmentCode})
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11.5px] text-foreground/50">
                        Year of Admission
                      </span>
                      <span className="font-medium text-foreground">
                        {currentUser.admissionYear}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11.5px] text-foreground/50">
                        Level
                      </span>
                      <span className="font-medium text-foreground">
                        {currentUser.level ? `${currentUser.level} Level` : "—"}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[11.5px] text-foreground/50">
                        Age
                      </span>
                      <span className="font-medium text-foreground">
                        {currentUser.age}
                      </span>
                    </div>
                    {currentUser.dateOfBirth && (
                      <div>
                        <span className="block text-[11.5px] text-foreground/50">
                          Date of Birth
                        </span>
                        <span className="font-medium text-foreground">
                          {formatDobDisplay(currentUser.dateOfBirth)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
                    {confirmDeleteAccount ? (
                      <div className="flex items-center gap-2">
                        <span className="text-[12px] text-foreground/65">
                          Remove account?
                        </span>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAccount(false)}
                          className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-medium text-foreground/80 active:scale-95"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleDeleteAccount}
                          className="cursor-pointer rounded-full bg-red-600 px-3 py-1 text-[12px] font-medium text-white hover:bg-red-700 active:scale-95"
                        >
                          Confirm
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAccount(true)}
                        className="danger-text cursor-pointer text-[12.5px] font-medium opacity-80 transition-opacity hover:opacity-100"
                      >
                        Delete account
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleLogout}
                      className="danger-text cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-4 py-1.5 text-[12.5px] font-medium transition-all hover:bg-red-500/15 active:scale-95"
                    >
                      Log out
                    </button>
                  </div>
                </div>
              </div>
            );
          }

          // Help and support, Notification, and initial unselected state remain blank
          return null;
        };

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Settings and More"
            onClick={handleCloseSettings}
            className={`${
              settingsPresence.closing ? "modal-backdrop-exit" : "modal-backdrop-enter"
            } fixed inset-x-0 z-50 flex items-center justify-center bg-black/30 px-3.5 py-4 backdrop-blur-[6px]`}
            style={{
              top: "var(--vvt, 0px)",
              height: "var(--vvh, 100dvh)",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`liquid-glass-strong ${
                settingsPresence.closing ? "edit-modal-exit" : "edit-modal-enter"
              } flex h-[min(78%,520px)] w-full max-w-[780px] flex-col overflow-hidden rounded-[26px] p-5 text-foreground sm:p-6`}
            >
              {/* Modal Header */}
              <div className="flex shrink-0 items-center justify-between">
                <div className="flex items-center gap-2">
                  {settingsSection !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsSection(null);
                        setConfirmClearAll(false);
                      }}
                      aria-label="Back to settings"
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-colors hover:bg-foreground/8 hover:text-foreground sm:hidden"
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m15 18-6-6 6-6" />
                      </svg>
                    </button>
                  )}
                  <h2 className="text-[19px] font-bold tracking-tight text-foreground">
                    Settings and More
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={handleCloseSettings}
                  className="cursor-pointer rounded-full px-2.5 py-1 text-[14px] font-medium text-foreground/65 transition-colors hover:bg-foreground/8 hover:text-foreground active:scale-95"
                >
                  Close
                </button>
              </div>

              {/* Body: Left navigation list + Right content pane */}
              <div className="mt-5 flex min-h-0 flex-1 gap-6 overflow-hidden">
                <nav
                  aria-label="Settings sections"
                  className={`composer-scroll w-full shrink-0 flex-col gap-1 overflow-y-auto sm:flex sm:w-[215px] ${
                    settingsSection !== null ? "hidden" : "flex"
                  }`}
                >
                  {SETTINGS_NAV_ITEMS.map((item) => {
                    const isSelected = settingsSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSettingsSection(item.id);
                          setEditingProfile(false);
                          setConfirmClearAll(false);
                        }}
                        aria-current={isSelected ? "page" : undefined}
                        className={`flex w-full cursor-pointer items-center gap-3 rounded-[12px] border px-3 py-2.5 text-left text-[14.5px] font-medium transition-all duration-150 active:scale-[0.99] ${
                          isSelected
                            ? "border-foreground/30 bg-foreground/10 text-foreground"
                            : "border-transparent text-foreground/82 hover:bg-foreground/6 hover:text-foreground"
                        }`}
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center opacity-85">
                          {renderSettingsIcon(item.id)}
                        </span>
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}

                  <div className="my-1.5 border-t border-foreground/10" />

                  <a
                    href="/ad-center"
                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[12px] border border-transparent px-3 py-2.5 text-left text-[14.5px] font-medium text-foreground/82 transition-all duration-150 hover:bg-foreground/6 hover:text-foreground active:scale-[0.99]"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center opacity-85">
                        <svg
                          width="18"
                          height="18"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.9"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="m3 11 18-5v12L3 14v-3z" />
                          <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" />
                        </svg>
                      </span>
                      <span className="truncate">Ad Center</span>
                    </span>
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="shrink-0 opacity-45"
                    >
                      <path d="M7 17 17 7" />
                      <path d="M7 7h10v10" />
                    </svg>
                  </a>
                </nav>

                <div
                  className={`composer-scroll min-w-0 flex-1 overflow-y-auto pt-1 sm:block sm:pt-3 ${
                    settingsSection !== null ? "block" : "hidden"
                  }`}
                >
                  {renderSectionContent()}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Chat History Liquid Glass modal (keeps side menu open & tilted underneath) */}
      {historyPresence.rendered && (() => {
        const sortedSessions = [...sessions].sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return b.updatedAt - a.updatedAt;
        });
        const menuSession = historyMenuChatId
          ? sessions.find((s) => s.id === historyMenuChatId) ?? null
          : null;

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Chat History"
            onClick={handleCloseHistory}
            className={`${
              historyPresence.closing ? "modal-backdrop-exit" : "modal-backdrop-enter"
            } fixed inset-x-0 z-50 flex items-center justify-center bg-black/30 px-3.5 py-4 backdrop-blur-[6px]`}
            style={{
              top: "var(--vvt, 0px)",
              height: "var(--vvh, 100dvh)",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className={`liquid-glass-strong ${
                historyPresence.closing ? "edit-modal-exit" : "edit-modal-enter"
              } flex max-h-[min(78%,540px)] w-full max-w-[460px] flex-col overflow-hidden rounded-[26px] text-foreground`}
            >
              {/* Header */}
              <div className="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
                <h2 className="text-[18px] font-bold tracking-tight text-foreground">
                  Chat History
                </h2>
                <button
                  type="button"
                  onClick={handleCloseHistory}
                  className="cursor-pointer rounded-full px-2.5 py-1 text-[14px] font-medium text-foreground/65 transition-colors hover:bg-foreground/8 hover:text-foreground active:scale-95"
                >
                  Close
                </button>
              </div>

              {/* Conversation list */}
              <div className="composer-scroll min-h-[200px] flex-1 overflow-y-auto px-3 py-3">
                {sortedSessions.length === 0 ? (
                  <div className="flex h-full min-h-[176px] flex-col items-center justify-center px-6 text-center">
                    <p className="text-[14px] font-medium text-foreground/75">
                      No chat history yet
                    </p>
                    <p className="mt-1 text-[12.5px] text-foreground/50">
                      Start a conversation and it will show up here for this session.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {sortedSessions.map((session) => {
                      const isActive = session.id === activeChatId;
                      return (
                        <div
                          key={session.id}
                          className={`group flex items-center gap-2 rounded-[16px] border px-3 py-2.5 transition-colors duration-150 ${
                            isActive
                              ? "border-foreground/20 bg-foreground/8"
                              : "border-transparent hover:bg-foreground/6"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenChatSession(session)}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                          >
                            {session.pinned && (
                              <span
                                aria-label="Pinned"
                                className="flex h-5 w-5 shrink-0 items-center justify-center text-foreground/75"
                              >
                                <svg
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="currentColor"
                                  stroke="currentColor"
                                  strokeWidth="1.9"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <path d="M15.5 4.5 11 9c-1.6-.4-3.5.1-4.8 1.4l7.4 7.4c1.3-1.3 1.8-3.2 1.4-4.8l4.5-4.5" />
                                  <path d="m14.5 3.5 6 6" />
                                  <path d="M9.9 14.1 4 20" />
                                </svg>
                              </span>
                            )}
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[14px] font-medium text-foreground">
                                {session.title}
                              </span>
                              <span className="block text-[11.5px] text-foreground/50">
                                {session.messages.length}{" "}
                                {session.messages.length === 1 ? "message" : "messages"}
                                {isActive ? " · Active" : ""}
                              </span>
                            </span>
                          </button>

                          <button
                            type="button"
                            aria-label={`Options for ${session.title}`}
                            onClick={() => setHistoryMenuChatId(session.id)}
                            className="liquid-glass-chip flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-transform duration-150 hover:text-foreground active:scale-95"
                          >
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="currentColor"
                              aria-hidden="true"
                            >
                              <circle cx="12" cy="5.5" r="1.75" />
                              <circle cx="12" cy="12" r="1.75" />
                              <circle cx="12" cy="18.5" r="1.75" />
                            </svg>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Sub-modal for Pin / Rename / Delete actions */}
            {menuSession && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Chat actions"
                onClick={(e) => {
                  e.stopPropagation();
                  setHistoryMenuChatId(null);
                }}
                className="fixed inset-0 z-[55] flex items-center justify-center bg-black/28 px-4 backdrop-blur-[4px]"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="liquid-glass-strong edit-modal-enter w-full max-w-[290px] rounded-[24px] p-2 text-foreground"
                >
                  <div className="mb-1.5 border-b border-border-subtle px-3 pb-2 pt-1.5">
                    <p className="truncate text-[13.5px] font-semibold text-foreground">
                      {menuSession.title}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleTogglePinChat(menuSession.id)}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[14px] font-medium text-foreground/90 transition-colors hover:bg-foreground/8 active:scale-[0.98]"
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path
                        fill={menuSession.pinned ? "currentColor" : "none"}
                        d="M15.5 4.5 11 9c-1.6-.4-3.5.1-4.8 1.4l7.4 7.4c1.3-1.3 1.8-3.2 1.4-4.8l4.5-4.5"
                      />
                      <path d="m14.5 3.5 6 6" />
                      <path d="M9.9 14.1 4 20" />
                    </svg>
                    <span>{menuSession.pinned ? "Unpin" : "Pin"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenRenameChat(menuSession)}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[14px] font-medium text-foreground/90 transition-colors hover:bg-foreground/8 active:scale-[0.98]"
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                    </svg>
                    <span>Rename</span>
                  </button>

                  <div className="my-1 h-px bg-border-subtle" />

                  <button
                    type="button"
                    onClick={() => {
                      setHistoryMenuChatId(null);
                      setDeletingChat(menuSession);
                    }}
                    className="danger-text flex w-full cursor-pointer items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[14px] font-medium transition-colors hover:bg-red-500/10 active:scale-[0.98]"
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 6h18" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      <line x1="10" y1="11" x2="10" y2="17" />
                      <line x1="14" y1="11" x2="14" y2="17" />
                    </svg>
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Rename Chat sub-modal */}
      {renamingChat && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rename chat"
          onClick={() => {
            setRenamingChat(null);
            setRenameDraft("");
          }}
          className="fixed inset-x-0 z-[60] flex items-center justify-center bg-black/32 px-4 backdrop-blur-[5px]"
          style={{
            top: "var(--vvt, 0px)",
            height: "var(--vvh, 100dvh)",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass-strong edit-modal-enter w-full max-w-[380px] rounded-[26px] p-4 text-foreground"
          >
            <h3 className="mb-3 px-1 text-[15px] font-semibold tracking-tight text-foreground">
              Rename chat
            </h3>
            <input
              ref={renameInputRef}
              type="text"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSaveRenameChat();
                }
              }}
              aria-label="Chat title"
              className="w-full rounded-2xl border border-border-subtle bg-background/55 px-3.5 py-2.5 text-[15px] text-foreground outline-none focus:border-foreground/25"
            />
            <div className="mt-3.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRenamingChat(null);
                  setRenameDraft("");
                }}
                className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13.5px] font-medium text-foreground/85 transition-transform active:scale-95"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!renameDraft.trim()}
                onClick={handleSaveRenameChat}
                className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13.5px] font-medium text-background transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Chat confirmation sub-modal */}
      {deletingChat && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Delete chat"
          onClick={() => setDeletingChat(null)}
          className="fixed inset-x-0 z-[60] flex items-center justify-center bg-black/32 px-4 backdrop-blur-[5px]"
          style={{
            top: "var(--vvt, 0px)",
            height: "var(--vvh, 100dvh)",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass-strong edit-modal-enter w-full max-w-[360px] rounded-[26px] p-5 text-foreground"
          >
            <h3 className="text-[16px] font-semibold tracking-tight text-foreground">
              Delete chat?
            </h3>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-foreground/60">
              &ldquo;{deletingChat.title}&rdquo; will be removed from your session chat history.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingChat(null)}
                className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13.5px] font-medium text-foreground/85 transition-transform active:scale-95"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteChat}
                className="cursor-pointer rounded-full bg-red-600 px-4 py-2 text-[13.5px] font-medium text-white transition-transform hover:bg-red-700 active:scale-95"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-page Login / Sign Up experience */}
      {authPresence.rendered && (
        <AuthPage
          initialMode={authMode}
          closing={authPresence.closing}
          showWatermark={showWatermark}
          onModeChange={handleAuthModeChange}
          onClose={handleCloseAuth}
          onAuthSuccess={handleAuthSuccess}
        />
      )}

      {/* Card 1: Urgent Campus Update Pop-Up Modal (always shows BEFORE Post-Welcome Ad, max 1 card) */}
      {welcomeFinished && activeUrgentUpdate && !authOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeUrgentUpdate.title}
          onClick={() => {
            if (dontShowUrgentAgain) {
              const next = Array.from(
                new Set([...suppressedUrgentIds, activeUrgentUpdate.id])
              );
              setSuppressedUrgentIds(next);
              try {
                window.localStorage.setItem(
                  "futian-suppressed-urgent-updates",
                  JSON.stringify(next)
                );
              } catch {
                // ignore
              }
            }
            setDontShowUrgentAgain(false);
            setUrgentHandled(true);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4 backdrop-blur-[5px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass-strong edit-modal-enter relative flex max-h-[86dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-amber-600 dark:text-amber-400">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                Urgent Update · {activeUrgentUpdate.category}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (dontShowUrgentAgain) {
                    const next = Array.from(
                      new Set([...suppressedUrgentIds, activeUrgentUpdate.id])
                    );
                    setSuppressedUrgentIds(next);
                    try {
                      window.localStorage.setItem(
                        "futian-suppressed-urgent-updates",
                        JSON.stringify(next)
                      );
                    } catch {
                      // ignore
                    }
                  }
                  setDontShowUrgentAgain(false);
                  setUrgentHandled(true);
                }}
                aria-label="Close urgent update"
                className="liquid-glass-chip flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-foreground/70 transition-colors hover:text-foreground active:scale-90"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            <div className="composer-scroll mt-3 min-h-0 flex-1 overflow-y-auto pr-0.5">
              {activeUrgentUpdate.imageUrl && (
                <div className="mb-3 overflow-hidden rounded-[18px] border border-border-subtle bg-foreground/[0.04]">
                  <img
                    src={activeUrgentUpdate.imageUrl}
                    alt={activeUrgentUpdate.title}
                    className="max-h-[260px] w-full object-contain"
                  />
                </div>
              )}

              <h2 className="text-[18px] font-bold tracking-tight text-foreground">
                {activeUrgentUpdate.title}
              </h2>
              {activeUrgentUpdate.body && (
                <p className="mt-1.5 whitespace-pre-wrap text-[14px] leading-relaxed text-foreground/75">
                  {activeUrgentUpdate.body}
                </p>
              )}

              {extraUrgentCount > 0 && (
                <div className="mt-3 rounded-[14px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12.5px] font-medium text-amber-700 dark:text-amber-300">
                  +{extraUrgentCount} more urgent{" "}
                  {extraUrgentCount === 1 ? "update" : "updates"} available in the Updates tab.
                </div>
              )}
            </div>

            <label className="mt-3.5 flex cursor-pointer items-center gap-2 text-[12.5px] text-foreground/70">
              <input
                type="checkbox"
                checked={dontShowUrgentAgain}
                onChange={(e) => setDontShowUrgentAgain(e.target.checked)}
                className="h-4 w-4 accent-foreground"
              />
              <span>Don&apos;t show this alert again</span>
            </label>

            <div className="mt-3.5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  if (dontShowUrgentAgain) {
                    const next = Array.from(
                      new Set([...suppressedUrgentIds, activeUrgentUpdate.id])
                    );
                    setSuppressedUrgentIds(next);
                    try {
                      window.localStorage.setItem(
                        "futian-suppressed-urgent-updates",
                        JSON.stringify(next)
                      );
                    } catch {
                      // ignore
                    }
                  }
                  setDontShowUrgentAgain(false);
                  setUrgentHandled(true);
                  if (activeWelcomeAd) {
                    // Non-Premium user with active ad: show Ad first, then auto-redirect to Updates
                    setPendingRedirectToUpdates(true);
                  } else {
                    // Premium user or no active ad: redirect straight to Updates tab
                    handleSelectTab("update");
                  }
                }}
                className="flex w-full cursor-pointer items-center justify-center rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background transition-transform active:scale-[0.98]"
              >
                {extraUrgentCount > 0
                  ? `View all (${matchingUrgentUpdates.length}) in Updates`
                  : "View in Updates"}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (dontShowUrgentAgain) {
                    const next = Array.from(
                      new Set([...suppressedUrgentIds, activeUrgentUpdate.id])
                    );
                    setSuppressedUrgentIds(next);
                    try {
                      window.localStorage.setItem(
                        "futian-suppressed-urgent-updates",
                        JSON.stringify(next)
                      );
                    } catch {
                      // ignore
                    }
                  }
                  setDontShowUrgentAgain(false);
                  setUrgentHandled(true);
                }}
                className="liquid-glass-chip w-full cursor-pointer rounded-full py-2.5 text-[14px] font-medium text-foreground/85 transition-transform hover:text-foreground active:scale-[0.98]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Card 2: Post-Welcome Approved Ad Modal (only pops up after welcome roll + any urgent update, non-Premium only) */}
      {welcomeFinished && !activeUrgentUpdate && activeWelcomeAd && !authOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeWelcomeAd.title}
          onClick={() => {
            handleDismissAd(activeWelcomeAd.id);
            if (pendingRedirectToUpdates) {
              setPendingRedirectToUpdates(false);
              handleSelectTab("update");
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 px-4 backdrop-blur-[5px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass-strong edit-modal-enter relative flex w-full max-w-[420px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-foreground/8 px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-foreground/60">
                Sponsored{activeWelcomeAd.sponsorName ? ` · ${activeWelcomeAd.sponsorName}` : ""}
              </span>
              <button
                type="button"
                onClick={() => {
                  handleDismissAd(activeWelcomeAd.id);
                  if (pendingRedirectToUpdates) {
                    setPendingRedirectToUpdates(false);
                    handleSelectTab("update");
                  }
                }}
                aria-label="Close ad"
                className="liquid-glass-chip flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-foreground/70 transition-colors hover:text-foreground active:scale-90"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            {activeWelcomeAd.imageUrl && (
              <div className="mt-3 overflow-hidden rounded-[18px] border border-border-subtle bg-foreground/[0.04]">
                <img
                  src={activeWelcomeAd.imageUrl}
                  alt={activeWelcomeAd.title}
                  className="max-h-[260px] w-full object-contain"
                />
              </div>
            )}

            <h2 className="mt-4 text-[18px] font-bold tracking-tight text-foreground">
              {activeWelcomeAd.title}
            </h2>
            {activeWelcomeAd.body && (
              <p className="mt-1.5 text-[14px] leading-relaxed text-foreground/70">
                {activeWelcomeAd.body}
              </p>
            )}

            <div className="mt-5 flex flex-col gap-2">
              {activeWelcomeAd.ctaUrl && (
                <a
                  href={activeWelcomeAd.ctaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    void trackAdEventInSupabase(activeWelcomeAd.id, "click");
                    handleDismissAd(activeWelcomeAd.id);
                    if (pendingRedirectToUpdates) {
                      setPendingRedirectToUpdates(false);
                      handleSelectTab("update");
                    }
                  }}
                  className="flex w-full items-center justify-center rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background transition-transform active:scale-[0.98]"
                >
                  {activeWelcomeAd.ctaLabel || "Open"}
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  handleDismissAd(activeWelcomeAd.id);
                  if (pendingRedirectToUpdates) {
                    setPendingRedirectToUpdates(false);
                    handleSelectTab("update");
                  }
                }}
                className="liquid-glass-chip w-full cursor-pointer rounded-full py-2.5 text-[14px] font-medium text-foreground/85 transition-transform hover:text-foreground active:scale-[0.98]"
              >
                {pendingRedirectToUpdates ? "Close & Go to Updates" : "Close"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Paystack verification toast */}
      {paystackToast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[140] flex justify-center px-4">
          <div className="liquid-glass-strong pointer-events-auto max-w-[90vw] rounded-full px-5 py-2.5 text-center text-[13px] font-medium text-foreground shadow-lg">
            {paystackToast}
          </div>
        </div>
      )}

      {/* Small Liquid Glass modal for editing a sent chat bubble */}
      {editingMessage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit message"
          onClick={handleCancelEdit}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4 backdrop-blur-[4px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="liquid-glass-strong edit-modal-enter w-full max-w-[440px] rounded-[28px] p-4 text-foreground"
          >
            <h2 className="mb-3 px-1 text-[15px] font-semibold tracking-tight text-foreground">
              Edit message
            </h2>
            <textarea
              ref={editTextareaRef}
              rows={4}
              wrap="soft"
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  handleSaveEdit();
                }
              }}
              aria-label="Edit message text"
              className="composer-scroll max-h-56 w-full resize-none rounded-2xl border border-border-subtle bg-background/55 px-3.5 py-2.5 text-[15px] leading-[1.45] text-foreground outline-none focus:border-foreground/25"
            />
            <div className="mt-3.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelEdit}
                className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13.5px] font-medium text-foreground/85 transition-transform duration-150 hover:text-foreground active:scale-95"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={!editDraft.trim()}
                className="cursor-pointer rounded-full bg-foreground px-4 py-2 text-[13.5px] font-medium text-background transition-transform duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
      <LegalModal
        docType={legalDoc}
        onChangeDoc={setLegalDoc}
        onClose={() => setLegalDoc(null)}
      />
    </div>
  );
}
