import type { ShotCard } from '@/types';
import type { StoryboardEndPlan } from '@/types/storyboard-review';

/** 显式选择，不能从留在室内/画外对白等文字静默推断是否入画。 */
export function assertStoryboardEndPlan(card: ShotCard, plan?: StoryboardEndPlan): void {
  if (plan === undefined) return;
  if (!plan || !Array.isArray(plan.visibleCharacters) || typeof plan.framing !== 'string' || !plan.framing.trim()
    || new Set(plan.visibleCharacters).size !== plan.visibleCharacters.length
    || plan.visibleCharacters.some(name => !card.world.characters.some(ch => ch.name === name))) {
    throw new Error('结束图计划需填写构图说明，并使用不重复的本镜人物名单');
  }
}

export function endPlanUsesSceneLayout(card: ShotCard, plan?: StoryboardEndPlan): boolean {
  return Boolean(plan && card.refs.endScene && card.refs.endScene !== card.refs.scene);
}
