import type { ShotCard } from '@/types';
import { sameJson } from './scene-look-persistence';

/** 按原有动作行拆镜，不改写或复制动作；对白/后期注记保留在后半镜。 */
export function splitDirectingShot(cards: ShotCard[], shotId: string, boundary: number, openingSceneId: string): ShotCard[] {
  const card = cards.find(card => card.id === shotId);
  if (!card || card.sourceSplit || !Number.isInteger(boundary) || boundary < 1 || boundary >= card.event.steps.length) throw new Error('请选择未拆分镜头中两个动作段之间的边界');
  const scene = cards.find(card => card.sceneId === openingSceneId);
  if (!scene) throw new Error('开拍场景必须来自本集已有场景');
  const generation = card.storyboardReview?.generation;
  if (generation && !generation.published && [generation.start, generation.end].some(frame => ['submitting', 'unknown', 'running'].includes(frame.status))) throw new Error('本镜存在进行中或提交未知的图片任务，请先查询原任务');
  const secondId = `${card.id}-part-2`;
  if (cards.some(item => item.id === secondId)) throw new Error('拆镜ID已存在，请先重新读取');
  const registry = card.storyboardReview?.designDraft?.registry ?? card.propContinuity?.registry;
  const create = (second: boolean): ShotCard => {
    const steps = card.event.steps.slice(second ? boundary : 0, second ? undefined : boundary);
    const location = second ? card : scene;
    const characters = second ? card.world.characters : scene.world.characters;
    return {
      ...card, id: second ? secondId : card.id,
      sourceSplit: { shotId: card.id, from: second ? boundary : 0, to: second ? card.event.steps.length : boundary, total: card.event.steps.length },
      sceneId: location.sceneId, sceneLabel: location.sceneLabel,
      base: { ...card.base, location: location.base.location, storyTime: location.base.storyTime,
        estSeconds: Math.max(1, second ? Math.ceil(card.base.estSeconds / 2) : Math.floor(card.base.estSeconds / 2)) },
      refs: { ...card.refs, scene: location.base.location, endScene: !second && scene.sceneId !== card.sceneId ? card.base.location : undefined, characters: characters.map(ch => ch.name), props: [] },
      world: { ...card.world, characters: characters.map(ch => ({ ...ch, position: '', facing: '', headFacing: '', gaze: '', bodyState: '', visibility: undefined, entryAction: undefined })), props: [], sceneState: '', lightingState: '' },
      propContinuity: undefined, characterPresence: undefined,
      event: { ...card.event, main: steps[0], steps, endPose: '' },
      acting: { ...card.acting, dialog: second ? card.acting.dialog : [] },
      camera: { ...card.camera, cameraZone: '' },
      causal: { ...card.causal, endState: '' },
      storyboardReview: { revisions: second ? [] : card.storyboardReview?.revisions ?? [], ...(registry ? { designDraft: { registry } } : {}) },
      scriptAnnotations: second ? card.scriptAnnotations : undefined,
      status: 'AWAITING_USER', checklist: card.checklist.map(item => ({ ...item, ok: false })),
    };
  };
  return cards.flatMap(item => item.id === shotId ? [create(false), create(true)] : [item]).map((item, i) => ({ ...item, index: i + 1 }));
}

/** 整集重设计保留已拆分计划，仅在当前剧本仍精确覆盖全部动作/对白时复用。 */
export function reuseDirectingSplitPlan(generated: ShotCard[], existing: ShotCard[]): ShotCard[] {
  if (!existing.some(card => card.sourceSplit)) return generated;
  const identities = generated.map(card => card.id);
  if (existing.some(card => !identities.includes(card.sourceSplit?.shotId ?? card.id))) throw new Error('拆镜依据已变化，请先核对原文与镜头计划');
  for (const source of generated) {
    const parts = existing.filter(card => (card.sourceSplit?.shotId ?? card.id) === source.id);
    if (!parts.length || !sameJson(parts.flatMap(card => card.event.steps), source.event.steps)
      || !sameJson(parts.flatMap(card => card.acting.dialog), source.acting.dialog)) throw new Error('拆镜动作或对白未完整覆盖当前原文，请先核对镜头计划');
    if (parts.some(card => card.sourceSplit)) {
      if (parts.length !== 2 || parts[0].sourceSplit?.from !== 0 || parts[0].sourceSplit?.to !== parts[1].sourceSplit?.from || parts[1].sourceSplit?.to !== source.event.steps.length
        || parts.some(card => {
          const split = card.sourceSplit;
          return !split || split.total !== source.event.steps.length || !Number.isInteger(split.from) || !Number.isInteger(split.to)
            || split.from < 0 || split.to <= split.from || split.to > split.total
            || !sameJson(card.event.steps, source.event.steps.slice(split.from, split.to));
        })) throw new Error('拆镜边界存在重叠或缺口');
    }
  }
  const order = existing.map(card => card.sourceSplit?.shotId ?? card.id);
  if (order.some((id, i) => i > 0 && identities.indexOf(id) < identities.indexOf(order[i - 1]))) throw new Error('拆镜顺序与原文不一致');
  return existing;
}
