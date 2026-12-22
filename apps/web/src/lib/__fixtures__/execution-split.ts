import { videoCard } from './video';
import { planningSources } from '../shot-planning';
import type { ExecutionPart } from '@/types/execution-split';
export const splitSource = '第一集\n1-1 实验室 日 内\n人物：林小满、焦叔\n△林小满看向焦叔。\n焦叔：先核对颜色。\n△林小满俯身查看。\n林小满：标签呢？';
export function splitFixture() {
  const facts = planningSources(splitSource);
  const card = videoCard(); card.base = { ...card.base, estSeconds: 16, location: '实验室' };
  card.sceneId = 'ep-scene-1'; card.sceneLabel = '实验室'; card.refs.scene = '实验室';
  card.world.characters = card.world.characters.map((c, i) => ({ ...c, position: i ? '工作台北侧' : '工作台南侧', facing: i ? '朝南' : '朝北', headFacing: '朝向对方', gaze: i ? '林小满' : '焦叔', bodyState: '站立' }));
  card.camera = { ...card.camera, movement: '固定机位，摄影机不移动。' };
  card.event = { main: '观察与问话', steps: facts.filter(f => f.kind === 'action').map(f => f.text), trigger: '开场', complete: '问完标签', endPose: '林小满俯身看台面，焦叔保持站立' };
  card.acting.dialog = facts.filter(f => f.kind === 'dialogue').map(f => ({ speaker: f.speaker!, line: f.text, tone: '' }));
  card.planning = { sourceIds: facts.map(f => f.id), openingSceneId: 'ep-scene-1', endSceneId: 'ep-scene-1', screenAction: card.event.main,
    durationSeconds: 16, timingReason: '动作和问答', narrativeBeat: '观察', purpose: '看清动作', audienceInfo: '确认', visualFocus: '人物', cutReason: '开场', camera: card.camera,
    spatialRoute: { cameraPath: [{ x: 10, y: 10 }], lookAtAnchorIds: [], note: '固定' } };
  const endCharacters = card.world.characters.map(({ name, facing, headFacing, gaze, bodyState, emotion }) => ({ name, facing, headFacing, gaze, bodyState, emotion: emotion || '专注' }));
  const parts: ExecutionPart[] = [
    { sourceIds: facts.slice(0, 2).map(f => f.id), durationSeconds: 8, timing: [], timingReason: '抬头观察和对白完整完成', endPose: '焦叔说完提醒，林小满尚未俯身', endCharacters },
    { sourceIds: facts.slice(2).map(f => f.id), durationSeconds: 8, timing: [], timingReason: '俯身查看和发问', endPose: '林小满俯身看台面并问完标签', endCharacters: endCharacters.map(c => c.name === '林小满' ? { ...c, bodyState: '俯身查看台面' } : c) },
  ];
  for (const part of parts) part.timing = part.sourceIds.map(id => ({ sourceIds: [id], seconds: part.durationSeconds / part.sourceIds.length }));
  return { card, parts, facts };
}
