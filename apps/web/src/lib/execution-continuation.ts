import type { Episode, Shot } from '@/types';
import { splitReviewKey } from './execution-split';

type Context = Pick<Episode, 'production' | 'executableUnits'>;

export function previousExecutionPart(episode: Context, shotId: string): Shot | undefined {
  const unit = episode.executableUnits?.find(u => u.id === shotId), slice = unit?.executionSlice;
  if (!slice || slice.partIndex === 0) return undefined;
  const index = episode.production?.findIndex(s => s.id === shotId) ?? -1;
  const previous = index > 0 ? episode.production?.[index - 1] : undefined;
  const prior = episode.executableUnits?.find(u => u.id === previous?.id)?.executionSlice;
  if (!previous || !prior || prior.plan.id !== slice.plan.id || prior.plan.basis !== slice.plan.basis
    || splitReviewKey(prior.plan) !== splitReviewKey(slice.plan) || prior.partIndex !== slice.partIndex - 1) throw new Error('连续生成段的前段映射缺失或顺序已变，不能借用其他片段尾帧');
  return previous;
}

export function nextIsExecutionContinuation(episode: Context, shotId: string) {
  const index = episode.production?.findIndex(s => s.id === shotId) ?? -1;
  const next = index >= 0 ? episode.production?.[index + 1] : undefined;
  return next ? previousExecutionPart(episode, next.id)?.id === shotId : false;
}
