"use client";

import React from "react";
import ReactMarkdown from "react-markdown";

interface ChatMarkdownProps {
  content: string;
}

function isSafeHref(href: string | undefined): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

export function ChatMarkdown({ content }: ChatMarkdownProps) {
  return (
    <div className="space-y-2 break-words text-sm leading-relaxed text-[#1c1917] [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <ReactMarkdown
        disallowedElements={["img"]}
        components={{
          p: ({ children }) => <p className="my-2">{children}</p>,
          strong: ({ children }) => (
            <strong className="font-semibold text-[#1c1917]">{children}</strong>
          ),
          em: ({ children }) => <em className="italic">{children}</em>,
          h1: ({ children }) => (
            <h1 className="mt-3 mb-1.5 font-serif text-base font-medium text-[#1c1917]">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-3 mb-1.5 font-serif text-[15px] font-medium text-[#1c1917]">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-2.5 mb-1 text-sm font-semibold text-[#1c1917]">
              {children}
            </h3>
          ),
          ol: ({ children }) => (
            <ol className="my-2 list-decimal space-y-1.5 pl-5">{children}</ol>
          ),
          ul: ({ children }) => (
            <ul className="my-1.5 list-disc space-y-1 pl-5">{children}</ul>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-[#d6ccc0] pl-3 text-[#57534e]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-[#e7e0d6]" />,
          pre: ({ children }) => (
            <pre className="my-2 overflow-x-auto rounded-lg border border-[#e7e0d6] bg-[#faf7f2] p-2.5 font-mono text-xs text-[#1c1917] [&>code]:bg-transparent [&>code]:p-0">
              {children}
            </pre>
          ),
          code: ({ children }) => (
            <code className="rounded bg-[#f3ede4] px-1 py-0.5 font-mono text-[12px] text-[#1c1917]">
              {children}
            </code>
          ),
          a: ({ href, children }) =>
            isSafeHref(href) ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#c2410c] underline decoration-[#c2410c]/40 hover:text-[#9a3412]"
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
