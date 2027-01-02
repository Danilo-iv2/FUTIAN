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

interface AdminKnowledgePanelProps {
  adminUserId: string;
  items: KnowledgeRow[];
  onItemsChange: (next: KnowledgeRow[]) => void;
  onToast: (msg: string) => void;
}

const MAX_FILES = 10;
const ACCEPTED_FILES =
  ".pdf,.docx,.txt,.md,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*";

export default function AdminKnowledgePanel({
  adminUserId,
  items,
  onItemsChange,
  onToast,
}: AdminKnowledgePanelProps) {
  // Unified chat-style composer state
  const [title, setTitle] = useState("");
  const [composerText, setComposerText] = useState("");
  const [attachedFiles, setAttachedFiles] = useState<File[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [draftContent, setDraftContent] = useState<string | null>(null);
  const [draftSourceType, setDraftSourceType] = useState<KnowledgeRow["source_type"]>("text");
  const [savingNew, setSavingNew] = useState(false);

  // Search & Edit modal state
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<KnowledgeRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeText, setMergeText] = useState("");
  const [mergeFiles, setMergeFiles] = useState<File[]>([]);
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

  const addFilesWithCap = (
    incoming: File[],
    current: File[],
    setter: (next: File[]) => void
  ) => {
    const valid = incoming.filter((f) => {
      const m = (f.type || "").toLowerCase();
      if (m.startsWith("video/") || m.startsWith("audio/")) {
        onToast(`Skipped "${f.name}" — video & audio are not supported in AI Knowledge.`);
        return false;
      }
      return true;
    });
    const remaining = MAX_FILES - current.length;
    if (remaining <= 0) {
      onToast(`Maximum of ${MAX_FILES} files allowed.`);
      return;
    }
    if (valid.length > remaining) {
      onToast(`Only ${MAX_FILES} files max — added the first ${remaining}.`);
    }
    setter([...current, ...valid.slice(0, remaining)]);
  };

  const callExtractApi = async (params: {
    title: string;
    text: string;
    files: File[];
    existingContent?: string;
  }): Promise<{ structuredContent: string; sourceType: KnowledgeRow["source_type"] } | null> => {
    const sb = getSupabaseBrowserClient();
    const sess = sb ? await sb.auth.getSession() : null;
    const token = sess?.data?.session?.access_token;
    if (!token) {
      onToast("Session expired. Please sign in again.");
      return null;
    }

    const fd = new FormData();
    fd.append("title", params.title);
    if (params.text.trim()) fd.append("text", params.text.trim());
    if (params.existingContent) fd.append("existingContent", params.existingContent);
    for (const f of params.files) {
      fd.append("files", f); // Original uncompressed files
    }

    const res = await fetch("/api/admin/knowledge/extract", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    const data = (await res.json().catch(() => ({}))) as {
      structuredContent?: string;
      sourceType?: KnowledgeRow["source_type"];
      error?: string;
    };
    if (!res.ok || !data.structuredContent) {
      onToast(data.error || "Could not extract training data.");
      return null;
    }
    return {
      structuredContent: data.structuredContent,
      sourceType: data.sourceType || "text",
    };
  };

  const handleGenerateNewDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (extracting) return;
    if (!title.trim()) {
      onToast("Please enter a title first.");
      return;
    }
    if (!composerText.trim() && attachedFiles.length === 0) {
      onToast("Type information or attach PDF, DOCX, or Image files.");
      return;
    }
    setExtracting(true);
    try {
      const result = await callExtractApi({
        title: title.trim(),
        text: composerText,
        files: attachedFiles,
      });
      if (result) {
        setDraftContent(result.structuredContent);
        setDraftSourceType(result.sourceType);
        onToast("Training data ready — review and confirm to save.");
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
          source_type: draftSourceType,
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
      setComposerText("");
      setAttachedFiles([]);
      setDraftContent(null);
      onToast("Saved to AI Knowledge! Grok can now answer from this.");
    } finally {
      setSavingNew(false);
    }
  };

  const openEditModal = (row: KnowledgeRow) => {
    setSelected(row);
    setEditTitle(row.title);
    setEditContent(row.structured_content);
    setMergeOpen(false);
    setMergeText("");
    setMergeFiles([]);
    setConfirmDelete(false);
  };

  const handleAiMergeUpdate = async () => {
    if (!selected || merging) return;
    if (!mergeText.trim() && mergeFiles.length === 0) {
      onToast("Type fresh info or attach files to merge.");
      return;
    }
    setMerging(true);
    try {
      const merged = await callExtractApi({
        title: editTitle.trim() || selected.title,
        text: mergeText,
        files: mergeFiles,
        existingContent: editContent,
      });
      if (merged) {
        setEditContent(merged.structuredContent);
        setMergeOpen(false);
        setMergeText("");
        setMergeFiles([]);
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
      {/* Left: Unified Chat-Style AI Training Composer */}
      <form
        onSubmit={handleGenerateNewDraft}
        className="liquid-glass-strong flex flex-col gap-3.5 rounded-[26px] p-5"
      >
        <div>
          <h2 className="text-[17px] font-bold">Train FUTIAN AI</h2>
          <p className="text-[12.5px] text-foreground/55">
            Type Q&amp;A or info and attach up to {MAX_FILES} PDFs, docs, or original images together.
          </p>
        </div>

        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title (e.g. FUTIA Academic Calendar, Hostel Rules, VC Info)"
          className={inputClass}
        />

        {/* Chat-style combined input + attachment bar */}
        <div className="flex flex-col overflow-hidden rounded-[22px] border border-border-subtle bg-foreground/[0.03] focus-within:border-foreground/35">
          {attachedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-b border-border-subtle px-3.5 py-2.5">
              {attachedFiles.map((f, idx) => (
                <span
                  key={`${f.name}-${idx}`}
                  className="liquid-glass-chip inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium text-foreground"
                >
                  <span className="truncate max-w-[160px]">{f.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
                    }
                    aria-label={`Remove ${f.name}`}
                    className="cursor-pointer text-foreground/55 hover:text-red-500"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            rows={5}
            value={composerText}
            onChange={(e) => setComposerText(e.target.value)}
            placeholder="Type Q&A, campus facts, or instructions for attached files (optional if attaching PDF/docs/images)…"
            className="w-full resize-none bg-transparent px-4 py-3 text-[14px] leading-relaxed text-foreground placeholder:text-foreground/40 outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2.5">
            <label className="liquid-glass-chip inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-transform hover:text-foreground active:scale-95">
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
              <span>
                Attach PDF / Doc / Image ({attachedFiles.length}/{MAX_FILES})
              </span>
              <input
                type="file"
                multiple
                accept={ACCEPTED_FILES}
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  if (picked.length > 0) {
                    addFilesWithCap(picked, attachedFiles, setAttachedFiles);
                  }
                  e.target.value = "";
                }}
                className="sr-only"
              />
            </label>

            <button
              type="submit"
              disabled={extracting}
              className="cursor-pointer rounded-full bg-foreground px-4 py-1.5 text-[13px] font-semibold text-background transition-transform active:scale-95 disabled:opacity-50"
            >
              {extracting ? "Processing…" : "Generate"}
            </button>
          </div>
        </div>

        <p className="px-1 text-[11.5px] text-foreground/50">
          Images are sent uncompressed so Grok reads every detail sharply. Max {MAX_FILES} files (PDF, DOCX, TXT, Images — no video/audio).
        </p>

        {/* Preview & Confirm Box */}
        {draftContent !== null && (
          <div className="mt-1 flex flex-col gap-2.5 rounded-[20px] border border-foreground/20 bg-foreground/[0.04] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-bold text-foreground">
                Extracted Training Data — Review &amp; Save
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
                      {mergeOpen ? "Hide Fresh Composer" : "+ Feed Fresh Info (AI)"}
                    </button>
                  </div>
                  <textarea
                    rows={8}
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    className={`${inputClass} text-[13px] leading-relaxed`}
                  />
                </div>

                {/* Unified Chat-Style AI-Merge Composer */}
                {mergeOpen && (
                  <div className="flex flex-col overflow-hidden rounded-[20px] border border-foreground/20 bg-foreground/[0.04]">
                    {mergeFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 border-b border-border-subtle px-3 py-2">
                        {mergeFiles.map((f, idx) => (
                          <span
                            key={`${f.name}-${idx}`}
                            className="liquid-glass-chip inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium"
                          >
                            <span className="truncate max-w-[140px]">{f.name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setMergeFiles((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="cursor-pointer text-foreground/55 hover:text-red-500"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <textarea
                      rows={3}
                      value={mergeText}
                      onChange={(e) => setMergeText(e.target.value)}
                      placeholder="Type new info or attach up to 10 fresh PDFs/docs/images — AI will merge them into the draft above…"
                      className="w-full resize-none bg-transparent px-3.5 py-2.5 text-[13.5px] text-foreground placeholder:text-foreground/40 outline-none"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2">
                      <label className="liquid-glass-chip inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium">
                        <span>Attach ({mergeFiles.length}/{MAX_FILES})</span>
                        <input
                          type="file"
                          multiple
                          accept={ACCEPTED_FILES}
                          onChange={(e) => {
                            const picked = Array.from(e.target.files ?? []);
                            if (picked.length > 0) {
                              addFilesWithCap(picked, mergeFiles, setMergeFiles);
                            }
                            e.target.value = "";
                          }}
                          className="sr-only"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={merging}
                        onClick={() => void handleAiMergeUpdate()}
                        className="cursor-pointer rounded-full bg-foreground px-4 py-1.5 text-[12.5px] font-semibold text-background disabled:opacity-50"
                      >
                        {merging ? "Merging…" : "Let AI Update Draft"}
                      </button>
                    </div>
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
