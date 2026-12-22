import { shotActionClaims } from './shot-action-evidence';
import { buildShotPlanReviewPrompt } from './shot-plan-review';
import { shotReviewScopes, parseShotReviewPart, combineShotReviewParts, type ShotReviewPart } from './shot-review-parts';
import type { DirectorInterpretation } from '@/types';
import type { ShotPlan } from '@/types/shot-planning';

export interface ReviewBatch { shotIndex: number; claimIndexes: number[] }
export interface ReturnedReviewBatch { batch: ReviewBatch; part: ShotReviewPart }

export class ShotReviewBatchRejected extends Error {
  constructor(readonly returned: ReturnedReviewBatch) {
    const { batch, part } = returned;
    super(`S${batch.shotIndex}审阅批次未通过，后续批次未提交：${part.issues.map(i => i.description).join('；') || '必检项或动作声明未通过'}`);
    this.name = 'ShotReviewBatchRejected';
  }
}

/** A negative partial review can stop spending, but can never approve a plan. */
export async function readShotReviewBatches(plan: ShotPlan, read: (batch: ReviewBatch) => Promise<ShotReviewPart>) {
  const returned: ReturnedReviewBatch[] = [];
  for (const batch of shotReviewBatches(plan)) {
    const part = await read(batch);
    returned.push({ batch, part });
    const shot = plan.shots[batch.shotIndex - 1];
    if (part.issues.length || part.checks.some(c => !c.passed) || part.actionRows.some(row => row[1] === 'unsupported')
      || part.shotChecks.some(c => !c.cameraFeasible || !c.stateConsistent || !c.cutJustified
        || c.expectedOpeningSceneId !== shot.openingSceneId || c.expectedEndSceneId !== shot.endSceneId)) {
      throw new ShotReviewBatchRejected({ batch, part });
    }
  }
  return returned;
}

/** Output duties only: no slicing facts, camera evidence or cross-shot context. */
export function shotReviewBatches(plan: ShotPlan): ReviewBatch[] {
  const claims = shotActionClaims(plan), result: ReviewBatch[] = [];
  for (const shotIndex of shotReviewScopes(plan)) {
    if (shotIndex === undefined) continue;
    const indexes = claims.flatMap((c, i) => c.shotIndex === shotIndex ? [i + 1] : []);
    if (!indexes.length) throw new Error('长方案镜头缺少可核对声明，不生成空通过批次');
    for (let start = 0; start < indexes.length; start += 24) result.push({ shotIndex, claimIndexes: indexes.slice(start, start + 24) });
  }
  return result;
}

function assertBatch(plan: ShotPlan, batch: ReviewBatch) {
  if (!shotReviewBatches(plan).some(b => JSON.stringify(b) === JSON.stringify(batch))) throw new Error('审阅批次manifest不是本方案正式批次');
}

export function buildShotReviewBatchPrompt(source: string, director: DirectorInterpretation | undefined, plan: ShotPlan, batch: ReviewBatch) {
  assertBatch(plan, batch);
  return buildShotPlanReviewPrompt(source, director, plan, batch.shotIndex, batch.claimIndexes);
}

export function parseShotReviewBatch(content: string, source: string, plan: ShotPlan, batch: ReviewBatch): ShotReviewPart {
  assertBatch(plan, batch);
  return parseShotReviewPart(content, source, plan, batch.shotIndex, batch.claimIndexes);
}

/** Keep every explanation and issue. False judgments are never outvoted.
 * Conflicting source-space conclusions stop assembly rather than choosing one. */
export function combineShotReviewBatches(returned: ReturnedReviewBatch[], source: string, plan: ShotPlan) {
  const expected = shotReviewBatches(plan);
  if (!expected.length || expected.length !== returned.length || returned.some((r, i) => JSON.stringify(r.batch) !== JSON.stringify(expected[i]))) throw new Error('审阅批次缺失、重复、乱序或来自其他方案');
  for (const { batch, part } of returned) parseShotReviewBatch(JSON.stringify({ ...part,
    shotChecks: part.shotChecks.map(c => ({ ...c, sourceQuote: c.sourceQuote || undefined })), issues: part.issues.map(c => ({ ...c, sourceQuote: c.sourceQuote || undefined })),
  }), source, plan, batch);
  const parts = plan.shots.map((_, i) => {
    const group = returned.filter(r => r.batch.shotIndex === i + 1).map(r => r.part), first = group[0].shotChecks[0];
    if (group.some(p => p.shotChecks[0].expectedOpeningSceneId !== first.expectedOpeningSceneId || p.shotChecks[0].expectedEndSceneId !== first.expectedEndSceneId)) throw new Error(`S${i + 1}批次空间结论互相冲突，不能择一合并`);
    const explain = (field: 'openingSpace' | 'endingSpace' | 'firstAction' | 'stateContinuity' | 'cameraVisibility' | 'cutNecessity') => group.map((p, j) => `批次${j + 1}：${p.shotChecks[0][field]}`).join('\n');
    return { version: 'review-rows-v1' as const, actionRows: group.flatMap(p => p.actionRows), issues: group.flatMap(p => p.issues),
      shotChecks: [{ ...first, openingSpace: explain('openingSpace'), endingSpace: explain('endingSpace'), firstAction: explain('firstAction'),
        stateContinuity: explain('stateContinuity'), cameraVisibility: explain('cameraVisibility'), cutNecessity: explain('cutNecessity'),
        cameraFeasible: group.every(p => p.shotChecks[0].cameraFeasible), stateConsistent: group.every(p => p.shotChecks[0].stateConsistent), cutJustified: group.every(p => p.shotChecks[0].cutJustified) }],
      checks: group[0].checks.map(c => {
        const all = group.map(p => p.checks.find(item => item.category === c.category)!);
        return { category: c.category, passed: all.every(item => item.passed), evidence: all.map((item, j) => `批次${j + 1}：${item.evidence}`).join('\n') };
      }),
    };
  });
  return combineShotReviewParts(parts, source, plan);
}
