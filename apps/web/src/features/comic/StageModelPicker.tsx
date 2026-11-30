// 阶段级模型选择器（择的是「网关上的哪一个模型」，A：Owner 2026-11-24 拍板）
// 生效顺序：阶段覆盖(episode.stageModels) → 项目默认(ProjectParams 的 default*Model) → 网关该能力首项。
// 选项只来自模型中心清单（model_code / 显示名），不含供应商、渠道、单价。
// 拉不到清单时如实说明原因，不退回内置假模型。
import { Check, Wand2 } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { useStageModel, type GatewayModelKind } from '@/features/comic/useGatewayModels';
import type { EpisodeStage } from '@/types';

export default function StageModelPicker({
  stage,
  type,
  label,
  episodeId,
  hint,
}: {
  stage: EpisodeStage;
  type: GatewayModelKind;
  label: string;
  episodeId: string;
  hint?: string;
}) {
  const { options, current, source, status, message, set } = useStageModel(stage, type, episodeId);

  const placeholder =
    status === 'loading' ? '加载网关模型…' : status === 'ready' ? '选择模型' : '网关模型不可用';
  // 闭合态只显示 display_name（code 在展开列表里看），并用定宽 + 省略号，避免长名把工具栏撑爆
  const triggerTitle = current ? `${current.display_name}（${current.model_code}）` : placeholder;

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Wand2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="whitespace-nowrap text-xs text-muted-foreground">{label}</span>
      <Select value={current?.model_code ?? ''} onValueChange={set} disabled={options.length === 0}>
        <SelectTrigger className="h-7 w-[172px] shrink-0 gap-1 text-xs" title={triggerTitle}>
          <span className={current ? 'min-w-0 truncate' : 'min-w-0 truncate text-muted-foreground'}>
            {current?.display_name ?? placeholder}
          </span>
        </SelectTrigger>
        <SelectContent>
          {options.map((m) => (
            <SelectItem key={m.model_code} value={m.model_code} className="text-xs">
              <span className="flex items-center gap-2">
                <span>{m.display_name}</span>
                <span className="text-2xs text-muted-foreground">{m.model_code}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {current && (
        <span
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-2xs leading-none ${
            source === '阶段覆盖' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
          }`}
        >
          <Check className="h-2.5 w-2.5 shrink-0" />
          {source}
        </span>
      )}
      {status !== 'ready' && message && (
        <span className="whitespace-nowrap text-2xs text-muted-foreground">{message}</span>
      )}
      {hint && <span className="whitespace-nowrap text-2xs text-muted-foreground">{hint}</span>}
    </div>
  );
}
