import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  // Whitespace-nowrap: Badges should never wrap.
  // hover-elevate: adds subtle dark overlay on hover for interactive feedback
  // 尺寸按规范 §07：高 20px / 11px 字，语义见下方六个状态变体。
  "whitespace-nowrap inline-flex items-center gap-1.5 rounded-[4px] border px-2 h-5 text-2xs font-medium hover-elevate",
  {
    variants: {
      variant: {
        default:
          // Primary badge with subtle shadow for elevation
          "border-transparent bg-primary text-primary-foreground shadow-xs",
        secondary:
          // Subtle filled badge for secondary information
          "border-transparent bg-secondary text-secondary-foreground",
        destructive:
          // Error/danger state with matching shadow
          "border-transparent bg-destructive text-destructive-foreground shadow-xs",
        // Outline uses badge-outline variable to blend with parent background
        outline: "border [border-color:var(--badge-outline)] shadow-xs",
        // ---- 语义状态（规范 §01 语义层）：底色 10%、同色字、同色边，不用实心色块 ----
        /** 已完成 / 已采纳 */
        success: "border-success/30 bg-success/10 text-success",
        /** 待人工确认 / 核对差异 / 额度将尽 */
        warning: "border-warning/30 bg-warning/10 text-warning",
        /** 失败（可重试 / 不可重试） */
        danger: "border-destructive/30 bg-destructive/10 text-destructive",
        /** 结果确认中 —— 唯一语义，不可自动重试 */
        info: "border-info/30 bg-info/10 text-info",
        /** 未开始 / 排队 / 已归档 */
        muted: "border-border bg-muted text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {
  /** 状态点：5px 圆点，颜色继承文字色。规范 §07 要求「文字 + 颜色 + 形状」三重复合。 */
  dot?: boolean
}

function Badge({ className, variant, dot = false, children, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot ? <span aria-hidden className="size-[5px] shrink-0 rounded-full bg-current opacity-90" /> : null}
      {children}
    </div>
  )
}

export { Badge, badgeVariants }
