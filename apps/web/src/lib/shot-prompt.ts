// 单张镜头卡 → 交给视频模型的一段话。
// 分镜卡是"生产事实源"，但此前没有任何地方把它真拼成提示词：
// 单元阶段用的是"某某完成本段行动"的模板串，右边摘要也只是把字段再读一遍。
// 这里给出唯一的组装函数，右侧预览与后续视频任务共用，避免两处各拼一套。
import type { ShotCard } from '@/types';
import { describeCamera } from '@/lib/shot-camera';

/** 把镜头卡拼成一段可直接投喂视频模型的提示词。 */
export function buildShotPrompt(card: ShotCard): string {
  const who = card.world.characters.map((c) => c.name).filter(Boolean).join('、') || '空镜（无人物）';
  const parts: string[] = [
    `场景：${card.base.location}`,
    `人物：${who}`,
    `动作：${card.event.main}`,
    `镜头：${describeCamera(card.camera)}`,
  ];
  const emotion = [card.acting.emotion, card.acting.intensity].filter(Boolean).join('·');
  if (emotion) parts.push(`表演：${emotion}`);
  const light = [card.visual.keyLight, card.visual.colorTemp].filter(Boolean).join('·');
  if (light) parts.push(`光线：${light}`);
  if (card.acting.dialog.length > 0) {
    parts.push(`对白：${card.acting.dialog.map((d) => `${d.speaker}「${d.line}」`).join(' ')}`);
  }
  if (card.causal.endState) parts.push(`收尾状态：${card.causal.endState}`);
  return `${parts.join('；')}。`;
}
