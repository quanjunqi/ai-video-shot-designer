import { openingViewEvidence, endingViewEvidence } from './shot-camera-contract';
import { fixedCameraCrossingEvidence, frameSiteEvidence } from './frame-site-evidence';
import type { ShootingStrategy } from '@/types/shot-planning';
import type { BlockingProposal } from './shot-spatial-proposal';

/** Necessary endpoint conditions, not a FOV or dynamic occlusion solver. */
export function strategyOccupancyEvidence(strategy: ShootingStrategy, blocking: BlockingProposal) {
  const layout = strategy.spatialLayout;
  if (!layout || strategy.cameraContract !== 'camera-intent-v1') return [];
  return (strategy.coveragePlan ?? []).map((group, i) => {
    const intent = group.cameraIntent, marks = blocking.groups[i];
    if (!intent || !marks || marks.groupIndex !== i + 1) throw new Error('结构化机位与人物覆盖组未完整对应，不能跳过前置核对');
    const route = { cameraPath: intent.path, actors: marks.actors, lookAtAnchorIds: [], note: '策略与人物端点核对' };
    const sceneIds = [marks.openingSceneId, marks.endSceneId];
    const endpoints = (['opening', 'ending'] as const).map(endpoint => {
      const view = endpoint === 'opening' ? intent.start : intent.end;
      const evidence = endpoint === 'opening' ? openingViewEvidence(layout, route, view) : endingViewEvidence(layout, route, view);
      const rays = frameSiteEvidence(layout, marks.actors, view, sceneIds);
      return { endpoint, camera: { x: view.x, y: view.y }, direction: view.direction,
        targets: view.visibleCharacters.map(name => {
          const target = evidence.targets.find(t => t.id === name);
          const ray = rays.find(a => a.name === name)?.[endpoint];
          return { name, forward: target?.forward ?? [], right: target?.right ?? [], wallIds: ray?.wallIds ?? [] };
        }) };
    });
    const issues = endpoints.flatMap(e => e.targets.flatMap(t => [
      ...(t.forward.length && t.forward[1] < -1e-6 ? [`${e.endpoint}「${t.name}」在声明光轴背面，forward=${t.forward[1]}`] : []),
      ...(t.forward.length && t.forward[1] >= -1e-6 && t.forward[1] <= 1e-6 ? [`${e.endpoint}「${t.name}」端点中心未在声明光轴前方，forward=${t.forward[1]}；侧面边界不能作为显式入画依据，未证明人体完全不可见`] : []),
      ...(t.wallIds.length ? [`${e.endpoint}「${t.name}」二维端点射线穿明确遮挡墙${JSON.stringify(t.wallIds)}，需重订摄影或补足可核依据，不宣称三维完全不可见`] : []),
    ]));
    const crossings = fixedCameraCrossingEvidence(route);
    if (crossings.length) issues.push('固定机位位于人物起止连线内部，缺中途路径/高度依据，不能只改末光轴放行；连线不证明实测碰撞');
    return { groupIndex: i + 1, endpoints, crossings, issues };
  });
}

export function assertStrategyOccupancy(strategy: ShootingStrategy, blocking: BlockingProposal) {
  const evidence = strategyOccupancyEvidence(strategy, blocking), conflicts = evidence.filter(e => e.issues.length);
  if (conflicts.length) throw new Error(`策略机位与人物起止占位前置核对未通过：${JSON.stringify(conflicts)}。摄影尚未提交；先修策略cameraIntent及相关说明，不挪人、不删真实入画职责，不自动改输出。这里只查双端前半平面/已声明墙体射线及固定机位连线风险，未检查FOV、动态门扇/人体或实际表演`);
  return evidence;
}
