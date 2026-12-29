import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold tracking-tight transition-colors whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "border-transparent bg-[var(--blue-soft)] text-[var(--blue-hi)]",
        secondary: "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted-foreground)]",
        outline: "border-[var(--border)] bg-transparent text-[var(--foreground)]",
        success: "border-transparent bg-[#30d158]/15 text-[#30d158]",
        warning: "border-transparent bg-[#ff9f0a]/15 text-[#ff9f0a]",
        destructive: "border-transparent bg-[#ff453a]/15 text-[#ff453a]",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
