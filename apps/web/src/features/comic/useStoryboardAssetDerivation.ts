// EXPORTS: useStoryboardAssetDerivation
// 挂在剧集工作台页上：镜头草案形成后，任何阶段进页都补建缺失的角色/场景/道具资产。
// 派生规则在 storyboard-assets.ts（纯函数），这里只负责写 store 与提示。
import { useEffect } from 'react';
import { toast } from 'sonner';
import { useAssetStore } from '@/stores/useAssetStore';
import { deriveStoryboardAssets, shotCardsOf } from './storyboard-assets';
import type { Episode } from '@/types';
import { useProjectStore } from '@/stores/useProjectStore';
import { getEpisodeScriptText } from '@/config/script/script-parser';

export function useStoryboardAssetDerivation(episode: Episode | undefined) {
  const registerDerivedAssets = useAssetStore((s) => s.registerDerivedAssets);

  useEffect(() => {
    if (!episode) return;
    const cards = shotCardsOf(episode);

    let cancelled = false;
    async function derive() {
      // 深链/新浏览器没有缓存时先读取服务端；读失败不能按空资产库补建。
      const loaded = await useAssetStore.getState().loadAssetsFromServer(episode.projectId, episode.id);
      if (cancelled) return;
      if (!loaded) {
        toast.error('资产清单读取失败，暂未自动派生，请重新进入工作台重试');
        return;
    }
    // Manually prepared assets must also load before any storyboard exists.
    if (cards.length === 0) return;

    const existing = useAssetStore.getState().assets;
    const project = useProjectStore.getState().getProject(episode.projectId);
    const source = getEpisodeScriptText(episode, project?.sourceVersions, project?.currentSourceVersion);
    const { characters, scenes, props, filteredGroupCount } = deriveStoryboardAssets(episode, cards, existing, source);
    if (characters.length === 0 && scenes.length === 0 && props.length === 0) return;

    await registerDerivedAssets([...characters, ...scenes, ...props]);
    if(cancelled)return;
    const parts = [
      characters.length > 0
        ? `${characters.length} 个角色资产${filteredGroupCount > 0 ? `（已过滤 ${filteredGroupCount} 个群体角色）` : ''}`
        : '',
      scenes.length > 0 ? `${scenes.length} 个场景资产` : '',
      props.length > 0 ? `${props.length} 个道具资产` : '',
    ].filter(Boolean).join('、');
    toast.success(`镜头草案已登记，已补齐 ${parts}，请填写描述后生成`);
    }
    void derive().catch((cause: unknown) => {
      if (!cancelled) toast.error(cause instanceof Error ? cause.message : '资产派生失败，请核对分镜道具状态');
    });
    return () => { cancelled = true; };
  }, [episode, registerDerivedAssets]);
}
