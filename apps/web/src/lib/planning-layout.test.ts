import { describe, expect, it, vi } from 'vitest';
import { buildPlanningLayoutPrompt, parsePlanningLayout } from './planning-layout';
import { createPlanningSession, generateReviewedShotPlan } from './shot-planning-runner';

const source = '1-1 屋内 夜 内\n人物：甲\n△甲站在屋内。';
const director = { themeAndConflict: { theme: '观察', coreConflict: '选择' }, keySceneFocus: [{ scene: '1-1', directorIntent: '连续' }] };
const layout = { geometryVersion: 2, spaces: [{ id: 'r', name: '屋', sceneIds: ['ep-scene-1'] }],
  floorAreas: [{ id: 'f', spaceId: 'r', x: 0, y: 0, width: 100, height: 100, note: '设计地面' }], anchors: [], assumptions: ['尺寸待核对'] };
const response = JSON.stringify({ version: 'planning-layout-v1', spatialLayout: layout });
const input = { source, director, ratio: '16:9', modelCode: 'test', id: 'p', createdAt: '2026-12-17T00:00:00Z', spatialReferences: [] };

describe('先布局后摄影机目录', () => {
  it('接受完整布局，拒绝混入策略、重复场次与无法落脚的布局', () => {
    expect(parsePlanningLayout('```json\n' + response + '\n```', source)).toEqual({ ...layout, siteSelection: 'semantic-v5' });
    for (const body of [
      { version: 'planning-layout-v1', spatialLayout: layout, coveragePlan: [] },
      { version: 'planning-layout-v1', spatialLayout: { ...layout, spaces: [...layout.spaces, { ...layout.spaces[0], id: 'r2' }] } },
      { version: 'planning-layout-v1', spatialLayout: { ...layout, floorAreas: [{ ...layout.floorAreas[0], width: 1, height: 1 }] } },
    ]) expect(() => parsePlanningLayout(JSON.stringify(body), source)).toThrow();
    const prompt = buildPlanningLayoutPrompt(source, director, '16:9', []);
    expect(prompt).toContain('下一阶段才制定覆盖组');
    expect(prompt).toContain(source);
  });
  it('布局未知阻止后续收费；已返回布局复用且策略错键不被自动修复', async () => {
    const unknown = createPlanningSession(), unavailable = vi.fn().mockRejectedValue(new Error('提交未知'));
    await expect(generateReviewedShotPlan(input, unavailable, unknown)).rejects.toThrow('提交未知');
    await expect(generateReviewedShotPlan(input, unavailable, unknown)).rejects.toThrow('未重复发送');
    expect(unavailable).toHaveBeenCalledTimes(1);
    const session = createPlanningSession(), read = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce('{"layoutRef":{"version":"layout-ref-v1","key":"bad"}}');
    await expect(generateReviewedShotPlan(input, read, session)).rejects.toThrow('layout-ref-v1');
    expect(session.responses.size).toBe(2);
    const retry = vi.fn().mockResolvedValue('{"layoutRef":null}');
    await expect(generateReviewedShotPlan(input, retry, session)).rejects.toThrow('layout-ref-v1');
    expect(retry).toHaveBeenCalledTimes(1);
    expect(retry.mock.calls[0][0]).toContain('本轮共享布局生成的无编号机位表');
  });
});
