// EXPORTS: ResultCompare
// 结果对照（规范 §08）：左边是这一版用到的输入素材，右边是生成结果。
// 两栏等宽等高、object-contain 等比显示，不合裁、不拉伸——对照看的是构图与一致性，变形会把判断带跑。
// 缺图时明确写「本版未留存」，不用占位图冒充结果。
import { ImageOff } from 'lucide-react';
import { ZoomImage } from '@/components/ui/image-lightbox';
import { cn } from '@/lib/utils';

export interface CompareSide {
  label: string;
  url?: string;
  /** 版本号 / 哈希等身份信息，一行小字 */
  meta?: string;
}

interface ResultCompareProps {
  left: CompareSide;
  right: CompareSide;
  /** 画框比例，跟随资产类型：角色 1:1、场景 4:3、镜头 16:9 */
  ratio?: '1:1' | '4:3' | '16:9';
  caption?: string;
}

const RATIO_CLASS: Record<NonNullable<ResultCompareProps['ratio']>, string> = {
  '1:1': 'aspect-square',
  '4:3': 'aspect-[4/3]',
  '16:9': 'aspect-video',
};

function Frame({ side, ratioClass }: { side: CompareSide; ratioClass: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-baseline gap-1.5">
        <span className="text-2xs font-medium text-foreground">{side.label}</span>
        {side.meta && <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">{side.meta}</span>}
      </div>
      <div className={cn('mt-1 overflow-hidden rounded-lg border border-border bg-muted', ratioClass)}>
        {side.url ? (
          <ZoomImage
            src={side.url}
            alt={side.label}
            label={side.meta ? `${side.label} · ${side.meta}` : side.label}
            className="object-contain"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-1 text-muted-foreground">
            <ImageOff className="h-4 w-4" />
            <span className="text-2xs">本版未留存</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function ResultCompare({ left, right, ratio = '1:1', caption }: ResultCompareProps) {
  const ratioClass = RATIO_CLASS[ratio];
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="grid grid-cols-2 gap-3">
        <Frame side={left} ratioClass={ratioClass} />
        <Frame side={right} ratioClass={ratioClass} />
      </div>
      {caption && <p className="mt-2 text-2xs text-muted-foreground">{caption}</p>}
    </div>
  );
}

export default ResultCompare;
