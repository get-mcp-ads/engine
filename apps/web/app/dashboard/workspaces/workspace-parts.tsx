"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FolderIcon, SearchIcon } from "lucide-react";
import { MarkTile } from "@/components/app/shell";
import { PlatformMark } from "@/components/brand/platform-mark";
import { Figures } from "@/components/figures";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { heldSource } from "@/lib/unlisted-sources";
import { workspaceAction } from "./actions";
import { accountName, type WorkspaceAccount } from "./model";

export function useWorkspaceMutation() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const router = useRouter();
  async function run(
    fields: Record<string, string>,
    message: string,
    onSuccess?: () => void,
  ) {
    if (pending) return;
    setPending(true);
    setError(undefined);
    try {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      const result = await workspaceAction(null, form);
      if (result?.error) {
        setError(result.error);
        return;
      }
      onSuccess?.();
      toast.success(message);
      router.refresh();
    } catch {
      setError("Could not save your changes. Try again.");
    } finally {
      setPending(false);
    }
  }
  return { pending, error, run };
}

export function SearchField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <InputGroup className="h-9 w-full sm:max-w-xs">
      <InputGroupAddon>
        <SearchIcon className="size-4" />
      </InputGroupAddon>
      <InputGroupInput
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </InputGroup>
  );
}

export function AccountIdentity({ account }: { account: WorkspaceAccount }) {
  const source = heldSource(account.platform);
  return (
    <div className="flex min-w-0 items-center gap-3.5">
      <MarkTile>
        {source ? (
          <PlatformMark id={source.id} className="size-4" />
        ) : (
          <FolderIcon className="size-4 text-muted-foreground" />
        )}
      </MarkTile>
      <div className="min-w-0">
        <p className="text-body break-words font-medium">
          {accountName(account)}
        </p>
        <p className="text-note mt-0.5 flex flex-wrap items-center gap-x-2.5 text-muted-foreground">
          <span>{source?.name ?? account.platform}</span>
          {account.currency ? <span>{account.currency}</span> : null}
          <span className="literal break-all text-faint">
            ID <Figures value={String(account.account_id)} />
          </span>
        </p>
      </div>
    </div>
  );
}
