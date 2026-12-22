import { describe, expect, it } from 'vitest';
import { cameraIntentOptions, strategyCameraEvidence, strategyRevisionContext } from './shooting-strategy-context';
import { describeFrameSites } from './frame-site-evidence';
import { spatialSiteOptions } from './scene-occupancy';
import { sceneSpatialSchema } from './scene-spatial';
import rainLayout from './rain-site-layout.fixture.json';
import type { ShootingStrategy } from '@/types/shot-planning';

describe('策略空间意图与摄影编号分工', () => {
  const layout = sceneSpatialSchema.parse(rainLayout);
  it('历史C按原版目录展开，保留原结果与原文ID，未知编号不猜点', () => {
    const strategy: ShootingStrategy = { spatialLayout: { ...layout, siteSelection: 'semantic-v2' }, scenes: [], coveragePlan: [
      { sourceIds: ['s1-l1-p1'], cutInReason: '建立', cameraStart: 'C12，坐标(35,85)', cameraEnd: 'C999', route: 'C12固定', occlusion: '未验证' },
    ] };
    const original = JSON.stringify(strategy), context = strategyRevisionContext(strategy);
    expect(context.coveragePlan?.[0].cameraStart).toBe('历史机位坐标(35,85)，坐标(35,85)');
    expect(context.coveragePlan?.[0].cameraEnd).toContain('无法解码的历史机位编号C999');
    expect(context.coveragePlan?.[0].sourceIds).toEqual(['s1-l1-p1']);
    expect(JSON.stringify(strategy)).toBe(original);
    const current = strategyRevisionContext({ ...strategy, spatialLayout: { ...layout, siteSelection: 'semantic-v3' } });
    expect(current.coveragePlan?.[0].cameraStart).toContain('历史机位坐标(60,60)');
  });
  it('无编号坐标/连接与当前摄影目录同源，不把不连通的门内外地面桥接', () => {
    const current = { ...layout, siteSelection: 'semantic-v3' as const };
    const cameras = spatialSiteOptions(current).filter(s => s.role === 'camera');
    const positions = cameraIntentOptions(current);
    expect(positions).toHaveLength(cameras.length);
    expect(JSON.stringify(positions)).not.toMatch(/"(?:id|nextCameraIds)"|"C\d+"/);
    cameras.forEach((c, i) => {
      expect(positions[i].position).toEqual({ x: c.x, y: c.y });
      expect(positions[i].nextPositions).toEqual((c.nextCameraIds ?? []).map(id => {
        const other = cameras.find(s => s.id === id)!;
        return { x: other.x, y: other.y };
      }));
    });
    const north = positions.find(s => s.position.x === 50 && s.position.y === 60)!;
    expect(north.nextPositions).not.toContainEqual({ x: 50, y: 40 });
  });
  it('仅在同一布局已明确绑定时去除重复快照，历史机位仍按原布局解码', () => {
    const strategy: ShootingStrategy = { spatialLayout: { ...layout, siteSelection: 'semantic-v2' }, scenes: [], coveragePlan: [
      { sourceIds: ['s1-l1-p1'], cutInReason: '建立', cameraStart: 'C12', cameraEnd: 'C12', route: '固定', occlusion: '未验证' },
    ] };
    const original = JSON.stringify(strategy);
    const bound = structuredClone(strategy.spatialLayout!);
    const context = strategyRevisionContext(strategy, bound);
    expect(context).not.toHaveProperty('spatialLayout');
    expect(context).toHaveProperty('layoutSource');
    expect(context.coveragePlan?.[0].cameraStart).toBe('历史机位坐标(35,85)');
    expect(strategyRevisionContext(strategy)).toHaveProperty('spatialLayout');
    expect(strategyRevisionContext(strategy, { ...bound, assumptions: [...bound.assumptions, '另一个设计假设'] })).toHaveProperty('spatialLayout');
    expect(JSON.stringify(strategy)).toBe(original);
  });
  it('紧凑表格能逐项还原全部机位/设施方位和说明，保留marker及边界判定', () => {
    const current = { ...layout, siteSelection: 'semantic-v3' as const };
    const sceneIds = current.spaces.flatMap(space => space.sceneIds);
    const full = describeFrameSites(current, [], sceneIds);
    const table = strategyCameraEvidence(current, sceneIds);
    const restored = table.sites.map(site => ({
      x: site.position[0], y: site.position[1],
      anchors: site.relations.map(([index, siteXRelativeToAnchor, siteYRelativeToAnchor]) => {
        const [anchorId, name] = table.anchors[index];
        return { anchorId, name, siteXRelativeToAnchor, siteYRelativeToAnchor,
          statement: `机位相对「${name}」：${siteXRelativeToAnchor}、${siteYRelativeToAnchor}，不是设施相对机位的方向` };
      }),
    }));
    expect(restored).toEqual(full.map(({ x, y, anchors }) => ({ x, y, anchors })));
    expect(full.every(site => !site.actors.length && !site.actorRayOverlaps.length && !site.actorCameraCrossings.length)).toBe(true);
    expect(table.anchors.map(([id]) => id)).toContain(current.anchors.find(anchor => anchor.kind === 'marker')!.id);
    expect(table.sites.flatMap(site => site.relations).some(([, x, y]) => x === 'X范围内' || y === 'Y范围内')).toBe(true);
    expect(JSON.stringify(table).length).toBeLessThan(JSON.stringify(full).length / 2);
  });
  it('表格仍按场景范围筛选，没有当前空间候选时不编造机位', () => {
    expect(strategyCameraEvidence(layout, ['不存在的场景']).sites).toEqual([]);
    expect(strategyCameraEvidence(layout, ['不存在的场景']).anchors).toEqual([]);
  });
});
