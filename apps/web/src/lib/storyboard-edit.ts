import type { ShotCard } from '@/types';
import type { StoryboardEditIntent, StoryboardRegion, StoryboardRevision, StoryboardReview } from '@/types/storyboard-review';
import { latestStoryboard, shotReviewToken } from './storyboard-review';

export function assertStoryboardRegion(region: StoryboardRegion) {
  if (![region.x, region.y, region.width, region.height].every(Number.isFinite)
    || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0
    || region.x + region.width > 1.000001 || region.y + region.height > 1.000001) throw new Error('请在图片范围内标注有效修订区域');
}

export function storyboardEditPending(review: StoryboardReview | undefined) {
  return Boolean(review?.editIntent && !review.editIntent.candidateRevisionId
    && ['ready', 'submitting', 'running', 'unknown'].includes(review.editIntent.frame.status));
}

/** 上游可能已经受理/计费时，即使业务任务是failed也不可重新提交。 */
export function storyboardTaskFailureUnknown(message: string) {
  return /未知|unknown|恢复交付|可能已(?:生成|计费|提交)|请勿重发|DELIVERY_RECOVERY_UNAVAILABLE/i.test(message);
}

export function storyboardEditPrompt(pose: 'start' | 'end', region: StoryboardRegion, instruction: string, preserve: string) {
  assertStoryboardRegion(region);
  if (!instruction.trim() || !preserve.trim()) throw new Error('请填写修改要求与需要保留的内容');
  return [`单张分镜${pose === 'start' ? '开拍' : '结束'}图定向修订，不新增剧情动作。`,
    '图1是未标注的原图；图2是同一原图的区域定位副本，仅其中的半透明色块用于定位，不是画面内容、道具或蒙版API。',
    `标注范围（相对图像）：左${region.x}、上${region.y}、宽${region.width}、高${region.height}。`,
    `修改要求：${instruction.trim()}`, `保留要求：${preserve.trim()}`,
    '以图1为基底完成所要求的修改，尽量保留无关部分的构图、身份与光色。输出一张完整画面，不包含定位色块、边框、说明文字、字幕或水印。'].join('\n');
}

/** 新结果仅入候选；将旧版显式固定，避免last()把退步图当成当前图。 */
export function addStoryboardEditCandidate(card: ShotCard, source: string, intent: StoryboardEditIntent): StoryboardReview {
  const review = card.storyboardReview;
  const base = review?.revisions.find(item => item.id === intent.baseRevisionId);
  if (!review || !base || !intent.frame.frame || intent.frame.status !== 'succeeded'
    || intent.shotToken !== shotReviewToken(card, source)) throw new Error('修订依据已变化或图片未交付，不能绑定候选');
  if (review.revisions.some(item => item.id === intent.id)) return review;
  const candidate: StoryboardRevision = { ...base, id: intent.id, createdAt: intent.createdAt,
    reason: intent.instruction, edit: { intentId: intent.id, baseRevisionId: base.id, pose: intent.pose },
    start: intent.pose === 'start' ? intent.frame.frame : base.start,
    end: intent.pose === 'end' ? intent.frame.frame : undefined,
    generated: intent.context || base.generated ? { context: intent.context ?? base.generated?.context,
      missingReferences: intent.missingReferences ?? base.generated?.missingReferences ?? [], modelCode: intent.modelCode,
      taskIds: [...(intent.pose === 'end' ? base.generated?.taskIds ?? [] : []), ...(intent.frame.taskId ? [intent.frame.taskId] : [])] } : undefined };
  return { ...review, selectedRevisionId: latestStoryboard(card)?.id ?? base.id,
    revisions: [...review.revisions, candidate], editIntent: { ...intent, candidateRevisionId: intent.id } };
}

export function selectStoryboardCandidate(card: ShotCard, source: string, revisionId: string): StoryboardReview {
  const review = card.storyboardReview;
  const revision = review?.revisions.find(item => item.id === revisionId);
  if (!review || !revision || revision.shotToken !== shotReviewToken(card, source)) throw new Error('该版本依据已过期，请重新核对');
  if (storyboardEditPending(review) || (review.generation && [review.generation.start, review.generation.end].some(f => ['submitting', 'running', 'unknown'].includes(f.status)))) throw new Error('原图片任务进行中或提交未知，请先查询原任务');
  if (latestStoryboard(card)?.id === revisionId) return review;
  return { ...review, selectedRevisionId: revisionId, composition: undefined, outgoingCut: undefined };
}
