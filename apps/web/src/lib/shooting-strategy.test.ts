import { describe, expect, it } from 'vitest';
import { parseShootingStrategy } from './shooting-strategy';
import { parseShotPlan, planningSources } from './shot-planning';
import { semanticSiteCatalog } from './scene-site-catalog';
import { spatialSites } from './scene-occupancy';

const source = '第一集\n1-1 店内 夜 内\n人物：甲\n△甲拿起钥匙。\n甲：走吧。\n1-2 门口 夜 外\n人物：甲\n△甲走出门口。';
const facts = planningSources(source), ids = facts.map(f => f.id);
const scenes = [...new Set(facts.map(f => f.sceneId))].map(sceneId => ({ sceneId, viewpoint: '旁观', informationOrder: '按原文', performanceRhythm: '自然连续', coverage: '关系镜头', cutPolicy: '观看需要时切入' }));
const group = (sourceIds: string[], observationRefs?: string[]) => ({ sourceIds, ...(observationRefs ? { observationRefs } : {}), cutInReason: '建立或改变视点', cameraStart: '门侧', cameraEnd: '门外同侧', route: '从敞开门口一侧连续后退，演员走另一侧', occlusion: '手与钥匙在走动中保持可见' });
const director = { themeAndConflict: { theme: '离别', coreConflict: '离开店铺' }, keySceneFocus: [{ scene: '1-1', directorIntent: '连续观察' }] };
const shot = (sourceIds: string[]) => ({ sourceIds, sourceLocations: sourceIds.map(sourceId => ({ sourceId, sceneId: facts.find(f => f.id === sourceId)!.sceneId })),
  openingSceneId: facts.find(f => f.id === sourceIds[0])!.sceneId, endSceneId: facts.find(f => f.id === sourceIds.at(-1))!.sceneId,
  screenAction: '按原文连续拿钥匙、说话、走出', narrativeBeat: '离开', purpose: '观察离开', audienceInfo: '带钥匙离开', visualFocus: '手与门', cutReason: '建立视点', durationSeconds: 8, timingReason: '连续行动',
  camera: { shotSize: '中景', lens: '35mm', movement: '后退', composition: '人和门', cameraZone: '门侧', movePurpose: '保持动作可见' } });

describe('连续覆盖组约束', () => {
  it('门南侧开拍要求在收费规划前检查；通道名字精确且该侧有人物候选才成立', () => {
    const text = '1-1 雨棚 夜 外\n人物：甲\n△玻璃门通向门厅。甲站在玻璃门南侧。';
    const f = planningSources(text);
    const spatialLayout = { geometryVersion: 2, spaces: [{ id: 'r', name: '联合布景', sceneIds: ['ep-scene-1'] }],
      floorAreas: [{ id: 'floor', spaceId: 'r', x: 10, y: 40, width: 80, height: 50, note: '地面错误全部在门北' }],
      anchors: [{ id: 'door', spaceId: 'r', name: '玻璃门', kind: 'portal', x: 40, y: 30, width: 10, height: 2, blocksSight: false, provenance: 'script', sourceIds: [f[0].id], note: '原文门' }], assumptions: [] };
    const body = { scenes: [scenes[0]], coveragePlan: [group(f.map(s => s.id))], spatialLayout };
    expect(() => parseShootingStrategy(JSON.stringify(body), text, true, true)).toThrow('没有该侧人物候选');
    spatialLayout.floorAreas[0] = { ...spatialLayout.floorAreas[0], y: 5, height: 85 };
    expect(() => parseShootingStrategy(JSON.stringify(body), text, true, true)).not.toThrow();
    expect(parseShootingStrategy(JSON.stringify(body), text, true, true).spatialLayout?.siteSelection).toBe('semantic-v5');
    const legacy = { ...body, spatialLayout: { ...spatialLayout, siteSelection: 'semantic-v2' } };
    expect(parseShootingStrategy(JSON.stringify(legacy), text, true, false).spatialLayout?.siteSelection).toBe('semantic-v2');
    expect(parseShootingStrategy(JSON.stringify(legacy), text, true, true).spatialLayout?.siteSelection).toBe('semantic-v5');
    expect(parseShootingStrategy(JSON.stringify(legacy), text, true, true, 'semantic-v2').spatialLayout?.siteSelection).toBe('semantic-v2');
    const validLayout = parseShootingStrategy(JSON.stringify(body), text, true, true).spatialLayout!;
    const camera = semanticSiteCatalog(validLayout, spatialSites(validLayout)).find(s => s.role === 'camera')!;
    for (const endpoint of [`${camera.selectionId}，x=${camera.x}，y=${camera.y}`, `${camera.selectionId}(${camera.x},${camera.y})`, `${camera.selectionId}，坐标x=${camera.x}，y=${camera.y}`, `${camera.selectionId}，坐标：x=${camera.x}，y=${camera.y}`]) {
      const valid = { ...body, coveragePlan: [{ ...body.coveragePlan[0], cameraStart: endpoint }] };
      expect(() => parseShootingStrategy(JSON.stringify(valid), text, true, true)).not.toThrow();
      const wrong = { ...valid, coveragePlan: [{ ...valid.coveragePlan[0], cameraStart: endpoint.replace(`${camera.x}`, `${camera.x + 1}`) }] };
      expect(() => parseShootingStrategy(JSON.stringify(wrong), text, true, true)).toThrow('旧编号不能套新坐标');
    }
    const unknown = { ...body, coveragePlan: [{ ...body.coveragePlan[0], cameraStart: 'C999' }] };
    expect(() => parseShootingStrategy(JSON.stringify(unknown), text, true, true)).toThrow('不在当前');
    const multiple = { ...body, coveragePlan: [{ ...body.coveragePlan[0], cameraStart: `${camera.selectionId}，坐标x=${camera.x + 1}，y=${camera.y}`, cameraEnd: 'C999' }] };
    expect(() => parseShootingStrategy(JSON.stringify(multiple), text, true, true)).toThrow(/cameraStart[\s\S]*cameraEnd/);
    const other = semanticSiteCatalog(validLayout, spatialSites(validLayout)).find(s => s.role === 'camera' && s.selectionId !== camera.selectionId)!;
    const mismatched = { ...body, coveragePlan: [{ ...body.coveragePlan[0], cameraStart: `${other.selectionId}，坐标x=${camera.x}，y=${camera.y}` }] };
    expect(() => parseShootingStrategy(JSON.stringify(mismatched), text, true, true)).toThrow(`在当前目录对应${camera.selectionId}`);
    expect(mismatched.coveragePlan[0].cameraStart).toContain(other.selectionId);
    spatialLayout.anchors[0].name = '玻璃门门洞';
    expect(() => parseShootingStrategy(JSON.stringify(body), text, true, true)).toThrow('名称不在所引原文');
    expect(() => parseShootingStrategy(JSON.stringify(body), text, true, false)).not.toThrow();
  });
  it('旧策略可读，新生成策略必须有覆盖组', () => {
    expect(parseShootingStrategy(JSON.stringify({ scenes }), source).coveragePlan).toBeUndefined();
    expect(() => parseShootingStrategy(JSON.stringify({ scenes }), source, true)).toThrow('缺少连续覆盖组');
  });
  it.each([ids.slice(1), [...ids, ids[0]], [...ids].reverse(), ['unknown']].map(sourceIds => ({ sourceIds })))('遗漏、重复、乱序、未知不能成为拍摄边界', ({ sourceIds }) => {
    expect(() => parseShootingStrategy(JSON.stringify({ scenes, coveragePlan: [group(sourceIds)] }), source, true)).toThrow('按序恰好覆盖一次');
  });
  it('跨场头的连续行动可同组，不因标题强制切镜', () => {
    const strategy = parseShootingStrategy(JSON.stringify({ scenes, coveragePlan: [group(ids)] }), source, true);
    const plan = parseShotPlan(JSON.stringify({ shots: [shot(ids)] }), source, director, '16:9', 'cloud', 'p', '2026-12-06T00:00:00Z', strategy);
    expect(plan.shots).toHaveLength(1); expect(plan.shots[0].openingSceneId).not.toBe(plan.shots[0].endSceneId);
  });
  it('保留每条原文仍不能把先行连续组拆碎或随意合组', () => {
    const parse = (coveragePlan: ReturnType<typeof group>[], shots: ReturnType<typeof shot>[]) => parseShotPlan(JSON.stringify({ shots }), source, director, '16:9', 'cloud', 'p', '2026-12-06T00:00:00Z', { scenes, coveragePlan });
    expect(() => parse([group(ids)], [shot(ids.slice(0, 1)), shot(ids.slice(1))])).toThrow('连续覆盖组不一致');
    expect(() => parse([group(ids.slice(0, 1)), group(ids.slice(1))], [shot(ids)])).toThrow('连续覆盖组不一致');
  });
  it('允许有依据的纯观察组，但不能借用尚未出现的后文', () => {
    const coveragePlan = [group(ids.slice(0, 1)), group([], [ids[0]]), group(ids.slice(1))];
    expect(parseShootingStrategy(JSON.stringify({ scenes, coveragePlan }), source, true).coveragePlan).toHaveLength(3);
    expect(() => parseShootingStrategy(JSON.stringify({ scenes, coveragePlan: [group([], [ids.at(-1)!]), group(ids)] }), source, true)).toThrow('尚未建立');
    expect(() => parseShootingStrategy(JSON.stringify({ scenes, coveragePlan: [group([]), group(ids)] }), source, true)).toThrow('缺少observationRefs');
  });
});
