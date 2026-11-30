// EXPORTS: RefChip
// 引用 chip（规范 §08）：提示词或单元里引用资产时，写的是「@道具:旧怀表 v2」。
// 关键约束：没选版本就是警告态（琥珀），不是默认态——否则「引用了但不知道哪一版」会被当成正常通过。
// 三态：resolved 已绑定版本 / unbound 未选版本 / missing 引用目标已不存在。
import { AlertTriangle, Link2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type RefChipState = 'resolved' | 'unbound' | 'missing';

const STATE_CLASS: Record<RefChipState, string> = {
  resolved: 'border-border bg-muted/60 text-foreground',
  unbound: 'border-warning/50 bg-warning/10 text-warning',
  missing: 'border-destructive/40 bg-destructive/5 text-destructive',
};

const STATE_HINT: Record<RefChipState, string> = {
  resolved: '已绑定版本',
  unbound: '未选版本：提交前会被拦下',
  missing: '引用的资产已不存在',
};

interface RefChipProps {
  /** 资产类别：角色 / 道具 / 场景 / 单元 */
  kind: string;
  name: string;
  /** 绑定版本号；不传且 state=unbound 时显示为「未选版本」 */
  version?: number;
  state?: RefChipState;
  onRemove?: () => void;
}

export function RefChip({ kind, name, version, state = version ? 'resolved' : 'unbound', onRemove }: RefChipProps) {
  const effective: RefChipState = version ? state : state === 'missing' ? 'missing' : 'unbound';

  return (
    <span
      className={cn('inline-flex h-6 max-w-full items-center gap-1 rounded-md border px-1.5 text-2xs', STATE_CLASS[effective])}
      title={STATE_HINT[effective]}
    >
      {effective === 'resolved' ? <Link2 className="h-3 w-3 shrink-0" /> : <AlertTriangle className="h-3 w-3 shrink-0" />}
      <span className="truncate font-medium">
        @{kind}:{name}
      </span>
      <span className="shrink-0 font-mono opacity-70">{version ? `v${version}` : '未选版本'}</span>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label="移除引用"
          className="-mr-0.5 ml-0.5 grid h-4 w-4 shrink-0 place-items-center rounded hover:bg-foreground/10"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}

export default RefChip;
