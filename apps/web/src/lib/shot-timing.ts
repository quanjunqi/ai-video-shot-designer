import { z } from 'zod';

export const shotTimingSchema = z.object({ totalSeconds: z.number().int().min(1).max(120), beats: z.array(z.object({
  sourceIds: z.array(z.string().min(1)), startSeconds: z.number().finite().min(0).max(120),
  endSeconds: z.number().finite().min(0).max(120), reason: z.string().trim().min(1).max(500),
}).strict()).min(1).max(300) }).strict();
export type ShotTimingPlan = z.infer<typeof shotTimingSchema>;

export const timingRangeSchema = z.object({ totalSeconds: z.number().int().min(1).max(120), beats: z.array(z.object({
  sourceRange: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
  startSeconds: z.number().finite().min(0).max(120), endSeconds: z.number().finite().min(0).max(120), reason: z.string().trim().min(1).max(500),
}).strict()).min(1).max(300) }).strict();

/** Explicit range contract, not repairing a missing/reordered ID list. */
export function compileTimingRanges(timing: z.infer<typeof timingRangeSchema>, sourceIds: string[]): ShotTimingPlan {
  timingRangeSchema.parse(timing);
  let next = 1;
  const beats = timing.beats.map(({ sourceRange: [start, end], ...beat }, index) => {
    if (!sourceIds.length) {
      if (start !== 0 || end !== 0) throw new Error(`timingPlan.beats.${index}.sourceRange纯观察组只能[0,0]`);
      return { ...beat, sourceIds: [] };
    }
    if (start !== next || end < start || end > sourceIds.length) throw new Error(`timingPlan.beats.${index}.sourceRange须从${next}起连续覆盖，实际[${start},${end}]，本组共${sourceIds.length}项；不自动补齐、重排或合并`);
    next = end + 1;
    return { ...beat, sourceIds: sourceIds.slice(start - 1, end) };
  });
  if (sourceIds.length && next !== sourceIds.length + 1) throw new Error(`timingPlan.sourceRange未覆盖完本组原文：下一项${next}，共${sourceIds.length}项`);
  return { totalSeconds: timing.totalSeconds, beats };
}

/** New detail output has one numeric schedule. Legacy reading keeps its prose;
 * this check never changes durations or interprets arbitrary Chinese estimates. */
export function assertTimingReasonFormat(timing: ShotTimingPlan) {
  timing.beats.forEach((beat, index) => {
    if (/(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百]+(?:点[零〇一二三四五六七八九]+)?)\s*秒/.test(beat.reason)) throw new Error(`timingPlan.beats.${index}.reason另写数字秒数；数值时间只填startSeconds/endSeconds，reason仅说明本节拍动作及并行依据，不自动改秒数`);
  });
}

/** Only exact, quoted, complete dialogue is checked. Matching words and
 * paraphrases are not a semantic action solver. Identical lines are ambiguous
 * unless this beat owns one of their source IDs; never infer the speaker. */
export function assertTimingDialogueScope(timing: ShotTimingPlan, sources: { id: string; kind: string; text: string }[]) {
  const normalize = (value: string) => value.replace(/[\p{P}\p{Z}\s]/gu, '');
  const dialogue = sources.filter(s => s.kind === 'dialogue').map(s => ({ ...s, normalized: normalize(s.text) }));
  timing.beats.forEach((beat, index) => {
    for (const match of beat.reason.matchAll(/“([^”]+)”|「([^」]+)」|"([^"\n]+)"/g)) {
      const quote = normalize(match[1] ?? match[2] ?? match[3]);
      if (quote.length < 4) continue;
      const matches = dialogue.filter(s => s.normalized === quote);
      if (matches.length && !matches.some(s => beat.sourceIds.includes(s.id))) throw new Error(`timingPlan.beats.${index}.reason复述本节拍之外的完整台词「${match[1] ?? match[2] ?? match[3]}」，对应原文${matches.map(s => s.id).join('、')}；本段仅分配${beat.sourceIds.join('、')}。删除本段越界复述，台词只在归属节拍表演一次；不得通过搬动ID掩盖重复`);
    }
  });
}

/** Only an explicit standalone total, never summing prose or inferring how
 * fast an actor should perform. Unknown wording stays with independent review. */
export function assertExplicitTimingTotal(durationSeconds: number, timingReason: string) {
  const totals = [...timingReason.matchAll(/(?:^|[，。；\n])\s*(?:(?:本镜|全镜)(?:时长)?)?(?:共|合计|总计|总时长(?:为)?)(?:约)?\s*(\d+(?:\.\d+)?)\s*秒(?=[，。；\s]|$)/g)];
  if (totals.some(m => Number(m[1]) !== durationSeconds)) throw new Error(`估时自矛盾：durationSeconds=${durationSeconds}，说明明确合计${totals.map(m => m[1]).join('/')}秒；请重新核对表演估时，不自动裁时`);
}

export function assertShotTiming(timing: ShotTimingPlan, sourceIds: string[], durationSeconds: number) {
  shotTimingSchema.parse(timing);
  if (timing.totalSeconds !== durationSeconds) throw new Error('估时总时长与durationSeconds不一致，不自动改秒数');
  if (JSON.stringify(timing.beats.flatMap(b => b.sourceIds)) !== JSON.stringify(sourceIds)) throw new Error('估时节拍原文覆盖缺失、重复或乱序；只分配本镜原文，不重演前镜');
  for (const beat of timing.beats) {
    if (beat.endSeconds < beat.startSeconds || beat.endSeconds > timing.totalSeconds) throw new Error('估时区间倒置或越过总时长');
    if (sourceIds.length && !beat.sourceIds.length) throw new Error('估时区间没有本镜原文依据，不为填满时长新增等待');
  }
  // Overlap represents simultaneous speech/action. Never add these lengths.
  const intervals = timing.beats.filter(b => b.endSeconds > b.startSeconds).sort((a, b) => a.startSeconds - b.startSeconds);
  let covered = 0;
  for (const beat of intervals) {
    if (beat.startSeconds > covered + 1e-6) throw new Error(`估时存在未说明空档${covered}–${beat.startSeconds}秒；请按原文说明真实节拍，不自动补停顿`);
    covered = Math.max(covered, beat.endSeconds);
  }
  if (Math.abs(covered - timing.totalSeconds) > 1e-6) throw new Error('估时区间结束与总时长不一致；不能留隐形尾部等待');
}
