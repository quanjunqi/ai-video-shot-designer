import type { ProjectCharacter } from '@/types';

/**
 * 角色立绘 prompt 组装。
 *
 * 为什么单独抽出来：之前 prompt 是「分镜派生」时写死在资产上的，
 * 只有「角色名，角色立绘设定图, 四视图…」这一套模板，四张图只差名字，
 * 生成出来自然是同一张脸（跟班甲/跟班乙/老周/陈默长得一模一样就是这个原因）。
 *
 * 现在改为「生成时按当前角色档案组装」：档案里有什么就写什么；
 * 档案是空的就明确要求按身份构造独特外形，并压掉"复制脸"。
 */

const VIEW_TEMPLATE = [
  '四视图身份资产：正面全身、90度侧面全身、背面全身、正面胸部以上脸部特写',
  '完整服装造型，细节清晰',
  '中性表情基线',
  '纯白色背景，Studio Lighting，无阴影，专业设定图风格',
  '双脚完全入镜，绝不裁切，横向多视图无分割线呈现',
];

const BASE_NEGATIVE = [
  'low quality, blurry, distorted, deformed, watermark, text, signature',
  'extra fingers, missing fingers, fused fingers, too many fingers',
  'bad anatomy, bad proportions, missing limbs, extra limbs',
  'cropped, out of frame, cut off',
  'ugly, duplicate, morbid, mutilated',
  'shadow, dark background, cluttered background',
  'dynamic pose, action scene, environment, props',
];

/** 同脸/同设计的压制词：这是"角色全都长一样"的直接对策。 */
const ANTI_CLONE_NEGATIVE = [
  'same face as other characters, identical character design, clone face, twin, reused character design',
  'generic face, same hairstyle as another character, uniform appearance',
];

type Profile = Partial<ProjectCharacter>;

type Slot = [label: string, value: string | undefined];

function filled(slots: Slot[]): string[] {
  return slots
    .filter(([, value]) => typeof value === 'string' && value.trim().length > 0)
    .map(([label, value]) => (label ? `${label}：${value!.trim()}` : value!.trim()));
}

function normalizeAge(age?: string): string | undefined {
  const value = age?.trim();
  if (!value) return undefined;
  return /^\d+$/.test(value) ? `${value}岁` : value;
}

/** 外貌：先定人（性别/年龄/身份/脸/发型/体型），后定衣。 */
export function describeAppearance(profile: Profile): string[] {
  return filled([
    ['性别', profile.gender],
    ['年龄', normalizeAge(profile.age)],
    ['身份', profile.identity],
    ['体型', profile.bodyType],
    ['发型', profile.hairstyle],
    ['发色', profile.hairColor],
    ['瞳色', profile.eyeColor],
    ['脸部特征', profile.facialFeatures],
    ['特殊标记', profile.specialMarks],
    ['肤质', profile.skinTexture],
  ]);
}

export function describeOutfit(profile: Profile): string[] {
  return filled([
    ['上装', profile.top],
    ['下装', profile.bottom],
    ['鞋子', profile.shoes],
    ['服装风格', profile.clothingStyle],
    ['配饰', profile.accessories],
  ]);
}

export interface CharacterPromptResult {
  prompt: string;
  negativePrompt: string;
  /** 档案里是否有任何可用于区分外形的字段。 */
  hasAppearance: boolean;
}

/**
 * 决定"这张脸对不对"的必填字段。缺了这些，出图必然是模型随手编的。
 *
 * 只留三项是有意的：性别（画错性别是最刺眼的错）、发型（正脸辨识度）、上装（第一眼认人）。
 * 年龄/身份/体型缺失只会让画面更泛，不至于"不是这个人"，所以只提示不拦——
 * 拦太多会让「我有设定却点不动生成」变成新的阻塞点。
 */
export const KEY_PROFILE_FIELDS: Array<{ key: keyof ProjectCharacter; label: string }> = [
  { key: 'gender', label: '性别' },
  { key: 'hairstyle', label: '发型' },
  { key: 'top', label: '上装' },
];

/** 建议补但不拦生成的字段：补上画面更像这个人，缺了只是更泛。 */
export const SUGGESTED_PROFILE_FIELDS: Array<{ key: keyof ProjectCharacter; label: string }> = [
  { key: 'age', label: '年龄' },
  { key: 'identity', label: '身份' },
  { key: 'bodyType', label: '体型' },
];

/** 返回缺失的必填字段名（中文标签），用于抽屉里逐字段高亮与拦截生成。 */
export function missingKeyFields(profile?: Profile | null): string[] {
  if (!profile) return KEY_PROFILE_FIELDS.map((f) => f.label);
  return KEY_PROFILE_FIELDS.filter((f) => !String(profile[f.key] ?? '').trim()).map((f) => f.label);
}

/** 返回缺失的建议字段名：只提示，不拦。 */
export function missingSuggestedFields(profile?: Profile | null): string[] {
  if (!profile) return [];
  return SUGGESTED_PROFILE_FIELDS.filter((f) => !String(profile[f.key] ?? '').trim()).map((f) => f.label);
}

/** 档案快照：跟着版本一起存，用来回答「这一版是按哪份设定画的」。 */
export function buildProfileSnapshot(profile?: Profile | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!profile) return out;
  Object.entries(profile as Record<string, unknown>).forEach(([key, value]) => {
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
  });
  return out;
}

/** 快照的一句话摘要（版本历史里展示）。 */
export function snapshotSummary(snapshot?: Record<string, string> | null): string {
  if (!snapshot) return '';
  return ['gender', 'age', 'hairstyle', 'top', 'shoes']
    .map((key) => snapshot[key])
    .filter(Boolean)
    .join(' · ');
}

/**
 * 这一版提示词里有没有档案设定。
 *
 * 空档案时代生成的版本只有「角色名，角色立绘设定图, 四视图…」，没有「外貌设定」这一段，
 * 画出来必然是模型随手编的脸。这类版本必须能被一眼认出来，否则用户会以为
 * 「设定已经改了、链路却没生效」——实际上只是这一版早于档案。
 */
export function promptHasProfile(prompt?: string | null): boolean {
  return Boolean(prompt && prompt.includes('外貌设定'));
}

export function buildCharacterPrompt(name: string, profile?: Profile | null): CharacterPromptResult {
  const gender = profile?.gender?.trim();
  // 性别写进第一句：只放在后面的「外貌设定」里时，模型经常把它当成可有可无的修饰，
  // 档案写「女」还是画出一个男的（沈雾那次就是这样）。
  const parts: string[] = [gender ? `${name}（${gender}）` : name, '角色立绘设定图'];

  const appearance = profile ? describeAppearance(profile) : [];
  const outfit = profile ? describeOutfit(profile) : [];

  if (gender) {
    const subject = gender === '女' ? '一名女性' : gender === '男' ? '一名男性' : `${gender}角色`;
    parts.push(`画面主体是${subject}，性别与年龄层次不得改变`);
  }
  if (appearance.length > 0) parts.push(`外貌设定：${appearance.join('，')}`);
  if (outfit.length > 0) parts.push(`服装设定：${outfit.join('，')}`);

  parts.push(...VIEW_TEMPLATE);

  if (appearance.length === 0 && outfit.length === 0) {
    // 没有任何外形信息：要求"造"一个有辨识度的人，而不是套默认脸。
    parts.push(
      '按角色身份与年龄层次构造有辨识度的个人外形：脸型、五官比例、发型、体型、服装至少四项给出明确选择',
      '不使用通用路人脸，不与同片其他角色共用同一套外形设计',
    );
  } else {
    parts.push('五官、年龄、体型、发型与同片其他角色明显不同，禁止复用同一张脸');
  }

  return {
    prompt: parts.filter(Boolean).join(', '),
    negativePrompt: [...BASE_NEGATIVE, ...ANTI_CLONE_NEGATIVE].join(', '),
    hasAppearance: appearance.length > 0 || outfit.length > 0,
  };
}
