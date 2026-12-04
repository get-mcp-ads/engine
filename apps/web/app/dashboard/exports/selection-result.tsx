"use client";
import { useEffect, useState } from "react";
import { CheckIcon, CopyIcon, MessageSquareIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
export type SelectionResult = {
  selectionId: string;
  count: number;
  expiresAt?: string;
};

export function closeSelectionTab() {
  try {
    if (window.opener && !window.opener.closed) window.opener.focus();
  } catch {
  }
  try {
    window.close();
  } catch {
  }
}

export function SelectionSaved({
  result,
  onClose,
  returnToConversation = false,
}: {
  result: SelectionResult;
  onClose: () => void;
  returnToConversation?: boolean;
}) {
  const [copied, setCopied] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!returnToConversation) return;
    const timer = window.setTimeout(closeSelectionTab, 300);
    return () => window.clearTimeout(timer);
  }, [returnToConversation, result.selectionId]);
  const prompt = `Use my Get MCP Ads media selection ${result.selectionId}. Import these files, prepare my ads and show the exact proposal for approval. Create in pause only.`;
  if (returnToConversation)
    return (
      <div className="space-y-6">
        <div className="space-y-3" role="status">
          <div className="text-note flex items-center gap-2 font-medium text-foreground">
            <CheckIcon className="size-4" aria-hidden="true" />
            {result.count} {result.count === 1 ? "file" : "files"} selected
          </div>
          <h1 className="type-app-title mb-2.5">Your selection is ready</h1>
          <p className="text-body text-muted-foreground">
            Return to the conversation where you opened Google Drive.
            Your selected files will appear in the gallery, ready to review.
          </p>
        </div>
        <div className="flex items-start gap-3 rounded-lg bg-well p-4">
          <MessageSquareIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="space-y-1 text-note">
            <p className="font-medium">Continue in your assistant</p>
            <p className="text-muted-foreground">
              Switch back to its tab or app. If your files haven’t appeared,
              click “Refresh selection” in the gallery.
            </p>
          </div>
        </div>
        <div className="space-y-3">
          <Button variant="brand" size="lg" className="w-full sm:w-auto" onClick={closeSelectionTab}>
            Close this tab
          </Button>
          <p className="text-micro text-faint">
            If this tab stays open, close it manually. Your selection is saved.
            Nothing to copy.
          </p>
        </div>
      </div>
    );
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-lg border border-border bg-well p-4">
        <CheckIcon className="size-5 shrink-0" />
        <div>
          <p className="text-body font-medium">
            {result.count} {result.count === 1 ? "file" : "files"} selected
          </p>
          <p className="mt-1 text-note text-muted-foreground">
            Continue in Claude or ChatGPT to prepare your ads.
          </p>
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="media-request">
          Copy this request into your conversation
        </Label>
        <Textarea
          id="media-request"
          readOnly
          value={prompt}
          className="text-body min-h-28 resize-none"
        />
      </div>
      <p className="text-micro text-faint">
        Selection available for 48 hours. Your original files stay unchanged.
        Ads still require your approval.
      </p>
      {error && (
        <p role="alert" className="text-note text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Done
        </Button>
        <Button
          variant="brand"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(prompt);
              setCopied(true);
            } catch {
              setError("Select the request above and copy it manually.");
            }
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? "Copied" : "Copy request"}
        </Button>
      </div>
    </div>
  );
}
