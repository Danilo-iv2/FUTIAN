"use client";

import { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

interface ChatMessageContentProps {
  text: string;
  isAssistant: boolean;
}

/**
 * Converts \[ ... \] and \( ... \) LaTeX delimiters (outside fenced code blocks)
 * into $$ ... $$ and $ ... $ so remark-math + KaTeX always renders real symbols,
 * superscripts, fractions, roots, integrals, and chemical formulas.
 */
function normalizeMathDelimiters(input: string): string {
  const parts = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts
    .map((segment, idx) => {
      // Odd indices are code blocks / inline code — leave untouched
      if (idx % 2 === 1) return segment;
      return segment
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);
    })
    .join("");
}

function isSafeHref(href?: string): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("mailto:")
  ) {
    return trimmed;
  }
  return null;
}

function isWhatsAppUrl(href: string): boolean {
  return /(?:chat\.whatsapp\.com|wa\.me|whatsapp\.com)/i.test(href);
}

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children?: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const lang = (className || "").replace(/^language-/, "").trim();
  const rawCode = String(children ?? "").replace(/\n$/, "");

  const handleCopy = () => {
    navigator.clipboard?.writeText(rawCode).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-[14px] border border-border-subtle bg-foreground/[0.05]">
      <div className="flex items-center justify-between border-b border-border-subtle px-3 py-1.5 text-[11px] text-foreground/55">
        <span className="font-mono uppercase">{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="cursor-pointer font-medium text-foreground/75 transition-colors hover:text-foreground"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-[13px] leading-relaxed">
        <code className="font-mono text-foreground">{rawCode}</code>
      </pre>
    </div>
  );
}

export default function ChatMessageContent({
  text,
  isAssistant,
}: ChatMessageContentProps) {
  const normalized = useMemo(() => normalizeMathDelimiters(text), [text]);

  if (!isAssistant) {
    // Keep user bubbles crisp while still rendering clickable links & math if they type them
    return (
      <div className="futian-md text-[15px] leading-[22px] text-foreground [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
          components={{
            p: ({ children }) => <p className="mb-1.5 whitespace-pre-wrap break-words last:mb-0">{children}</p>,
            a: ({ href, children }) => {
              const safe = isSafeHref(href);
              if (!safe) return <span>{children}</span>;
              return (
                <a
                  href={safe}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-accent underline decoration-accent/50 underline-offset-2 hover:decoration-accent"
                >
                  {children}
                </a>
              );
            },
          }}
        >
          {normalized}
        </ReactMarkdown>
      </div>
    );
  }

  return (
    <div className="futian-md text-[15px] leading-[23px] text-foreground [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
        components={{
          h1: ({ children }) => (
            <h1 className="mb-2 mt-3 text-[18px] font-bold tracking-tight text-foreground">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mb-1.5 mt-3 text-[16.5px] font-bold tracking-tight text-foreground">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mb-1 mt-2.5 text-[15.5px] font-semibold text-foreground">
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p className="mb-2 whitespace-pre-wrap break-words last:mb-0">{children}</p>
          ),
          ul: ({ children }) => (
            <ul className="mb-2 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-2 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-[22px]">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-foreground/25 pl-3 text-foreground/80">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-border-subtle" />,
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-[12px] border border-border-subtle">
              <table className="w-full border-collapse text-left text-[13.5px]">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-foreground/[0.06] text-[12.5px] font-semibold">
              {children}
            </thead>
          ),
          th: ({ children }) => (
            <th className="border-b border-border-subtle px-3 py-2">{children}</th>
          ),
          td: ({ children }) => (
            <td className="border-b border-border-subtle px-3 py-2 last:border-b-0">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children, ...props }) => {
            const isBlock = Boolean(className) || String(children ?? "").includes("\n");
            if (isBlock) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return (
              <code
                {...props}
                className="rounded-[6px] bg-foreground/[0.08] px-1.5 py-0.5 font-mono text-[13px] text-foreground"
              >
                {children}
              </code>
            );
          },
          a: ({ href, children }) => {
            const safe = isSafeHref(href);
            if (!safe) return <span>{children}</span>;
            const wa = isWhatsAppUrl(safe);
            if (wa) {
              return (
                <a
                  href={safe}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="my-0.5 inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-3 py-1 align-middle text-[13px] font-semibold text-emerald-700 transition-transform hover:bg-emerald-500/20 active:scale-95 dark:text-emerald-300"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                  <span className="truncate">{children}</span>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="shrink-0 opacity-80"
                    aria-hidden="true"
                  >
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" />
                    <line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </a>
              );
            }
            return (
              <a
                href={safe}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-accent underline decoration-accent/50 underline-offset-2 transition-colors hover:decoration-accent break-all"
              >
                <span>{children}</span>
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="inline shrink-0 opacity-75"
                  aria-hidden="true"
                >
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" y1="14" x2="21" y2="3" />
                </svg>
              </a>
            );
          },
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
