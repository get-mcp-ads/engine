"use client";
import { Button } from "@/components/ui/button";
import { closeSelectionTab } from "@/app/dashboard/exports/selection-result";

export function CloseTab() {
  return (
    <Button variant="brand" size="lg" className="w-full sm:w-auto" onClick={closeSelectionTab} data-chatgpt-action="close">
      Close this tab
    </Button>
  );
}
