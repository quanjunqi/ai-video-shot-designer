// 从剧本原文抽角色设定（文本模型）。
//
// 为什么要有这一步：角色立绘的提示词完全来自「角色档案」，档案空着的时候
// 提示词就只剩「林小满，角色立绘设定图, 四视图…」，模型只能自己编一张脸，
// 出来的人和剧本毫无关系。所以进角色阶段先想办法把档案从剧本里补出来。
//
// 项目角色库页面和单集角色资产都走这里，避免两套 prompt 漂移。
import { api } from '@/lib/api/client';
import type { ProjectCharacter, ProjectCharacterForm } from '@/types';

const EMPTY_PROFILE: ProjectCharacterForm = {
  name: '',
  gender: '',
  age: '',
  identity: '',
  hairstyle: '',
  hairColor: '',
  eyeColor: '',
  facialFeatures: '',
  specialMarks: '',
  bodyType: '',
  height: '',
  skinTexture: '',
  top: '',
  bottom: '',
  shoes: '',
  clothingStyle: '',
  accessories: '',
  performance: '',
  personality: '',
  imageUrl: '',
  imageStatus: 'not_generated',
  imageModel: '',
  imagePrompt: '',
  imageNegativePrompt: '',
  imageGeneratedAt: 0,
  imageJobId: '',
  imageError: '',
  imageAspectRatio: '9:16',
};

/** 抽取提示词：只认剧本里写出来的东西，不许编。 */
export function buildCharacterExtractionPrompt(scriptText: string): string {
  return (
    '你是「漫剧导演工作台」的角色设定分析师。职责：从剧本原文中提取所有有名字的角色的基本设定。\n\n' +
    '【提取规则】\n' +
    '1. 只提取有具体名字的角色，不提取群体角色（如"众人"、"士兵们"、"队友们"等）\n' +
    '2. 只提取剧本中明确描述的内容，不确定的字段留空，不要编造\n' +
    '3. 外貌描述包括：发型、发色、瞳色、面部特征、体型\n' +
    '4. 服装描述包括：上装、下装、鞋子、配饰、服装风格\n' +
    '5. 性格特征从角色的言行举止中推断\n' +
    '6. 身份/职业从角色的称呼、行为中推断\n\n' +
    '【输出格式（严格输出以下 JSON 数组，不要任何其他文字）】\n' +
    '[\n' +
    '  {\n' +
    '    "name": "角色名称",\n' +
    '    "gender": "男/女",\n' +
    '    "age": "如：25岁",\n' +
    '    "identity": "身份/职业",\n' +
    '    "hairstyle": "发型",\n' +
    '    "hairColor": "发色",\n' +
    '    "eyeColor": "瞳色",\n' +
    '    "facialFeatures": "面部特征",\n' +
    '    "bodyType": "体型",\n' +
    '    "height": "身高",\n' +
    '    "top": "上装",\n' +
    '    "bottom": "下装",\n' +
    '    "shoes": "鞋子",\n' +
    '    "accessories": "配饰",\n' +
    '    "clothingStyle": "服装风格",\n' +
    '    "personality": "性格关键词",\n' +
    '    "typicalExpression": "典型表情",\n' +
    '    "behavior": "行为习惯",\n' +
    '    "specialMarks": "特殊标记",\n' +
    '    "background": "背景故事"\n' +
    '  }\n' +
    ']\n\n' +
    '【剧本原文】\n' +
    scriptText.slice(0, 8000)
  );
}

/** 解析模型返回：容忍 ```json 包裹、前后废话，只要里面那一段数组。 */
export function parseExtractedProfiles(raw: string): ProjectCharacterForm[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  let jsonStr = trimmed;
  if (jsonStr.startsWith('```')) {
    jsonStr = jsonStr.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  }
  // 模型爱在数组前后加解释，截取第一个 [ 到最后一个 ]
  const start = jsonStr.indexOf('[');
  const end = jsonStr.lastIndexOf(']');
  if (start >= 0 && end > start) jsonStr = jsonStr.slice(start, end + 1);

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return (parsed as Array<Record<string, unknown>>)
    .filter((item) => typeof item?.name === 'string' && item.name.trim())
    .map((item) => toForm(item));
}

/** 模型给的是 JSON 对象，档案要的是扁平字符串字段：逐项收敛，缺的留空。 */
function toForm(item: Record<string, unknown>): ProjectCharacterForm {
  const str = (key: string): string => {
    const value = item[key];
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join('、');
    return '';
  };
  const performance = [str('personality'), str('typicalExpression'), str('behavior')]
    .filter(Boolean)
    .join('；');
  return {
    ...EMPTY_PROFILE,
    name: str('name'),
    gender: str('gender'),
    age: str('age'),
    identity: str('identity'),
    hairstyle: str('hairstyle'),
    hairColor: str('hairColor'),
    eyeColor: str('eyeColor'),
    facialFeatures: str('facialFeatures'),
    specialMarks: str('specialMarks'),
    bodyType: str('bodyType'),
    height: str('height'),
    skinTexture: str('skinTexture'),
    top: str('top'),
    bottom: str('bottom'),
    shoes: str('shoes'),
    clothingStyle: str('clothingStyle'),
    accessories: str('accessories'),
    performance: performance || str('background'),
    personality: str('personality'),
  };
}

/** 档案里有没有能画出「这个人的样子」的信息（名字不算）。 */
export function hasUsableProfile(profile?: Partial<ProjectCharacter> | null): boolean {
  if (!profile) return false;
  const fields: Array<keyof ProjectCharacter> = [
    'gender', 'age', 'identity', 'hairstyle', 'eyeColor', 'facialFeatures',
    'specialMarks', 'bodyType', 'top', 'bottom', 'shoes', 'clothingStyle',
  ];
  return fields.some((key) => {
    const value = profile[key];
    return typeof value === 'string' && value.trim().length > 0;
  });
}

/** 调文本模型抽角色设定；失败返回空数组，让调用方决定怎么提示。 */
export async function extractProfilesFromScript(
  textModelId: string,
  scriptText: string,
): Promise<ProjectCharacterForm[]> {
  if (!textModelId || scriptText.trim().length < 50) return [];
  try {
    const res = await api.runModelTest(textModelId, {
      messages: [{ role: 'user', content: buildCharacterExtractionPrompt(scriptText) }],
    });
    const note = res.run?.extracted?.['choices.0.message.content'];
    if (!res.ok || typeof note !== 'string') return [];
    return parseExtractedProfiles(note);
  } catch {
    return [];
  }
}
