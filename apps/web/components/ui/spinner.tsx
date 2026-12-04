import { GatewayMark } from "@/components/brand/wordmark"
import { cn } from "@/lib/utils"

function Spinner({
  className,
  decorative = false,
  ...props
}: React.ComponentProps<"svg"> & { decorative?: boolean }) {
  return (
    <GatewayMark
      breathe="busy"
      {...(decorative ? { "aria-hidden": true } : { role: "status", "aria-label": "Loading" })}
      className={cn("size-4 text-current", className)}
      {...props}
    />
  )
}

export { Spinner }
