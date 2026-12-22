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
import { describeShotBlocking } from '@/lib/shot-blocking';
import { visibleAtStart, visibleOpeningProps } from '@/lib/character-presence';
import { concealedPocketPropNames, describePropReferenceIdentity } from './prop-reference-identity';

/** Site labels are audit references, not visible image instructions. Keep their surrounding prose. */
export function visibleFrameText(text: string): string {
  return text
    .replace(/[（(]\s*site-\d+-\d+\s*[）)]/g, '')
    .replace(/\bsite-\d+-\d+\b/g, '')
    .replace(/([，,；;])\s*[，,；;]+/g, '$1');
}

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

/** 一张参考图在上游的「身份」：网关图片契约只有 reference_image_urls（没有 role 字段），
 * 模型不知道第几张是人物、第几张是场景，所以必须在提示词里点名绑定。 */
export interface ReferenceCaption {
  index: number;
  kind: 'character' | 'scene' | 'prop' | string;
  name: string;
  styleReferenceName?: string;
}

const KIND_CN: Record<string, string> = { character: '人物', scene: '场景', prop: '道具', style: '画面质感', layout: '本时点构图', material: '材质采样' };

const REFERENCE_RULES: Record<string, string> = {
  character: '脸型、发型、服装以这张为准，不复制参考站姿或视线',
  scene: '空间结构、材质、陈设以这张为准，不照搬参考机位',
  prop: '固定外形、材质和本色以这张为准；持握、位置、正反面及当前状态以本镜开拍调度为准',
  style: '只约束曝光、明暗对比、饱和度、纹理与成像质感，不复制人物、道具数量、姿态或构图；本场光源和材质本色仍按镜头卡',
  layout: '参考当前时点的机位透视、取景、人物朝向及人与道具接触和遮挡关系；身份服装与道具外形分别看独立参考，姿态、持物及门窗开关必须符合当前时点镜头卡，不复制草图标记或未入画人物；普通参考不是硬性几何控制',
  material: '只取材质本色、纹理、曝光和成像质感，不复制完整房间布局、机位、人物、道具、分格或文字；灯光方向及当前光色以镜头卡为准',
};

export function storyboardReferenceCaption(ref: ReferenceCaption, pose: 'start' | 'end'): string {
  const rule = REFERENCE_RULES[ref.kind] ?? '只作辅助参考，不覆盖当前时点调度';
  return `图${ref.index}=${KIND_CN[ref.kind] ?? ref.kind}·${ref.name}；${pose === 'end' ? rule.replace(/开拍/g, '结束') : rule}`;
}

function referenceLine(refs: ReferenceCaption[]): string {
  if (!refs.length) return '';
  const items = refs.map((r) => {
    const kind = KIND_CN[r.kind] ?? r.kind ?? '参考';
    const rule = REFERENCE_RULES[r.kind] ?? '只作为辅助参考，不覆盖本镜开拍调度';
    const style = r.styleReferenceName ? `；兼作画面质感·${r.styleReferenceName}：${REFERENCE_RULES.style}` : '';
    return `参考图${r.index}=${kind}·${r.name}（${rule}${style}）`;
  });
  return `【参考图】${items.join('；')}；参考身份不等于当前入画，画面人物仅以开拍调度为准，不新增人物`;
}

/**
 * 生成静帧提示词。只描述「这一帧画面上有什么」，不写时间码、不写运镜、不写声音。
 *
 * @param cards 该片段覆盖的镜头卡（按时间顺序；静帧取第一卡的开拍状态）
 * @param shotType 片段景别（Shot.shotType，可能是英文简写或空）
 * @param references 与本次 reference_image_urls 同序的参考图身份（有就点名，没有就不写）
 */
export function buildKeyframePrompt(
  cards: ShotCard[],
  shotType: string,
  references: ReferenceCaption[] = [],
): string {
  const first = cards[0];
  if (!first) return '';

  const size = normalizedShotSize(first.camera?.shotSize || shotType);
  const characters = visibleAtStart(first);
  const entering = first.world.characters.filter(ch => ch.visibility === 'enters_later');
  const names = characters.map((character) => character.name).filter(Boolean);
  const scene = clean(first.refs?.scene) || clean(first.base?.location);
  const openingPropNames = new Set(visibleOpeningProps(first).map(p => p.name));
  const hiddenProps = new Set((first.world.props ?? []).filter(p => !openingPropNames.has(p.name)).map(p => p.name));
  const concealed = concealedPocketPropNames(first, 'start');
  const props = [...new Set((first.refs?.props ?? []).map(clean).filter(name => name && !hiddenProps.has(name) && !concealed.has(name)))];

  // 主体：站位/朝向/神态/姿态/服装——同一张脸、同一个姿势的锚点。
  // 单人也保留开拍姿态，不能因为只有一个角色而丢掉其位置和动作状态。
  const perCharacter = characters
    .map((c) =>
      [
        clean(c.name),
        clean(c.emotion) && `神态${clean(c.emotion)}`,
        clean(c.costumeState) && clean(c.costumeState) !== '衣着整洁' ? `衣着${clean(c.costumeState)}` : '',
      ]
        .filter(Boolean)
        .join('，'),
    )
    .filter(Boolean);
  const subject = characters.length
    ? perCharacter.join('；')
    : names.length
      ? `${names.join('、')}（保持参考图同一张脸与同一套服装）`
      : '无人空镜';

  // 开拍状态来自 world 快照；不能把整段结尾的手机特写拿来当开场构图。
  const frozen = phrases(
    '本片段第一镜开拍瞬间，核心动作尚未完成，不提前呈现后续镜头',
    prefixed('表情：', first.acting?.expression),
    characters.some((character) => clean(character.gaze)) ? '' : prefixed('视线：', first.acting?.gaze),
  );

  const environment = phrases(
    scene,
    first.base?.storyTime,
    first.base?.weather,
    first.world?.sceneState,
    first.world?.timeState,
    first.world?.weatherState,
  );

  const light = phrases(
    prefixed('主光：', first.visual?.keyLight),
    first.visual?.quality,
    first.visual?.colorTemp,
    first.visual?.overallTone,
    first.visual?.weatherFx,
    prefixed('地面：', first.visual?.groundState),
  );

  const frameView = first.camera?.frameViews?.start;
  // Legacy combined prose cannot safely be split into endpoint facts.
  if (!frameView && /收尾|结束构图|结束时/.test(`${first.camera?.cameraZone} ${first.camera?.composition}`)) {
    throw new Error('开拍与收尾摄影说明混合，请先补齐独立起止构图 frameViews');
  }
  const camera = phrases(
    size,
    first.camera?.lens,
    prefixed('机位：', frameView?.cameraZone ?? first.camera?.cameraZone),
    frameView?.composition ?? first.camera?.composition,
  );

  const lines = [
    `漫剧单帧关键帧（still frame），${references.some(ref => ref.kind === 'style' || ref.styleReferenceName) ? '画面质感遵循指定质感参考' : '写实电影质感'}，4K，画面比例 ${clean(first.base?.ratio) || '16:9'}`,
    referenceLine(references),
    line('景别与机位', [...camera, '固定机位定格（静帧，无运动）']),
    line('主体', [subject]),
    // Explicit frame views carry the visual framing; layout JSON remains in validation/audit.
    line('开拍调度', [describeShotBlocking(first, !first.camera.frameViews, 'image')]),
    `【入画人数】${characters.length ? `共${characters.length}人：${names.map(name => `${name}仅一人`).join('；')}。同一人物的身份、站位、持物是同一人的描述，不分别画出替身或第二个身体。` : '0人，无人物、倒影或人形剪影。'}`,
    describePropReferenceIdentity(first, 'start'),
    entering.length ? `【未入画人物】${entering.map(ch => `${ch.name}开拍不入画`).join('；')}；不得提前展示其身体、服装或随身物品，参考图仅留给后续视频身份。` : '',
    '【动作起点】只画开拍调度中的当前世界快照；事件触发、后续动作步骤和完成状态均留给视频，不提前画出。',
    line('定格瞬间', frozen),
    line('环境', environment),
    line('光线', light),
    props.length ? `【道具】${props.join('、')}（外形参考素材；数量、位置、持握和开关状态以本镜开拍调度为准）` : '',
    `【画面要求】单一画面、主体清晰、人物比例与五官正常、${references.some(ref => ref.kind === 'style' || ref.styleReferenceName) ? '纹理与成像质感遵循质感参考' : '皮肤与布料质感真实'}、无分屏无边框`,
    '【姿态依据】角色参考图只用于身份和服装；身体、头部与视线按开拍调度，不复制立绘的正面站姿。',
    '【禁止】画面文字/字幕/水印/台标、多格漫画、拼图、多余人物、手指与肢体错位、塑料感',
  ];
  const prompt = lines.filter(Boolean).join('\n');
  return first.camera.frameViews ? visibleFrameText(prompt) : prompt;
}


