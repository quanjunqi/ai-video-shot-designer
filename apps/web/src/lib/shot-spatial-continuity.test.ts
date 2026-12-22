import { describe, expect, it } from 'vitest';
import { assertActorPlanContinuity } from './shot-spatial-continuity';
import { planningSources } from './shot-planning';
import type { SceneSpatialLayout } from './scene-spatial';
import type { PlannedShot } from '@/types/shot-planning';

const layout: SceneSpatialLayout = {
  spaces: [{ id: 'shop', name: '联合布景', sceneIds: ['ep-scene-1', 'ep-scene-2'] }],
  anchors: [], assumptions: [],
};
function fixture(opening: string) {
  const sources = planningSources(`第一集\n1-1 店内 日 内\n人物：甲\n△甲站在柜台内侧。\n1-2 门外 日 外\n人物：甲\n△${opening}\n△甲站在门外。`);
  const shots: Pick<PlannedShot, 'openingSceneId' | 'endSceneId' | 'sourceIds' | 'spatialRoute'>[] = ['ep-scene-1', 'ep-scene-2'].map((scene, i) => {
    const ids = sources.filter(s => s.sceneId === scene).map(s => s.id);
    return { openingSceneId: scene, endSceneId: scene, sourceIds: ids, spatialRoute: {
      cameraPath: [], lookAtAnchorIds: [], note: '验证场间初态',
      actors: [{ name: '甲', presence: 'onsite', openingSiteId: i ? 'site-65-55' : 'site-35-25',
        endingSiteId: i ? 'site-65-55' : 'site-35-25', sourceIds: ids, movementSourceIds: [], note: '原文站位' }],
    } };
  });
  return { sources, shots };
}
describe('场间明确初态与连续站位', () => {
  it('同布景新场第一动作行的具名站位允许省略场间移动', () => {
    const f = fixture('玻璃门敞开着。甲站在门外，双手空着。');
    expect(() => assertActorPlanContinuity(layout, f.shots, f.sources)).not.toThrow();
    f.shots[1].spatialRoute!.actors![0].sourceIds = [];
    expect(() => assertActorPlanContinuity(layout, f.shots, f.sources)).toThrow('未承接');
  });
  it.each(['甲走到门外。', '玻璃门敞开着。', '甲站在柜台内侧后走到门外。'])('不以标题、后文站位或移动倒灌开拍：%s', opening => {
    const f = fixture(opening);
    f.shots[1].spatialRoute!.actors![0].movementSourceIds = [f.shots[1].sourceIds[0]];
    expect(() => assertActorPlanContinuity(layout, f.shots, f.sources)).toThrow('未承接');
  });
  it('同场明确站位仍不得覆盖前镜收尾，新场初态也不豁免镜内移动依据', () => {
    const f = fixture('甲站在门外。');
    const actor = f.shots[1].spatialRoute!.actors![0];
    actor.endingSiteId = 'site-75-55';
    expect(() => assertActorPlanContinuity(layout, f.shots, f.sources)).toThrow('缺少本镜动作');
    f.shots[1].openingSceneId = 'ep-scene-1';
    expect(() => assertActorPlanContinuity(layout, f.shots, f.sources)).toThrow('未承接');
  });
});
