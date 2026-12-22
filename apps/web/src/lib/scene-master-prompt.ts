/** Scene identity and art direction; shot actions and character blocking belong to the shot layer. */
export interface SceneMasterBrief {
  name: string;
  identity?: string;
  time?: string;
  weather?: string;
  layout?: string;
  anchors?: string;
  materials?: string;
  lighting?: string;
  colorTreatment?: string;
  mood?: string;
  style?: string;
}

export function buildSceneMasterPrompt(brief: SceneMasterBrief): string {
  const field = (label: string, value?: string) => value?.trim() ? `【${label}】${value.trim()}` : '';
  if (!brief.name.trim()) throw new Error('场景母版缺少名称');
  return [
    `${brief.name.trim()}，无人场景母版，单一完整画面。`,
    field('场景身份', brief.identity), field('时间', brief.time), field('天气', brief.weather),
    field('空间结构', brief.layout), field('固定锚点', brief.anchors), field('材质本色', brief.materials),
    field('本场照明', brief.lighting), field('色彩与曝光', brief.colorTreatment), field('叙事氛围', brief.mood), field('美术风格', brief.style),
    '【用途】建立可复用的空场景空间与光色基准；人物、表演、道具交接和后续动作由各镜头另行设计。',
    '【构图】空间总览，门窗与通道关系可读，前中后景清楚；锚点仅在当前视角可见时呈现。',
    '【光色关系】明确的美术设定优先；区分光源颜色与材料本色，灯光按方向、距离与遮挡作用于局部；保留暗部材质层次与亮部细节。',
  ].filter(Boolean).join('\n');
}
