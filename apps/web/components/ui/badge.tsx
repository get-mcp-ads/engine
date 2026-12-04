import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] leading-5 whitespace-nowrap [&>svg]:size-3 app:text-micro app:leading-5",
  {
    variants: {
      variant: {
        mono: "border-border bg-well font-mono tracking-[0.06em] text-muted-foreground uppercase app:border-transparent app:bg-raise-2 app:font-sans app:tracking-normal app:normal-case",
        soft: "border-border bg-well font-medium text-muted-foreground app:border-transparent app:bg-raise-2",
        solid: "border-transparent bg-primary font-medium text-primary-foreground",
        outline: "border-border-strong bg-transparent font-medium text-foreground app:border-border-rule",
      },
    },
    defaultVariants: { variant: "mono" },
  },
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";
  return (
    <Comp data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
