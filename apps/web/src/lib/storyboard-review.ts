import type { ShotCard } from '@/types';
import type { StoryboardDecision, StoryboardRevision } from '@/types/storyboard-review';
import { shotEndsInScene } from './shot-space';

/** 使用规范化完整内容作为身份凭据，避免短哈希碰撞；排除审核自身及非事实状态。 */
export function shotReviewToken(card: ShotCard, source: string): string {
  const { storyboardReview: _review, status: _status, checklist: _checklist, ...content } = card;
  return JSON.stringify([source, content], (_, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
}

export function latestStoryboard(card: ShotCard): StoryboardRevision | undefined {
  const review = card.storyboardReview;
  return review?.selectedRevisionId ? review.revisions.find(item => item.id === review.selectedRevisionId) : review?.revisions.at(-1);
}

export function compositionToken(card: ShotCard, source: string): string {
  return JSON.stringify([shotReviewToken(card, source), latestStoryboard(card)?.id, ...(card.storyboardReview?.endPlan ? [card.storyboardReview.endPlan] : []), ...(card.storyboardReview?.frameReferences ? [card.storyboardReview.frameReferences] : [])]);
}

export function cutReviewToken(left: ShotCard, right: ShotCard | undefined, source: string): string | undefined {
  if (!right || !shotEndsInScene(left, right)) return undefined;
  return JSON.stringify([compositionToken(left, source), compositionToken(right, source)]);
}

export function decisionLabel(decision: StoryboardDecision | undefined, token: string | undefined): string {
  if (!decision) return '待核对';
  if (!token || decision.token !== token) return '需重新核对';
  return decision.status === 'rejected' ? '已退回' : '已通过';
}

/** 仅展示逐字命中；不把近似匹配或导演扩写计为原文覆盖。 */
export function shotSourceEvidence(card: ShotCard, source: string): { text: string; start: number; end: number }[] {
  const quotes = [card.event.main, ...card.acting.dialog.map(line => line.line)].filter(Boolean);
  return [...new Set(quotes)].flatMap(text => {
    const start = source.indexOf(text);
    return start >= 0 ? [{ text, start, end: start + text.length }] : [];
  });
}
