"use client";

import { connectionHref } from "@/lib/platforms";

import { ArrowUpRightIcon, MoreHorizontalIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { disconnectAction } from "@/app/dashboard/actions";

export function SourceActions({
  platform,
  connectionId,
  name,
  connected,
  mayConnect,
  referenceHref,
  revocationHref,
}: {
  platform: string;
  connectionId?: string;
  name: string;
  connected: boolean;
  mayConnect: boolean;
  referenceHref?: string;
  revocationHref: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [state, disconnect, disconnecting] = useActionState(disconnectAction, null);

  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      toast.success(state.message);
      router.refresh();
    } else toast.error(state.error);
  }, [state, router]);

  const showing = confirming && state?.ok !== true;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground">
            <MoreHorizontalIcon />
            <span className="sr-only">More actions for {name}</span>
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="min-w-56">
          {connected && mayConnect ? (
            <DropdownMenuItem asChild>
              <a href={connectionHref(platform,connectionId?{connectionId}:{})} className="cursor-pointer">
                {platform === "shopify" ? "Reconnect this store" : connectionId ? "Reconnect this account" : "Add another account"}
              </a>
            </DropdownMenuItem>
          ) : null}

          {referenceHref ? <DropdownMenuItem asChild>
            <a
              href={referenceHref}
              target="_blank"
              rel="noreferrer"
              className="cursor-pointer justify-between"
            >
              {name} reference
              <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
            </a>
          </DropdownMenuItem> : null}

          {connected && mayConnect ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={(event) => {
                  event.preventDefault();
                  setConfirming(true);
                }}
              >
                {connectionId ? "Disconnect this account" : "Disconnect all accounts"}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={showing} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Disconnect {name}?</DialogTitle>
            <DialogDescription>
              {connectionId ? "Only this connection will be removed. Other connections for this source will be kept. " : "All connections for this source will be removed. "}
              {platform === "appsflyer" ? "Your stored AppsFlyer tokens and the selected applications are removed from this connection. The API token remains valid at AppsFlyer until an administrator revokes it in Security center. Revoking it also affects other integrations using the same token." : platform === "adjust" ? "Your stored Adjust token and the selected applications are removed from this connection. The API token remains valid in Adjust. Resetting it in Adjust also affects other integrations using the same token." : platform === "rtb_house" ? "Your stored RTB House credentials are deleted and your selected accounts are removed. Any API token remains valid at RTB House until you revoke it there." : <>Stored credentials and the selections attached to the removed connection are deleted. You can select the accounts again through another connection that has access. This does not revoke the
              authorisation at {name}: only their own page does that, and it is linked below.</>}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="sm:justify-between">
            <Button variant="link" asChild className="text-note">
              <a href={revocationHref} target="_blank" rel="noreferrer">
                {platform === "appsflyer" ? "Open AppsFlyer" : platform === "adjust" ? "Open Adjust" : platform === "rtb_house" ? "Open RTB House" : "Revoke at the source"}
                <ArrowUpRightIcon className="size-3.5" />
              </a>
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => setConfirming(false)} disabled={disconnecting}>
                Cancel
              </Button>
              <form action={disconnect}>
                <input type="hidden" name="platform" value={platform} />
                {connectionId ? <input type="hidden" name="connectionId" value={connectionId} /> : null}
                <Button type="submit" variant="destructive" disabled={disconnecting}>
                  {disconnecting ? "Disconnecting" : "Disconnect"}
                </Button>
              </form>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
