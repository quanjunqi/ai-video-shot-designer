import type { Asset, SceneLookBinding, ShotCard, UnitItem } from '@/types';
import { absoluteMediaUrl, buildVideoReferencePlan, type VideoReference } from './shot-video';
import { requiresPropAsset } from './prop-registry';
import { RELATED_SCENE_KEY, relatedSceneCurrent } from './asset-scene-reference';

export interface ProductionReference extends VideoReference {
  assetId: string;
  version: number;
  /** 存量版本摘要并非图片字节的 SHA256。 */
  revision: string;
}

/** 静帧和视频共用；验证单元声明及镜头中实体后才允许提交。 */
export function buildProductionReferences(input: {
  unit?: UnitItem; cards: ShotCard[]; assets: Asset[]; origin: string; limit?: number;
  sceneLooks?: Record<string, SceneLookBinding>;
}): ProductionReference[] {
  if (!input.unit) throw new Error('缺少片段资产清单，请重新编译片段');
  // 兼容旧装箱的固定展示标签；仅完整匹配已知格式，不能退回模糊名称匹配。
  const declared = input.unit.assets.map(ref => {
    const label = ref.label.trim();
    const legacy = /^(角色四视图|场景母版|道具)「([^「」]+)」$/.exec(label);
    return { name: legacy ? legacy[2].trim() : label, assetId: ref.assetId,
      kind: legacy ? ({ 角色四视图: 'character', 场景母版: 'scene', 道具: 'prop' }[legacy[1]] ?? '') : '' };
  });
  const required = [...declared];
  for (const card of input.cards) {
    if (card.refs.endScene && card.refs.endScene !== card.refs.scene) required.push({ name: card.refs.endScene, assetId: undefined, kind: 'scene' });
    for (const character of card.world.characters) required.push({ name: character.name.trim(), assetId: undefined, kind: 'character' });
    for (const prop of card.world.props.filter(prop => requiresPropAsset(card.propContinuity?.registry, prop.name))) required.push({ name: prop.name.trim(), assetId: undefined, kind: 'prop' });
  }
  const out: ProductionReference[] = [];
  for (const ref of required) {
    if (!ref.name) throw new Error('片段存在空资产身份，请回到资产阶段核对');
    const binding = declared.find(item => item.name === ref.name)?.assetId;
    const assetId = ref.assetId ?? binding;
    const matches = input.assets.filter((asset) => (assetId ? asset.id === assetId : asset.name.trim() === ref.name)
      && (!ref.kind || asset.kind === ref.kind));
    if (matches.length !== 1) throw new Error(`${ref.name}：${matches.length ? '存在多个同名资产，请明确绑定资产身份' : '缺少精确匹配的资产，请先建档并绑定参考图'}`);
    const asset = matches[0];
    const versions = asset.versions.filter((item) => item.version === asset.currentVersion);
    const version = versions.length === 1 ? versions[0] : undefined;
    if (asset.stale || asset.status !== 'USER_APPROVED' || version?.status !== 'USER_APPROVED') {
      throw new Error(`${asset.name}：参考版本缺失、未审核或已过期，请先在资产阶段核对并确认`);
    }
    if (!version.sha256?.trim()) throw new Error(`${asset.name}：参考版本缺少摘要，请重新保存资产版本`);
    if (!relatedSceneCurrent(version.profileSnapshot?.[RELATED_SCENE_KEY], asset, input.assets)) throw new Error(`${asset.name}：关联场景参考已变化，请先重新核对场景版本`);
    const raw = asset.kind === 'character' && asset.variantImageUrl ? asset.variantImageUrl : version.imageUrl;
    if (asset.kind === 'character' && asset.variantImageUrl && asset.variantImageStatus !== 'generated') {
      throw new Error(`${asset.name}：角色变体参考图尚未生成完成`);
    }
    const url = raw ? absoluteMediaUrl(raw, input.origin) : '';
    if (!buildVideoReferencePlan({ assets: [{ url, kind: asset.kind, name: asset.name }], origin: input.origin }).length
      || /\/placeholders\//i.test(new URL(url).pathname)) {
      throw new Error(`${asset.name}：缺少可用参考图，请先生成并审核，不能使用占位图`);
    }
    if (!out.some((item) => item.assetId === asset.id)) out.push({ url, kind: asset.kind, name: asset.name,
      assetId: asset.id, version: version.version, revision: version.sha256 });
  }
  const scenes = [...new Set(input.cards.map(card => card.sceneId))];
  if (input.cards.some(card => card.refs.endScene && card.refs.endScene !== card.refs.scene && input.sceneLooks?.[card.sceneId]?.enabled)) {
    throw new Error('跨空间镜头不能把单场质感基准用于起终两个空间，请先关闭该基准或进一步拆镜');
  }
  if (scenes.length > 1 && scenes.some(id => input.sceneLooks?.[id]?.enabled)) {
    throw new Error('片段跨多个场次，不能混用场次质感基准，请先拆分片段');
  }
  for (const sceneId of scenes) {
    const look = input.sceneLooks?.[sceneId];
    if (!look) continue;
    if (look.sceneId !== sceneId || typeof look.enabled !== 'boolean' || !Number.isInteger(look.version) || look.version < 1) throw new Error('场次质感基准记录无效，请重新保存');
    if (!look.enabled) continue;
    if (!/^[a-f0-9]{64}$/i.test(look.sha256) || !/^ast_[a-zA-Z0-9_-]+$/.test(look.mediaAssetId)
      || look.url !== `/api/v1/assets/${look.mediaAssetId}/content`) throw new Error('场次质感基准缺少固定媒体或字节摘要，请重新保存');
    out.push({ assetId: `look:${sceneId}`, name: look.name, kind: 'style', url: absoluteMediaUrl(look.url, input.origin), version: look.version, revision: look.sha256 });
  }
  assertReferenceCoverage(out, buildVideoReferencePlan({ assets: out, origin: input.origin, limit: input.limit }));
  return out;
}

/** 丢失任何必需图就拒绝，不能把九图上限变成随机缺道具。 */
export function assertReferenceCoverage(required: VideoReference[], actual: VideoReference[]) {
  const missing = required.filter((ref) => !actual.some((item) => item.url === ref.url));
  if (missing.length) throw new Error(`参考图超出上限或被过滤，缺少：${missing.map((ref) => ref.name).join('、')}。请拆分片段或减少重复参考`);
}

/** 可回读的版本快照，不将存量摘要冒称文件哈希。 */
export function referenceSource(references: ProductionReference[], looks?: Record<string, SceneLookBinding>, cards: ShotCard[] = []): string {
  const scenes = [...new Set(cards.map(card => card.sceneId))].sort();
  const states = scenes.flatMap(id => {
    const look = looks?.[id];
    // 固定字段顺序，不受jsonb键重排影响；不递归嵌入源静帧的整份旧look快照。
    return look ? [{ sceneId: look.sceneId, version: look.version, enabled: look.enabled,
      mediaAssetId: look.mediaAssetId, url: look.url, sha256: look.sha256 }] : [];
  });
  return states.length ? JSON.stringify({ references, sceneLooks: states }) : JSON.stringify(references);
}
