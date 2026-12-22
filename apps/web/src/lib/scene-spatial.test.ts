import { describe, expect, it } from 'vitest';
import { assertSpatialApproved, assertSpatialReferencesCurrent, describeSpatialBinding, sceneSpatialKey, sceneSpatialReferences, validateSceneSpatial, validateSpatialRoute, type SceneSpatialLayout } from './scene-spatial';
import type { Asset } from '@/types';
import { videoAsset } from './__fixtures__/video';

const facts = [{ id: 'f1', sceneId: 's1', location: '店内' }, { id: 'f2', sceneId: 's2', location: '店内' }];
const layout = (): SceneSpatialLayout => ({ spaces: [{ id: 'room', name: '店内', sceneIds: ['s1', 's2'] }], anchors: [
  { id: 'wall', spaceId: 'room', name: '隔墙', kind: 'solid', x: 40, y: 20, width: 10, height: 60, blocksSight: true, provenance: 'script', sourceIds: ['f1'], note: '尺寸为设计假设' },
  { id: 'door', spaceId: 'room', name: '门', kind: 'portal', x: 80, y: 45, width: 5, height: 10, blocksSight: false, provenance: 'design', sourceIds: [], note: '设计位置' },
], assumptions: ['尺寸不是实测'] });
const asset = (): Asset => ({ ...videoAsset('店内', 'scene'), id: 'a', description: '木门', prompt: '自然光' });

describe('统一空间布局与保守二维几何', () => {
  it('同一地点跨场复用同一空间，设计假设明确保留', () => {
    expect(() => validateSceneSpatial(layout(), facts)).not.toThrow();
    const l = layout(); l.spaces = [{ id: 'r1', name: '店', sceneIds: ['s1'] }, { id: 'r2', name: '店', sceneIds: ['s2'] }];
    expect(() => validateSceneSpatial(l, facts)).toThrow('同一地点');
  });
  it.each([['s1'], ['s1', 's2', 's2'], ['s1', 's2', 'unknown']])('拒绝场次漏重或未知 %j', (...sceneIds) => {
    const l = layout(); l.spaces[0].sceneIds = sceneIds;
    expect(() => validateSceneSpatial(l, facts)).toThrow('场次缺失');
  });
  it('拒绝无证据原文锚点、外场引用、重复ID和越界尺寸', () => {
    for (const mutate of [
      (l: SceneSpatialLayout) => { l.anchors[0].sourceIds = []; },
      (l: SceneSpatialLayout) => { l.anchors[0].sourceIds = ['foreign']; },
      (l: SceneSpatialLayout) => { l.anchors[1].id = 'wall'; },
      (l: SceneSpatialLayout) => { l.anchors[0].width = 80; },
    ]) { const l = layout(); mutate(l); expect(() => validateSceneSpatial(l, facts)).toThrow(); }
  });
  it('端点在墙外仍拒绝穿墙线段，触边也拒绝；真实绕行可过', () => {
    for (let y = 20; y <= 80; y++) expect(() => validateSpatialRoute(layout(), { cameraPath: [{ x: 10, y }, { x: 90, y }], lookAtAnchorIds: [], note: '穿越' })).toThrow('穿过');
    expect(() => validateSpatialRoute(layout(), { cameraPath: [{ x: 45, y: 50 }], lookAtAnchorIds: [], note: '墙内' })).toThrow();
    expect(() => validateSpatialRoute(layout(), { cameraPath: [{ x: 10, y: 50 }, { x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 50 }], lookAtAnchorIds: ['door'], note: '绕行' })).not.toThrow();
  });
  it('高墙遮挡拒绝，低桌不推断遮挡；移动后可见不误拒绝', () => {
    const route = { cameraPath: [{ x: 10, y: 50 }], lookAtAnchorIds: ['door'], note: '看门' };
    expect(() => validateSpatialRoute(layout(), route)).toThrow('视线被');
    const l = layout(); l.anchors[0].blocksSight = false;
    expect(() => validateSpatialRoute(l, route)).not.toThrow();
    expect(() => validateSpatialRoute(layout(), { ...route, cameraPath: [{ x: 10, y: 50 }, { x: 10, y: 5 }, { x: 90, y: 5 }] })).not.toThrow();
    expect(() => validateSpatialRoute(l, { ...route, lookAtAnchorIds: ['unknown'] })).toThrow('未知');
  });
  it('未核对不可下游使用，布局任何变化令批准失效', () => {
    const l = layout(), binding = { layout: l, approvedKey: sceneSpatialKey(l) };
    expect(() => assertSpatialApproved({ layout: l })).toThrow('尚未核对');
    expect(describeSpatialBinding(binding, ['s1'])).toContain('隔墙');
    expect(describeSpatialBinding(binding, ['other'])).not.toContain('隔墙');
    l.anchors[0].x++;
    expect(() => describeSpatialBinding(binding)).toThrow('已改版');
    expect(describeSpatialBinding()).toBe('');
  });
  it('大柜台中心被隔板挡住不等于整张柜台不可见', () => {
    const l = layout(); l.anchors[1] = { ...l.anchors[1], id: 'counter', x: 70, y: 5, width: 20, height: 90 };
    expect(() => validateSpatialRoute(l, { cameraPath: [{ x: 10, y: 5 }], lookAtAnchorIds: ['counter'], note: '只需局部柜台入画' })).not.toThrow();
  });
  it('资产文字、版本、摘要与状态变化使旧绑定失效，无关人像不影响', () => {
    const a = asset(), binding = { layout: layout(), references: sceneSpatialReferences([a], 'p', 'e'), projectId: 'p', episodeId: 'e' };
    expect(() => assertSpatialReferencesCurrent(binding, [a, { ...a, kind: 'character' }])).not.toThrow();
    for (const patch of [{ description: '铁门' }, { currentVersion: 2 }, { status: 'failed' }, { versions: [{ ...a.versions[0], sha256: 'changed' }] }]) {
      expect(() => assertSpatialReferencesCurrent(binding, [{ ...a, ...patch } as Asset])).toThrow('资产已变化');
    }
    expect(sceneSpatialReferences([{ ...a, id: 'z' }, a], 'p', 'e').map(r => r.id)).toEqual(['a', 'z']);
  });
});
