// EXPORTS: default EmptyState
// 空态三件套（规范 §08）：一句事实 + 一句下一步 + 一个主动作。
// 不做大圆图标、不做插画——空态是引导，不是装饰；也不写「暂无数据」这类什么都没说的句子。
import type { LucideIcon } from 'lucide-react';
import { Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface EmptyStateProps {
  icon?: LucideIcon;
  /** 一句事实：为什么这里是空的 */
  title: string;
  /** 一句下一步：用户该做什么 */
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  /** 紧凑版：用于侧栏、面板内嵌，不占整屏 */
  compact?: boolean;
}

export default function EmptyState({ icon: Icon = Inbox, title, description, actionLabel, onAction, compact }: EmptyStateProps) {
  return (
    <div
      className={
        compact
          ? 'flex flex-col items-start gap-1.5 rounded-lg border border-dashed border-border bg-card/40 px-4 py-4 text-left'
          : 'flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card/40 px-6 py-8 text-center'
      }
    >
      <div className={compact ? 'flex items-center gap-1.5' : 'flex flex-col items-center gap-1.5'}>
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="text-xs font-medium">{title}</span>
      </div>
      {description && <p className="text-2xs text-muted-foreground">{description}</p>}
      {actionLabel && onAction && (
        <Button type="button" size="sm" variant={compact ? 'outline' : 'default'} onClick={onAction} className={compact ? undefined : 'mt-1'}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
