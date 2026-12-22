// 从分镜里认出「谁算一个角色」。
//
// 只看 world.characters 会漏人：分镜世界状态要求「开拍瞬间在场」，而某些存在只以
// 说话人身份出现（对白 speaker 带语气标注，如「老周（叹气）」「铜钱（声音清晰）」）。
// 判定口径与产品一致：**有台词、有主动行为、出现在场次人物表 → 角色**。
// 这里负责把说话人归一成角色名，并排除旁白/系统提示/群体这类不该单独建资产的名字。
import type { ShotCard } from '@/types';
import { dialogueSource } from '@/lib/dialogue-source';

/** 去掉说话人后面的语气/媒介标注：「铜钱（声音清晰）」→「铜钱」 */
export function stripSpeakerNote(raw: string): string {
  return raw.replace(/[（(][^）)]*[）)]/g, '').replace(/\s+/g, '').trim();
}

/** 不是角色：旁白、系统提示、音效、字幕等叙述性说话人 */
const NON_ACTOR_KEYWORDS = ['旁白', '画外音', '内心独白', '字幕', '系统', '音效', '背景声', '广播', 'OS', 'VO'];

// 说话人写的是「物」而不是人：剧本里常见「手机（沙哑男声）：……」这种写法，
// 表示声音从手机里传出来，说话的人其实在电话另一头。这类名字不能建角色资产，
// 否则角色库会冒出一张「手机」的四视图。同理还有对讲机、收音机、喇叭等媒介。
const NON_HUMAN_KEYWORDS = [
  '手机', '电话', '话筒', '麦克风', '收音机', '对讲机', '电视', '音响', '音箱',
  '喇叭', '耳机', '门铃', '铃声', '录音', '播放器', '屏幕', '显示器', '微信', '短信',
];

export function isNonActorName(name: string): boolean {
  return [...NON_ACTOR_KEYWORDS, ...NON_HUMAN_KEYWORDS].some((kw) => name.includes(kw));
}

/** 一镜里出场/有台词的角色名（去重、保持出现顺序）
 * isPropName：已登记为道具的名字（如「铜钱」），即使有台词也不当角色。 */
export function collectActorNames(
  shot: ShotCard,
  isGroupCharacter: (name: string) => boolean = () => false,
  isPropName: (name: string) => boolean = () => false,
): string[] {
  const names: string[] = [];
  const push = (raw: string) => {
    const name = stripSpeakerNote(raw);
    if (!name || isNonActorName(name) || isGroupCharacter(name) || isPropName(name)) return;
    if (!names.includes(name)) names.push(name);
  };
  shot.world?.characters?.forEach((c) => push(c.name));
  // 声音身份继续保留在对白；只有声音媒介的角色不因此派生立绘。
  // 已明确列在 world 的人物由上面保留，同名录音不会把现场人物移除。
  shot.acting?.dialog?.forEach((d) => {
    if (dialogueSource(d.speaker, d.tone) !== 'onscreen') return;
    push(d.speaker);
  });
  return names;
}
