"use client";

import React, { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { API_URL, getStoredToken } from "@/lib/api";

const MCP_URL = `${API_URL}/mcp`;

type CopyKind = "token" | "claude" | "cursor";

function getTokenExpiry(token: string): Date | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const payload = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as {
      exp?: unknown;
    };
    return typeof payload.exp === "number" ? new Date(payload.exp * 1000) : null;
  } catch {
    return null;
  }
}

/** A fragment, not a whole file: Claude Desktop keeps its other settings in the same JSON. */
function claudeDesktopSnippet(token: string): string {
  const servers = {
    twiggy: {
      command: "npx",
      args: ["-y", "mcp-remote", MCP_URL, "--header", "Authorization:${AUTH_HEADER}"],
      env: { AUTH_HEADER: `Bearer ${token}` },
    },
  };
  return `"mcpServers": ${JSON.stringify(servers, null, 2)},`;
}

function cursorConfig(token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        twiggy: { url: MCP_URL, headers: { Authorization: `Bearer ${token}` } },
      },
    },
    null,
    2,
  );
}

const COPY_OPTIONS: ReadonlyArray<{
  kind: CopyKind;
  label: string;
  hint: string;
  build: (token: string) => string;
}> = [
  {
    kind: "token",
    label: "Copy token",
    hint: "For MCP Inspector, Claude on the web, or updating an expired token.",
    build: (token) => token,
  },
  {
    kind: "claude",
    label: "Copy Claude Desktop config",
    hint: "Settings > Developer > Edit Config. Paste right after the first {, then restart Claude.",
    build: claudeDesktopSnippet,
  },
  {
    kind: "cursor",
    label: "Copy Cursor config",
    hint: "Save as .cursor/mcp.json in your home folder, then restart Cursor.",
    build: cursorConfig,
  },
];

export function ConnectAppSection() {
  const [copied, setCopied] = useState<CopyKind | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const token = getStoredToken();
  const expiry = token ? getTokenExpiry(token) : null;

  const handleCopy = async (kind: CopyKind, build: (token: string) => string) => {
    setError(null);
    setCopied(null);
    const current = getStoredToken();
    if (!current) {
      setError("Please log in again to get a token.");
      return;
    }
    try {
      await navigator.clipboard.writeText(build(current));
      setCopied(kind);
    } catch {
      setError("Your browser blocked copying. Allow clipboard access and try again.");
    }
  };

  return (
    <details className="rounded-lg border border-[#e7e0d6] bg-[#faf7f2] px-3 py-2.5">
      <summary className="cursor-pointer text-xs font-semibold text-[#1c1917]">
        Connect Claude, Cursor or MCP Inspector
      </summary>

      <div className="mt-3 space-y-3">
        <p className="break-all text-[11px] text-[#57534e]">
          Server URL: <code className="select-all text-[#1c1917]">{MCP_URL}</code>
        </p>

        {COPY_OPTIONS.map(({ kind, label, hint, build }) => (
          <div key={kind}>
            <button
              type="button"
              onClick={() => void handleCopy(kind, build)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#d6ccc0] bg-white px-3 py-2 text-xs font-medium text-[#1c1917] hover:bg-[#fff1e6]"
            >
              {copied === kind ? (
                <Check className="h-3.5 w-3.5 text-[#15803d]" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span aria-live="polite">{copied === kind ? "Copied" : label}</span>
            </button>
            <p className="mt-1 text-[11px] text-[#57534e]">{hint}</p>
          </div>
        ))}

        {error && (
          <p role="alert" className="text-[11px] text-[#b91c1c]">
            {error}
          </p>
        )}

        <p className="text-[11px] text-[#57534e]">
          {expiry
            ? `This token works until ${expiry.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}. `
            : ""}
          Log out and back in for a new 24-hour token. Keep it private: anyone who has it can
          order as you.
        </p>
      </div>
    </details>
  );
}
