import type { ShotCard } from '@/types';
import type { StoryboardFrame, StoryboardFrameReferencePlan, StoryboardGeneration } from '@/types/storyboard-review';
import { shotReviewToken } from './storyboard-review';

export function frameReferenceScene(card: ShotCard, pose: 'start' | 'end'): string {
  return (pose === 'end' ? card.refs.endScene : undefined) || card.refs.scene || card.base.location;
}

export function assertFrameReferencePlan(card: ShotCard, source: string, plan: StoryboardFrameReferencePlan | undefined): void {
  if (!plan) return;
  for (const pose of ['start', 'end'] as const) {
    const set = plan[pose];
    if (!set) continue;
    if (set.shotToken !== shotReviewToken(card, source) || set.sceneName !== frameReferenceScene(card, pose)) throw new Error('构图/材质参考绑定的原文、机位或空间已变化，请重新核对参考');
    if (set.mode && set.mode !== 'composition') throw new Error('未知参考模式，请重新设置');
    if (set.mode === 'composition' && set.confirmed !== true) throw new Error('请先确认构图参考与当前镜头一致');
    if (set.instruction && (set.mode !== 'composition' || set.instruction.length > 1600)) throw new Error('补充说明仅用于构图模式，最多1600字');
    if (!set.layout || (!set.mode && !set.material)) throw new Error('旧版构图与材质参考须成对保存');
    for (const frame of [set.layout, set.material]) {
      if (!frame) continue;
      if (!/^ast_[\w-]+$/.test(frame.assetId) || frame.url !== `/api/v1/assets/${frame.assetId}/content` || !/^[a-f0-9]{64}$/i.test(frame.sha256)) throw new Error('参考须使用已上传的固定图片及摘要');
    }
    if (set.material && (set.layout.assetId === set.material.assetId || set.layout.sha256 === set.material.sha256)) throw new Error('构图图与材质采样不能使用同一张图片，请先拆开参考用途');
  }
}

/** 固定媒体回读，不依赖业务资产的批准状态，也不把草图伪装为已批准资产。 */
export function assertFrameReferenceMedia(plan: StoryboardFrameReferencePlan | undefined, media: { id: string; sha256: string; content_type: string }[]): void {
  for (const set of [plan?.start, plan?.end]) {
    if (!set) continue;
    for (const frame of [set.layout, set.material]) {
      if (!frame) continue;
      const stored = media.find(item => item.id === frame.assetId);
      if (!stored || stored.sha256 !== frame.sha256 || !stored.content_type.startsWith('image/')) throw new Error('构图/材质参考媒体不存在、摘要变化或不是图片，请重新读取');
    }
  }
}

/** 旧模式替换环境，新构图模式补充原参考；编号在最终数组生成。 */
export function separateFrameReferences(refs: StoryboardGeneration['references'], plan: StoryboardFrameReferencePlan | undefined, pose: 'start' | 'end'): StoryboardGeneration['references'] {
  const set = plan?.[pose];
  if (!set) return refs;
  const identities = refs.filter(ref => ref.kind === 'character' || ref.kind === 'prop');
  if (identities.some(ref => ref.revision === set.layout.sha256 || (set.material && ref.revision === set.material.sha256))) throw new Error('人物/道具身份图不能兼作构图或材质采样，请拆开参考用途');
  const reference = (frame: StoryboardFrame, kind: string) => ({ url: frame.url, kind, name: `${set.sceneName}·${frame.name}`, revision: frame.sha256 });
  return [reference(set.layout, 'layout'), ...(set.material ? [reference(set.material, 'material')] : []), ...(set.mode === 'composition' ? refs : identities)];
}
