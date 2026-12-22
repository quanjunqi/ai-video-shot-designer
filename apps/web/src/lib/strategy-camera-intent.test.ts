import { describe, expect, it } from 'vitest';
import { parseShootingStrategy } from './shooting-strategy';
import { planningSources } from './shot-planning';
import { spatialSiteOptions } from './scene-occupancy';
import { assertStrategyCameraIntent, assertStrategyFrameIntent, assertFixedAxisText } from './strategy-camera-intent';
import { cameraIntentOptions } from './shooting-strategy-context';
import type { SceneSpatialLayout, ShotSpatialRoute } from './scene-spatial';

const source = '1-1 客厅 夜 内\n人物：甲\n△甲站着。';
const layout: SceneSpatialLayout = { geometryVersion: 2, siteSelection: 'semantic-v3',
  spaces: [{ id: 'room', name: '客厅', sceneIds: ['ep-scene-1'] }],
  floorAreas: [{ id: 'floor', spaceId: 'room', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }], anchors: [], assumptions: [] };
function fixture() {
  const p = spatialSiteOptions(layout).find(s => s.role === 'camera')!;
  const point = { x: p.x, y: p.y };
  const intent = { start: { ...point, direction: '东' as const, visibleCharacters: ['甲'] },
    end: { ...point, direction: '南' as const, visibleCharacters: [] as string[] }, path: [point] };
  const wire = { cameraContract: 'camera-intent-v1', spatialLayout: layout,
    scenes: [{ sceneId: 'ep-scene-1', viewpoint: '旁观', informationOrder: '原文', performanceRhythm: '自然', coverage: '连续', cutPolicy: '信息改变' }],
    coveragePlan: [{ sourceIds: planningSources(source).map(s => s.id), cutInReason: '建立', occlusion: '待核取景', cameraIntent: intent }] };
  return { wire, intent };
}
const read = (value: unknown, formal = false) => parseShootingStrategy(JSON.stringify(value), source, true, true, 'semantic-v3', formal);

describe('结构化策略摄影交接', () => {
  it('固定光轴不是相同端点：拒绝移动路径/异向，固定声明与正向摇转矛盾；旧协议不推断', () => {
    const { intent } = fixture(), fixed = { ...intent, end: { ...intent.end, direction: intent.start.direction }, axisMode: 'fixed' as const };
    expect(() => assertStrategyCameraIntent(fixed, layout, 1)).not.toThrow();
    expect(() => assertStrategyCameraIntent({ ...intent, axisMode: 'fixed' }, layout, 1)).toThrow('固定光轴');
    expect(() => assertStrategyCameraIntent({ ...fixed, path: [...intent.path, { x: 50, y: 50 }] }, layout, 1)).toThrow('固定光轴');
    expect(() => assertFixedAxisText(fixed, '固定机位，随人物连续摇向门口，再摇回东', 'movement')).toThrow('矛盾');
    expect(() => assertFixedAxisText(fixed, '全程固定光轴，不移动、不摇转、不跟随人物', 'movement')).not.toThrow();
    expect(() => assertFixedAxisText(fixed, '不移动但随人物摇转', 'movement')).toThrow('矛盾');
    expect(() => assertFixedAxisText(intent, '连续摇镜', 'movement')).not.toThrow();
    const { wire } = fixture();
    expect(read({ ...wire, coveragePlan: [{ ...wire.coveragePlan[0], cameraIntent: fixed }] }, true).coveragePlan![0].route).toContain('全程固定光轴朝东');
  });
  it('新wire编译后可持久化读取，派生文字漂移拒绝', () => {
    const { wire } = fixture(), plan = read(wire, true);
    expect(plan.coveragePlan![0].cameraStart).toContain('开拍镜头朝东');
    expect(read(plan)).toEqual(plan);
    plan.coveragePlan![0].cameraEnd = '同一个机位';
    expect(() => read(plan)).toThrow('派生摄影文字偏离');
  });
  it('旧存储兼容，新阶段拒绝旧格式、混合字段和未知版本', () => {
    const { wire } = fixture(), compiled = read(wire, true);
    expect(() => read(compiled, true)).toThrow('camera-intent-v1');
    Reflect.deleteProperty(compiled, 'cameraContract');
    for (const group of compiled.coveragePlan!) Reflect.deleteProperty(group, 'cameraIntent');
    expect(() => read(compiled)).not.toThrow();
    expect(() => read(compiled, true)).toThrow('camera-intent-v1');
    expect(() => read({ ...wire, cameraContract: 'camera-intent-v2' })).toThrow();
    expect(() => read({ ...wire, coveragePlan: [{ ...wire.coveragePlan[0], cameraStart: '另一个点' }] }, true)).toThrow();
  });
  it('路径首末、非法候选、重复点及不连通点拒绝，不恢复模型数字', () => {
    const { intent } = fixture();
    const changed = structuredClone(intent); changed.end.x += 1;
    expect(() => assertStrategyCameraIntent(changed, layout, 1)).toThrow('首末点');
    const invalid = { ...intent, start: { ...intent.start, x: 1, y: 1 }, end: { ...intent.end, x: 1, y: 1 }, path: [{ x: 1, y: 1 }] };
    expect(() => assertStrategyCameraIntent(invalid, layout, 1)).toThrow('不存在');
    expect(() => assertStrategyCameraIntent(invalid, layout, 1)).toThrow(JSON.stringify(cameraIntentOptions(layout)));
    expect(() => assertStrategyCameraIntent(invalid, layout, 1)).toThrow('修改布局后本表失效');
    expect(invalid.path).toEqual([{ x: 1, y: 1 }]);
    expect(() => assertStrategyCameraIntent({ ...intent, path: [intent.path[0], intent.path[0]] }, layout, 1)).toThrow('相邻点');
    const divided: SceneSpatialLayout = { ...layout, floorAreas: [
      { ...layout.floorAreas![0], width: 30 }, { ...layout.floorAreas![0], id: 'other', x: 70, width: 30 }] };
    const sites = spatialSiteOptions(divided).filter(s => s.role === 'camera');
    const a = sites.find(s => s.x < 30)!, b = sites.find(s => s.x > 70)!;
    expect(() => assertStrategyCameraIntent({ start: { ...intent.start, x: a.x, y: a.y }, end: { ...intent.end, x: b.x, y: b.y }, path: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }] }, divided, 1)).toThrow('相邻点');
    expect(() => assertStrategyCameraIntent({ start: { ...intent.start, x: a.x, y: a.y }, end: { ...intent.end, x: b.x, y: b.y }, path: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }] }, divided, 1)).toThrow(JSON.stringify(cameraIntentOptions(divided)));
  });
  it('固定相机也逐项核对路径、两端方向和入画职责', () => {
    const { intent } = fixture(), route: ShotSpatialRoute = { cameraPath: intent.path, actors: [], lookAtAnchorIds: [], note: '固定摇转' };
    expect(() => assertStrategyFrameIntent(intent, route, intent.start, intent.end)).not.toThrow();
    expect(() => assertStrategyFrameIntent(intent, { ...route, cameraPath: [{ x: 1, y: 1 }] }, intent.start, intent.end)).toThrow('cameraPath');
    expect(() => assertStrategyFrameIntent(intent, route, undefined, intent.end)).toThrow('openingView');
    expect(() => assertStrategyFrameIntent(intent, route, intent.start, { ...intent.end, direction: '北' })).toThrow('endingView');
    expect(() => assertStrategyFrameIntent(intent, route, { ...intent.start, visibleCharacters: [] }, intent.end)).toThrow('入画职责');
  });
});
