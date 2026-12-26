"use client";

import React, { useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Wrench } from "lucide-react";
import type { ToolTraceDTO } from "@twiggy/shared";

interface ToolTraceCardProps {
  trace: ToolTraceDTO;
}

export function ToolTraceCard({ trace }: ToolTraceCardProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className={`rounded-lg border text-xs transition-colors ${
        trace.isError
          ? "border-[#fecaca] bg-[#fef2f2]"
          : "border-[#e7e0d6] bg-[#faf7f2]"
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[#f3ede4]/70 rounded-lg"
        aria-expanded={expanded}
      >
        <span className="flex min-w-0 items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#78716c]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#78716c]" />
          )}
          <Wrench className="h-3.5 w-3.5 shrink-0 text-[#c2410c]" />
          <span className="font-mono font-medium text-[#1c1917]">{trace.toolName}</span>
          <span className="truncate text-[#57534e]">{trace.resultSummary}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {trace.latencyMs > 0 && (
            <span className="font-mono text-[11px] tabular-nums text-[#78716c]">
              {trace.latencyMs}ms
            </span>
          )}
          {trace.isError ? (
            <AlertCircle className="h-3.5 w-3.5 text-[#b91c1c]" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-[#15803d]" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-[#e7e0d6] px-3 py-2.5 space-y-2">
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#78716c]">
              Arguments
            </p>
            <pre className="max-h-40 overflow-auto rounded bg-white p-2 font-mono text-[11px] text-[#1c1917] border border-[#e7e0d6]">
              {JSON.stringify(trace.args, null, 2)}
            </pre>
          </div>
          {trace.rawResult !== undefined && (
            <div>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#78716c]">
                Response
              </p>
              <pre className="max-h-52 overflow-auto rounded bg-white p-2 font-mono text-[11px] text-[#1c1917] border border-[#e7e0d6]">
                {typeof trace.rawResult === "string"
                  ? trace.rawResult
                  : JSON.stringify(trace.rawResult, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
