"use client";
import { useEffect, useRef, useState } from "react";
import { ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { pickerRequest, PickerRequestError } from "./drive-selection";
import { SelectionSaved, type SelectionResult } from "./selection-result";

type Entry = { id: string; name: string; width: number; height: number; version: string };

export function FigmaSelection({
  connectionId, workspaceId, limit, onClose,
}: {
  connectionId: string;
  workspaceId: string;
  limit: number;
  onClose: () => void;
}) {
  const [location, setLocation] = useState("");
  const [fileName, setFileName] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selected, setSelected] = useState<Entry[]>([]);
  const [busy, setBusy] = useState<"list" | "select" | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SelectionResult | null>(null);
  const retryKey = `figma-retry:${workspaceId}:${connectionId}`;
  const [retry, setRetry] = useState<{ key: string; deadline: number } | null>(null);
  const retryAt = retry?.key === retryKey ? retry.deadline : null;
  const generation = useRef(0);
  const request = useRef<{ requestId: string; files: { id: string; version: string }[] } | null>(null);
  useEffect(() => {
    generation.current++;
    request.current = null;
    setBusy(null);
    setLocation("");
    setFileName("");
    setEntries([]);
    setSelected([]);
    setResult(null);
    setError("");
    setRetry(null);
    try {
      const deadline = Number(sessionStorage.getItem(retryKey));
      if (Number.isFinite(deadline) && deadline > Date.now() && deadline <= Date.now() + 365 * 86400_000)
        setRetry({ key: retryKey, deadline });
      else sessionStorage.removeItem(retryKey);
    } catch {}
    return () => { generation.current++; };
  }, [retryKey]);
  useEffect(() => {
    if (!retryAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      const remaining = retryAt - Date.now();
      if (remaining > 0) timer = setTimeout(wake, Math.min(remaining, 2_147_483_647));
      else {
        setRetry(null);
        setError("");
        try { sessionStorage.removeItem(retryKey); } catch {}
      }
    };
    wake();
    return () => clearTimeout(timer);
  }, [retryAt, retryKey]);
  function showError(e: unknown, active: boolean) {
    if (e instanceof PickerRequestError) {
      const deadline = Math.min(Date.now() + 365 * 86400_000, Math.max(Date.parse(e.retryAt), Date.now() + e.retryAfterSeconds * 1000));
      try { sessionStorage.setItem(retryKey, String(deadline)); } catch {}
      if (active) {
        setRetry({ key: retryKey, deadline });
        setError("");
      }
    } else if (active) setError(e instanceof Error ? e.message : "Please retry.");
  }

  async function browse() {
    if (!location.trim() || (retryAt !== null && retryAt > Date.now())) return;
    const current = ++generation.current;
    setBusy("list");
    setError("");
    try {
      const page = await pickerRequest("figma", {
        action: "list", connectionId, workspaceId, location: location.trim(),
      });
      if (current !== generation.current) return;
      setEntries(page.entries);
      setFileName(page.fileName);
      setSelected([]);
      request.current = null;
    } catch (e) {
      showError(e, current === generation.current);
    } finally {
      if (current === generation.current) setBusy(null);
    }
  }
  function toggle(file: Entry) {
    request.current = null;
    setSelected(old => old.some(f => f.id === file.id)
      ? old.filter(f => f.id !== file.id) : [...old, file]);
  }
  async function save() {
    if (!selected.length || selected.length > limit || (retryAt !== null && retryAt > Date.now())) return;
    const current = ++generation.current;
    setBusy("select");
    setError("");
    request.current ??= {
      requestId: crypto.randomUUID(),
      files: selected.map(({ id, version }) => ({ id, version })),
    };
    try {
      const saved = await pickerRequest("figma", {
        action: "select", connectionId, workspaceId, ...request.current,
      });
      if (current === generation.current) setResult(saved);
    } catch (e) {
      showError(e, current === generation.current);
    } finally {
      if (current === generation.current) setBusy(null);
    }
  }
  if (result) return <SelectionSaved result={result} onClose={onClose} />;
  return (
    <div className="space-y-4">
      <form className="space-y-2" onSubmit={e => { e.preventDefault(); void browse(); }}>
        <Label htmlFor="figma-file-link">Figma file or frame link</Label>
        <div className="flex gap-2">
          <Input
            id="figma-file-link"
            value={location}
            onChange={e => setLocation(e.target.value)}
            placeholder="https://www.figma.com/design/…"
            disabled={busy !== null}
            autoComplete="off"
          />
          <Button type="submit" variant="outline" disabled={busy !== null || retryAt !== null || !location.trim()}>
            Open file
          </Button>
        </div>
        <p className="text-micro text-faint">
          Choose frames to use as PNG images in your ads. Your Figma designs stay unchanged.
          {" "}Frames inside nested sections may need a direct frame link.
        </p>
      </form>
      {fileName && <p className="text-body truncate font-medium" title={fileName}>{fileName}</p>}
      <div className="max-h-[42vh] overflow-y-auto" aria-label="Figma creatives" aria-busy={busy !== null}>
        {entries.map(file => (
          <label key={file.id} className="text-body flex cursor-pointer items-center gap-3 rounded-sm px-2 py-3 transition-colors duration-150 hover:bg-accent has-focus-visible:bg-accent">
            <Checkbox
              aria-label={`Select ${file.name}`}
              checked={selected.some(f => f.id === file.id)}
              disabled={busy !== null}
              onCheckedChange={() => toggle(file)}
            />
            <ImageIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
            <span className="num text-micro shrink-0 text-faint">
              {Math.round(file.width)} × {Math.round(file.height)}
            </span>
          </label>
        ))}
        {busy && (
          <div role="status" className="text-note flex items-center justify-center gap-2.5 py-8 text-muted-foreground">
            <Spinner decorative />
            {busy === "select" ? "Preparing your PNG images…" : "Reading your Figma file…"}
          </div>
        )}
        {!busy && fileName && !entries.length && !error && (
          <p className="text-note py-6 text-center text-muted-foreground">
            No exportable frames here. Try a link to a specific frame.
          </p>
        )}
      </div>
      {error && <p role="alert" className="text-note text-destructive">{error}</p>}
      {retryAt !== null && <p role="alert" className="text-note text-muted-foreground">
        Figma requested a wait for this connection. Try again after <time dateTime={new Date(retryAt).toISOString()}>{new Date(retryAt).toLocaleString()}</time> (your local time).
        {" "}Previously imported media can be used until its expiry date. You can close this selection and return later.
      </p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="text-note text-muted-foreground">
          <p className={selected.length > limit ? "text-destructive" : ""}>
            {selected.length} / {limit} selected
          </p>
          <p className="mt-1 text-faint">PNG · 1× export · Up to 20 MB each</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy !== null}>Cancel</Button>
          <Button variant={retryAt !== null || !selected.length || selected.length > limit ? "outline" : "brand"} disabled={busy !== null || retryAt !== null || !selected.length || selected.length > limit} onClick={() => void save()}>
            Use selection
          </Button>
        </div>
      </div>
    </div>
  );
}
