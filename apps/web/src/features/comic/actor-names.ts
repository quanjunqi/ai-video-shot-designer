// 从分镜里认出「谁算一个角色」。
//
// 只看 world.characters 会漏人：分镜世界状态要求「开拍瞬间在场」，而某些存在只以
// 说话人身份出现（对白 speaker 带语气标注，如「老周（叹气）」「铜钱（声音清晰）」）。
// 判定口径与产品一致：**有台词、有主动行为、出现在场次人物表 → 角色**。
// 这里负责把说话人归一成角色名，并排除旁白/系统提示/群体这类不该单独建资产的名字。
import type { ShotCard } from '@/types';

/** 去掉说话人后面的语气/媒介标注：「铜钱（声音清晰）」→「铜钱」 */
export function stripSpeakerNote(raw: string): string {
  return raw.replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, '').trim();
}

/** 不是角色：旁白、系统提示、音效、字幕等叙述性说话人 */
const NON_ACTOR_KEYWORDS = ['旁白', '画外音', '内心独白', '字幕', '系统', '音效', '背景声', '广播', 'OS', 'VO'];

export function isNonActorName(name: string): boolean {
  return NON_ACTOR_KEYWORDS.some((kw) => name.includes(kw));
}

/** 一镜里出场/有台词的角色名（去重、保持出现顺序） */
export function collectActorNames(shot: ShotCard, isGroupCharacter: (name: string) => boolean = () => false): string[] {
  const names: string[] = [];
  const push = (raw: string) => {
    const name = stripSpeakerNote(raw);
    if (!name || isNonActorName(name) || isGroupCharacter(name)) return;
    if (!names.includes(name)) names.push(name);
  };
  shot.world?.characters?.forEach((c) => push(c.name));
  shot.acting?.dialog?.forEach((d) => push(d.speaker));
  return names;
}
