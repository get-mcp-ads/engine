"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronRightIcon,
  FolderIcon,
  ImageIcon,
  LinkIcon,
  UsersIcon,
  VideoIcon,
} from "lucide-react";
import { MEDIA_FILE_LIMITS } from "@get-mcp-ads/db/launcher";
import { formatBytes } from "@/components/app/format";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { pickerRequest, PickerRequestError } from "./drive-selection";
import { SelectionSaved, type SelectionResult } from "./selection-result";

export type FrameioEntry = {
  id: string;
  name: string;
  folder: boolean;
  mimeType: string;
  byteLength: number;
  version: string;
  accountId: string;
  browse?: string;
};
type Place = { location: string; name: string };
type Failure = { message: string; where: "link" | "list" | "save" };

const ROOT: Place = { location: "", name: "Projects" };
const LINKED = "Your link";

export function isFrameioLink(text: string) {
  try {
    const url = new URL(text.trim());
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && (host === "f.io" || host === "frame.io" || host.endsWith(".frame.io"));
  } catch {
    return false;
  }
}
function linkedFileId(text: string) {
  try {
    const parts = new URL(text.trim()).pathname.split("/").filter(Boolean);
    const at = parts.indexOf("project");
    return at >= 0 && parts[at + 2] === "view" && parts[at + 3] ? parts[at + 3].toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}
const fileOf = (entry: FrameioEntry) => entry.id.split(":")[1];
const isAccount = (entry: FrameioEntry) => entry.browse?.startsWith("frameio:account:") ?? false;
const kindOf = (entry: FrameioEntry) => (entry.mimeType.startsWith("video/") ? "video" : "image");
const tooLarge = (entry: FrameioEntry) => entry.byteLength > MEDIA_FILE_LIMITS[kindOf(entry)];
const bytesOf = (files: FrameioEntry[]) => files.reduce((n, f) => n + f.byteLength, 0);
const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

export function FrameioSelection(props: SelectionProps) {
  return <FrameioBrowser key={`${props.workspaceId}:${props.connectionId}`} {...props} />;
}
type SelectionProps = {
  connectionId: string;
  workspaceId: string;
  limit: number;
  batchBytes: number;
  onClose: () => void;
};
function FrameioBrowser({ connectionId, workspaceId, limit, batchBytes, onClose }: SelectionProps) {
  const [link, setLink] = useState("");
  const [trail, setTrail] = useState<Place[]>([ROOT]);
  const [entries, setEntries] = useState<FrameioEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<FrameioEntry[]>([]);
  const [busy, setBusy] = useState<"list" | "more" | "select" | null>("list");
  const [loading, setLoading] = useState("Loading your projects…");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState("");
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const [result, setResult] = useState<SelectionResult | null>(null);
  const generation = useRef(0);
  const last = useRef<{ path: Place[]; pasted?: string }>({ path: [ROOT] });
  const request = useRef<{ requestId: string; files: { id: string; version: string }[] } | null>(null);
  const waiting = retryAt !== null;

  useEffect(() => {
    const answers = generation;
    void Promise.resolve().then(() => list([ROOT]));
    return () => {
      answers.current++;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (retryAt === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      const remaining = retryAt - Date.now();
      if (remaining > 0) timer = setTimeout(wake, Math.min(remaining, 2_147_483_647));
      else setRetryAt(null);
    };
    wake();
    return () => clearTimeout(timer);
  }, [retryAt]);

  function fail(e: unknown, where: Failure["where"]) {
    if (e instanceof PickerRequestError) {
      setRetryAt(Math.min(Date.now() + 365 * 86400_000, Math.max(Date.parse(e.retryAt), Date.now() + e.retryAfterSeconds * 1000)));
      setFailure(null);
    } else setFailure({ message: e instanceof Error ? e.message : "Please retry.", where });
  }

  async function list(path: Place[], options: { more?: string; pasted?: string } = {}) {
    const current = ++generation.current;
    if (!options.more) last.current = { path, pasted: options.pasted };
    setBusy(options.more ? "more" : "list");
    setLoading(options.pasted ? "Opening your link…" : path.length === 1 ? "Loading your projects…" : "Loading…");
    setFailure(null);
    if (!options.more) setNotice("");
    try {
      const page = (await pickerRequest("frameio", {
        action: "list",
        connectionId,
        workspaceId,
        location: path.at(-1)!.location,
        ...(options.more ? { cursor: options.more } : {}),
      })) as { entries: FrameioEntry[]; cursor?: string | null };
      if (current !== generation.current) return;
      setEntries((old) => (options.more ? [...old, ...page.entries] : page.entries));
      setCursor(page.cursor ?? null);
      if (!options.more)
        setTrail(path.length === 1 ? [{ location: "", name: page.entries.some(isAccount) ? "Accounts" : ROOT.name }] : path);
      if (options.pasted) pick(page.entries, page.cursor ?? null, options.pasted);
    } catch (e) {
      if (current === generation.current) fail(e, options.pasted ? "link" : "list");
    } finally {
      if (current === generation.current) setBusy(null);
    }
  }

  function pick(page: FrameioEntry[], more: string | null, pasted: string) {
    const target = linkedFileId(pasted);
    const media = page.filter((e) => !e.folder);
    if (target) {
      const file = media.find((e) => fileOf(e) === target);
      if (!file) return setNotice("Find your file below and tick it.");
      if (tooLarge(file)) return setNotice(`${file.name} is over the ${formatBytes(MEDIA_FILE_LIMITS[kindOf(file)])} limit for ads.`);
      if (selected.some((s) => s.id === file.id)) return setNotice(`${file.name} is already selected.`);
      if (selected.length + 1 > limit || bytesOf(selected) + file.byteLength > batchBytes)
        return setNotice("Your selection is full. Untick a file to add this one.");
      request.current = null;
      setSelected([...selected, file]);
      return setNotice(`${file.name} is selected.`);
    }
    if (!media.length)
      return setNotice(page.length ? "No images or videos at this link. Open a folder below." : "This link is empty.");
    if (more) return setNotice("This link holds more files than one page. Tick the ones you want.");
    const fit = media.filter((e) => !tooLarge(e));
    const add = fit.filter((e) => !selected.some((s) => s.id === e.id));
    const left = media.length - fit.length;
    const leftOut = left ? ` ${left} over the size limit ${left === 1 ? "was" : "were"} left out.` : "";
    const these = add.length === 1 ? "this file" : `these ${add.length} files`;
    if (!fit.length) return setNotice("Every file at this link is over the size limit for ads.");
    if (!add.length) return setNotice(fit.length === 1 ? "This file is already selected." : `These ${fit.length} files are already selected.`);
    if (fit.length > limit || bytesOf(fit) > batchBytes)
      return setNotice(`This link holds ${files(fit.length)}, more than one lot takes. Tick the ones you want.`);
    if (selected.length + add.length > limit || bytesOf(selected) + bytesOf(add) > batchBytes)
      return setNotice(`Your selection is too full to add ${these}. Untick some first.`);
    request.current = null;
    setSelected([...selected, ...add]);
    setNotice(`${files(add.length)} from your link ${add.length === 1 ? "is" : "are"} selected.${leftOut}`);
  }

  function open(value = link) {
    const text = value.trim();
    if (!text || waiting || busy === "select") return;
    if (!isFrameioLink(text))
      return setFailure({ message: "Use a Frame.io share, project, folder or file link.", where: "link" });
    void list([trail[0], { location: text, name: LINKED }], { pasted: text });
  }

  function toggle(file: FrameioEntry) {
    request.current = null;
    setSelected((old) => (old.some((f) => f.id === file.id) ? old.filter((f) => f.id !== file.id) : [...old, file]));
  }
  const selectable = entries.filter((e) => !e.folder && !tooLarge(e));
  const allOn = selectable.length > 0 && selectable.every((e) => selected.some((s) => s.id === e.id));
  function toggleAll() {
    request.current = null;
    setSelected((old) =>
      allOn
        ? old.filter((s) => !selectable.some((e) => e.id === s.id))
        : [...old, ...selectable.filter((e) => !old.some((s) => s.id === e.id))],
    );
  }

  const bytes = bytesOf(selected),
    over = selected.length > limit || bytes > batchBytes;
  async function save() {
    if (!selected.length || over || waiting) return;
    const current = ++generation.current;
    setBusy("select");
    setFailure(null);
    request.current ??= {
      requestId: crypto.randomUUID(),
      files: selected.map(({ id, version }) => ({ id, version })),
    };
    try {
      const saved = await pickerRequest("frameio", { action: "select", connectionId, workspaceId, ...request.current });
      if (current === generation.current) setResult(saved);
    } catch (e) {
      if (current === generation.current) fail(e, "save");
    } finally {
      if (current === generation.current) setBusy(null);
    }
  }

  if (result) return <SelectionSaved result={result} onClose={onClose} />;
  const linkFailure = failure?.where === "link" ? failure : null;
  const crumbs = trail.length > 4 ? [trail[0], null, ...trail.slice(-2)] : trail;
  return (
    <div className="space-y-4">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          open();
        }}
      >
        <Label htmlFor="frameio-link">Paste a Frame.io link</Label>
        <InputGroup className="h-10">
          <InputGroupAddon>
            <LinkIcon />
          </InputGroupAddon>
          <InputGroupInput
            id="frameio-link"
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              if (linkFailure) setFailure(null);
            }}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text").trim();
              if (!isFrameioLink(text)) return;
              e.preventDefault();
              setLink(text);
              open(text);
            }}
            placeholder="https://f.io/…"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={linkFailure ? true : undefined}
            aria-describedby="frameio-link-note"
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              type="submit"
              size="sm"
              disabled={!link.trim() || waiting || busy === "select"}
            >
              Open
              <ArrowRightIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
        <div id="frameio-link-note">
          {linkFailure ? (
            <p role="alert" className="text-note text-destructive">
              {linkFailure.message}
            </p>
          ) : !notice ? (
            <p className="text-micro text-faint">
              Share, project, folder or file link. The images and videos in it are selected.
            </p>
          ) : null}
          <p role="status" className="text-note font-medium text-foreground empty:hidden">
            {linkFailure ? "" : notice}
          </p>
        </div>
      </form>

      <div className="flex min-w-0 items-center gap-2 border-b border-border pb-3">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back"
          disabled={busy !== null || waiting || trail.length === 1}
          onClick={() => void list(trail.slice(0, -1))}
        >
          <ArrowLeftIcon />
        </Button>
        <nav aria-label="Folder path" className="min-w-0 flex-1">
          <ol className="text-note flex min-w-0 items-center gap-1.5">
            {crumbs.map((place, i) => {
              const here = i === crumbs.length - 1;
              return (
                <Fragment key={place ? `${trail.indexOf(place)}:${place.location}` : "fold"}>
                  {i > 0 ? (
                    <li aria-hidden="true" className="shrink-0 text-border-rule select-none">
                      /
                    </li>
                  ) : null}
                  {place === null ? (
                    <li aria-hidden="true" className="shrink-0 text-faint">
                      …
                    </li>
                  ) : here ? (
                    <li aria-current="location" className="min-w-0 truncate font-medium text-foreground" title={place.name}>
                      {place.name}
                    </li>
                  ) : (
                    <li className="min-w-0 max-w-32 shrink">
                      <button
                        type="button"
                        className="block max-w-full truncate rounded-sm text-faint transition-colors duration-150 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none"
                        title={place.name}
                        disabled={busy !== null || waiting}
                        onClick={() => void list(trail.slice(0, trail.indexOf(place) + 1))}
                      >
                        {place.name}
                      </button>
                    </li>
                  )}
                </Fragment>
              );
            })}
          </ol>
        </nav>
        {selectable.length > 1 && busy !== "list" ? (
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 text-muted-foreground"
            disabled={busy !== null}
            onClick={toggleAll}
          >
            {allOn ? "Unselect all" : "Select all"}
          </Button>
        ) : null}
      </div>

      <div
        role="group"
        aria-label="Frame.io files"
        aria-busy={busy === "list" || busy === "more"}
        className="max-h-[42vh] min-h-40 overflow-y-auto"
      >
        {busy === "list" ? (
          <div role="status" className="text-note flex items-center justify-center gap-2.5 py-8 text-muted-foreground">
            <Spinner decorative />
            {loading}
          </div>
        ) : (
          <>
            {entries.map((entry) =>
              entry.folder ? (
                <Button
                  key={entry.id}
                  variant="ghost"
                  className="h-11 w-full justify-start rounded-sm px-2"
                  disabled={busy !== null || waiting || !entry.browse}
                  onClick={() => void list([...trail, { location: entry.browse!, name: entry.name }])}
                >
                  {isAccount(entry) ? (
                    <UsersIcon className="text-muted-foreground" />
                  ) : (
                    <FolderIcon className="text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-left">{entry.name}</span>
                  <ChevronRightIcon className="text-faint" />
                </Button>
              ) : (
                <FileRow
                  key={entry.id}
                  entry={entry}
                  checked={selected.some((f) => f.id === entry.id)}
                  disabled={busy !== null}
                  onToggle={() => toggle(entry)}
                />
              ),
            )}
            {!entries.length && !failure ? (
              <p className="text-note py-10 text-center text-muted-foreground">
                {trail.length === 1 ? "No projects in this Frame.io account." : "No images, videos or folders here."}
              </p>
            ) : null}
            {busy === "more" ? (
              <div role="status" className="text-note flex items-center justify-center gap-2.5 py-4 text-muted-foreground">
                <Spinner decorative />
                Loading…
              </div>
            ) : cursor ? (
              <Button
                variant="ghost"
                className="mt-2 w-full"
                disabled={busy !== null || waiting}
                onClick={() => void list(trail, { more: cursor })}
              >
                Load more
              </Button>
            ) : null}
          </>
        )}
      </div>

      {failure && failure.where !== "link" ? (
        <div role="alert" className="text-note flex items-start justify-between gap-3 text-destructive">
          <p>{failure.message}</p>
          {failure.where === "list" ? (
            <Button variant="outline" size="sm" onClick={() => void list(last.current.path, { pasted: last.current.pasted })}>
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
      {retryAt !== null ? (
        <p role="alert" className="text-note text-muted-foreground">
          Frame.io asked for a pause. Try again after{" "}
          <time dateTime={new Date(retryAt).toISOString()}>{new Date(retryAt).toLocaleTimeString()}</time>.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="text-note text-muted-foreground">
          <p className={over ? "text-destructive" : ""}>
            {selected.length} / {limit} selected · {formatBytes(bytes)}
          </p>
          <p className="mt-1 text-faint">Up to {formatBytes(batchBytes)} per lot.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy === "select"}>
            Cancel
          </Button>
          <Button
            variant="brand"
            disabled={busy !== null || waiting || !selected.length || over}
            onClick={() => void save()}
          >
            {busy === "select" ? "Saving…" : "Use selection"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function FileRow({
  entry,
  checked,
  disabled,
  onToggle,
}: {
  entry: FrameioEntry;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const big = tooLarge(entry);
  const max = formatBytes(MEDIA_FILE_LIMITS[kindOf(entry)]);
  return (
    <label
      className={cn(
        "text-body flex items-center gap-3 rounded-sm px-2 py-3 transition-colors duration-150",
        big ? "cursor-not-allowed text-muted-foreground" : "cursor-pointer hover:bg-accent has-focus-visible:bg-accent",
      )}
    >
      <Checkbox
        aria-label={big ? `${entry.name} is over ${max}` : `Select ${entry.name}`}
        checked={checked}
        disabled={disabled || big}
        onCheckedChange={onToggle}
      />
      {kindOf(entry) === "video" ? (
        <VideoIcon className="size-4 shrink-0 text-muted-foreground" />
      ) : (
        <ImageIcon className="size-4 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate" title={entry.name}>
        {entry.name}
      </span>
      <span className="num text-micro shrink-0 text-faint">
        {big ? `Over ${max}` : entry.byteLength ? formatBytes(entry.byteLength) : ""}
      </span>
    </label>
  );
}
