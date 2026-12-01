// 单张镜头卡 → 交给视频模型的一段话。
// 格式由目标模型的官方文档决定（MiniMax H3 六段式 / Seedance 2.5 中文结构 / 通用自然语言），
// 右侧预览与视频任务共用同一个组装入口，避免「界面看到的是摘要、真正发出去的是另一段字」。
import type { ShotCard } from '@/types';
import { buildContractPrompt, resolvePromptContract } from '@/lib/prompt-contract';

export interface ShotPromptOptions {
  /** 目标模型名或模型码；决定用哪套官方格式 */
  model?: string;
  aspectRatio?: string;
  hasReferenceImages?: boolean;
}

/** 把镜头卡按目标模型的官方格式拼成提示词。 */
export function buildShotPrompt(card: ShotCard, options: ShotPromptOptions = {}): string {
  const contract = resolvePromptContract(options.model);
  return buildContractPrompt(contract, [card], {
    durationSeconds: Math.max(1, Math.round(card.base.estSeconds) || 1),
    aspectRatio: options.aspectRatio,
    hasReferenceImages: options.hasReferenceImages,
  });
}
