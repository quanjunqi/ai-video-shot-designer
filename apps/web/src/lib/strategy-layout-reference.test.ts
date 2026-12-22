import { describe, expect, it } from 'vitest';
import { bindStrategyLayout, layoutReferencePrompt } from './strategy-layout-reference';
import { buildShootingStrategyPrompt, parseShootingStrategy } from './shooting-strategy';
import { planningSources } from './shot-planning';
import { spatialSiteOptions } from './scene-occupancy';
import type { SceneSpatialLayout } from './scene-spatial';

const source = '1-1 屋内 夜 内\n人物：甲\n△甲站在屋内。';
const layout: SceneSpatialLayout = { geometryVersion: 2, siteSelection: 'semantic-v3', spaces: [{ id: 'r', name: '屋', sceneIds: ['ep-scene-1'] }],
  floorAreas: [{ id: 'f', spaceId: 'r', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }], anchors: [], assumptions: [] };
function wire(reference: unknown) {
  const p = spatialSiteOptions(layout).find(s => s.role === 'camera')!, point = { x: p.x, y: p.y };
  return { cameraContract: 'camera-intent-v1', layoutRef: reference,
    scenes: [{ sceneId: 'ep-scene-1', viewpoint: '观察', informationOrder: '原文', performanceRhythm: '自然', coverage: '连续', cutPolicy: '必要才切' }],
    coveragePlan: [{ sourceIds: planningSources(source).map(s => s.id), cutInReason: '建立', occlusion: '待核',
      cameraIntent: { start: { ...point, direction: '北', visibleCharacters: [] }, end: { ...point, direction: '北', visibleCharacters: [] }, path: [point] } }] };
}
describe('显式共享布局引用', () => {
  it('SHA256绑定快照，模型只引用，持久化完整快照仍可读', async () => {
    const original = structuredClone(layout), binding = await bindStrategyLayout(original);
    original.spaces[0].name = '后续编辑';
    expect(binding.layout.spaces[0].name).toBe('屋');
    expect(binding.reference.key).toMatch(/^[a-f0-9]{64}$/);
    expect((await bindStrategyLayout({ ...layout, spaces: [...layout.spaces] })).reference).toEqual(binding.reference);
    const compiled = parseShootingStrategy(JSON.stringify(wire(binding.reference)), source, true, true, 'semantic-v3', true, binding);
    expect(compiled.spatialLayout).toEqual(layout);
    expect(parseShootingStrategy(JSON.stringify(compiled), source, true)).toEqual(compiled);
    const changed = structuredClone(layout); changed.spaces[0].name = '另一布局';
    expect((await bindStrategyLayout(changed)).reference.key).not.toBe(binding.reference.key);
  });
  it('错键、缺键、混写布局及额外字段拒绝，不恢复错误输出', async () => {
    const binding = await bindStrategyLayout(layout);
    for (const payload of [wire({ ...binding.reference, key: '0'.repeat(64) }), wire(undefined),
      { ...wire(binding.reference), spatialLayout: layout }, { ...wire(binding.reference), other: true }]) {
      expect(() => parseShootingStrategy(JSON.stringify(payload), source, true, true, 'semantic-v3', true, binding)).toThrow('layout-ref-v1');
    }
  });
  it('引用模板明确只读，不再要求重新输出空间定义', async () => {
    const binding = await bindStrategyLayout(layout);
    const director = { themeAndConflict: { theme: '观察', coreConflict: '选择' }, keySceneFocus: [{ scene: '1-1', directorIntent: '连续' }] };
    const prompt = layoutReferencePrompt(buildShootingStrategyPrompt(source, director, '16:9', []), binding);
    const example = prompt.split('\n').find(l => l.startsWith('只返回一个完整JSON根对象'))!;
    expect(example).toContain('layout-ref-v1');
    expect(example).not.toContain('spatialLayout');
    expect(prompt).not.toContain('必须输出上述根对象里的spatialLayout');
    expect(prompt).toContain('不得输出spatialLayout');
  });
  it('引用正确但occlusion错层时报告字段路径，不误报布局引用或自动移动字段', async () => {
    const binding = await bindStrategyLayout(layout);
    const payload = wire(binding.reference);
    const group = payload.coveragePlan[0];
    const { occlusion, ...other } = group;
    const malformed = { ...payload, coveragePlan: [{ ...other, cameraIntent: { ...group.cameraIntent, occlusion } }] };
    const parse = () => parseShootingStrategy(JSON.stringify(malformed), source, true, true, 'semantic-v3', true, binding);
    expect(parse).toThrow('coveragePlan.0.occlusion');
    expect(parse).toThrow('coveragePlan.0.cameraIntent');
    expect(parse).not.toThrow('必须仅用匹配');
    expect(malformed.coveragePlan[0].cameraIntent.occlusion).toBe('待核');
    expect(parseShootingStrategy(JSON.stringify(payload), source, true, true, 'semantic-v3', true, binding).coveragePlan?.[0].occlusion).toBe('待核');
  });
});
