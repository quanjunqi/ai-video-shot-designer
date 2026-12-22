import { describe, expect, it } from 'vitest';
import { bindFrameIntents, buildReferencedFramePrompt } from './frame-intent-reference';
import { buildFrameProposalPrompt, parseBlockingProposal, parseFrameProposal } from './shot-spatial-proposal';
import { parseShootingStrategy } from './shooting-strategy';
import { spatialSiteOptions } from './scene-occupancy';
import { planningSources } from './shot-planning';
import { strategyCameraWireFixture } from './__fixtures__/strategy-camera';
import type { ShootingStrategy } from '@/types/shot-planning';

const source = '第一集\n1-1 店内 日 内\n人物：甲\n△甲放下杯子。';
async function fixture() {
  const ids = planningSources(source).map(s => s.id);
  const baseline: ShootingStrategy = { spatialLayout: { geometryVersion: 2, siteSelection: 'semantic-v3', spaces: [{ id: 'room', name: '店内', sceneIds: ['ep-scene-1'] }],
    floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }], anchors: [], assumptions: ['非实测'] },
    coveragePlan: [{ sourceIds: ids, cutInReason: '建立视点', cameraStart: '西南', cameraEnd: '西南', route: '固定', occlusion: '手部待验' }],
    scenes: [{ sceneId: 'ep-scene-1', viewpoint: '客观', informationOrder: '放杯', performanceRhythm: '连续', coverage: '一镜', cutPolicy: '连续' }] };
  const sites = spatialSiteOptions(baseline.spatialLayout!);
  const camera = sites.find(s => s.role === 'camera' && s.x < 30 && s.y < 30)!;
  const actor = sites.find(s => s.role === 'actor' && s.x > 60 && s.y > 60)!;
  const framing = { groups: [{ groupIndex: 1, cameraSiteIds: [camera.id], openingView: { direction: '东北' as const, visibleCharacters: ['甲'] },
    endingView: { direction: '东北' as const, visibleCharacters: ['甲'] }, lookAtAnchorIds: [], visibleCharacters: ['甲'], note: '西南侧观察',
    camera: { shotSize: '中景' as const, lens: '35mm', movement: '固定', composition: '甲入画。', cameraZone: '镜头朝东北', movePurpose: '看清放杯' } }] };
  const strategy = parseShootingStrategy(JSON.stringify(strategyCameraWireFixture(baseline, framing.groups)), source, true, true, 'semantic-v3', true);
  const blocking = parseBlockingProposal(JSON.stringify({ groups: [{ groupIndex: 1, openingSceneId: 'ep-scene-1', endSceneId: 'ep-scene-1',
    sourceLocations: ids.map(sourceId => ({ sourceId, sceneId: 'ep-scene-1' })),
    actors: [{ name: '甲', presence: 'onsite', openingSiteId: actor.id, endingSiteId: actor.id, sourceIds: ids, note: '原文放杯' }] }] }), source, strategy);
  const binding = await bindFrameIntents(strategy, blocking);
  const { cameraSiteIds: _sites, openingView: _opening, endingView: _ending, ...creative } = framing.groups[0];
  const wire = { version: 'camera-intent-ref-v1', groups: [{ ...creative, intentKey: binding.groups[0].intentKey }] };
  return { strategy, blocking, binding, framing, wire };
}

describe('摄影意图显式引用', () => {
  it('只引用已决定的机位与两端光轴，仍保留模型的焦距构图；旧持久化兼容', async () => {
    const f = await fixture(), before = JSON.stringify(f);
    const parsed = parseFrameProposal(JSON.stringify(f.wire), f.strategy, f.blocking, true, f.binding);
    expect(parsed).toEqual(parseFrameProposal(JSON.stringify(f.framing), f.strategy, f.blocking, true));
    expect(parsed.groups[0].camera.lens).toBe('35mm');
    expect(JSON.stringify(f)).toBe(before);
    expect(() => parseFrameProposal(JSON.stringify(f.framing), f.strategy, f.blocking, true, f.binding)).toThrow('camera-intent-ref-v1');
  });
  it('混写C/端点、错键/错组或缺组拒绝，不用旧值覆盖错误输出', async () => {
    const f = await fixture();
    for (const patch of [{ cameraSiteIds: ['C99'] }, { openingView: f.framing.groups[0].openingView }, { endingView: f.framing.groups[0].endingView }]) {
      expect(() => parseFrameProposal(JSON.stringify({ ...f.wire, groups: [{ ...f.wire.groups[0], ...patch }] }), f.strategy, f.blocking, true, f.binding)).toThrow('禁止混写');
    }
    for (const patch of [{ intentKey: 'f'.repeat(64) }, { groupIndex: 2 }]) {
      expect(() => parseFrameProposal(JSON.stringify({ ...f.wire, groups: [{ ...f.wire.groups[0], ...patch }] }), f.strategy, f.blocking, true, f.binding)).toThrow('错组');
    }
    expect(() => parseFrameProposal(JSON.stringify({ ...f.wire, groups: [] }), f.strategy, f.blocking, true, f.binding)).toThrow();
  });
  it('布局、策略或人物变化生成新键，不能沿用旧wire', async () => {
    const f = await fixture();
    for (const mode of ['layout', 'intent', 'blocking']) {
      const strategy = structuredClone(f.strategy), blocking = structuredClone(f.blocking);
      if (mode === 'layout') strategy.spatialLayout!.assumptions.push('新设计条件');
      if (mode === 'intent') strategy.coveragePlan![0].cameraIntent!.end.direction = '北偏东';
      if (mode === 'blocking') blocking.groups[0].actors[0].note = '不同人物依据';
      const binding = await bindFrameIntents(strategy, blocking);
      expect(binding.groups[0].intentKey).not.toBe(f.binding.groups[0].intentKey);
      expect(() => parseFrameProposal(JSON.stringify(f.wire), strategy, blocking, true, binding)).toThrow('过期');
    }
  });
  it('合法引用下的景别错误定位真实字段，不改输出或误报引用协议', async () => {
    const f = await fixture();
    const content = JSON.stringify({ ...f.wire, groups: f.wire.groups.map(g => ({
      ...g, camera: { ...g.camera, shotSize: '中景到近景' },
    })) });
    expect(() => parseFrameProposal(content, f.strategy, f.blocking, true, f.binding)).toThrow('摄影字段未通过');
    expect(() => parseFrameProposal(content, f.strategy, f.blocking, true, f.binding)).toThrow('shotSize');
    expect(() => parseFrameProposal(content, f.strategy, f.blocking, true, f.binding)).not.toThrow('新摄影须声明');
    expect(buildReferencedFramePrompt(source, f.strategy, f.blocking, f.binding)).toContain('六项之一');
    expect(f.wire.groups[0].camera.shotSize).toBe('中景');
  });
  it('只提供当前机位证据以减少抄写，保留实际摄影冲突出口和原约束', async () => {
    const f = await fixture();
    const prompt = buildReferencedFramePrompt(source, f.strategy, f.blocking, f.binding);
    const evidence = JSON.parse(prompt.split('【仅实际机位的取景依据】')[1].split('\n')[0]);
    expect(evidence[0].cameras.map((s: { id: string }) => s.id)).toEqual(f.binding.groups[0].frame.cameraSiteIds);
    expect(prompt.length).toBeLessThan(buildFrameProposalPrompt(source, f.strategy, f.blocking).length);
    const conflict = JSON.stringify({ status: 'strategy_conflict', groupIndex: 1, reason: '当前光轴下手部遮挡，需要重订' });
    expect(() => parseFrameProposal(conflict, f.strategy, f.blocking, true, f.binding)).toThrow('须先修订策略');
    f.wire.groups[0].camera.cameraZone = '开拍镜头朝西';
    expect(() => parseFrameProposal(JSON.stringify(f.wire), f.strategy, f.blocking, true, f.binding)).toThrow('openingView');
  });
});
