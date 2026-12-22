import { describe, expect, it } from 'vitest';
import { assertStrategyOccupancy, strategyOccupancyEvidence } from './strategy-camera-occupancy';
import type { ShootingStrategy } from '@/types/shot-planning';
import type { BlockingProposal } from './shot-spatial-proposal';

function fixture() {
  const strategy: ShootingStrategy = { cameraContract: 'camera-intent-v1', scenes: [],
    spatialLayout: { geometryVersion: 2, spaces: [{ id: 'room', name: '联合布景', sceneIds: ['ep-scene-1'] }], anchors: [], assumptions: [] },
    coveragePlan: [{ sourceIds: ['source'], cutInReason: '建立', occlusion: '待核', cameraStart: '只读', cameraEnd: '只读', route: '只读',
      cameraIntent: { start: { x: 60, y: 60, direction: '西', visibleCharacters: ['甲'] },
        end: { x: 60, y: 60, direction: '西南', visibleCharacters: ['甲'] }, path: [{ x: 60, y: 60 }] } }] };
  const blocking: BlockingProposal = { groups: [{ groupIndex: 1, openingSceneId: 'ep-scene-1', endSceneId: 'ep-scene-1', sourceLocations: [],
    actors: [{ name: '甲', presence: 'onsite', openingSiteId: 'site-50-65', endingSiteId: 'site-50-45', sourceIds: ['source'], movementSourceIds: ['source'], note: '原文移动' }] }] };
  return { strategy, blocking };
}

describe('策略与人物端点联合核对', () => {
  it('西侧目标朝西为前方；双端分别核对，不当作FOV通过', () => {
    const { strategy, blocking } = fixture(), before = JSON.stringify({ strategy, blocking });
    const evidence = assertStrategyOccupancy(strategy, blocking);
    expect(evidence[0].endpoints[0].targets[0].forward[0]).toBeCloseTo(10);
    expect(evidence[0].issues).toEqual([]);
    expect(JSON.stringify({ strategy, blocking })).toBe(before);
  });
  it('只在收尾背面时定位ending，不用开拍洗白收尾', () => {
    const { strategy, blocking } = fixture();
    strategy.coveragePlan![0].cameraIntent!.end.direction = '北';
    const evidence = strategyOccupancyEvidence(strategy, blocking);
    expect(evidence[0].issues).toEqual(['ending「甲」在声明光轴背面，forward=-15']);
    expect(() => assertStrategyOccupancy(strategy, blocking)).toThrow('摄影尚未提交');
  });
  it('明确墙仅挡结束射线，保留移动人物两端，不交换wallIds', () => {
    const { strategy, blocking } = fixture();
    strategy.spatialLayout!.anchors.push({ id: 'wall', name: '东墙', spaceId: 'room', x: 55, y: 49, width: 7, height: 6,
      kind: 'solid', blocksSight: true, provenance: 'design', sourceIds: [], note: '设计墙体' });
    const result = strategyOccupancyEvidence(strategy, blocking)[0];
    expect(result.endpoints[0].targets[0].wallIds).toEqual([]);
    expect(result.endpoints[1].targets[0].wallIds).toEqual(['wall']);
    expect(() => assertStrategyOccupancy(strategy, blocking)).toThrow('二维端点射线');
    strategy.coveragePlan![0].cameraIntent!.end.visibleCharacters = [];
    expect(() => assertStrategyOccupancy(strategy, blocking)).not.toThrow();
  });
  it('实际修订中的侧面端点在摄影前拒绝，调光轴可恢复但不自动挪人', () => {
    const { strategy, blocking } = fixture(), intent = strategy.coveragePlan![0].cameraIntent!;
    intent.start = { x: 50, y: 10, direction: '北', visibleCharacters: ['甲'] };
    intent.end = { x: 50, y: 30, direction: '北', visibleCharacters: ['甲'] };
    intent.path = [{ x: 50, y: 10 }, { x: 50, y: 30 }];
    blocking.groups[0].actors[0].openingSiteId = 'site-45-30';
    blocking.groups[0].actors[0].endingSiteId = 'site-45-30';
    const before = JSON.stringify({ strategy, blocking });
    const evidence = strategyOccupancyEvidence(strategy, blocking);
    expect(evidence[0].endpoints[0].targets[0].forward[0]).toBeCloseTo(20);
    expect(evidence[0].issues).toHaveLength(1);
    expect(evidence[0].issues[0]).toContain('ending「甲」端点中心未在声明光轴前方');
    expect(() => assertStrategyOccupancy(strategy, blocking)).toThrow('摄影尚未提交');
    expect(JSON.stringify({ strategy, blocking })).toBe(before);
    intent.end.direction = '西北';
    expect(() => assertStrategyOccupancy(strategy, blocking)).not.toThrow();
  });
  it('固定机位穿起止连线不靠摇转通过；移动机位不声称解算动态路径', () => {
    const { strategy, blocking } = fixture(), intent = strategy.coveragePlan![0].cameraIntent!;
    intent.start = { x: 50, y: 60, direction: '北', visibleCharacters: ['甲'] };
    intent.end = { x: 50, y: 60, direction: '南', visibleCharacters: ['甲'] };
    intent.path = [{ x: 50, y: 60 }];
    expect(() => assertStrategyOccupancy(strategy, blocking)).toThrow('起止连线内部');
    intent.end.x = 60; intent.path.push({ x: 60, y: 60 });
    expect(strategyOccupancyEvidence(strategy, blocking)[0].crossings).toEqual([]);
  });
  it('入场者不能提前入画，旧协议不被新检查强制升级', () => {
    const { strategy, blocking } = fixture();
    blocking.groups[0].actors[0].presence = 'enters';
    delete blocking.groups[0].actors[0].openingSiteId;
    expect(() => assertStrategyOccupancy(strategy, blocking)).toThrow('尚未入场');
    delete strategy.cameraContract;
    expect(assertStrategyOccupancy(strategy, blocking)).toEqual([]);
  });
});
