// EXPORTS: buildKeyframePrompt
//
// 静帧（关键帧）提示词：这是一个**图片模型**的输入，不是视频模型的六段式契约。
// 视频提示词写的是「时间轴上的动作」（00:00-00:08, camera push in, diegetic sound…），
// 照抄给图片模型只会得到一堆与画面无关的词，还会诱发模型自己编机位、编人物。
//
// 这里按摄影指导的写法组织：景别/机位 → 主体与表演定格 → 环境 → 光线 → 构图风格 → 负面约束。
// 全部来自镜头卡的真实字段；但镜头卡里混着大量模板默认值（"正常""无特殊天气""保持基线神态"
// "环境光稳定""衣着整洁"），这些词对图片模型没有信息量，反而稀释有效描述——统一清洗掉，
// 缺什么就不写什么，不用套话填空。
import type { ShotCard } from '@/types';

/** 景别中文映射：镜头卡里可能存中英混写，统一成摄影用语。 */
const SHOT_SIZE: Record<string, string> = {
  'extreme close-up': '大特写',
  'close-up': '特写',
  'medium close-up': '近景',
  medium: '中景',
  'medium shot': '中景',
  'medium full shot': '中全景',
  'full shot': '全景',
  'wide shot': '远景',
  'long shot': '大远景',
  'over-the-shoulder': '过肩镜头',
  特写: '特写',
  近景: '近景',
  中景: '中景',
  全景: '全景',
  远景: '远景',
  大远景: '大远景',
  过肩: '过肩镜头',
};

/** 模板占位值：不是画面信息，写进去只会让模型平均化。 */
const VOID_VALUES = new Set([
  '无',
  '没有',
  '无特殊天气',
  '正常',
  '标准',
  '一般',
  '默认',
  '环境光稳定',
  '保持基线神态',
  '神态变化',
  '角色停留在动作结束姿态',
  '初始布局',
  '项目全局风格',
  '整洁',
  '衣着整洁',
  '（可编辑）',
  '可编辑',
]);

/** 带标签的短语：值本身没信息时整段不要，避免出现「表情，」这种半截话。
 * 值内部的冒号拍平成逗号（「点状光源主导：歪脖灯」→「点状光源主导，歪脖灯」），
 * 但保留标签自己的冒号——之前在 clean() 里全局拍平，把「机位：」也变成了「机位，」。 */
function prefixed(prefix: string, raw: string | undefined): string {
  const s = clean(raw).replace(/：/g, '，');
  return s ? `${prefix}${s}` : '';
}

function clean(raw: string | undefined): string {
  const s = (raw ?? '')
    .replace(/（可编辑）/g, '')
    .replace(/^[\s，,、]+|[\s，,、]+$/g, '')
    .trim();
  if (!s) return '';
  if (VOID_VALUES.has(s)) return '';
  return s;
}

/** 拆成短语数组，去空、去占位、去重复、去掉被更长项包含的短项（"柔光" vs "柔光，冷色调"）。 */
function phrases(...raw: (string | undefined | null)[]): string[] {
  const out: string[] = [];
  for (const item of raw) {
    for (const part of (item ?? '').split(/[，,；;、]/)) {
      const s = clean(part);
      // 「「旧城区·高架桥下」初始布局」这类把模板状态写进句子的，整段丢掉
      if (!s || /初始布局|布置未变|保持默认/.test(s) || out.includes(s)) continue;
      out.push(s);
    }
  }
  return out;
}

function line(label: string, parts: string[]): string {
  return parts.length ? `【${label}】${parts.join('，')}` : '';
}

function normalizedShotSize(raw: string): string {
  const key = (raw ?? '').trim().toLowerCase();
  return SHOT_SIZE[key] ?? clean(raw);
}

/** 站位/朝向：卡片里常写「画面左侧」「朝向镜头前方」，收成一句能直接画出来的话。 */
function placement(position?: string, facing?: string): string {
  const p = clean(position);
  const f = clean(facing).replace(/朝向镜头前方|面向镜头前方/g, '面向镜头');
  return [p, f].filter(Boolean).join('，');
}

/** 一张参考图在上游的「身份」：网关图片契约只有 reference_image_urls（没有 role 字段），
 * 模型不知道第几张是人物、第几张是场景，所以必须在提示词里点名绑定。 */
export interface ReferenceCaption {
  index: number;
  kind: 'character' | 'scene' | 'prop' | string;
  name: string;
}

const KIND_CN: Record<string, string> = { character: '人物', scene: '场景', prop: '道具' };

function referenceLine(refs: ReferenceCaption[]): string {
  if (!refs.length) return '';
  const items = refs.map((r) => {
    const kind = KIND_CN[r.kind] ?? r.kind ?? '参考';
    const rule =
      r.kind === 'character'
        ? '脸型、发型、服装以这张为准'
        : r.kind === 'scene'
          ? '空间结构、材质、陈设以这张为准'
          : '外形与持握关系以这张为准';
    return `参考图${r.index}=${kind}·${r.name}（${rule}）`;
  });
  return `【参考图】${items.join('；')}；除参考图中的角色外不新增人物`;
}

/**
 * 生成静帧提示词。只描述「这一帧画面上有什么」，不写时间码、不写运镜、不写声音。
 *
 * @param cards 该片段覆盖的镜头卡（按时间顺序；静帧取最后一卡的收尾画面）
 * @param shotType 片段景别（Shot.shotType，可能是英文简写或空）
 * @param references 与本次 reference_image_urls 同序的参考图身份（有就点名，没有就不写）
 */
export function buildKeyframePrompt(
  cards: ShotCard[],
  shotType: string,
  references: ReferenceCaption[] = [],
): string {
  const last = cards[cards.length - 1];
  if (!last) return '';

  const size = normalizedShotSize(last.camera?.shotSize || shotType);
  const characters = last.world?.characters ?? [];
  const names = [...new Set(cards.flatMap((c) => c.refs?.characters ?? []))];
  const scene = clean(last.refs?.scene) || clean(last.base?.location);
  const props = [...new Set(cards.flatMap((c) => c.refs?.props ?? []).map(clean).filter(Boolean))];

  // 主体：站位/朝向/神态/姿态/服装——同一张脸、同一个姿势的锚点。
  // 只在数据真的区分了两个角色时才逐人写；否则合并成「A、B 同框（保持参考图同一张脸与服装）」。
  const perCharacter = characters
    .map((c) =>
      [
        clean(c.name),
        placement(c.position, c.facing),
        clean(c.emotion) && `神态${clean(c.emotion)}`,
        clean(c.bodyState),
        clean(c.costumeState) && clean(c.costumeState) !== '衣着整洁' ? `衣着${clean(c.costumeState)}` : '',
      ]
        .filter(Boolean)
        .join('，'),
    )
    .filter(Boolean);
  const distinct = new Set(
    characters.map((c) => [clean(c.position), clean(c.facing), clean(c.emotion), clean(c.bodyState)].join('|')),
  );
  const subject = characters.length
    ? distinct.size > 1
      ? perCharacter.join('；')
      : `${names.join('、') || '人物'}同框（保持参考图同一张脸与同一套服装）`
    : names.length
      ? `${names.join('、')}（保持参考图同一张脸与同一套服装）`
      : '无人空镜';

  // 定格瞬间：静帧是时间轴上的一个点，取事件收尾姿态/表情/视线，不写动作过程
  const frozen = phrases(
    last.event?.endPose || last.causal?.endState,
    prefixed('表情：', last.acting?.expression),
    prefixed('视线：', last.acting?.gaze),
  );

  const environment = phrases(
    scene,
    last.base?.storyTime,
    last.base?.weather,
    last.world?.sceneState,
    last.world?.timeState,
    last.world?.weatherState,
  );

  const light = phrases(
    prefixed('主光：', last.visual?.keyLight),
    last.visual?.quality,
    last.visual?.colorTemp,
    last.visual?.overallTone,
    last.visual?.weatherFx,
    prefixed('地面：', last.visual?.groundState),
  );

  const camera = phrases(
    size,
    last.camera?.lens,
    prefixed('机位：', last.camera?.cameraZone),
    last.camera?.composition,
  );

  const lines = [
    `漫剧单帧关键帧（still frame），写实电影质感，4K，画面比例 ${clean(last.base?.ratio) || '16:9'}`,
    referenceLine(references),
    line('景别与机位', [...camera, '固定机位定格（静帧，无运动）']),
    line('主体', [subject]),
    line('定格瞬间', frozen),
    line('环境', environment),
    line('光线', light),
    props.length ? `【道具】${props.join('、')}（位置与持握关系与参考图一致）` : '',
    '【画面要求】单一画面、主体清晰、人物比例与五官正常、皮肤与布料质感真实、无分屏无边框',
    '【禁止】画面文字/字幕/水印/台标、多格漫画、拼图、多余人物、手指与肢体错位、塑料感',
  ];
  return lines.filter(Boolean).join('\n');
}


