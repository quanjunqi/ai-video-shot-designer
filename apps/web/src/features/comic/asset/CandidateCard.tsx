// EXPORTS: CandidateCard
// 候选卡（规范 §08）：采纳的是「某一版资产」，不是「这张图」。
// 所以卡面必须同时出现 版本号 + 短哈希；哈希缺失时不许假装已绑定，走琥珀警告，并由调用方在提交前拦下。
// 状态三态：待确认（候选）/ 已采纳 / 已退回。系统只提供判断材料，采纳与退回永远由用户点。
import type { ReactNode } from 'react';
import { AlertTriangle, Check, Loader2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ZoomImage } from '@/components/ui/image-lightbox';
import { cn } from '@/lib/utils';

export type CandidateStatus = 'candidate' | 'approved' | 'rejected';

const STATUS_META: Record<CandidateStatus, { label: string; variant: 'warning' | 'success' | 'muted' }> = {
  candidate: { label: '待确认', variant: 'warning' },
  approved: { label: '已采纳', variant: 'success' },
  rejected: { label: '已退回', variant: 'muted' },
};

interface CandidateCardProps {
  /** 资产名，例如「旧怀表」 */
  title: string;
  status: CandidateStatus;
  /** 资产版本号；缺省表示该候选还没落版本 */
  version?: number;
  /** 版本内容哈希，展示前 8 位；缺省表示未绑定 */
  hash?: string;
  imageUrl?: string;
  /** 缩略图比例，按资产类型给：角色/道具 1:1、场景 4:3、单元/镜头 16:9 */
  ratio?: '1:1' | '4:3' | '16:9';
  /** 一行补充信息（来源事件、Prompt 摘要等） */
  meta?: string;
  /** 额外警告行，例如 STALE、上游变化 */
  warning?: string;
  busy?: boolean;
  onAccept?: () => void;
  onReject?: () => void;
  /** 生成 / 重新生成：候选出现前它是这张卡的主操作 */
  onRegenerate?: () => void;
  regenerateLabel?: string;
  /** 右侧附加动作（标记全局等），只放一个 */
  extraAction?: ReactNode;
}

const RATIO_CLASS: Record<NonNullable<CandidateCardProps['ratio']>, string> = {
  '1:1': 'aspect-square',
  '4:3': 'aspect-[4/3]',
  '16:9': 'aspect-video',
};

export function CandidateCard({
  title,
  status,
  version,
  hash,
  imageUrl,
  ratio = '1:1',
  meta,
  warning,
  busy,
  onAccept,
  onReject,
  onRegenerate,
  regenerateLabel = '生成',
  extraAction,
}: CandidateCardProps) {
  const meta2 = STATUS_META[status];
  const shortHash = hash ? hash.slice(0, 8) : null;

  return (
    <div className="flex gap-3 rounded-xl border border-border bg-card p-3">
      <div className={cn('relative w-24 shrink-0 self-start overflow-hidden rounded-lg border border-border bg-muted', RATIO_CLASS[ratio])}>
        {imageUrl ? (
          <ZoomImage
            src={imageUrl}
            alt={title}
            label={version !== undefined ? `${title} · v${version}` : title}
            downloadName={version !== undefined ? `${title}-v${version}.png` : `${title}.png`}
            loading="lazy"
            decoding="async"
            className="object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center px-1 text-center text-2xs text-muted-foreground">
            {busy ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : '未出图'}
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-medium">{title}</span>
          {version !== undefined ? (
            <Badge variant="outline" className="font-mono">v{version}</Badge>
          ) : (
            <Badge variant="muted">未落版本</Badge>
          )}
          <Badge variant={meta2.variant} dot>{meta2.label}</Badge>
        </div>

        {/* 版本指纹：没有哈希就不是可采纳的版本 */}
        <div className="mt-1 flex items-center gap-1.5 text-2xs">
          {shortHash ? (
            <span className="font-mono text-muted-foreground">{shortHash}</span>
          ) : (
            <span className="flex items-center gap-1 text-warning">
              <AlertTriangle className="h-3 w-3" />
              未绑定哈希：提交前会被拦下
            </span>
          )}
        </div>

        {meta && <div className="mt-1 line-clamp-2 text-2xs text-muted-foreground">{meta}</div>}
        {warning && (
          <div className="mt-1 flex items-center gap-1 text-2xs text-destructive">
            <AlertTriangle className="h-3 w-3" />
            {warning}
          </div>
        )}

        <div className="mt-auto flex items-center gap-2 pt-2">
          {onRegenerate && (
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onRegenerate}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {busy ? '生成中' : status === 'approved' ? '重新生成' : regenerateLabel}
            </Button>
          )}
          {status === 'candidate' ? (
            onAccept ? (
              <>
                <Button type="button" size="sm" disabled={busy} onClick={onAccept}>
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  采纳
                </Button>
                {onReject && (
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onReject}>
                    <X className="h-3.5 w-3.5" />
                    退回
                  </Button>
                )}
              </>
            ) : (
              <span className="text-2xs text-muted-foreground">尚未出图：先出图，再评审这一版</span>
            )
          ) : (
            <span className="text-2xs text-muted-foreground">
              {status === 'approved' ? '已绑定该版本，后续阶段按这一版引用' : '已退回，可调整后重新生成'}
            </span>
          )}
          {extraAction && <div className="ml-auto">{extraAction}</div>}
        </div>
      </div>
    </div>
  );
}

export default CandidateCard;
