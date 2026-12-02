// EXPORTS: default JobsTable
// 任务中心表格（UI 组件规范 v1 §08⑤「任务行」）：
//   列顺序 任务号 → 目标 → 状态 → 耗时 → 操作；行高 32，表格不加卡片外壳。
// 三条硬规矩（评审确认，改一处就要同步改规范）：
//   1) 状态用文字 + 颜色 + 圆点三重表达，不靠颜色单独表达（色盲可辨）。
//   2) 「结果确认中」这类不能自动重试的状态**永远不出现「重试」按钮**——重试就是重复计费。
//      当前 BFF 契约只有 queued/running/succeeded/failed/cancelled 五态，故只按真实状态出按钮；
//      真出现 unknown 一类语义时，这里必须走 `noRetry` 分支，不得复用 failed 的按钮。
//      例外口径：失败的 `IMAGE_DELIVERY_FAILED` 是"上游已出图、结果没取回"，同一条 retry 接口
//      只续查不重新提交，故按钮写「重新读取结果」，并在 title 里写明不重复扣费。
//   3) 耗时只取 created_at →（终态 ? updated_at : now），未结束显示 "—"，不给 0 或假进度条。
import { Eye, RotateCw, X } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { kindMeta } from '@/features/tasks/task-meta';
import { isRecoverableDeliveryError } from '@/lib/error-messages';
import { cn } from '@/lib/utils';
import type { ServerTask } from '@/lib/api/client';

/** 终态：只有这三种不再变化，其余按 now 计算已耗时。 */
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);

/** 状态 → 徽标语义（与规范 §01 语义层一一对应）。 */
const STATUS_BADGE: Record<string, { variant: 'muted' | 'default' | 'success' | 'danger'; label: string }> = {
  queued: { variant: 'muted', label: '排队中' },
  running: { variant: 'default', label: '执行中' },
  succeeded: { variant: 'success', label: '已完成' },
  failed: { variant: 'danger', label: '失败' },
  cancelled: { variant: 'muted', label: '已取消' },
};

function statusBadge(status: string) {
  // 服务端可能新增未枚举状态：走兜底而不是裸下标（沿用 task-meta 的 TASK-FIX-004 口径）
  return STATUS_BADGE[status] ?? { variant: 'muted' as const, label: '未知' };
}

/** 毫秒 → mm:ss / hh:mm:ss；不足 1 秒给 "<1s"。 */
function formatElapsed(ms: number): string {
  if (ms < 0) return '—';
  if (ms < 1000) return '<1s';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function elapsedOf(task: ServerTask, now: number): string {
  const start = new Date(task.created_at).getTime();
  if (Number.isNaN(start)) return '—';
  const end = TERMINAL.has(task.status) ? new Date(task.updated_at).getTime() : now;
  if (Number.isNaN(end)) return '—';
  return formatElapsed(end - start);
}

/** 任务号只显示后 8 位：完整 UUID 在表格里没意义，点开详情看全量。 */
function shortId(id: string): string {
  const tail = id.replace(/^job_/, '');
  return tail.length > 8 ? `…${tail.slice(-8)}` : tail;
}

export interface JobsTableProps {
  tasks: ServerTask[];
  /** 正在执行控制命令的任务 id（按钮置灰，防连点） */
  busyId?: string;
  onOpenDetail: (id: string) => void;
  onAction: (id: string, action: 'cancel' | 'retry') => void;
  /** 当前时刻：由页面在数据刷新时提供（组件内不取 Date.now()，保持渲染纯函数） */
  now: number;
}

export default function JobsTable({ tasks, busyId, onOpenDetail, onAction, now }: JobsTableProps) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      {/* 表头：11px / muted，与数据行同样的列宽，滚动时不错位 */}
      <div className="grid min-w-[560px] grid-cols-[76px_minmax(0,1fr)_92px_72px_84px] items-center gap-3 border-b border-border bg-muted px-3 py-1.5 text-2xs text-muted-foreground">
        <span>任务</span>
        <span>目标</span>
        <span>状态</span>
        <span className="text-right">耗时</span>
        <span className="text-right">操作</span>
      </div>

      {tasks.map((task) => {
        const badge = statusBadge(task.status);
        const km = kindMeta(task.kind);
        const canCancel = task.status === 'queued' || task.status === 'running';
        const canRetry = task.status === 'failed' || task.status === 'cancelled';
        // 交付失败是"图已生成、只是没取回"：同一个接口续查、不重新提交，
        // 所以按钮不能写「重试」（用户会以为是再画一张、再花一次钱）。
        const rescue = canRetry && isRecoverableDeliveryError(task.error);
        return (
          <div
            key={task.id}
            onClick={() => onOpenDetail(task.id)}
            className={cn(
              'grid min-w-[560px] cursor-pointer grid-cols-[76px_minmax(0,1fr)_92px_72px_84px] items-center gap-3 border-b border-border px-3 py-1.5 text-xs transition-colors last:border-b-0 hover:bg-accent/40',
            )}
          >
            <span className="truncate font-mono text-2xs text-muted-foreground" title={task.id}>
              {shortId(task.id)}
            </span>

            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="truncate">{task.label}</span>
                <span className="shrink-0 text-2xs text-muted-foreground">{km.label}</span>
                {task.attempt > 1 && (
                  <span className="shrink-0 font-mono text-2xs text-muted-foreground">尝试 {task.attempt}</span>
                )}
              </span>
              {task.error && <span className="mt-px block truncate text-2xs text-destructive">{task.error}</span>}
            </span>

            <span>
              <Badge variant={badge.variant} dot={task.status === 'running' || task.status === 'queued'}>
                {badge.label}
              </Badge>
            </span>

            <span className="text-right font-mono text-2xs tabular-nums text-muted-foreground">
              {elapsedOf(task, now)}
            </span>

            <span className="flex justify-end gap-1">
              {/* 每行只放一个主动作，其余能力进详情抽屉 */}
              {canRetry ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={busyId === task.id}
                  title={rescue ? '上游已经出图，这里只是重新读取结果，不会重新生成、不重复扣费' : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    onAction(task.id, 'retry');
                  }}
                >
                  <RotateCw />
                  {rescue ? '重新读取结果' : '重试'}
                </Button>
              ) : canCancel ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busyId === task.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    onAction(task.id, 'cancel');
                  }}
                >
                  <X />
                  取消
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenDetail(task.id);
                  }}
                >
                  <Eye />
                  查看
                </Button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

