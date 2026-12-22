import { describe, expect, it } from 'vitest';
import { conditionalFraming, conditionalLensEvidence, assertConditionalFraming, conditionalMotionTiming, type PrevisConditions } from './conditional-previs';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';
import type { FrameProposal } from './shot-spatial-proposal';

const conditions: PrevisConditions = { version: 'conditional-design-v1', assumption: '设计比例，直线路径及水平光轴，非实测', metersPerUnit: 0.1,
  sensorWidthMm: 36, aspectRatio: 16 / 9, actorHeightMeters: 1.65, actorHalfWidthMeters: 0.225, cameraHeightsMeters: [0.9, 1.5], walkingSpeedMps: [0.8, 1.4] };
const layout: SceneSpatialLayout = { spaces: [{ id: 'r', name: '联合空间', sceneIds: ['s1'] }], anchors: [], assumptions: [] };
function fixture() {
  const route: ShotSpatialRoute = { cameraPath: [{ x: 35, y: 85 }], actors: [
    { name: '顾遥', presence: 'onsite', openingSiteId: 'site-50-65', endingSiteId: 'site-50-45', sourceIds: ['f'], note: '穿门' },
    { name: '唐叔', presence: 'onsite', openingSiteId: 'site-50-75', endingSiteId: 'site-50-75', sourceIds: ['f'], note: '原地' },
  ], lookAtAnchorIds: [], note: '固定' };
  const frame: FrameProposal['groups'][number] = { groupIndex: 1, cameraSiteIds: ['C6'], lookAtAnchorIds: [], visibleCharacters: ['顾遥', '唐叔'], note: '测试',
    openingView: { direction: '东南', visibleCharacters: ['顾遥', '唐叔'] }, endingView: { direction: '南', visibleCharacters: ['顾遥'] },
    camera: { shotSize: '全景', lens: '35mm', movement: '固定机位连续摇转', composition: '测试', cameraZone: '开拍镜头朝东南，收尾镜头朝南', movePurpose: '测试' } };
  return { route, frame };
}
describe('有显式条件的预演验算', () => {
  it('摄影前提供实际高度和光轴深度的焦距上限，不以斜距/居中假设放行24mm全景', () => {
    const { route, frame } = fixture(), before = JSON.stringify({ route, frame, conditions });
    const evidence = conditionalLensEvidence(layout, route, frame, conditions, 1);
    expect(evidence.status).toBe('conditional');
    expect(evidence.maximumFullBodyFocalMm).toBeCloseTo(19.8873782209);
    for (const focal of [18, 20, 24]) {
      const report = conditionalFraming(layout, route, { ...frame, camera: { ...frame.camera, lens: `${focal}mm` } }, conditions, 1);
      if (focal <= evidence.maximumFullBodyFocalMm!) expect(() => assertConditionalFraming(report, '全景')).not.toThrow();
      else expect(() => assertConditionalFraming(report, '全景')).toThrow('取景越界');
    }
    expect(JSON.stringify({ route, frame, conditions })).toBe(before);
  });
  it('摄影前的无解、缺端点和空入画职责不产生可用焦距或假默认', () => {
    const { route, frame } = fixture();
    for (const openingView of [undefined, { direction: '北' as const, visibleCharacters: ['顾遥'] }, { direction: '东南' as const, visibleCharacters: [] }]) {
      const evidence = conditionalLensEvidence(layout, route, { ...frame, openingView }, conditions, 1);
      expect(evidence.status).toBe('unresolved');
      expect(evidence).not.toHaveProperty('maximumFullBodyFocalMm');
    }
    expect(() => conditionalLensEvidence(layout, route, frame, conditions, 3)).toThrow('缺少');
  });
  it('35mm全景在假设下截身，18mm可容纳两端矩形，不冒充遮挡已过', () => {
    const { route, frame } = fixture(), before = JSON.stringify({ route, frame });
    const narrow = conditionalFraming(layout, route, frame, conditions, 1);
    expect(() => assertConditionalFraming(narrow, '全景')).toThrow('取景越界');
    frame.camera.lens = '18mm';
    const wide = conditionalFraming(layout, route, frame, conditions, 1);
    expect(() => assertConditionalFraming(wide, '全景')).not.toThrow();
    expect(wide.limitation).toContain('门扇');
    expect(wide.basis).not.toBe(narrow.basis);
    frame.camera.lens = '35mm'; expect(JSON.stringify({ route, frame })).toBe(before);
  });
  it('50mm朝北的前方人物末端仍在水平画外，北偏东仅在声明条件下改善', () => {
    const { route, frame } = fixture(); route.cameraPath = [{ x: 45, y: 5 }]; route.actors = [{ ...route.actors![0], openingSiteId: 'site-50-45', endingSiteId: 'site-50-15' }];
    frame.openingView = { direction: '北', visibleCharacters: ['顾遥'] }; frame.endingView = frame.openingView; frame.camera.lens = '50mm';
    const result = conditionalFraming(layout, route, frame, conditions, 2);
    expect(result.endpoints[1].targets[0]).toMatchObject({ centerOutsideHorizontalFrame: true, centerX: 25 / 18 });
    expect(() => assertConditionalFraming(result, '中景')).toThrow('取景越界');
    frame.endingView = { direction: '北偏东', visibleCharacters: ['顾遥'] };
    expect(() => assertConditionalFraming(conditionalFraming(layout, route, frame, conditions, 2), '中景')).not.toThrow();
  });
  it('缺焦距/视图或在背面不能当通过，缺高度和无效比例拒绝', () => {
    const { route, frame } = fixture(); frame.camera.lens = '广角';
    expect(() => assertConditionalFraming(conditionalFraming(layout, route, frame, conditions, 1), '中景')).toThrow('尚缺');
    frame.camera.lens = '35mm'; frame.openingView = undefined;
    expect(() => assertConditionalFraming(conditionalFraming(layout, route, frame, conditions, 1), '中景')).toThrow('尚缺');
    frame.openingView = { direction: '北', visibleCharacters: ['顾遥'] };
    expect(() => assertConditionalFraming(conditionalFraming(layout, route, frame, conditions, 1), '中景')).toThrow('取景越界');
    expect(() => conditionalFraming(layout, route, frame, conditions, 3)).toThrow('缺少');
    expect(() => conditionalFraming(layout, route, frame, { ...conditions, metersPerUnit: 0 }, 1)).toThrow();
  });
  it('3米动作的5秒处于假设区间，不能声称必错或实片通过，不改预算', () => {
    const input = { from: { x: 50, y: 45 }, to: { x: 50, y: 15 }, budgetSeconds: 5, extraActionSeconds: [1, 2] as [number, number] };
    const result = conditionalMotionTiming(input, conditions);
    expect(result).toMatchObject({ distanceMeters: 3, maxSeconds: 5.75, status: 'depends_on_execution' });
    expect(result.minSeconds).toBeCloseTo(3 / 1.4 + 1);
    expect(conditionalMotionTiming({ ...input, budgetSeconds: 2 }, conditions).status).toBe('outside_assumed_range');
    expect(conditionalMotionTiming({ ...input, budgetSeconds: 6 }, conditions).status).toBe('within_assumed_range');
    expect(input.budgetSeconds).toBe(5);
    expect(() => conditionalMotionTiming({ ...input, extraActionSeconds: [2, 1] }, conditions)).toThrow();
  });
});
