// EXPORTS: default AssetStage, type AssetTab
// 资产准备：角色 / 道具 / 场景合并到一屏（页签切换）。
// 为什么合并：原来三个阶段是三个页面，每个页面都要「进页 → 勾选 → 生成 → 逐张通过 → 才能推进」，
// 一集下来几十次点击。现在三类资产在同一屏，顶部一组批量操作（一键生成 / 全部通过），
// 阶段门槛也只看「有没有图、有没有被退回」。
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, Package, MapPin, Sparkles, CheckCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { useAssetStore } from '@/stores/useAssetStore';
import { useShallow } from 'zustand/react/shallow';
import { useFakeGeneration } from '@/hooks/useFakeGeneration';
import { useStageModel } from '@/features/comic/useGatewayModels';
import CharacterStage from '@/features/comic/CharacterStage';
import PropStage from '@/features/comic/PropStage';
import SceneStage from '@/features/comic/SceneStage';
import { summarizeAssets, isAssetPendingReview, versionImage } from '@/lib/asset-readiness';
import type { Episode } from '@/types';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

export type AssetTab = 'characters' | 'props' | 'scenes';

const TAB_DEFS: Array<{ key: AssetTab; label: string; icon: typeof Users; kind: 'character' | 'prop' | 'scene' }> = [
  { key: 'characters', label: '角色', icon: Users, kind: 'character' },
  { key: 'props', label: '道具', icon: Package, kind: 'prop' },
  { key: 'scenes', label: '场景', icon: MapPin, kind: 'scene' },
];

/** 单张图预估费用（与角色一键生成保持一致，仅用于确认弹窗展示） */
const COST_PER_IMAGE = 0.06;

export default function AssetStage({ episode, tab }: { episode: Episode; tab: AssetTab }) {
  const navigate = useNavigate();
  const assets = useAssetStore(useShallow((s) => s.assets.filter((a) => a.episodeId === episode.id)));
  const approveAsset = useAssetStore((s) => s.approveAsset);
  const { generate, getTaskByAsset } = useFakeGeneration();
  const { code: imageModelId, name: imageModelName } = useStageModel(tab, 'image', episode.id);

  const [bulkOpen, setBulkOpen] = useState(false);
  const activeTab = TAB_DEFS.find((t) => t.key === tab) ?? TAB_DEFS[0];
  const activeAssets = useMemo(
    () => assets.filter((a) => a.kind === activeTab.kind),
    [assets, activeTab.kind],
  );
  const summary = useMemo(() => summarizeAssets(activeAssets), [activeAssets]);

  const generateTargets = activeAssets.filter((a) => !getTaskByAsset(a.id));
  const withImage = generateTargets.filter((a) => Boolean(versionImage(a))).length;
  const approveTargets = activeAssets.filter(isAssetPendingReview);

  const switchTab = (next: AssetTab) => {
    navigate(`/comic/projects/${episode.projectId}/episodes/${episode.id}/assets?tab=${next}`, { replace: true });
  };

  // 批量提交：逐个等服务端受理，再按真实受理数汇报。
  // 原来 forEach 之后无条件 toast「已提交 N 个」，模型没选上或网关挂了也照样报成功，
  // 用户回头在卡片上找不到任何任务，只能对着日志猜。
  const runBulkGenerate = async () => {
    const targets = generateTargets;
    setBulkOpen(false);
    if (targets.length === 0) return;
    const results = await Promise.all(
      targets.map((a) => generate(a.id, { modelId: imageModelId, modelName: imageModelName })),
    );
    const okCount = results.filter(Boolean).length;
    const failed = results.length - okCount;
    if (okCount === 0) {
      toast.error(`${failed} 个${activeTab.label}图任务没有提交成功，原因见上面的提示`);
    } else if (failed > 0) {
      toast.warning(`已提交 ${okCount} 个${activeTab.label}图任务，${failed} 个没提交成功（原因见上面的提示）`);
    } else {
      toast.info(`已提交 ${okCount} 个${activeTab.label}图任务，可在卡片上查看进度`);
    }
  };

  const runApproveAll = () => {
    approveTargets.forEach((a) => approveAsset(a.id, '批量通过'));
    toast.success(`已通过 ${approveTargets.length} 个${activeTab.label}资产`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* 页签 + 批量操作：三类资产共用一条操作带，不再每页各点一遍 */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2">
        <div className="flex items-center gap-1">
          {TAB_DEFS.map((t) => {
            const list = assets.filter((a) => a.kind === t.kind);
            const stat = summarizeAssets(list);
            const active = t.key === tab;
            const Icon = t.icon;
            const allOk = stat.total > 0 && stat.ready === stat.total;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => switchTab(t.key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors',
                  active ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted/60',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
                <span className="font-mono text-2xs">
                  {stat.ready}/{stat.total}
                </span>
                {allOk && <CheckCheck className="h-3 w-3 text-success" />}
              </button>
            );
          })}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {approveTargets.length > 0 && (
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5 text-xs" onClick={runApproveAll}>
              <CheckCheck className="h-3.5 w-3.5" />
              全部通过 {approveTargets.length}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            disabled={generateTargets.length === 0}
            onClick={() => setBulkOpen(true)}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {withImage > 0 ? `重出${activeTab.label}图` : `生成${activeTab.label}图`}
            <Badge variant="outline" className="ml-0.5 bg-white/20 font-mono text-2xs text-white">
              {generateTargets.length}
            </Badge>
          </Button>
        </div>
      </div>

      {/* 本类资产的就绪度：缺图 / 被退回 都直接说出来，不用自己数 */}
      {activeAssets.length > 0 && summary.missingImage > 0 && (
        <p className="shrink-0 px-1 text-2xs text-muted-foreground">
          {activeTab.label}资产还差 {summary.missingImage} 张图未生成
          {summary.failed > 0 ? `，${summary.failed} 个被退回需要重做` : ''}。
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'characters' && <CharacterStage episode={episode} embedded />}
        {tab === 'props' && <PropStage episode={episode} />}
        {tab === 'scenes' && <SceneStage episode={episode} />}
      </div>

      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {withImage > 0 ? `重新生成${activeTab.label}图` : `生成${activeTab.label}图`}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-1 text-xs">
            <div className="flex justify-between">
              <span>本次生成</span>
              <span className="font-mono">{generateTargets.length} 张</span>
            </div>
            <div className="flex justify-between">
              <span>其中已有图（会被覆盖）</span>
              <span className="font-mono">{withImage} 张</span>
            </div>
            <div className="flex justify-between">
              <span>预估费用</span>
              <span className="font-mono">¥{(generateTargets.length * COST_PER_IMAGE).toFixed(2)}</span>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setBulkOpen(false)}>
              取消
            </Button>
            <Button type="button" onClick={runBulkGenerate}>
              确认生成
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
