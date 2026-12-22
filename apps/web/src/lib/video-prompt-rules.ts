import type { ShotCard } from '@/types';
import type { VideoReference } from '@/lib/shot-video';
import { dialogueSource } from '@/lib/dialogue-source';

/** 剧本/镜头卡中允许的唯一台词原文；不把人物后面的动作当作台词。 */
export const VIDEO_SPEECH_RULES = [
  '【发声边界】只有 <d> 标签内的台词原文可以发声，按标明的说话人依次说出，不增删、不改写、不抢话。',
  '标签外的一切均为制作指令或画面描述，禁止朗读动作、环境、人物姓名、镜头说明、订单信息；禁止新增旁白。',
  '【口型归属】仅正在说话的现场角色对自己的台词口型；其他人物闭口聆听。电话、手机、广播及画外声不分配给现场角色口型。',
  '【禁止叠字】禁止字幕、解说文字、悬浮订单信息、水印和台标。剧情所需订单信息仅在手机屏幕内呈现，禁止朗读。',
].join('\n');

export function cleanVideoSound(value?: string): string {
  return (value ?? '').split(/[；;]/).map((part) => part.trim())
    .filter((part) => part && !/待(?:导演)?补充|待填写|可编辑|对白环境音|^动作音效$|^无$|^N\/A$/i.test(part))
    .join('；');
}

export function speakerName(value: string): string {
  return value.replace(/[（(][^）)]*[）)]/g, '').trim();
}

export function dialogueText(line: string): string {
  const text = line.trim();
  const pairs: Record<string, string> = { '“': '”', '「': '」', '『': '』', '"': '"' };
  return text.length > 1 && pairs[text[0]] === text.at(-1) ? text.slice(1, -1).trim() : text;
}

export function videoDialogue(card: ShotCard, subjects?: string[]): string {
  const lines = card.acting.dialog.filter((dialog) => dialog.line?.trim()).map((dialog) => {
    const name = speakerName(dialog.speaker);
    const onscreen = card.world.characters.some((character) => character.name.trim() === name);
    // “林小满（对着手机）”仍是现场角色；只用说话人主体判断设备声源。
    const device = /手机|电话|对讲机|广播|收音机|扬声器/.test(name);
    const voice = dialogueSource(dialog.speaker, dialog.tone);
    const offscreen = device || !onscreen || voice !== 'onscreen';
    const source = voice === 'inner' ? '内心独白，保留已在画面的角色，现场人物全部闭口，不对这句口型'
      : device ? '设备传出的画外声，现场人物全部闭口聆听，不对这句口型'
      : offscreen ? '画外声，不新增出镜人物，现场人物全部闭口聆听，不对这句口型'
        : '现场角色发声，仅该角色对这句口型，其他人物闭口聆听';
    const tone = cleanVideoSound(dialog.tone);
    const subjectIndex = offscreen ? -1 : subjects?.indexOf(name) ?? -1;
    const binding = subjectIndex >= 0 ? `（<Subject ${subjectIndex + 1}>）` : '';
    return `发声者=${dialog.speaker}${binding}；声源=${source}${tone ? `；语气=${tone}` : ''}：<d>[Chinese]${dialogueText(dialog.line)}</d>`;
  });
  return lines.length ? lines.join('\n') : '无对白、无旁白；所有现场人物不发声，仅保留环境与实际动作音效。';
}

/** 不猜 Picture 编号；只有真正提交的素材才有编号。 */
export function videoReferenceDescription(references: VideoReference[]): string {
  return references.map((ref, index) => {
    const rule = ref.kind === 'first_frame'
      ? '起始构图参考：开头保持该图景别、机位、人物站位和道具状态；只保留当前镜头明确在场的人物'
      : ref.kind === 'last_frame'
        ? '收尾构图参考：完成本片段动作后再到达该构图，不得提前展示或替代中间动作'
        : ref.kind === 'character'
          ? '角色身份参考：只绑定该人物的脸、发型、服装与体型，不复制背景、构图或其他人物'
          : ref.kind === 'scene' ? '场景参考：只参考当前场景空间和材质，本镜光源和材质本色按镜头卡，不复制人物'
            : ref.kind === 'style' ? '画面质感参考：只约束曝光、明暗对比、饱和度、纹理与成像质感，不复制人物、道具、姿态或构图；本镜光源和材质本色按镜头卡'
            : '辅助外观参考，不新增人物或剧情';
    const style = ref.styleReferenceName ? `；兼作画面质感·${ref.styleReferenceName}：只约束曝光、明暗对比、饱和度、纹理与成像质感，本镜光源和材质本色按镜头卡，不复制人物、道具、姿态或构图` : '';
    return `<Picture ${index + 1}> = ${ref.name}；${rule}${style}。`;
  }).join('\n');
}
