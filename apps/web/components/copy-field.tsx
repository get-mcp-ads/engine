"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export function CopyButton({
  value,
  label,
  text,
  variant = "bare",
  className,
}: {
  value: string;
  label: string;
  text?: string;
  variant?: "bare" | "outline" | "brand" | "block";
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const Icon = copied ? CheckIcon : CopyIcon;

  return (
    <>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : `Copy ${label}`}
        className={cn(
          "inline-flex shrink-0 items-center justify-center gap-1.5 font-medium transition-colors",
          "focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          variant === "bare" &&
            "h-7 rounded-sm px-2 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground",
          variant === "outline" &&
            "h-8 rounded-md border border-border-strong px-3 text-[13px] hover:border-foreground/35 hover:bg-accent active:translate-y-px app:rounded-sm app:border-border-rule app:text-foreground",
          variant === "brand" &&
            "h-8 rounded-md bg-brand px-3 text-[13px] text-brand-foreground hover:bg-brand-hover active:translate-y-px app:rounded-sm app:shadow-btn",
          variant === "block" &&
            "h-8 rounded-sm bg-foreground px-3 text-[13px] font-semibold text-background hover:bg-foreground/88 active:translate-y-px",
          className,
        )}
      >
        <Icon aria-hidden="true" className="size-3.5" />
        {text ? <span>{copied ? "Copied" : text}</span> : null}
      </button>
      <span aria-live="polite" className="sr-only">
        {copied ? `${label} copied to clipboard` : ""}
      </span>
    </>
  );
}

export function CopyField({
  value,
  size = "md",
  label = "MCP endpoint",
  hideLabel = false,
  tone = "block",
  className,
}: {
  value: string;
  size?: "sm" | "md" | "lg";
  label?: string;
  hideLabel?: boolean;
  tone?: "block" | "quiet";
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className={cn(
        "group flex items-center gap-3 rounded-md border border-border-strong bg-card/70 backdrop-blur-sm transition-colors",
        "focus-within:border-foreground/45 hover:border-foreground/35",
        "app:rounded-lg app:border-border-rule app:bg-card app:backdrop-blur-none app:hover:border-border-strong app:focus-within:border-border-strong",
        size === "sm" && "h-9 pr-1 pl-3",
        size === "md" && "h-11 pr-1.5 pl-3.5",
        size === "md" && tone === "block" && "app:pr-1",
        size === "lg" && "h-12 pr-1.5 pl-4 sm:h-14 sm:pl-5",
        className,
      )}
    >
      {hideLabel ? null : (
        <>
          <span
            aria-hidden="true"
            className="type-label hidden shrink-0 text-muted-foreground sm:inline"
          >
            {label}
          </span>
          <span
            aria-hidden="true"
            className="hidden h-5 w-px shrink-0 bg-border sm:block"
          />
        </>
      )}
      <code
        className={cn(
          "literal flex-1 truncate select-all",
          size === "lg" ? "text-[13px] sm:text-[15px]" : "text-[13px]",
        )}
      >
        {value}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : `Copy ${label}`}
        className={cn(
          "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-sm text-[12px] font-medium text-muted-foreground transition-colors",
          "hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
          size === "lg" ? "h-9 px-3" : "h-7 px-2.5",
          tone === "block" &&
            "app:bg-foreground app:font-semibold app:text-background app:hover:bg-foreground/88 app:hover:text-background",
          tone === "block" && size === "md" && "app:h-9 app:px-3 app:text-note",
        )}
      >
        {copied ? (
          <CheckIcon className="size-3.5" />
        ) : (
          <CopyIcon className="size-3.5" />
        )}
        <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
      </button>
      <span aria-live="polite" className="sr-only">
        {copied ? `${label} copied to clipboard` : ""}
      </span>
    </div>
  );
}

export function CopyUrl({
  value,
  size = "md",
  tone = "night",
  text = false,
  layout,
  label = "the MCP server URL",
  display,
  className,
}: {
  value: string;
  display?: ReactNode;
  size?: "sm" | "md" | "lg";
  tone?: "night" | "paper";
  text?: boolean;
  layout?: "stack";
  label?: string;
  className?: string;
}) {
  const id = useId();
  const valueRef = useRef<HTMLSpanElement>(null);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const done = () => {
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  const fallback = () => {
    const node = valueRef.current;
    const selection = window.getSelection();
    if (!node || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    if (ok) {
      selection.removeAllRanges();
      done();
    }
  };

  const copy = () => {
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(value).then(done, fallback);
    else fallback();
  };

  const host = /^(https?:\/\/[^/]+\/)(.+)$/.exec(value);

  return (
    <div
      className={cn(
        "p-a-url",
        size !== "md" && `p-a-url--${size}`,
        tone === "paper" && "p-a-url--paper",
        text && "p-a-url--text",
        layout === "stack" && "p-a-url--stack",
        className,
      )}
    >
      <span ref={valueRef} className="p-a-url-t" id={id}>
        {display ??
          (host ? (
            <>
              {host[1]}
              <wbr />
              {host[2]}
            </>
          ) : (
            value
          ))}
      </span>
      <button type="button" className="p-a-copy" aria-describedby={id} onClick={copy}>
        {copied ? (
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m3 8.4 3.2 3.1L13 4.6" />
          </svg>
        ) : (
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" />
            <path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8a1.3 1.3 0 0 0-1.3 1.3v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7" />
          </svg>
        )}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? `Copied ${label}` : ""}
      </span>
    </div>
  );
}
