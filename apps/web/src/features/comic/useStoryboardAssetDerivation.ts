// EXPORTS: useStoryboardAssetDerivation
// 挂在剧集工作台页上：分镜全部确认后，任何阶段进页都补建缺失的角色/场景资产。
// 派生规则在 storyboard-assets.ts（纯函数），这里只负责写 store 与提示。
import { useEffect } from 'react';
import { toast } from 'sonner';
import { useAssetStore } from '@/stores/useAssetStore';
import { deriveStoryboardAssets, shotCardsOf } from './storyboard-assets';
import type { Episode } from '@/types';

export function useStoryboardAssetDerivation(episode: Episode | undefined) {
  const upsertAssets = useAssetStore((s) => s.upsertAssets);

  useEffect(() => {
    if (!episode) return;
    const cards = shotCardsOf(episode);
    if (cards.length === 0) return;

    const existing = useAssetStore.getState().assets;
    const { characters, scenes, filteredGroupCount } = deriveStoryboardAssets(episode, cards, existing);
    if (characters.length === 0 && scenes.length === 0) return;

    upsertAssets([...characters, ...scenes]);
    const parts = [
      characters.length > 0
        ? `${characters.length} 个角色资产${filteredGroupCount > 0 ? `（已过滤 ${filteredGroupCount} 个群体角色）` : ''}`
        : '',
      scenes.length > 0 ? `${scenes.length} 个场景资产` : '',
    ].filter(Boolean).join('、');
    toast.success(`分镜已锁定，已派生 ${parts}，请填写描述后生成`);
  }, [episode, upsertAssets]);
}
