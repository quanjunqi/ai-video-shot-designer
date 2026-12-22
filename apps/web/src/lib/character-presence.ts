import type { ShotCard } from '@/types';
import { dialogueSource } from './dialogue-source';

type Character = ShotCard['world']['characters'][number];
export type CharacterDesign = Pick<Character, 'name' | 'position' | 'facing' | 'headFacing' | 'gaze' | 'bodyState' | 'visibility' | 'entryAction'>;

export function visibleAtStart(card: ShotCard): Character[] {
  return (card.world?.characters ?? []).filter(ch => ch.visibility !== 'enters_later');
}

/** 随未入画者持有或明确放在其随身容器内的物体，也不能提前漂浮在开场。 */
export function visibleOpeningProps(card: ShotCard): ShotCard['world']['props'] {
  const hidden = card.world.characters.filter(ch => ch.visibility === 'enters_later').map(ch => ch.name);
  return (card.world.props ?? []).filter(prop => !hidden.some(name => prop.holder === name || (prop.position ?? '').includes(name)));
}

export function assertCharacterEntrances(card: ShotCard): void {
  for (const ch of card.world.characters) {
    if (ch.visibility && !['visible', 'enters_later'].includes(ch.visibility)) throw new Error(`人物「${ch.name}」入画状态无效`);
    if (ch.visibility === 'enters_later') {
      if (!ch.entryAction || !ch.entryAction.includes(ch.name) || !card.event.steps.some(step => step.includes(ch.entryAction!))) {
        throw new Error(`人物「${ch.name}」入画动作必须引用本镜具名动作，不能借未来镜头`);
      }
    } else if (ch.entryAction) throw new Error(`人物「${ch.name}」开拍可见但又声明入画动作，请核对时点`);
  }
}

/** 候选完整分区：参与者或有原文证据的排除者，不能静默漏掉或新增。语义仍需独立原文复核。 */
export function applyCharacterPresence(card: ShotCard, designs: CharacterDesign[], excluded: { name: string; sourceQuote: string }[], source?: string): Character[] {
  const candidates = card.world.characters.map(ch => ch.name);
  // An explicit offscreen speaker may be reiterated as absent; it is never a visual candidate.
  const voiceOnly = excluded.filter(ch => !candidates.includes(ch.name) && card.acting.dialog.some(d =>
    d.speaker.replace(/[（(].*$/, '').trim() === ch.name && dialogueSource(d.speaker, d.tone) === 'offscreen'
    && ch.sourceQuote.includes(d.line)));
  const names = [...designs.map(ch => ch.name), ...excluded.filter(ch => !voiceOnly.includes(ch)).map(ch => ch.name)];
  const allNames = [...designs.map(ch => ch.name), ...excluded.map(ch => ch.name)];
  if (new Set(allNames).size !== allNames.length || names.length !== candidates.length || names.some(name => !candidates.includes(name))) {
    throw new Error(`镜头 ${card.index} 在场人物不匹配：候选必须完整分区，电话/画外人物不能加入现场`);
  }
  for (const ch of excluded) {
    if (!source?.includes(ch.sourceQuote) || !ch.sourceQuote.includes(ch.name)) throw new Error(`人物「${ch.name}」排除缺少逐字原文证据`);
    if (card.acting.dialog.some(d => d.speaker.replace(/[（(].*$/, '').trim() === ch.name && dialogueSource(d.speaker, d.tone) === 'onscreen')) {
      throw new Error(`人物「${ch.name}」有现场对白，不能从本镜删除`);
    }
  }
  const characters = designs.map(design => ({ ...card.world.characters.find(ch => ch.name === design.name)!, ...design }));
  assertCharacterEntrances({ ...card, world: { ...card.world, characters } });
  return characters;
}

export function describeCharacterEntry(card: ShotCard): string {
  return card.world.characters.filter(ch => ch.visibility === 'enters_later')
    .map(ch => `${ch.name}开拍不入画；仅执行本镜动作「${ch.entryAction}」时进入画面，沿用其身份与服装，入画前不显示其身体或复制其立绘`).join('；');
}
