"use client";

import { RotateCwIcon } from "lucide-react";
import { StatusDot } from "@/components/app/status";
import { Button } from "@/components/ui/button";

export default function DashboardError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="max-w-md pb-10">
      <p className="type-label flex items-center gap-2 text-destructive">
        <StatusDot state="off" />
        Error
      </p>
      <h1 className="type-app-title mt-2 text-balance">This screen did not load.</h1>
      <p className="mt-2.5 text-body text-pretty text-muted-foreground">
        Your connections, your account selections and your encrypted tokens are untouched, and the
        gateway keeps answering for the accounts you ticked while this page is broken. Retrying is
        safe: nothing was half written.
      </p>
      {error.message ? (
        <p className="literal mt-5 rounded-lg border border-border bg-card px-4 py-3 text-note wrap-anywhere text-foreground">
          {error.message}
        </p>
      ) : null}
      {"digest" in error && typeof error.digest === "string" ? (
        <p className="literal mt-3 text-micro text-faint">
          Reference <span className="text-foreground">{error.digest}</span>
        </p>
      ) : null}
      <Button variant="brand" size="sm" className="mt-8" onClick={reset}>
        <RotateCwIcon />
        Try again
      </Button>
    </div>
  );
}
