import { describe, expect, it } from 'vitest';
import { compileSourceSchedule, sourceScheduleSchema } from './shot-source-schedule';
import { assertShotTiming, assertTimingDialogueScope } from './shot-timing';

describe('时间安排与原文事实分工', () => {
  it('整数总量保留小数节拍；小数总量拒绝且不被四舍五入', () => {
    const schedule = { totalSeconds: 11, beats: [
      { sourceRange: [1, 1] as [number, number], startSeconds: 0, endSeconds: 1.8 },
      { sourceRange: [2, 2] as [number, number], startSeconds: 1.8, endSeconds: 11 },
    ] };
    const compiled = compileSourceSchedule(schedule, ['speech', 'move']);
    expect(compiled.beats[0].endSeconds).toBe(1.8);
    expect(compiled.beats[1].startSeconds).toBe(1.8);
    expect(() => assertShotTiming(compiled, ['speech', 'move'], 11)).not.toThrow();
    const invalid = { ...schedule, totalSeconds: 10.5 };
    expect(() => compileSourceSchedule(invalid, ['speech', 'move'])).toThrow();
    expect(invalid.totalSeconds).toBe(10.5);
  });
  it('回应只由自己的范围引用，不再由节拍理由重新表演；并行和24秒原样保留', () => {
    const schedule = { totalSeconds: 24, beats: [
      { sourceRange: [1, 2] as [number, number], startSeconds: 0, endSeconds: 4 },
      { sourceRange: [3, 3] as [number, number], startSeconds: 3, endSeconds: 6 },
      { sourceRange: [4, 4] as [number, number], startSeconds: 6, endSeconds: 24 },
    ] };
    const original = JSON.stringify(schedule), ids = ['phone', 'voice', 'reply', 'leave'];
    const result = compileSourceSchedule(schedule, ids);
    expect(result.beats.map(b => b.sourceIds)).toEqual([['phone', 'voice'], ['reply'], ['leave']]);
    expect(result.beats.map(b => [b.startSeconds, b.endSeconds])).toEqual([[0, 4], [3, 6], [6, 24]]);
    expect(result.beats[0].reason).toContain('与另1拍区间重叠');
    expect(result.beats[2].reason).toContain('无其他正时长区间重叠');
    expect(() => assertShotTiming(result, ids, 24)).not.toThrow();
    expect(() => assertTimingDialogueScope(result, [{ id: 'reply', kind: 'dialogue', text: '别站雨里，我来了。' }])).not.toThrow();
    expect(JSON.stringify(schedule)).toBe(original);
  });
  it('旧reason或sourceIds不能混入新协议；范围/时间失败不补齐、不改秒数', () => {
    const schedule = { totalSeconds: 4, beats: [{ sourceRange: [1, 1] as [number, number], startSeconds: 0, endSeconds: 4 }] };
    expect(() => sourceScheduleSchema.parse({ ...schedule, beats: [{ ...schedule.beats[0], reason: '提前说回应' }] })).toThrow();
    expect(() => sourceScheduleSchema.parse({ ...schedule, beats: [{ ...schedule.beats[0], sourceIds: ['x'] }] })).toThrow();
    expect(() => compileSourceSchedule(schedule, ['x', 'y'])).toThrow('未覆盖完');
    const invalid = compileSourceSchedule({ ...schedule, beats: [{ ...schedule.beats[0], startSeconds: 2 }] }, ['x']);
    expect(() => assertShotTiming(invalid, ['x'], 4)).toThrow('空档');
    expect(() => sourceScheduleSchema.parse({ totalSeconds: 4, beats: [] })).toThrow();
  });
  it('静态初态零区间与纯观察引用不变，不从重叠数推断动作已经正确', () => {
    const result = compileSourceSchedule({ totalSeconds: 4, beats: [
      { sourceRange: [1, 1], startSeconds: 0, endSeconds: 0 },
      { sourceRange: [2, 2], startSeconds: 0, endSeconds: 4 },
    ] }, ['state', 'move']);
    expect(result.beats[0].endSeconds).toBe(0);
    expect(result.beats[0].reason).toContain('无其他正时长');
    expect(compileSourceSchedule({ totalSeconds: 4, beats: [{ sourceRange: [0, 0], startSeconds: 0, endSeconds: 4 }] }, []).beats[0].sourceIds).toEqual([]);
  });
});
