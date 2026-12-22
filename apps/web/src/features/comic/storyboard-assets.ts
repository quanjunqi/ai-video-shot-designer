// EXPORTS: deriveStoryboardAssets, shotCardsOf, isGroupCharacterName
// 分镜锁定 → 派生资产清单（角色 + 场景 + 道具）。纯函数，不碰 store、不弹 toast。
//
// 为什么要有这一步：资产关卡要求角色/道具/场景各自有图才算过，
// 但原来只在「分镜」页内部派生、而且只派生角色。结果是——
// 直接打开「资产」页永远看到 场景 0/0，资产关过不去，视频生产被 Gate 死锁。
import { collectActorNames } from './actor-names';
import type { Asset, Episode, ShotCard } from '@/types';
import { buildSceneMasterPrompt } from '@/lib/scene-master-prompt';
import { derivePropAssets } from './storyboard-props';
import { assertPropContinuity } from '@/lib/prop-continuity';
import { parseScript } from '@/config/script/script-parser';

/** 群体角色（队友/群众/行人…）不建档案、不出立绘。 */
const GROUP_PATTERNS = [
  '若干', '群', '众', '们', '路人', '观众', '士兵',
  '队友', '对手', '敌人', '敌方', '我方', '群众', '行人',
  '背景', 'NPC', 'npc', '路人甲', '路人乙', '配角',
  '其他', '其余', '剩下', '旁边', '周围',
];

export function isGroupCharacterName(name: string): boolean {
  return GROUP_PATTERNS.some((p) => name.includes(p));
}

/** 分镜里真正可用的镜头卡（历史数据里可能混着早期的确认项）。 */
export function shotCardsOf(episode: Episode | undefined): ShotCard[] {
  const raw = (episode?.directing ?? []) as unknown[];
  return raw.filter((d): d is ShotCard => typeof d === 'object' && d !== null && 'camera' in (d as object));
}

function buildCharacterAssets(
  episode: Episode,
  cards: ShotCard[],
  existing: Asset[],
  source: string,
): { assets: Asset[]; filteredGroupCount: number } {
  const charMap = new Map<string, {
    count: number; scenes: Set<string>; emotions: Set<string>;
    bodyStates: Set<string>; costumeStates: Set<string>; positions: Set<string>;
  }>();
  cards.forEach((shot) => {
    // 出场角色 = 世界状态里的在场者 ∪ 有台词的人（台词说话人常带「（叹气）」这类语气标注，
    // 只读 world.characters 会漏掉只在台词里出现的角色，例如「铜钱」）。
    collectActorNames(shot, isGroupCharacterName).forEach((name) => {
      if (!charMap.has(name)) {
        charMap.set(name, { count: 0, scenes: new Set(), emotions: new Set(), bodyStates: new Set(), costumeStates: new Set(), positions: new Set() });
      }
      const entry = charMap.get(name)!;
      entry.count += 1;
      entry.scenes.add(shot.sceneLabel);
      const ch = shot.world.characters.find((c) => c.name === name);
      if (!ch) return;
      if (ch.emotion && ch.emotion !== '正常') entry.emotions.add(ch.emotion);
      if (ch.bodyState && ch.bodyState !== '正常') entry.bodyStates.add(ch.bodyState);
      if (ch.costumeState && ch.costumeState !== '正常') entry.costumeStates.add(ch.costumeState);
      if (ch.position) entry.positions.add(ch.position);
    });
  });

  const existingNames = new Set(
    existing.filter((a) => a.episodeId === episode.id && a.kind === 'character').map((a) => a.name),
  );
  const assets = Array.from(charMap.entries())
    .filter(([name]) => !existingNames.has(name))
    .map(([name, data], i): Asset => {
      const profile = source.split(/\r?\n/).map(line => line.trim()).find(line => line.startsWith(name) && /^[：:,，]\s*(?:男|女|\d+岁)/.test(line.slice(name.length))) ?? '';
      // 出场统计信息（从分镜提取，作为参考，不是角色描述）
      const appearanceInfo = [
        data.emotions.size > 0 ? `情绪变化：${Array.from(data.emotions).join('、')}` : '',
        data.costumeStates.size > 0 ? `服装变化：${Array.from(data.costumeStates).join('、')}` : '',
        data.bodyStates.size > 0 ? `身体状态：${Array.from(data.bodyStates).join('、')}` : '',
      ].filter(Boolean).join('；');

      // 通用提示词模板（不含风格，风格由项目全局风格统一注入）
      const prompt = [
        `${name}，角色立绘设定图`,
        profile ? `【剧本身份原文】${profile}` : '身份外形尚未定义，请补充人物描述；不能仅凭姓名推断年龄与服装',
        '四视图身份资产：正面全身、90度侧面全身、背面全身、正面胸部以上脸部特写',
        '完整服装造型，细节清晰',
        '中性表情基线',
        '纯白色背景，Studio Lighting，无阴影，专业设定图风格',
        '双脚完全入镜，绝不裁切，横向多视图无分割线呈现',
        'masterpiece, best quality, ultra detailed, 8k',
      ].join(', ');

      const negativePrompt = [
        'low quality, blurry, distorted, deformed, watermark, text, signature',
        'extra fingers, missing fingers, fused fingers, too many fingers',
        'bad anatomy, bad proportions, missing limbs, extra limbs',
        'cropped, out of frame, cut off',
        'ugly, duplicate, morbid, mutilated',
        'shadow, dark background, cluttered background',
        'dynamic pose, action scene, environment, props',
      ].join(', ');

      return {
        id: `${episode.id}-char-auto-${Date.now().toString(36)}-${i}`,
        projectId: episode.projectId,
        episodeId: episode.id,
        kind: 'character',
        name,
        description: profile,
        scope: 'episode',
        sourceScene: `分镜自动派生（出场${data.count}镜，覆盖${data.scenes.size}场次）${appearanceInfo ? `；${appearanceInfo}` : ''}`,
        currentVersion: 1,
        versions: [{
          version: 1,
          prompt,
          negativePrompt,
          sha256: `auto-derived-${Date.now()}-${i}`,
          status: 'DRAFT',
          createdAt: Date.now(),
        }],
        prompt,
        negativePrompt,
        status: 'DRAFT',
        model: 'auto-derived-from-storyboard',
        stale: false,
        createdAt: Date.now(),
        source: 'local',
      };
    });

  const filteredGroupCount = cards.reduce(
    (sum, shot) => sum + shot.world.characters.filter((ch) => isGroupCharacterName(ch.name)).length,
    0,
  );
  return { assets, filteredGroupCount };
}

function buildSceneAssets(episode: Episode, cards: ShotCard[], existing: Asset[], source: string): Asset[] {
  const sourceScenes = source.trim() ? parseScript(source).scenes : [];
  // 分镜里出现的每个场次都是一个必须有母版的环境资产。
  const sceneMap = new Map<string, {
    label: string; location: string; count: number;
    first: ShotCard;
    times: Set<string>; weathers: Set<string>; states: Set<string>; lights: Set<string>;
  }>();
  cards.forEach((shot) => {
    const key = shot.refs.scene || shot.base.location || shot.sceneId || shot.sceneLabel;
    if (!key) return;
    if (!sceneMap.has(key)) {
      sceneMap.set(key, {
        label: shot.sceneLabel || shot.base.location || '未命名场次',
        location: shot.base.location || '',
        count: 0,
        first: shot,
        times: new Set(), weathers: new Set(), states: new Set(), lights: new Set(),
      });
    }
    const entry = sceneMap.get(key)!;
    entry.count += 1;
    if (!entry.location && shot.base.location) entry.location = shot.base.location;
    if (shot.base.storyTime) entry.times.add(shot.base.storyTime);
    if (shot.base.weather) entry.weathers.add(shot.base.weather);
    if (shot.world.sceneState && shot.world.sceneState !== '正常') entry.states.add(shot.world.sceneState);
    if (shot.world.lightingState && shot.world.lightingState !== '正常') entry.lights.add(shot.world.lightingState);
  });

  // 名字优先用地名（场次标签是 s1/s2 这种编号，不像资产名）。
  const existingNames = new Set(
    existing.filter((a) => a.episodeId === episode.id && a.kind === 'scene').map((a) => a.name),
  );
  return Array.from(sceneMap.values())
    .map((data) => ({ ...data, name: data.location || data.label }))
    .filter((data) => !existingNames.has(data.name))
    .map((data, i): Asset => {
      const environment = [
        data.location ? `地点：${data.location}` : '',
        data.times.size > 0 ? `时间：${Array.from(data.times).join('、')}` : '',
        data.weathers.size > 0 ? `天气：${Array.from(data.weathers).join('、')}` : '',
        data.states.size > 0 ? `空间状态：${Array.from(data.states).join('、')}` : '',
        data.lights.size > 0 ? `光线：${Array.from(data.lights).join('、')}` : '',
      ].filter(Boolean).join('；');

      // Use the first shot's look as a draft baseline. Later flashlights and action lighting are variants.
      const first = data.first;
      const scene = sourceScenes.find(item => item.id === first.sceneId || item.location === data.location);
      // Literal environment-only sentences. Do not turn actors' actions into a reusable empty set.
      const environmentEvidence = scene?.lines.filter(line => line.kind === 'action')
        .flatMap(line => line.text.replace(/^△/, '').split(/[。！？]/))
        .map(sentence => sentence.trim()).filter(sentence => sentence
          && !scene.cast.some(name => sentence.includes(name))
          && !/^(?:她|他|他们|她们)/.test(sentence)
          && /灯|光|墙|门|窗|台|阶|帘|地面|天花|街|柜|走廊/.test(sentence)).join('。');
      const hasSceneDesign = Boolean(first.propContinuity) || !source.trim();
      const prompt = buildSceneMasterPrompt({ name: data.name, identity: data.location,
        time: Array.from(data.times)[0], weather: Array.from(data.weathers)[0],
        layout: environmentEvidence,
        lighting: hasSceneDesign ? (first?.world.lightingState && first.world.lightingState !== '正常' ? first.world.lightingState : first?.visual?.keyLight) : undefined,
        colorTreatment: hasSceneDesign ? [first?.visual?.colorTemp, first?.visual?.overallTone].filter(Boolean).join('；') : undefined });

      const negativePrompt = [
        'people, person, human, character, crowd, silhouette',
        'low quality, blurry, distorted, watermark, text, signature',
        'cropped, out of frame',
      ].join(', ');

      return {
        id: `${episode.id}-scene-auto-${Date.now().toString(36)}-${i}`,
        projectId: episode.projectId,
        episodeId: episode.id,
        kind: 'scene',
        name: data.name,
        description: environment,
        scope: 'episode',
        sourceScene: `分镜自动派生（${data.count} 镜）`,
        currentVersion: 1,
        versions: [{
          version: 1,
          prompt,
          negativePrompt,
          sha256: `auto-derived-scene-${Date.now()}-${i}`,
          status: 'DRAFT',
          createdAt: Date.now(),
        }],
        prompt,
        negativePrompt,
        status: 'DRAFT',
        model: 'auto-derived-from-storyboard',
        stale: false,
        createdAt: Date.now(),
        source: 'local',
      };
    });
}

/** 镜头草案形成后应该存在、但当前还缺的资产。已存在同名的一律不重建。 */
export function deriveStoryboardAssets(episode: Episode, cards: ShotCard[], existing: Asset[], source = episode.scriptDraft ?? '') {
  if (cards.length === 0) {
    return { characters: [] as Asset[], scenes: [] as Asset[], props: [] as Asset[], filteredGroupCount: 0 };
  }
  assertPropContinuity(cards);
  const characters = buildCharacterAssets(episode, cards, existing, source);
  return {
    characters: characters.assets,
    scenes: buildSceneAssets(episode, cards, existing, source),
    props: derivePropAssets(episode, cards, existing),
    filteredGroupCount: characters.filteredGroupCount,
  };
}
