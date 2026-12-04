"use client";
import Link from "next/link";
import type { ComponentProps } from "react";
import { LockKeyholeIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export type LockedPlan = "Pro" | "Team" | "Enterprise";

export function PlanLock({ plan, className }: { plan: LockedPlan; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "type-label inline-flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5",
        "bg-lock-surface text-lock",
        className,
      )}
    >
      <LockKeyholeIcon className="size-2.5" />
      {plan}
    </span>
  );
}

export function FeatureLock({
  feature,
  plan = "Enterprise",
  owner = false,
}: {
  feature: string;
  plan?: LockedPlan;
  owner?: boolean;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={`${feature}, available on ${plan}`}
          className="gap-2"
        >
          {feature}
          <PlanLock plan={plan} className="-mr-1" />
        </Button>
      </DialogTrigger>
      <FeatureLockContent feature={feature} plan={plan} owner={owner} />
    </Dialog>
  );
}

export function FeatureLockContent({
  feature,
  plan = "Enterprise",
  owner = false,
  ...props
}: ComponentProps<typeof DialogContent> & {
  feature: string;
  plan?: LockedPlan;
  owner?: boolean;
}) {
  return (
    <DialogContent {...props}>
      <DialogHeader>
        <DialogTitle>Available on {plan}</DialogTitle>
        <DialogDescription>
          {feature} is included in {plan}.
          {owner
            ? " Upgrade to unlock it for your organization."
            : " Ask your organization owner to upgrade."}
        </DialogDescription>
      </DialogHeader>
      {owner ? (
        <DialogFooter>
          <Button variant="brand" asChild>
            <Link href={plan === "Enterprise" ? "/dashboard/enterprise?source=feature-gate" : "/dashboard/plan"}>{plan === "Enterprise" ? "Contact us about Enterprise" : "Compare plans"}</Link>
          </Button>
        </DialogFooter>
      ) : null}
    </DialogContent>
  );
}
