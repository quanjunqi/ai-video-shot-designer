import { z } from 'zod';
import { assertActionCheckReferences, shotActionClaims } from './shot-action-evidence';
import { planningSources } from './shot-planning';
import { reviewRowSchema } from './review-rows';
import { buildShotPlanReviewPrompt, parseShotPlanReview, shotPlanReviewSchema } from './shot-plan-review';
import type { DirectorInterpretation } from '@/types';
import type { ShotPlan } from '@/types/shot-planning';

const wire = shotPlanReviewSchema.omit({ actionChecks: true }).extend({ version: z.literal('review-rows-v1'), actionRows: z.array(reviewRowSchema) }).strict();
export type ShotReviewPart = z.infer<typeof wire>;

/** Full candidate context is retained; only the required output duties change.
 * Small plans keep their existing whole-plan review. */
export function shotReviewScopes(plan: ShotPlan): (number | undefined)[] {
  return shotActionClaims(plan).length > 48 ? plan.shots.map((_, i) => i + 1) : [undefined];
}

export function buildShotReviewPartPrompt(source: string, director: DirectorInterpretation | undefined, plan: ShotPlan, shotIndex: number) {
  if (!Number.isInteger(shotIndex) || !plan.shots[shotIndex - 1]) throw new Error('逐镜审阅镜号越界');
  return buildShotPlanReviewPrompt(source, director, plan, shotIndex);
}

export function parseShotReviewPart(content: string, source: string, plan: ShotPlan, shotIndex: number, claimIndexes?: readonly number[]): ShotReviewPart {
  const data = wire.parse(JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')));
  const claims = shotActionClaims(plan), expected = claims.flatMap((c, i) => c.shotIndex === shotIndex && (claimIndexes === undefined || claimIndexes.includes(i + 1)) ? [i + 1] : []);
  if (claimIndexes && (expected.length !== claimIndexes.length || new Set(claimIndexes).size !== claimIndexes.length)) throw new Error('审阅批次manifest越镜或重复');
  const indexes = data.actionRows.map(row => row[0]);
  if (!expected.length || indexes.length !== expected.length || new Set(indexes).size !== expected.length || expected.some(i => !indexes.includes(i))) throw new Error('逐镜审阅声明缺失、重复或越界，不补行');
  if (data.shotChecks.length !== 1 || data.shotChecks[0].shotIndex !== shotIndex || data.issues.some(issue => issue.shotIndex !== shotIndex)) throw new Error('逐镜审阅混入其他镜号或缺少本镜检查');
  if (new Set(data.checks.map(c => c.category)).size !== 6) throw new Error('逐镜审阅六类检查缺失或重复');
  const sources = planningSources(source), shot = plan.shots[shotIndex - 1];
  if (data.actionRows.some(row => row[2].some(i => !sources[i - 1]))) throw new Error('逐镜审阅原文序号越界');
  assertActionCheckReferences(plan, sources, data.actionRows.map(([index, verdict, refs, reason]) => ({
    claimId: claims[index - 1].id, verdict, sourceIds: refs.map(i => sources[i - 1].id), reason,
  })));
  for (const item of [...data.shotChecks, ...data.issues]) {
    if (!item.sourceId || ![...shot.sourceIds, ...(shot.observationRefs ?? [])].includes(item.sourceId)) throw new Error('逐镜审阅证据ID缺失或不属于本镜');
    const fact = sources.find(s => s.id === item.sourceId);
    const normalized = (value: string) => value.replace(/^\s*△/gm, '').replace(/\s/g, '');
    if (!fact || item.sourceQuote && normalized(item.sourceQuote) !== normalized(fact.text)) throw new Error('逐镜审阅证据ID与引文不一致');
  }
  for (const check of data.checks) {
    if (!check.passed && !data.issues.some(issue => issue.category === check.category)) throw new Error('逐镜审阅失败类别缺少本镜问题');
  }
  return data;
}

/** Never infer missing passes. Every raw model row is kept, then the ordinary
 * whole-plan parser checks evidence, continuity and contradictory conclusions. */
export function combineShotReviewParts(parts: ShotReviewPart[], source: string, plan: ShotPlan) {
  if (parts.length !== plan.shots.length || parts.some((p, i) => p.shotChecks.length !== 1 || p.shotChecks[0].shotIndex !== i + 1)) throw new Error('逐镜审阅未完成全部镜头或顺序错误');
  const checks = parts[0].checks.map(check => {
    const all = parts.map(part => part.checks.find(c => c.category === check.category));
    if (all.some(c => !c)) throw new Error('逐镜审阅类别不完整');
    return { category: check.category, passed: all.every(c => c!.passed), evidence: all.map((c, i) => `S${i + 1}：${c!.evidence}`).join('\n') };
  });
  // The shared schema defaults an omitted quote to ''. Re-omit that default
  // before the whole-plan parser; it alone resolves the explicit sourceId.
  const quote = <T extends { sourceQuote: string }>(item: T) => ({ ...item, sourceQuote: item.sourceQuote || undefined });
  return parseShotPlanReview(JSON.stringify({ version: 'review-rows-v1', actionRows: parts.flatMap(p => p.actionRows), shotChecks: parts.flatMap(p => p.shotChecks).map(quote), checks, issues: parts.flatMap(p => p.issues).map(quote) }), source, plan);
}
