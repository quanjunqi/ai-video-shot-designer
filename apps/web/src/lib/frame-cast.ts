import type { ShotCard } from '@/types';
import { visibleAtStart } from './character-presence';
import { planningJsonKey } from './planning-json-key';
import { shotReviewToken } from './storyboard-review';

export interface FrameCastActor {
  id: string;
  name: string;
  /** null means explicitly outside that frame, not an unidentified person. */
  opening: string | null;
  ending: string | null;
}
export interface FrameCastReview {
  basis: string;
  actors: FrameCastActor[];
  confirmedAt: number;
}
export interface FrameCastContext {
  basis: string;
  firstUrl: string;
  lastUrl: string;
  actors: FrameCastActor[];
}

/** Frame slots identify times. These entries identify the people visible at each time. */
export function frameCastContext(cards: ShotCard[], firstUrl: string, lastUrl: string, references: string, endingNames?: string[]): FrameCastContext {
  if (!cards.length || !firstUrl || !lastUrl) throw new Error('人物核对缺少当前镜头或首尾图');
  const people = cards.flatMap(c => c.world.characters);
  const unique = [...new Map(people.map(c => [c.id, c])).values()];
  if (unique.some(c => !c.id || !c.name) || unique.some(c => people.some(other => (other.id === c.id && other.name !== c.name) || (other.name === c.name && other.id !== c.id)))) throw new Error('本段人物身份存在歧义，请核对角色引用');
  const first = visibleAtStart(cards[0]).map(c => c.name);
  const last = endingNames ?? cards.at(-1)!.world.characters.map(c => c.name);
  if (last.some(name => !cards.at(-1)!.world.characters.some(c => c.name === name))) throw new Error('结束画面包含未知人物');
  return { firstUrl, lastUrl, basis: planningJsonKey([cards.map(c => shotReviewToken(c, '')), firstUrl, lastUrl, references, endingNames ?? null]),
    actors: unique.map(c => ({ id: c.id, name: c.name, opening: first.includes(c.name) ? '' : null, ending: last.includes(c.name) ? '' : null })) };
}

export function assertFrameCastReview(context: FrameCastContext, review?: FrameCastReview | null): asserts review is FrameCastReview {
  if (!review || review.basis !== context.basis || !Number.isFinite(review.confirmedAt) || review.confirmedAt <= 0) throw new Error('首尾画面人物对应尚未核对，或依据已变化，请重新选帧核对');
  if (review.actors.length !== context.actors.length || context.actors.some(expected => {
    const matches = review.actors.filter(a => a.id === expected.id && a.name === expected.name);
    return matches.length !== 1 || (['opening', 'ending'] as const).some(key => expected[key] === null ? matches[0][key] !== null : typeof matches[0][key] !== 'string' || !matches[0][key]!.trim() || matches[0][key]!.length > 240 || /<\/?(?:d|Subject|Picture|Audio|Video)\b|__H3_/i.test(matches[0][key]!));
  })) throw new Error('请逐一填写首尾图中人物的可见特征与位置，不得增漏人或把未入画人物提前放入画面');
  for (const key of ['opening', 'ending'] as const) {
    const captions = review.actors.flatMap(a => a[key] === null ? [] : [a[key]!.trim()]);
    if (new Set(captions).size !== captions.length) throw new Error('不同人物的画面描述相同，请用可见特征和位置消歧');
  }
}

export const frameCastReviewKey = (review?: FrameCastReview | null) => planningJsonKey(review ? [review.basis, review.actors] : null);
