// EXPORTS: storyboardPropNames, derivePropAssets, hasRequiredPropAssets
import type { Asset, Episode, ShotCard } from '@/types';
import { requiresPropAsset, resolvePropIdentity } from '@/lib/prop-registry';

/** 道具名只来自结构化引用/世界状态，不从动作文本猜物体或为手电模式另造道具。 */
export function storyboardPropNames(cards: ShotCard[]): string[] {
  return [...new Set(cards.flatMap((card) => [
    ...(card.refs?.props ?? []),
    ...(card.world.props ?? []).map((prop) => prop.name),
  ].map((name) => name.trim()).filter(Boolean).filter(name => requiresPropAsset(card.propContinuity?.registry, name)).map((name) => card.propContinuity
    ? resolvePropIdentity(card.propContinuity.registry, name).name : name)))];
}

export function hasRequiredPropAssets(cards: ShotCard[], assets: Asset[], episodeId: string): boolean {
  const names = new Set(assets.filter((a) => a.episodeId === episodeId && a.kind === 'prop').map((a) => a.name.trim()));
  return storyboardPropNames(cards).every((name) => names.has(name));
}

/** 外形资产与逐镜状态分开：多个镜头的持有关系保留在说明，不同时写进外形图。 */
export function derivePropAssets(episode: Episode, cards: ShotCard[], existing: Asset[]): Asset[] {
  const names = new Set(existing.filter((a) => a.episodeId === episode.id && a.kind === 'prop').map((a) => a.name.trim()));
  return storyboardPropNames(cards).filter((name) => !names.has(name)).map((name): Asset => {
    const appearances = cards.filter((card) => storyboardPropNames([card]).includes(name));
    const description = appearances.map((card) => {
      const prop = card.world.props?.find((item) => item.name.trim() === name);
      const state = prop ? [prop.holder && `持有人：${prop.holder}`, prop.position && `位置：${prop.position}`,
        prop.state && `状态：${prop.state}`, prop.intact && `完好程度：${prop.intact}`].filter(Boolean).join('；') : '仅引用，开拍状态待补充';
      return `镜头 ${card.index}（${card.id}）：${state}`;
    }).join('\n');
    const registry = appearances.find((card) => card.propContinuity)?.propContinuity?.registry;
    const identity = registry ? resolvePropIdentity(registry, name) : undefined;
    const prompt = `${name}，${identity ? `${identity.appearance}。` : ''}单件道具外形设定图，完整轮廓与可辨材质，简洁中性背景，无人物、手部或文字。未由原文明确的外观细节待确认；持有人、位置和开关状态由各镜头卡定义，不在外形图中演示动作。`;
    const negativePrompt = 'people, hands, duplicate objects, watermark, text, blurry';
    const now = Date.now();
    return {
      id: `${episode.id}-prop-auto-${encodeURIComponent(name)}`,
      projectId: episode.projectId, episodeId: episode.id, kind: 'prop', name,
      description, scope: 'episode', sourceScene: `分镜自动派生（${appearances.length} 镜）；外观设定待确认`,
      currentVersion: 1,
      versions: [{ version: 1, prompt, negativePrompt, sha256: `auto-derived-prop-${name}`, status: 'DRAFT', createdAt: now }],
      prompt, negativePrompt, status: 'DRAFT', model: 'auto-derived-from-storyboard', stale: false,
      createdAt: now, source: 'local',
    };
  });
}
