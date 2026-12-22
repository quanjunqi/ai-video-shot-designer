import type { Asset, Episode, ShotCard } from '@/types';
import { latestStoryboard, shotReviewToken } from './storyboard-review';
import { sameJson } from './scene-look-persistence';
import { assertStoryboardEndPlan, endPlanUsesSceneLayout } from './storyboard-end-plan';
import type { StoryboardEndPlan, StoryboardGeneration, StoryboardFrame } from '@/types/storyboard-review';
import { buildKeyframePrompt, storyboardReferenceCaption, visibleFrameText, type ReferenceCaption } from './keyframe-prompt';
import { assertFrameReferencePlan, separateFrameReferences } from './storyboard-frame-references';
import { buildVideoReferencePlan } from './shot-video';
import { assertShotBlocking } from './shot-blocking';
import { describePropExit } from './prop-continuity';
import { requiresPropAsset } from './prop-registry';
import { RELATED_SCENE_KEY, relatedSceneCurrent } from './asset-scene-reference';
import { concealedPocketPropNames, describePropReferenceIdentity } from './prop-reference-identity';
import { assertSpatialReferencesCurrent, describeSpatialBinding } from './scene-spatial';
import { describeActorMarks } from './scene-occupancy';

/** 正式身份基准缺失时可以预演构图，但必须明确列出缺项，不伪称生产参考已齐。 */
export function storyboardReferences(card: ShotCard, assets: Asset[], origin: string) {
  assertSpatialReferencesCurrent(card.planning?.spatialBinding, assets);
  const required = [
    ...card.world.characters.map(ch => ({ name: ch.name, kind: 'character' })),
    ...card.world.props.filter(prop => requiresPropAsset(card.propContinuity?.registry, prop.name)).map(prop => ({ name: prop.name, kind: 'prop' })),
    { name: card.refs.scene || card.base.location, kind: 'scene' },
    ...(card.refs.endScene && card.refs.endScene !== card.refs.scene ? [{ name: card.refs.endScene, kind: 'scene' }] : []),
  ];
  const references: StoryboardGeneration['references'] = [];
  const missingReferences: string[] = [];
  for (const requiredItem of required) {
    const matches = assets.filter(asset => asset.name === requiredItem.name && asset.kind === requiredItem.kind);
    if (matches.length > 1) throw new Error(`${requiredItem.name}存在多个同名资产，请先明确身份`);
    const asset = matches[0];
    const version = asset?.versions.find(v => v.version === asset.currentVersion);
    const plan = version && asset.status === 'USER_APPROVED' && version.status === 'USER_APPROVED' && !asset.stale && version.sha256
      && relatedSceneCurrent(version.profileSnapshot?.[RELATED_SCENE_KEY], asset, assets)
      ? buildVideoReferencePlan({ assets: [{ url: version.imageUrl, ...requiredItem }], origin }) : [];
    if (!asset || !version || !plan.length || /\/placeholders\//.test(plan[0].url)) { missingReferences.push(requiredItem.name); continue; }
    if (references.some(ref => ref.url === plan[0].url && ref.assetId !== asset.id)) throw new Error('同一张图片被绑定为多个资产身份，请先核对参考图');
    if (!references.some(ref => ref.assetId === asset.id)) references.push({ ...plan[0], assetId: asset.id, version: version.version, revision: version.sha256 });
  }
  if (references.length > 8) throw new Error('本镜参考图超过8张，请简化镜头或合并重复资产');
  return { references, missingReferences };
}

export function storyboardReferencesCurrent(generation: Pick<StoryboardGeneration, 'references'>, assets: Asset[]): boolean {
  return generation.references.every(ref => {
    if (!ref.assetId) return true;
    const asset = assets.find(item => item.id === ref.assetId);
    const version = asset?.versions.find(item => item.version === ref.version);
    return asset && !asset.stale && asset.status === 'USER_APPROVED' && asset.currentVersion === ref.version && version?.sha256 === ref.revision && version.status === 'USER_APPROVED'
      && relatedSceneCurrent(version.profileSnapshot?.[RELATED_SCENE_KEY], asset, assets);
  });
}

/** 受控资产路径交给execution按APP_PUBLIC/INTERNAL_BASE_URL解析，避免把开发页端口发给容器。 */
export function storyboardTransportUrl(raw: string, origin: string): string {
  const url = new URL(raw, origin);
  return url.origin === new URL(origin).origin && /^\/api\/v1\/assets\/ast_[\w-]+\/content$/.test(url.pathname) && !url.search
    ? url.pathname : raw;
}

export function uniqueStoryboardReferences(references: StoryboardGeneration['references'], origin: string): StoryboardGeneration['references'] {
  const result: StoryboardGeneration['references'] = [];
  for (const ref of references) {
    const url = new URL(ref.url, origin).href;
    const existing = result.find(item => item.url === url);
    if (existing) {
      if (['layout', 'material'].includes(existing.kind) || ['layout', 'material'].includes(ref.kind)) throw new Error('同一张图片不能兼作构图、材质或身份参考');
      if (existing.assetId && ref.assetId && existing.assetId !== ref.assetId) throw new Error('同图对应多个资产身份，请先核对参考图');
      existing.name = `${existing.name}；兼作${ref.kind}·${ref.name}`;
    } else result.push({ ...ref, url });
  }
  return result;
}

/** 跨空间的单帧只接收该时点的场景，避免把两幅环境融合成敞开的墙面。 */
export function storyboardPoseReferences(card: ShotCard, references: StoryboardGeneration['references'], pose: 'start' | 'end', plan?: StoryboardEndPlan): StoryboardGeneration['references'] {
  assertStoryboardEndPlan(card, plan);
  const crossing = card.refs.endScene && card.refs.endScene !== card.refs.scene;
  const scene = pose === 'start' ? card.refs.scene || card.base.location : card.refs.endScene;
  const concealed = concealedPocketPropNames(card, pose);
  return references.filter(ref => (!crossing || ref.kind !== 'scene' || ref.name.split('；兼作')[0] === scene)
    && (ref.kind !== 'prop' || !concealed.has(ref.name))
    && (pose !== 'end' || !plan || ref.kind !== 'character' || plan.visibleCharacters.includes(ref.name.split('；兼作')[0])));
}

export function storyboardFrameReferences(card: ShotCard, generation: Pick<StoryboardGeneration, 'references' | 'endPlan' | 'frameReferences'>, pose: 'start' | 'end', origin: string): StoryboardGeneration['references'] {
  return uniqueStoryboardReferences(separateFrameReferences(storyboardPoseReferences(card, generation.references, pose, generation.endPlan), generation.frameReferences, pose), origin);
}

/** 已发布版本也必须校验引用快照；沿同场基准递归检查，循环引用按过期处理。 */
export function storyboardRevisionCurrent(episode: Episode, card: ShotCard, source: string, assets: Asset[], style: string, aspectRatio: string, visited = new Set<string>(), reuseStart = false): boolean {
  try { assertStoryboardEndPlan(card, card.storyboardReview?.endPlan); } catch { return false; }
  const revision = latestStoryboard(card);
  try { assertFrameReferencePlan(card, source, card.storyboardReview?.frameReferences); } catch { return false; }
  if (!revision || revision.shotToken !== shotReviewToken(card, source) || visited.has(card.id)) return false;
  if (!reuseStart && !sameJson(revision.generated?.context?.endPlan, card.storyboardReview?.endPlan)) return false;
  if (!revision.generated) return true;
  const context = revision.generated.context;
  if (!sameJson(reuseStart ? context?.frameReferences?.start : context?.frameReferences, reuseStart ? card.storyboardReview?.frameReferences?.start : card.storyboardReview?.frameReferences)) return false;
  if (!context || context.style !== style || context.aspectRatio !== aspectRatio || !storyboardReferencesCurrent(context, assets)
    || !sameJson(context.sceneLook, episode.executionTarget?.sceneLooks?.[card.sceneId])) return false;
  if (!context.sceneAnchor) return true;
  const anchor = episode.directing?.find(item => item.id === context.sceneAnchor!.shotId && item.sceneId === card.sceneId);
  return Boolean(anchor && latestStoryboard(anchor)?.id === context.sceneAnchor.revisionId
    && storyboardRevisionCurrent(episode, anchor, source, assets, style, aspectRatio, new Set([...visited, card.id])));
}

export function buildStoryboardFramePrompt(card: ShotCard, pose: 'start' | 'end', refs: ReferenceCaption[], style: string, identitySource = '', endPlan?: StoryboardEndPlan): string {
  assertShotBlocking([card]);
  assertStoryboardEndPlan(card, endPlan);
  const visible = pose === 'end' && endPlan ? card.world.characters.filter(ch => endPlan.visibleCharacters.includes(ch.name)) : card.world.characters;
  const styleRule = `【全片美术风格】${style || '以本镜头的材质本色、曝光与光色设定为准'}。本次风格优先，禁止随机切换写实、3D或插画质感。`;
  // 只摘取明确的人物定义行，不把后续剧情/对白注入单帧姿态。
  const profiles = identitySource.split(/\r?\n/).map(line => line.trim()).filter(line => visible.some(ch => line.startsWith(ch.name) && /^[，,：:]\s*(?:男|女|\d+岁)/.test(line.slice(ch.name.length))));
  const concealed = concealedPocketPropNames(card, pose);
  const props = card.propContinuity?.registry.props.filter(prop => !concealed.has(prop.name) && card.world.props.some(item => item.propId === prop.id || item.name === prop.name))
    .map(prop => `${prop.name}：${prop.appearance}`).filter(line => !line.endsWith('：')) ?? [];
  const identities = `【固定身份与外形，不能从姓名猜测】${[...profiles, ...props].join('；') || '未提供身份定义，仅为构图草案'}。人体比例自然；道具尺寸按原文，不擅自放大道具。`;
  const crossing = card.refs.endScene && card.refs.endScene !== card.refs.scene;
  const separated = refs.some(ref => ref.kind === 'layout');
  const referenceRule = separated ? '【参考分工优先级】构图参考表达本时点机位透视、空间结构、人物朝向及人与道具的接触和遮挡关系；如有材质采样，仅取本色、纹理和成像质感。人物/道具参考分别锁定身份服装和道具外形，不复制道具图的摆放，不因人物图已有同名道具而复制第二件。当前镜头卡决定入画、朝向、持物及门窗开合，参考冲突时以镜头卡为准。不得把采样板画成分格，不因参考图而改机位或新增动作；参考分工是语义指令，不代表硬性几何控制或画面已审核。' : '';
  const spaceRule = crossing ? `【跨空间参考分工】开拍空间=${card.refs.scene || card.base.location}；结束空间=${card.refs.endScene}。本图只画${pose === 'start' ? '开拍空间，终点图仅核对通道结构，不提前站到门外' : '结束空间，按本镜运镜到达终点，不复制开拍机位'}；两张场景不得叠成一个空间，门窗位置与通道连接须对应；光源按当前空间，不把内外光色混成全画面滤镜。` : '';
  if (pose === 'start') return `${buildKeyframePrompt([card], card.camera.shotSize, refs).replace(/写实电影质感|皮肤与布料质感真实/g, '项目指定美术风格')}\n${styleRule}\n${identities}\n${spaceRule}\n${referenceRule}`;
  if (!card.event.endPose?.trim() || card.event.endPose === '角色停留在动作结束姿态') throw new Error('本镜结束姿态尚未设计');
  const endCamera = card.camera.frameViews
    ? [card.camera.shotSize, card.camera.lens, card.camera.frameViews.end.cameraZone, card.camera.frameViews.end.composition].filter(Boolean).join('；')
    : JSON.stringify(card.camera);
  const prompt = [
    `漫剧分镜结束图，仅一张完整画面，比例${card.base.ratio}。`, styleRule, identities,
    card.camera.frameViews ? '' : describeSpatialBinding(card.planning?.spatialBinding, card.planning ? [card.planning.endSceneId] : undefined),
    card.camera.frameViews ? '' : describeActorMarks(card.planning?.spatialRoute, 'ending'),
    endPlan ? `【结束图机位与姿态】${endPlan.framing}；与本镜动作连续，只画结束定格，不画过程，不分屏。` : `【同镜机位】${endCamera}；${crossing ? '按本镜运镜与结束姿态到达终点，保持连续轴线' : '保持与起始图一致的景别、轴线与构图'}，只画本镜全部动作完成后的定格，不画过程，不分屏。`,
    spaceRule,
    `【参考分工】${refs.map(ref => storyboardReferenceCaption(ref, 'end')).join('；')}`,
    referenceRule,
    separated ? '【结束构图基准】本次使用独立结束构图，不引用完整起始画面；其余参考仅按各自用途使用。保留本镜结束状态与正式摄影依据，不复制起始姿态、室内背景或光源到终点。' : endPlanUsesSceneLayout(card, endPlan) ? '【终点构图基准】仅以终点场景参考确定墙体、门洞、布帘与摄影机透视；本次没有引用完整起始图。人物和道具各用独立身份基准保持连续，禁止为显示室内人物而扩门、拆墙或抬高布帘。' : crossing ? '最后一张参考图是本镜起始画面：仅保持人物身份、服装、道具外形与成像质感，不复制室内背景、机位和空间构图到室外。空间结构只按本图终点场景参考，门洞宽高、墙体遮挡和两幅布帘保留；禁止拆墙、扩大门洞、把整间店铺敞开。留在室内的人可以被门框或布帘自然遮挡，不为显示全员而改建筑。' : '最后一张参考图是本镜起始画面：保持人物身份、服装、空间布局、材质本色与成像质感；仅改变完成本镜动作所必需的状态，不机械复制开拍姿势。',
    `【当前场景】${card.refs.endScene || card.base.location}；以结束状态确定当前环境与人物道具状态`,
    `【结束状态，优先于开拍】${endPlan ? endPlan.framing : card.event.endPose}`,
    card.propContinuity ? `【结束持物/位置/开关】${describePropExit(card.propContinuity)}` : '',
    describePropReferenceIdentity(card, 'end'),
    endPlan ? `【结束图取景，优先于世界状态中的人物名单】入画人物仅：${visible.map(ch => ch.name).join('、') || '无人空镜'}。${endPlan.framing}。未选择的人仍按剧情留在原处，但不画其身体、倒影或立绘，不为展示他们改变建筑；世界状态不是必须同框的名单。` : `【本镜人物】${visible.map(ch => ch.name).join('、') || '无人空镜'}；仅按结束状态保留入画人物，离场者不强行出现。`,
    endPlanUsesSceneLayout(card, endPlan) ? '【光色】以终点场景参考的光源方向、局部冷暖和材质本色为准；不继承开拍室内灯光，不把暖光染遍墙面、衣服或皮肤。' : `【光色】${card.visual.keyLight}；${card.visual.colorTemp}；${card.visual.overallTone}。若结束状态明确改变灯光，以该变化为准；局部冷暖不染遍整幅材质。`,
    '【禁止】字幕、台词文字、水印、台标、拼图、多余人物、乱换手、动作完成后还拿着本应收好的物体。',
  ].filter(Boolean).join('\n');
  return card.camera.frameViews ? visibleFrameText(prompt) : prompt;
}

export function generatedFrameFromAsset(asset: { id: string; sha256: string; content_type: string; name: string }, expectedId: string): StoryboardFrame {
  if (asset.id !== expectedId || !/^[a-f0-9]{64}$/i.test(asset.sha256) || !asset.content_type.startsWith('image/')) throw new Error('生成结果缺少固定图片资产或有效摘要');
  return { assetId: asset.id, url: `/api/v1/assets/${asset.id}/content`, sha256: asset.sha256, name: asset.name };
}
