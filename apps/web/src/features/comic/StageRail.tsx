// EXPORTS: default StageRail
// 阶段步骤条（UI 组件规范 v1 §08③）：整页宽度、只占一行（≤40px）。
// 四态必须全给：完成 ✓ / 当前（橙底）/ 未开始 / 阻塞（感叹号 + 红）。
// 已完成阶段可点回看，未开始不可点；阻塞态由页面在下方写明「缺什么」。
import { Link } from 'react-router-dom';

import { cn } from '@/lib/utils';
import type { EpisodeStage } from '@/types';

export interface StageRailItem {
  key: EpisodeStage;
  /** 两字以内的短名（步骤条不放长标签） */
  label: string;
  done: boolean;
  /** 被前置 Gate 挡住（不能进入） */
  blocked: boolean;
}

export interface StageRailProps {
  stages: StageRailItem[];
  current: EpisodeStage;
  linkFor: (key: EpisodeStage) => string;
}

export default function StageRail({ stages, current, linkFor }: StageRailProps) {
  return (
    <div className="flex min-h-10 items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-card px-1 py-1">
      {stages.map((stage, index) => {
        const isCurrent = stage.key === current;
        const reachable = stage.done || stage.blocked || isCurrent;
        const body = (
          <>
            <span
              className={cn(
                'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border font-mono text-2xs',
                stage.done && 'border-success bg-success text-success-foreground',
                !stage.done && isCurrent && 'border-primary bg-primary text-primary-foreground',
                !stage.done && !isCurrent && stage.blocked && 'border-destructive/50 bg-destructive/10 text-destructive',
                !stage.done && !isCurrent && !stage.blocked && 'border-border bg-muted text-muted-foreground',
              )}
            >
              {stage.done ? '✓' : stage.blocked ? '!' : index + 1}
            </span>
            <span className="whitespace-nowrap text-2xs">{stage.label}</span>
          </>
        );
        const shared = cn(
          'flex shrink-0 items-center gap-1.5 rounded px-2 py-1 transition-colors',
          isCurrent && 'bg-accent font-medium text-accent-foreground',
          !isCurrent && stage.blocked && 'text-destructive',
          !isCurrent && !stage.blocked && 'text-muted-foreground',
          reachable && 'hover:bg-accent/60',
        );

        return (
          <div key={stage.key} className="flex items-center">
            {index > 0 && <span className="px-0.5 text-2xs text-muted-foreground/60">›</span>}
            {reachable ? (
              <Link to={linkFor(stage.key)} className={shared}>
                {body}
              </Link>
            ) : (
              <span aria-disabled className={cn(shared, 'cursor-not-allowed opacity-70')}>
                {body}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

