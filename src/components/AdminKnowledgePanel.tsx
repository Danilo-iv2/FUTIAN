"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { getSupabaseBrowserClient } from "@/lib/supabase";

export interface KnowledgeRow {
  id: string;
  title: string;
  source_type: "qa" | "text" | "pdf" | "image";
  structured_content: string;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

type InputMode = "qa" | "text" | "pdf" | "image";

interface AdminKnowledgePanelProps {
  adminUserId: string;
  items: KnowledgeRow[];
  onItemsChange: (next: KnowledgeRow[]) => void;
  onToast: (msg: string) => void;
}

const MODE_LABELS: { id: InputMode; label: string }[] = [
  { id: "qa", label: "Q & A" },
  { id: "text", label: "Text" },
  { id: "pdf", label: "PDF" },
  { id: "image", label: "Image" },
];

export default function AdminKnowledgePanel({
  adminUserId,
  items,
  onItemsChange,
  onToast,
}: AdminKnowledgePanelProps) {
  // Create new entry state
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<InputMode>("qa");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [rawText, setRawText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [draftContent, setDraftContent] = useState<string | null>(null);
  const [savingNew, setSavingNew] = useState(false);

  // Search & Edit modal state
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<KnowledgeRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeMode, setMergeMode] = useState<InputMode>("text");
  const [mergeQuestion, setMergeQuestion] = useState("");
  const [mergeAnswer, setMergeAnswer] = useState("");
  const [mergeText, setMergeText] = useState("");
  const [mergeFile, setMergeFile] = useState<File | null>(null);
  const [merging, setMerging] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Lock background scroll while Edit modal is open
  useEffect(() => {
    if (!selected) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [selected]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.structured_content.toLowerCase().includes(q) ||
        i.source_type.toLowerCase().includes(q)
    );
  }, [items, search]);

  const callExtractApi = async (params: {
    mode: InputMode;
    title: string;
    question?: string;
    answer?: string;
    rawText?: string;
    file?: File | null;
    existingContent?: string;
  }): Promise<string | null> => {
    const sb = getSupabaseBrowserClient();
    const sess = sb ? await sb.auth.getSession() : null;
    const token = sess?.data?.session?.access_token;
    if (!token) {
      onToast("Session expired. Please sign in again.");
      return null;
    }

    const fd = new FormData();
    fd.append("mode", params.mode);
    fd.append("title", params.title);
    if (params.question) fd.append("question", params.question);
    if (params.answer) fd.append("answer", params.answer);
    if (params.rawText) fd.append("rawText", params.rawText);
    if (params.existingContent) fd.append("existingContent", params.existingContent);
    if (params.file) fd.append("file", params.file); // Original uncompressed file

    const res = await fetch("/api/admin/knowledge/extract", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    const data = (await res.json().catch(() => ({}))) as {
      structuredContent?: string;
      error?: string;
    };
    if (!res.ok || !data.structuredContent) {
      onToast(data.error || "Could not extract training data.");
      return null;
    }
    return data.structuredContent;
  };

  const handleGenerateNewDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (extracting) return;
    if (!title.trim()) {
      onToast("Please enter a title first.");
      return;
    }
    setExtracting(true);
    try {
      const result = await callExtractApi({
        mode,
        title: title.trim(),
        question,
        answer,
        rawText,
        file,
      });
      if (result) {
        setDraftContent(result);
        onToast("Training data generated — review and confirm to save.");
      }
    } finally {
      setExtracting(false);
    }
  };

  const handleConfirmSaveNew = async () => {
    if (savingNew || !draftContent?.trim() || !title.trim()) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingNew(true);
    try {
      const { data, error } = await sb
        .from("ai_knowledge")
        .insert({
          title: title.trim(),
          source_type: mode,
          structured_content: draftContent.trim(),
          enabled: true,
          created_by: adminUserId,
        })
        .select("*")
        .single();
      if (error || !data) {
        onToast(error?.message || "Could not save training data.");
        return;
      }
      onItemsChange([data as KnowledgeRow, ...items]);
      setTitle("");
      setQuestion("");
      setAnswer("");
      setRawText("");
      setFile(null);
      setDraftContent(null);
      onToast("Saved to AI Knowledge! Grok can now use this immediately.");
    } finally {
      setSavingNew(false);
    }
  };

  const openEditModal = (row: KnowledgeRow) => {
    setSelected(row);
    setEditTitle(row.title);
    setEditContent(row.structured_content);
    setMergeOpen(false);
    setMergeMode("text");
    setMergeQuestion("");
    setMergeAnswer("");
    setMergeText("");
    setMergeFile(null);
    setConfirmDelete(false);
  };

  const handleAiMergeUpdate = async () => {
    if (!selected || merging) return;
    setMerging(true);
    try {
      const merged = await callExtractApi({
        mode: mergeMode,
        title: editTitle.trim() || selected.title,
        question: mergeQuestion,
        answer: mergeAnswer,
        rawText: mergeText,
        file: mergeFile,
        existingContent: editContent,
      });
      if (merged) {
        setEditContent(merged);
        setMergeOpen(false);
        setMergeQuestion("");
        setMergeAnswer("");
        setMergeText("");
        setMergeFile(null);
        onToast("AI updated the draft — review and tap Confirm & Save.");
      }
    } finally {
      setMerging(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!selected || savingEdit || !editTitle.trim() || !editContent.trim()) return;
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    setSavingEdit(true);
    try {
      const { data, error } = await sb
        .from("ai_knowledge")
        .update({
          title: editTitle.trim(),
          structured_content: editContent.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", selected.id)
        .select("*")
        .single();
      if (error || !data) {
        onToast(error?.message || "Could not update entry.");
        return;
      }
      const updated = data as KnowledgeRow;
      onItemsChange(items.map((i) => (i.id === updated.id ? updated : i)));
      setSelected(null);
      onToast("AI Knowledge updated.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleEnabled = async (row: KnowledgeRow) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { data, error } = await sb
      .from("ai_knowledge")
      .update({ enabled: !row.enabled, updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .select("*")
      .single();
    if (error || !data) {
      onToast(error?.message || "Could not update status.");
      return;
    }
    const updated = data as KnowledgeRow;
    onItemsChange(items.map((i) => (i.id === updated.id ? updated : i)));
    if (selected?.id === updated.id) setSelected(updated);
    onToast(updated.enabled ? "Knowledge activated." : "Knowledge paused.");
  };

  const handleDeleteEntry = async (row: KnowledgeRow) => {
    const sb = getSupabaseBrowserClient();
    if (!sb) return;
    const { error } = await sb.from("ai_knowledge").delete().eq("id", row.id);
    if (error) {
      onToast(error.message);
      return;
    }
    onItemsChange(items.filter((i) => i.id !== row.id));
    setSelected(null);
    onToast("Training entry deleted.");
  };

  const inputClass =
    "w-full rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2.5 text-[14px] text-foreground placeholder:text-foreground/40 outline-none focus:border-foreground/35";

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {/* Left: Add & Process Training Data */}
      <form
        onSubmit={handleGenerateNewDraft}
        className="liquid-glass-strong flex flex-col gap-3.5 rounded-[26px] p-5"
      >
        <div>
          <h2 className="text-[17px] font-bold">Add AI Knowledge</h2>
          <p className="text-[12.5px] text-foreground/55">
            Feed Q&amp;A, text, PDFs, or original uncompressed images to Grok 4.2.
          </p>
        </div>

        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Knowledge title (e.g. FUTIA Hostel Rules, VC Info)"
          className={inputClass}
        />

        {/* Mode Switcher */}
        <div className="grid grid-cols-4 gap-1.5">
          {MODE_LABELS.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setMode(m.id);
                setFile(null);
              }}
              className={`cursor-pointer rounded-full py-2 text-[12.5px] font-semibold transition-all active:scale-95 ${
                mode === m.id
                  ? "bg-foreground text-background"
                  : "liquid-glass-chip text-foreground/75 hover:text-foreground"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {mode === "qa" && (
          <div className="flex flex-col gap-2.5">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Question (e.g. Who is the Vice Chancellor of FUTIA?)"
              className={inputClass}
            />
            <textarea
              rows={4}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="Answer"
              className={inputClass}
            />
          </div>
        )}

        {mode === "text" && (
          <textarea
            rows={5}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder="Paste campus info, memo text, dates, fees, rules…"
            className={inputClass}
          />
        )}

        {(mode === "pdf" || mode === "image") && (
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
                {file
                  ? "Change file"
                  : mode === "pdf"
                    ? "Tap to choose PDF file"
                    : "Tap to choose original Image"}
              </span>
              <span className="text-[11.5px] text-foreground/55">
                {mode === "pdf"
                  ? "PDF only — AI will extract & structure the full text"
                  : "Original image (zero compression) — Grok Vision reads every detail"}
              </span>
              <input
                type="file"
                accept={mode === "pdf" ? ".pdf,application/pdf" : "image/*"}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="sr-only"
              />
            </label>
            {file && (
              <div className="flex items-center justify-between gap-2 rounded-[14px] border border-border-subtle bg-foreground/[0.04] px-3.5 py-2 text-[12.5px]">
                <span className="truncate font-medium">
                  {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
                </span>
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  className="shrink-0 cursor-pointer text-[12px] font-semibold text-red-500"
                >
                  Remove
                </button>
              </div>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={extracting}
          className="w-full cursor-pointer rounded-full bg-foreground py-2.5 text-[14px] font-semibold text-background active:scale-[0.98] disabled:opacity-50"
        >
          {extracting ? "AI is extracting training data…" : "Generate Training Data"}
        </button>

        {/* Preview & Confirm Box */}
        {draftContent !== null && (
          <div className="mt-1 flex flex-col gap-2.5 rounded-[20px] border border-foreground/20 bg-foreground/[0.04] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-bold text-foreground">
                AI-Generated Training Data Preview
              </span>
              <button
                type="button"
                onClick={() => setDraftContent(null)}
                className="cursor-pointer text-[12px] text-foreground/55 hover:text-foreground"
              >
                Discard
              </button>
            </div>
            <textarea
              rows={7}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              className={`${inputClass} text-[13px] leading-relaxed`}
            />
            <button
              type="button"
              disabled={savingNew}
              onClick={() => void handleConfirmSaveNew()}
              className="w-full cursor-pointer rounded-full bg-emerald-600 py-2.5 text-[13.5px] font-semibold text-white hover:bg-emerald-700 active:scale-[0.98] disabled:opacity-50"
            >
              {savingNew ? "Saving to Database…" : "Confirm & Save to AI Knowledge"}
            </button>
          </div>
        )}
      </form>

      {/* Right: Saved AI Knowledge List */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-[16px] font-bold">
            Saved AI Knowledge ({items.length})
          </h2>
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search saved training data…"
          className={inputClass}
        />

        {filteredItems.length === 0 ? (
          <div className="liquid-glass rounded-[22px] px-5 py-12 text-center text-[13.5px] text-foreground/55">
            {items.length === 0
              ? "No AI training data added yet."
              : "No matching knowledge entries."}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {filteredItems.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => openEditModal(row)}
                className="liquid-glass flex w-full cursor-pointer items-center justify-between gap-3 rounded-[20px] px-4 py-3.5 text-left transition-transform active:scale-[0.99]"
              >
                <div className="min-w-0">
                  <p className="truncate text-[14.5px] font-semibold text-foreground">
                    {row.title}
                  </p>
                  <p className="mt-0.5 line-clamp-1 text-[12px] text-foreground/55">
                    {row.structured_content}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="liquid-glass-chip rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase">
                    {row.source_type}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      row.enabled
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-foreground/10 text-foreground/55"
                    }`}
                  >
                    {row.enabled ? "Active" : "Paused"}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Portaled Liquid Glass Edit / AI-Merge Modal */}
      {selected &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            onClick={() => setSelected(null)}
            className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 px-4 py-6 backdrop-blur-[6px]"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-strong edit-modal-enter flex max-h-[88dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-[28px] p-5 text-foreground"
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-subtle pb-3">
                <h3 className="text-[17px] font-bold">Edit AI Knowledge</h3>
                <button
                  type="button"
                  onClick={() => void handleToggleEnabled(selected)}
                  className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[12px] font-semibold"
                >
                  {selected.enabled ? "Pause" : "Activate"}
                </button>
              </div>

              <div className="composer-scroll mt-3.5 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
                <div className="flex flex-col gap-1">
                  <label className="text-[12px] font-medium text-foreground/60">
                    Title
                  </label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className={inputClass}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[12px] font-medium text-foreground/60">
                      Training Data Stored in Database
                    </label>
                    <button
                      type="button"
                      onClick={() => setMergeOpen((v) => !v)}
                      className="liquid-glass-chip cursor-pointer rounded-full px-3 py-1 text-[11.5px] font-semibold text-foreground"
                    >
                      {mergeOpen ? "Hide Fresh Upload" : "+ Update with Fresh Info (AI)"}
                    </button>
                  </div>
                  <textarea
                    rows={8}
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    className={`${inputClass} text-[13px] leading-relaxed`}
                  />
                </div>

                {/* Optional AI-assisted merge with fresh text / Q&A / PDF / uncompressed image */}
                {mergeOpen && (
                  <div className="flex flex-col gap-2.5 rounded-[18px] border border-foreground/20 bg-foreground/[0.04] p-3.5">
                    <p className="text-[12.5px] font-semibold">
                      Feed fresh info — AI will merge &amp; update the draft above for you to confirm
                    </p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {MODE_LABELS.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setMergeMode(m.id);
                            setMergeFile(null);
                          }}
                          className={`cursor-pointer rounded-full py-1.5 text-[12px] font-semibold ${
                            mergeMode === m.id
                              ? "bg-foreground text-background"
                              : "liquid-glass-chip text-foreground/75"
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {mergeMode === "qa" && (
                      <>
                        <input
                          type="text"
                          value={mergeQuestion}
                          onChange={(e) => setMergeQuestion(e.target.value)}
                          placeholder="New or updated question"
                          className={inputClass}
                        />
                        <textarea
                          rows={3}
                          value={mergeAnswer}
                          onChange={(e) => setMergeAnswer(e.target.value)}
                          placeholder="New or updated answer"
                          className={inputClass}
                        />
                      </>
                    )}

                    {mergeMode === "text" && (
                      <textarea
                        rows={3}
                        value={mergeText}
                        onChange={(e) => setMergeText(e.target.value)}
                        placeholder="Paste fresh information to merge…"
                        className={inputClass}
                      />
                    )}

                    {(mergeMode === "pdf" || mergeMode === "image") && (
                      <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[14px] border border-dashed border-foreground/25 px-3.5 py-3 text-[12.5px]">
                        <span className="truncate font-medium">
                          {mergeFile
                            ? `${mergeFile.name} (${Math.max(1, Math.round(mergeFile.size / 1024))} KB)`
                            : mergeMode === "pdf"
                              ? "Tap to choose fresh PDF"
                              : "Tap to choose original Image (no compression)"}
                        </span>
                        <input
                          type="file"
                          accept={mergeMode === "pdf" ? ".pdf,application/pdf" : "image/*"}
                          onChange={(e) => setMergeFile(e.target.files?.[0] ?? null)}
                          className="sr-only"
                        />
                      </label>
                    )}

                    <button
                      type="button"
                      disabled={merging}
                      onClick={() => void handleAiMergeUpdate()}
                      className="w-full cursor-pointer rounded-full bg-foreground py-2 text-[13px] font-semibold text-background disabled:opacity-50"
                    >
                      {merging ? "AI is merging updates…" : "Let AI Update Draft"}
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
                {confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => void handleDeleteEntry(selected)}
                    className="cursor-pointer rounded-full bg-red-600 px-4 py-2 text-[12.5px] font-semibold text-white"
                  >
                    Confirm Delete
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="cursor-pointer rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2 text-[12.5px] font-medium text-red-500"
                  >
                    Delete
                  </button>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="liquid-glass-chip cursor-pointer rounded-full px-4 py-2 text-[13px] font-medium"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => void handleSaveEdit()}
                    className="cursor-pointer rounded-full bg-foreground px-5 py-2 text-[13px] font-semibold text-background disabled:opacity-50"
                  >
                    {savingEdit ? "Saving…" : "Confirm & Save"}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
