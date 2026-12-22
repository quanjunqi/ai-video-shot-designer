import { describe, expect, it } from 'vitest';
import { assertExplicitTimingTotal, assertShotTiming, assertTimingReasonFormat, assertTimingDialogueScope, compileTimingRanges, type ShotTimingPlan } from './shot-timing';

const timing = (): ShotTimingPlan => ({ totalSeconds: 24, beats: [
  { sourceIds: ['f1'], startSeconds: 0, endSeconds: 0, reason: '建立原文静态位置，不额外等待' },
  { sourceIds: ['f2'], startSeconds: 0, endSeconds: 8, reason: '对白伴随递物' },
  { sourceIds: ['f3'], startSeconds: 2, endSeconds: 10, reason: '递物动作与对白重叠' },
  { sourceIds: ['f4'], startSeconds: 10, endSeconds: 24, reason: '连续行走' },
] });
describe('原文节拍估时契约', () => {
  it('显式原文范围编译保持原序/并行/长镜，遗漏重叠乱序越界均不补齐', () => {
    const range = { totalSeconds: 24, beats: [{ sourceRange: [1, 2] as [number, number], startSeconds: 0, endSeconds: 10, reason: '原文前段' }, { sourceRange: [3, 4] as [number, number], startSeconds: 8, endSeconds: 24, reason: '后段并行' }] };
    const ids = ['f1', 'f2', 'f3', 'f4'], original = JSON.stringify(range);
    const compiled = compileTimingRanges(range, ids);
    expect(compiled.beats.map(b => b.sourceIds)).toEqual([['f1', 'f2'], ['f3', 'f4']]);
    expect(() => assertShotTiming(compiled, ids, 24)).not.toThrow();
    expect(JSON.stringify(range)).toBe(original);
    for (const pair of [[2, 4], [4, 4], [3, 5], [3, 2], [3, 3], [0, 0]]) {
      const invalid = structuredClone(range); invalid.beats[1].sourceRange = pair as [number, number];
      expect(() => compileTimingRanges(invalid, ids)).toThrow();
    }
    const observation = { totalSeconds: 4, beats: [{ sourceRange: [0, 0] as [number, number], startSeconds: 0, endSeconds: 4, reason: '延续观察' }] };
    expect(compileTimingRanges(observation, []).beats[0].sourceIds).toEqual([]);
    observation.beats[0].sourceRange = [1, 1];
    expect(() => compileTimingRanges(observation, [])).toThrow('纯观察');
  });
  it('新细化理由拒绝第二套数字秒数，但不改时间表或把旧格式当区间错误', () => {
    const p = timing();
    for (const value of ['0秒起取手机', '取手机约4秒，语音约3秒，回应约1.5秒', '接伞约 2 秒', '对白约两秒', '推门约十秒', '回应一点五秒']) {
      p.beats[1].reason = value;
      expect(() => assertTimingReasonFormat(p)).toThrow('beats.1.reason');
      expect(() => assertShotTiming(p, ['f1', 'f2', 'f3', 'f4'], 24)).not.toThrow();
    }
    p.beats[1].reason = '手机取出后语音到来，回应后收手机';
    expect(() => assertTimingReasonFormat(p)).not.toThrow();
    expect(p.totalSeconds).toBe(24);
  });
  it('完整台词只能在归属节拍复述，标点差异仍定位，动作引号和同文台词不猜说话人', () => {
    const sources = [{ id: 'f2', kind: 'dialogue', text: '明天我送回来。' }, { id: 'f3', kind: 'dialogue', text: '路上小心啊。' }];
    const p = timing();
    p.beats[0].reason = '顾遥说“明天我送回来”';
    expect(() => assertTimingDialogueScope(p, sources)).toThrow(/beats.0.reason.*f2/);
    p.beats[0].reason = '初态“伞面尚未展开”';
    p.beats[1].reason = '顾遥说「明天我送回来！」';
    expect(() => assertTimingDialogueScope(p, sources)).not.toThrow();
    sources.push({ id: 'other', kind: 'dialogue', text: '明天我送回来。' });
    expect(() => assertTimingDialogueScope(p, sources)).not.toThrow();
    p.beats[3].reason = '顾遥又说"明天我送回来"';
    expect(() => assertTimingDialogueScope(p, sources)).toThrow('复述本节拍之外');
    p.beats[3].reason = '她说短句“回来”并行走';
    expect(() => assertTimingDialogueScope(p, sources)).not.toThrow();
  });
  it('并行区间按最晚结束计算，静态建立不强制停顿，24秒长镜不裁为15秒', () => {
    const p = timing(), original = JSON.stringify(p);
    expect(() => assertShotTiming(p, ['f1', 'f2', 'f3', 'f4'], 24)).not.toThrow();
    expect(JSON.stringify(p)).toBe(original);
    expect(() => assertShotTiming(p, ['f1', 'f2', 'f3', 'f4'], 15)).toThrow('总时长');
  });
  it('空档、隐形尾巴、倒置、越界、原文重复遗漏以及无依据填时均拒绝', () => {
    for (const mode of ['gap', 'tail', 'reverse', 'outside', 'repeat', 'missing', 'empty']) {
      const p = timing();
      if (mode === 'gap') p.beats[3].startSeconds = 12;
      if (mode === 'tail') p.beats[3].endSeconds = 22;
      if (mode === 'reverse') p.beats[2].endSeconds = 1;
      if (mode === 'outside') p.beats[3].endSeconds = 25;
      if (mode === 'repeat') p.beats[3].sourceIds.push('f1');
      if (mode === 'missing') p.beats[3].sourceIds = [];
      if (mode === 'empty') p.beats.splice(3, 0, { sourceIds: [], startSeconds: 10, endSeconds: 12, reason: '额外等待' });
      expect(() => assertShotTiming(p, ['f1', 'f2', 'f3', 'f4'], 24)).toThrow();
    }
  });
  it('只核对明确全镜合计，不把对白小计或未知中文时长当作全镜长度', () => {
    expect(() => assertExplicitTimingTotal(16, '对白4秒，动作8秒，前后连续，共约12秒。')).toThrow('估时自矛盾');
    expect(() => assertExplicitTimingTotal(16, '对白共12秒，动作同时发生，合计16秒。')).not.toThrow();
    expect(() => assertExplicitTimingTotal(16, '大约十几秒，人物自然完成。')).not.toThrow();
    expect(() => assertExplicitTimingTotal(24, '总时长为24秒。')).not.toThrow();
  });
});
