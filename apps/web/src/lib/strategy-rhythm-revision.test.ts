import { describe, expect, it } from 'vitest';
import type { ShotPlan } from '@/types/shot-planning';
import { compileStrategyRhythm, strategyRhythmScope } from './strategy-rhythm-revision';
import { strategyNoteScope, strategyCutInScope, compileStrategyCutIn } from './strategy-note-revision';

function fixture(): ShotPlan {
  const scene = { sceneId: 's1', viewpoint: '客观', informationOrder: '连续', performanceRhythm: '约13秒', coverage: '固定', cutPolicy: '不切' };
  return { id: 'p', createdAt: '', modelCode: 'test', basis: '', sourceExcerpts: [], shots: [],
    strategy: { scenes: [scene, { ...scene, sceneId: 's2' }], coveragePlan: [] } };
}
const patch = { version: 'strategy-rhythm-patch-v1', sceneId: 's1', performanceRhythm: '12秒，逐拍时间不变' };

describe('场次节奏说明定向修订', () => {
  it('切入说明补丁只改对应文字，拒绝越权并与其他说明范围分离', () => {
    const previous = fixture();
    previous.strategy!.coveragePlan = [{ sourceIds: ['s1'], cutInReason: '约13秒', cameraStart: '固定', cameraEnd: '固定', route: '固定', occlusion: '待验收' }];
    const feedback = '仅修订第1镜的切入说明。统一估时为12秒';
    expect(strategyCutInScope(previous, feedback)).toBe(1);
    expect(strategyNoteScope(previous, feedback)).toBeUndefined();
    const value = { version: 'strategy-cut-in-patch-v1', groupIndex: 1, cutInReason: '12秒' };
    const next = compileStrategyCutIn(JSON.stringify(value), previous, 1);
    expect(next.coveragePlan![0]).toEqual({ ...previous.strategy!.coveragePlan[0], cutInReason: '12秒' });
    expect(previous.strategy!.coveragePlan[0].cutInReason).toBe('约13秒');
    expect(next.scenes).toBe(previous.strategy!.scenes);
    expect(() => compileStrategyCutIn(JSON.stringify({ ...value, durationSeconds: 12 }), previous, 1)).toThrow();
    expect(() => compileStrategyCutIn(JSON.stringify(value), previous, 2)).toThrow();
    expect(() => strategyCutInScope(previous, '仅修订第2镜的切入说明')).toThrow();
  });
  it('只替换指定场次说明，旧方案及其他字段保持不变', () => {
    const previous = fixture(), before = JSON.stringify(previous);
    const next = compileStrategyRhythm(JSON.stringify(patch), previous, 's1');
    expect(next).toEqual({ ...previous.strategy, scenes: [
      { ...previous.strategy!.scenes[0], performanceRhythm: patch.performanceRhythm }, previous.strategy!.scenes[1],
    ] });
    expect(JSON.stringify(previous)).toBe(before);
    expect(next.coveragePlan).toBe(previous.strategy!.coveragePlan);
  });
  it('只识别独立显式范围，与遮挡范围解析互不干扰', () => {
    const previous = fixture(), feedback = '仅修订第1场的节奏说明。统一为12秒';
    expect(strategyRhythmScope(previous, feedback)).toBe('s1');
    expect(strategyNoteScope(previous, feedback)).toBeUndefined();
    expect(strategyRhythmScope(previous, '调整节奏')).toBeUndefined();
    for (const invalid of ['仅修订第3场的节奏说明', '仅修订第1场的节奏说明。仅修订第2场的节奏说明', '仅修订第1场的所有说明']) {
      expect(() => strategyRhythmScope(previous, invalid)).toThrow();
    }
  });
  it('拒绝越权字段、错场次、空说明和缺失旧策略', () => {
    const previous = fixture();
    for (const invalid of [{ ...patch, sceneId: 's2' }, { ...patch, totalSeconds: 13 }, { ...patch, performanceRhythm: ' ' }]) {
      expect(() => compileStrategyRhythm(JSON.stringify(invalid), previous, 's1')).toThrow();
    }
    expect(() => compileStrategyRhythm(JSON.stringify(patch), { ...previous, strategy: undefined }, 's1')).toThrow();
  });
});
