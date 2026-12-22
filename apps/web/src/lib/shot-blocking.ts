import type { ShotCard } from '@/types';
import { assertPropContinuity } from './prop-continuity';
import { assertCharacterEntrances, visibleAtStart, visibleOpeningProps } from './character-presence';
import { assertSpatialApproved, describeSpatialBinding, validateSpatialRoute } from './scene-spatial';
import { describeActorMarks, resolveSpatialOccupancy } from './scene-occupancy';
import { assertSpatialView } from './scene-view';
import { concealedPocketPropNames } from './prop-reference-identity';

const PLACEHOLDERS = new Set([
  '正常', '整洁', '衣着整洁', '无', '起势（初始姿态）', '执行核心动作', '完成并定格',
  '核心动作完成后画面定格', '角色停留在动作结束姿态', '镜头开始时即进入事件',
]);

function detail(value?: string): string {
  const text = value?.trim() ?? '';
  return PLACEHOLDERS.has(text) ? '' : text;
}

/** 静帧和视频共用同一份开拍调度，不把参考立绘的正脸姿态当成表演。 */
export function describeShotBlocking(card: ShotCard, includeSpatialEvidence = true, propPresentation: 'full' | 'image' = 'full'): string {
  const characters = visibleAtStart(card).map((c) => [
    c.name,
    detail(c.position) && `站位：${c.position}`,
    detail(c.facing) && `身体朝向：${c.facing}`,
    detail(c.headFacing) && `头部朝向：${c.headFacing}`,
    detail(c.gaze) && `视线目标：${c.gaze}`,
    detail(c.bodyState) && `开拍姿态：${c.bodyState}`,
  ].filter(Boolean).join('，'));
  const concealed = propPresentation === 'image' ? concealedPocketPropNames(card, 'start') : new Set<string>();
  const props = visibleOpeningProps(card).map((p) => concealed.has(p.name)
    ? [p.name, detail(p.holder) && `持有者：${p.holder}`, detail(p.position) && `位置：${p.position}`, '袋内不示，不画物体或外露部分'].filter(Boolean).join('，')
    : [
    p.name, detail(p.holder) && `持有者：${p.holder}`, detail(p.position) && `位置：${p.position}`,
    detail(p.state), detail(p.intact),
  ].filter(Boolean).join('，'));
  return [...characters, ...props,
    includeSpatialEvidence && describeSpatialBinding(card.planning?.spatialBinding, card.planning ? [card.planning.openingSceneId] : undefined),
    includeSpatialEvidence && describeActorMarks(card.planning?.spatialRoute, 'opening'),
  ].filter(Boolean).join('；');
}

/** 只编译真实动作；保留导演顺序、完成判据及收尾，不补编剧本。 */
export function describeShotAction(card: ShotCard): string {
  const steps = (card.event.steps ?? []).map(detail).filter(Boolean);
  return [
    `主事件：${card.event.main}`,
    detail(card.event.trigger) && `触发：${card.event.trigger}`,
    steps.length && `依序完成：${steps.map((step, i) => `${i + 1}. ${step}`).join('；')}`,
    detail(card.event.complete) && `完成标志：${card.event.complete}`,
    detail(card.event.endPose) && `收尾姿态：${card.event.endPose}`,
    describeSpatialBinding(card.planning?.spatialBinding, card.planning ? [card.planning.openingSceneId, card.planning.endSceneId] : undefined),
    describeActorMarks(card.planning?.spatialRoute),
  ].filter(Boolean).join('\n');
}

/** 未设计的空间不能靠模型猜；旧模板组合需导演重新设计，明确正面设计仍可拍。 */
export function assertShotBlocking(cards: ShotCard[]): void {
  assertPropContinuity(cards);
  for (const card of cards) {
    assertSpatialApproved(card.planning?.spatialBinding);
    if (card.planning?.spatialBinding) {
      if (!card.planning.spatialRoute) throw new Error('镜头缺少共享布局机位路径');
      validateSpatialRoute(card.planning.spatialBinding.layout, card.planning.spatialRoute);
      resolveSpatialOccupancy(card.planning.spatialBinding.layout, card.planning.spatialRoute, undefined, undefined, [card.planning.openingSceneId, card.planning.endSceneId]);
      assertSpatialView(card.planning.spatialBinding.layout, { ...card.planning, camera: card.camera });
      for (const actor of card.planning.spatialRoute.actors ?? []) {
        const character = card.world.characters.find(c => c.name === actor.name);
        const excluded = card.characterPresence?.excluded.some(c => c.name === actor.name);
        if (actor.presence === 'absent' ? Boolean(character) : actor.presence === 'enters' ? !character || character.visibility !== 'enters_later' : !character && !excluded) throw new Error(`人物${actor.name}实际调度与已审占位入场时点不一致`);
      }
      if (card.planning.spatialRoute.actors && card.world.characters.some(c => !card.planning!.spatialRoute!.actors!.some(a => a.name === c.name))) throw new Error('实际调度新增了无占位依据的人物');
    }
    assertCharacterEntrances(card);
    if (!card.world.characters.length && card.refs.characters.length) {
      throw new Error(`镜头 ${card.index} 在场人物尚未设计：角色参考存在，但现场调度为空`);
    }
    for (const c of card.world.characters) {
      const legacy = c.facing === '朝向镜头前方' && c.headFacing === '与身体一致'
        && ['看向对话对象', '看向前景', '看向前景道具'].includes(c.gaze)
        && !detail(c.bodyState);
      const missing = ![c.position, c.facing, c.headFacing, c.gaze, c.bodyState].every((value) => detail(value));
      if (legacy || missing) {
        throw new Error(`镜头 ${card.index}「${c.name}」调度尚未设计：请填写具体站位、身体朝向、头向、视线目标和开拍姿态，再生成静帧或视频`);
      }
    }
    if (card.world.characters.length && !detail(card.camera.cameraZone)) {
      throw new Error(`镜头 ${card.index} 机位尚未设计：请填写摄影机所在区域`);
    }
  }
}
