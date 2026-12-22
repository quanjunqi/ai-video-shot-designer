import { z } from 'zod';
import { shotActionClaims } from './shot-action-evidence';
import { planningSources } from './shot-planning';
import type { ShotPlan } from '@/types/shot-planning';

export const reviewRowSchema = z.tuple([z.number().int().positive(), z.enum(['supported', 'inherited', 'staging', 'unsupported']), z.array(z.number().int().positive()), z.string().trim().min(1).max(1800)]);
const wire = z.object({ version: z.literal('review-rows-v1'), actionRows: z.array(reviewRowSchema), shotChecks: z.array(z.unknown()), checks: z.array(z.unknown()), issues: z.array(z.unknown()) }).strict();

/** Only an explicitly declared wire format is expanded. Indexes select exact
 * immutable input entries; absent/unknown references are never filled in. */
export function expandReviewRows(payload: unknown, source: string, plan: ShotPlan): unknown {
  if (!payload || typeof payload !== 'object' || !('version' in payload)) return payload;
  const parsed = wire.safeParse(payload);
  if (!parsed.success) throw new Error('分镜审阅review-rows-v1字段或行格式无效，禁止混用actionChecks或未知协议');
  const claims = shotActionClaims(plan), sources = planningSources(source);
  const { actionRows, version: _version, ...rest } = parsed.data;
  if (actionRows.length !== claims.length || new Set(actionRows.map(row => row[0])).size !== claims.length) throw new Error('分镜审阅行缺失或声明序号重复');
  const actionChecks = actionRows.map(([claimIndex, verdict, sourceIndexes, reason]) => {
    const claim = claims[claimIndex - 1];
    if (!claim || sourceIndexes.some(index => !sources[index - 1])) throw new Error('分镜审阅声明或原文序号越界，不补引用');
    return { claimId: claim.id, verdict, sourceIds: sourceIndexes.map(index => sources[index - 1].id), reason };
  });
  return { ...rest, actionChecks };
}
