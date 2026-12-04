import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm transition-[border-color,box-shadow] outline-none",
        "placeholder:text-muted-foreground selection:bg-foreground selection:text-background",
        "focus-visible:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/40",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "file:inline-flex file:border-0 file:bg-transparent file:text-sm file:font-medium",
        "app:bg-card app:placeholder:text-faint app:hover:border-ring-hi",
        "app:focus-visible:border-ring app:focus-visible:ring-1 app:focus-visible:ring-ring",
        "app:selection:bg-brand app:selection:text-brand-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
