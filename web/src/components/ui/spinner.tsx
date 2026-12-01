import { cn } from "cn"
import { Loader2Icon } from "lucide-react"

function Spinner({ className, width: _width, height: _height, strokeWidth: _strokeWidth, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader2Icon strokeWidth={2} data-slot="spinner" role="status" aria-label="Loading" className={cn("size-4 animate-spin", className)} width={16} height={16} {...props} />
  )
}

export { Spinner }
