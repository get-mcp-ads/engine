import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap outline-none transition-[background-color,border-color,color,transform,opacity] duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 app:rounded-sm app:tracking-[-0.01em] site:rounded-sm site:text-[length:var(--p-a-t4)] site:tracking-[-0.01em] site:transition-[background-color,box-shadow,color] site:active:translate-y-0 site:focus-visible:ring-0 site:focus-visible:outline-2 site:focus-visible:outline-offset-2 site:focus-visible:outline-solid site:focus-visible:outline-ring",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/88 active:translate-y-px",
        outline:
          "border border-border-strong bg-transparent hover:border-foreground/35 hover:bg-accent active:translate-y-px app:border-border-rule app:text-foreground site:border-0 site:text-foreground site:shadow-[inset_0_0_0_1px_var(--border-rule)] site:hover:bg-accent",
        secondary: "bg-secondary text-secondary-foreground hover:bg-accent active:translate-y-px",
        ghost: "hover:bg-accent hover:text-accent-foreground site:text-muted-foreground site:hover:bg-accent site:hover:text-foreground",
        link: "h-auto p-0 text-foreground underline decoration-border-strong decoration-1 underline-offset-4 hover:decoration-foreground",
        destructive:
          "bg-destructive-surface text-white hover:bg-destructive-surface/90 active:translate-y-px",
        brand:
          "bg-brand text-brand-foreground hover:bg-brand-hover active:translate-y-px app:shadow-btn app:disabled:bg-transparent app:disabled:text-foreground app:disabled:shadow-[inset_0_0_0_1px_var(--border-rule)] site:shadow-btn site:disabled:opacity-100 site:disabled:bg-raise-2 site:disabled:text-faint site:disabled:shadow-[inset_0_0_0_1px_var(--border)]",
        brandInverse:
          "bg-white text-brand-deep hover:bg-white/90 active:translate-y-px focus-visible:ring-white focus-visible:ring-offset-brand site:text-[var(--p-a-ink)] site:shadow-[var(--p-a-sh-on-accent)] site:hover:bg-[var(--p-a-paper)]",
      },
      size: {
        default: "h-9 px-4 has-[>svg]:px-3.5 site:px-3.5",
        sm: "h-8 gap-1.5 px-3 text-[13px] has-[>svg]:px-2.5 site:h-9 site:gap-2 site:px-3.5",
        md: "h-11 rounded-md px-[18px] has-[>svg]:px-4",
        touch: "h-12 rounded-lg px-4",
        lg: "h-11 gap-2.5 px-6 text-[15px] app:rounded-md site:h-13 site:gap-[0.55em] site:rounded-lg site:px-7 site:text-[length:var(--p-a-t3)] site:font-semibold site:tracking-[-0.02em]",
        hero: "h-[49px] gap-5 px-[23px] text-sm font-[550]",
        icon: "size-9",
        "icon-sm": "size-8",
      },
    },
    compoundVariants: [{ variant: "brand", size: "lg", className: "site:shadow-[var(--p-a-sh-btn-lg)]" }],
    defaultVariants: { variant: "default", size: "default" },
  },
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
