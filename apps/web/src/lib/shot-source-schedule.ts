import { z } from 'zod';
import { compileTimingRanges, timingRangeSchema, type ShotTimingPlan } from './shot-timing';

/** The model chooses event ranges and time intervals, never a second narration
 * of those events. The persisted plan remains compatible with earlier takes. */
export const sourceScheduleSchema = z.object({
  totalSeconds: timingRangeSchema.shape.totalSeconds,
  beats: z.array(timingRangeSchema.shape.beats.element.omit({ reason: true })).min(1).max(300),
}).strict();

export function compileSourceSchedule(schedule: z.infer<typeof sourceScheduleSchema>, sourceIds: string[]): ShotTimingPlan {
  sourceScheduleSchema.parse(schedule);
  return compileTimingRanges({ totalSeconds: schedule.totalSeconds, beats: schedule.beats.map((beat, index) => {
    const overlaps = schedule.beats.filter((other, j) => j !== index
      && Math.min(beat.endSeconds, other.endSeconds) > Math.max(beat.startSeconds, other.startSeconds)).length;
    const range = sourceIds.length ? `本拍引用本组原文第${beat.sourceRange[0]}至${beat.sourceRange[1]}项` : '本拍延续本镜观察引用';
    return { ...beat, reason: `${range}，${overlaps ? `与另${overlaps}拍区间重叠，须复核原文是否允许并行` : '无其他正时长区间重叠'}，动作及声源以对应原文为准。` };
  }) }, sourceIds);
}
