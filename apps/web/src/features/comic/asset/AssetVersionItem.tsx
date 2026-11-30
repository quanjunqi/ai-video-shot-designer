// EXPORTS: AssetVersionItem
// 资产版本项（规范 §08）：一行一版，28px 高，左边的 vN 与哈希是「这一版」的身份。
// 现行版给橙色 vN + 中性底；被取代/失效只降信息层级，不做红黄高亮——它们不是错误，是历史。
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { ArtifactStatus } from '@/types';

const STATUS_META: Record<ArtifactStatus, { label: string; variant: 'success' | 'warning' | 'muted' | 'danger' | 'default' }> = {
  DRAFT: { label: '草稿', variant: 'muted' },
  AWAITING_USER: { label: '待确认', variant: 'warning' },
  USER_APPROVED: { label: '已批准', variant: 'success' },
  USER_REJECTED: { label: '已退回', variant: 'muted' },
  STALE: { label: '已失效', variant: 'danger' },
  SUPERSEDED: { label: '被取代', variant: 'muted' },
};

interface AssetVersionItemProps {
  version: number;
  /** 内容哈希，展示前 8 位 */
  hash?: string;
  status: ArtifactStatus;
  /** 手动时间戳；不传就不显示时间，避免在渲染期取当前时间 */
  createdAt?: number;
  prompt?: string;
  thumbUrl?: string;
  /** 是否为当前生效版本 */
  current?: boolean;
  onSelect?: () => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AssetVersionItem({ version, hash, status, createdAt, prompt, thumbUrl, current, onSelect }: AssetVersionItemProps) {
  const meta = STATUS_META[status];
  const interactive = Boolean(onSelect);
  const Tag = interactive ? 'button' : 'div';

  return (
    <Tag
      {...(interactive ? { type: 'button' as const, onClick: onSelect } : {})}
      className={cn(
        'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left transition-colors',
        current ? 'bg-accent/40' : 'hover:bg-muted/60',
        interactive && 'cursor-pointer',
      )}
    >
     {thumbUrl && <img src={thumbUrl} alt="" loading="lazy" decoding="async" className="h-6 w-6 shrink-0 rounded object-cover" />}
      <span className={cn('w-8 shrink-0 font-mono text-2xs', current ? 'text-primary' : 'text-muted-foreground')}>v{version}</span>
      <span className="w-16 shrink-0 truncate font-mono text-2xs text-muted-foreground">{hash ? hash.slice(0, 8) : '无哈希'}</span>
      {prompt && <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">{prompt}</span>}
      <Badge
        variant={current ? 'outline' : meta.variant}
        dot={current}
        className={current ? 'border-primary/40 text-primary' : undefined}
      >
        {current ? '当前' : meta.label}
      </Badge>
      {createdAt !== undefined && <span className="w-24 shrink-0 text-right font-mono text-2xs text-muted-foreground">{formatTime(createdAt)}</span>}
    </Tag>
  );
}

export default AssetVersionItem;
