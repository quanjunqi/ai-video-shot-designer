import type { ShotCard } from '@/types';
import { assertShotBlocking } from './shot-blocking';
import { compositionToken, cutReviewToken, decisionLabel, latestStoryboard, shotReviewToken } from './storyboard-review';
import { shotEndsInScene } from './shot-space';
import { storyboardEditPending } from './storyboard-edit';

/** 只看剪辑顺序上的紧邻镜头，不能跳过中间的换场寻找同场镜。 */
export function adjacentShot(cards: ShotCard[], card: ShotCard) {
  const next = cards[cards.findIndex(item => item.id === card.id) + 1];
  return shotEndsInScene(card, next) ? next : undefined;
}

export function blockingIssue(card: ShotCard): string | undefined {
  try { assertShotBlocking([card]); return undefined; }
  catch (cause) { return cause instanceof Error ? cause.message : '请补全本镜调度'; }
}

/** 左栏不把未发布的任务叫作待出图或已审核；旧依据任务保留查询入口。 */
export function storyboardTaskLabel(card: ShotCard, source: string): string | undefined {
  const edit = card.storyboardReview?.editIntent;
  if (edit && storyboardEditPending(card.storyboardReview)) return edit.shotToken !== shotReviewToken(card, source) ? '旧修订待查询' : `局部修订·${generationStatus[edit.frame.status]}`;
  const g = card.storyboardReview?.generation;
  if (!g || g.published) return undefined;
  const states = [g.start.status, g.end.status];
  if (g.shotToken !== shotReviewToken(card, source)) return '旧任务待核对';
  if (states.includes('unknown')) return '提交未知';
  if (states.includes('failed')) return '生成失败';
  if (states.includes('submitting')) return '提交中';
  if (states.includes('running')) return '生成中';
  return states.every(state => state === 'succeeded') ? '待保存版本' : '待继续生成';
}

export function storyboardRailFrame(card: ShotCard, source: string) {
  const previous = latestStoryboard(card)?.start;
  if (previous) return previous;
  const g = card.storyboardReview?.generation;
  return g?.shotToken === shotReviewToken(card, source) && g.start.status === 'succeeded' ? g.start.frame : undefined;
}

export function workspaceReview(card: ShotCard, next: ShotCard | undefined, source: string, isCurrent: (card: ShotCard) => boolean) {
  const revision = latestStoryboard(card);
  const review = card.storyboardReview;
  const cut = cutReviewToken(card, next, source);
  const issue = blockingIssue(card);
  const frameReady = Boolean(revision?.start && revision.end && isCurrent(card));
  const cutReady = !cut || Boolean(frameReady && next && latestStoryboard(next)?.start && isCurrent(next));
  const facts = decisionLabel(review?.facts, shotReviewToken(card, source));
  const composition = decisionLabel(review?.composition, frameReady ? compositionToken(card, source) : undefined);
  const outgoingCut = cut ? decisionLabel(review?.outgoingCut, cutReady ? cut : undefined) : '无需核对';
  const taskLabel = storyboardTaskLabel(card, source);
  const approved = !taskLabel && !issue && source.trim().length > 0 && frameReady && cutReady && facts === '已通过' && composition === '已通过' && (!cut || outgoingCut === '已通过');
  const rejected = [review?.facts, review?.composition, cut ? review?.outgoingCut : undefined].some(item => item?.status === 'rejected');
  return { facts, composition, outgoingCut, approved, frameReady, cutReady, issue,
    label: taskLabel ?? (rejected ? '待修改' : approved ? '已通过' : issue ? '待设计' : !revision ? '待出图' : !isCurrent(card) ? '画面已过期' : '待核对') };
}

export const generationStatus: Record<string, string> = {
  idle: '未开始', pending: '待提交', submitting: '提交中', running: '生成中', unknown: '提交未知', succeeded: '已完成', failed: '失败', completed: '已完成', ready: '待提交',
};
