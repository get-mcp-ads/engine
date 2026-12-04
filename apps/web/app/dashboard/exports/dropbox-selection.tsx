"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  FolderIcon,
  ImageIcon,
  VideoIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { formatBytes } from "@/components/app/format";
import { pickerRequest } from "./drive-selection";
import { SelectionSaved, type SelectionResult } from "./selection-result";
type Entry = {
  id: string;
  name: string;
  folder: boolean;
  mimeType: string;
  version: string;
  byteLength: number;
};
type Folder = { id: string; name: string };
const size = formatBytes;
export function DropboxSelection({
  connectionId,
  limit,
  batchBytes,
  onClose,
}: {
  connectionId: string;
  limit: number;
  batchBytes: number;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]),
    [folders, setFolders] = useState<Folder[]>([{ id: "", name: "Dropbox" }]),
    [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Entry[]>([]),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(""),
    [result, setResult] = useState<SelectionResult | null>(null);
  const request = useRef<{
      requestId: string;
      files: { id: string; version: string }[];
    } | null>(null),
    generation = useRef(0);
  const bytes = selected.reduce((n, f) => n + f.byteLength, 0),
    over = selected.length > limit || bytes > batchBytes;
  async function browse(path: Folder[], next?: string) {
    const current = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const page = await pickerRequest("dropbox", {
        action: "list",
        connectionId,
        folder: path.at(-1)!.id,
        ...(next ? { cursor: next } : {}),
      });
      if (current !== generation.current) return;
      setEntries((old) => (next ? [...old, ...page.entries] : page.entries));
      setCursor(page.cursor);
      setFolders(path);
    } catch (e) {
      if (current === generation.current)
        setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    void Promise.resolve().then(() => browse([{ id: "", name: "Dropbox" }]));
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function save() {
    if (!selected.length || over) return;
    setBusy(true);
    setError("");
    request.current ??= {
      requestId: crypto.randomUUID(),
      files: selected.map(({ id, version }) => ({ id, version })),
    };
    try {
      setResult(
        await pickerRequest("dropbox", {
          action: "select",
          connectionId,
          ...request.current,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  function toggle(file: Entry) {
    request.current = null;
    setSelected((old) =>
      old.some((f) => f.id === file.id)
        ? old.filter((f) => f.id !== file.id)
        : [...old, file],
    );
  }
  if (result) return <SelectionSaved result={result} onClose={onClose} />;
  return (
    <div className="space-y-4">
      <div className="flex min-w-0 items-center gap-2 border-b border-border pb-3">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Parent folder"
          disabled={busy || folders.length === 1}
          onClick={() => void browse(folders.slice(0, -1))}
        >
          <ArrowLeftIcon />
        </Button>
        <p
          className="text-body truncate font-medium"
          title={folders.map((f) => f.name).join(" / ")}
        >
          {folders.map((f) => f.name).join(" / ")}
        </p>
      </div>
      <div
        className="max-h-[42vh] min-h-40 overflow-y-auto"
        aria-label="Dropbox files"
        aria-busy={busy}
      >
        {entries.map((file) =>
          file.folder ? (
            <Button
              key={file.id}
              variant="ghost"
              className="h-11 w-full justify-start rounded-sm px-2"
              disabled={busy}
              onClick={() =>
                void browse([...folders, { id: file.id, name: file.name }])
              }
            >
              <FolderIcon className="text-muted-foreground" />
              <span className="truncate">{file.name}</span>
            </Button>
          ) : (
            <label
              key={file.id}
              className="text-body flex cursor-pointer items-center gap-3 rounded-sm px-2 py-3 transition-colors duration-150 hover:bg-accent has-focus-visible:bg-accent"
            >
              <Checkbox
                aria-label={`Select ${file.name}`}
                checked={selected.some((f) => f.id === file.id)}
                disabled={busy}
                onCheckedChange={() => toggle(file)}
              />
              {file.mimeType.startsWith("video/") ? (
                <VideoIcon className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <ImageIcon className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate" title={file.name}>
                {file.name}
              </span>
              <span className="num text-micro shrink-0 text-faint">
                {size(file.byteLength)}
              </span>
            </label>
          ),
        )}
        {busy && (
          <div
            role="status"
            className="text-note flex items-center justify-center gap-2.5 py-8 text-muted-foreground"
          >
            <Spinner decorative />
            Loading…
          </div>
        )}
        {!busy && !entries.length && !error && (
          <p className="text-note py-10 text-center text-muted-foreground">
            No images, videos or folders here.
          </p>
        )}
        {cursor && !busy && (
          <Button
            variant="ghost"
            className="mt-2 w-full"
            onClick={() => void browse(folders, cursor)}
          >
            Load more
          </Button>
        )}
      </div>
      {error && (
        <div
          role="alert"
          className="text-note flex items-start justify-between gap-3 text-destructive"
        >
          <p>{error}</p>
          {!selected.length && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void browse(folders)}
            >
              Retry
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="text-note text-muted-foreground">
          <p className={over ? "text-destructive" : ""}>
            {selected.length} / {limit} selected · {size(bytes)}
          </p>
          <p className="mt-1 text-faint">Up to {size(batchBytes)} per lot.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={!selected.length || over ? "outline" : "brand"}
            disabled={busy || !selected.length || over}
            onClick={() => void save()}
          >
            {error ? "Retry selection" : "Use selection"}
          </Button>
        </div>
      </div>
    </div>
  );
}
