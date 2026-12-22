// EXPORTS: default EpisodeWorkbenchPage
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { ArrowLeft, FileText, Clapperboard } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '@/components/ui/dialog';
import EmptyState from '@/components/common/EmptyState';
import ScriptReview from '@/features/comic/ScriptReview';
import InterpretStage from '@/features/comic/InterpretStage';
import AssetStage, { type AssetTab } from '@/features/comic/AssetStage';
import BlockingStage from '@/features/comic/BlockingStage';
import StageRail from '@/features/comic/StageRail';
import EpisodeSwitcher from '@/features/comic/EpisodeSwitcher';
import ProductionStage from '@/features/comic/ProductionStage';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { useShallow } from 'zustand/react/shallow';
import type { EpisodeStage } from '@/types';
import { belongsToProject } from '@/lib/workflow';
import { useWorkbenchLoad } from '@/hooks/useWorkbenchLoad';
import { useStoryboardAssetDerivation } from '@/features/comic/useStoryboardAssetDerivation';
import { shotCardsOf } from '@/features/comic/storyboard-assets';
import { workspaceReview, adjacentShot } from '@/lib/storyboard-workspace';
import { useStoryboardCurrency } from '@/features/comic/useStoryboardReview';
import { getEpisodeScriptText } from '@/config/script/script-parser';

const STAGES: Array<{ key: EpisodeStage; label: string }> = [
  { key: 'analyze', label: '剧本与规划' },
  { key: 'assets', label: '资产基准' },
  { key: 'directing', label: '分镜预演' },
  { key: 'production', label: '生产与评审' },
];
export default function EpisodeWorkbenchPage() {
  const { projectId = '', episodeId = '', stage = 'analyze' } = useParams(),
    location = useLocation();
  const [showScript, setShowScript] = useState(false);
  const episode = useEpisodeStore((s) => s.episodes.find((e) => e.id === episodeId));
  const allEpisodes = useEpisodeStore((s) => s.episodes),
    project = useProjectStore((s) => s.projects.find((p) => p.id === projectId));
  const assets = useAssetStore(useShallow((s) => s.assets.filter((a) => a.episodeId === episodeId)));
  const load = useWorkbenchLoad(projectId);
  // 只在项目/剧集已回读后补齐需求，不能用旧缓存覆盖服务端身份。
  useStoryboardAssetDerivation(load.state.status === 'ready' ? episode : undefined);
  const projectEpisodes = useMemo(
    () => allEpisodes.filter((e) => belongsToProject(e, projectId)).sort((a, b) => a.index - b.index),
    [allEpisodes, projectId],
  );
  if (load.state.status === 'loading')
    return (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        正在读取项目与剧集…
      </p>
    );
  if (load.state.status === 'error')
    return (
      <div className="space-y-4 p-6">
        <p role="alert" className="text-sm text-destructive">
          {load.state.message}
        </p>
        <Button variant="outline" onClick={load.retry}>
          重新读取工作台
        </Button>
      </div>
    );
  if (!episode || !project || !belongsToProject(episode, projectId))
    return <EmptyState icon={Clapperboard} title="未找到该剧集" description="项目或剧集可能已被删除" />;
  return (
    <LoadedWorkbench
      key={episodeId}
      episodeId={episodeId}
      projectId={projectId}
      stage={stage}
      search={location.search}
      showScript={showScript}
      onScriptChange={setShowScript}
      projectEpisodes={projectEpisodes}
      assets={assets}
    />
  );
}
interface LoadedProps {
  episodeId: string;
  projectId: string;
  stage: string;
  search: string;
  showScript: boolean;
  onScriptChange(open: boolean): void;
  projectEpisodes: import('@/types').Episode[];
  assets: import('@/types').Asset[];
}
function LoadedWorkbench({
  episodeId,
  projectId,
  stage,
  search,
  showScript,
  onScriptChange,
  projectEpisodes,
  assets,
}: LoadedProps) {
  const episode = useEpisodeStore((s) => s.episodes.find((e) => e.id === episodeId))!;
  const project = useProjectStore((s) => s.projects.find((p) => p.id === projectId))!;
  const source = getEpisodeScriptText(episode, project.sourceVersions, project.currentSourceVersion),
    current = useStoryboardCurrency(episode, source);
  const base = `/comic/projects/${projectId}/episodes/${episodeId}`,
    isReview = stage === 'review';
  const valid = STAGES.some((s) => s.key === stage) ? stage : isReview ? 'production' : undefined;
  if (!valid) {
    const target = ['characters', 'props', 'scenes'].includes(stage)
      ? `assets?tab=${stage}`
      : ['done', 'units'].includes(stage)
        ? 'production'
        : 'analyze';
    return <Navigate replace to={`${base}/${target}`} />;
  }
  const tab = new URLSearchParams(search).get('tab'),
    assetTab: AssetTab = tab === 'props' || tab === 'scenes' || tab === 'characters' ? tab : 'all';
  const cards = shotCardsOf(episode),
    approved = cards.filter((c) => workspaceReview(c, adjacentShot(cards, c), source, current).approved).length;
  const gates = STAGES.map((s) => ({
    ...s,
    done:
      s.key === 'analyze'
        ? !!episode.interpretationConfirmed
        : s.key === 'assets'
          ? assets.length > 0 && assets.every((a) => a.status === 'USER_APPROVED' && !a.stale)
          : s.key === 'directing'
            ? cards.length > 0 && approved === cards.length
            : episode.status === 'done',
    blocked: false,
  }));
  const label = isReview
    ? '成片评审'
    : valid === 'analyze'
      ? '导演解读'
      : valid === 'assets'
        ? '资产准备'
        : valid === 'directing'
          ? '分镜预演'
          : '视频生产';
  return (
    <div className="creation-workspace flex h-full min-h-0 min-w-0 flex-col">
      <header className="flex min-h-16 shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-3 md:px-8">
        <Button asChild size="icon" variant="ghost" aria-label="返回项目总览">
          <Link to={`/comic/projects/${projectId}`}>
            <ArrowLeft className="size-4" />
          </Link>
        </Button>
        <Link className="max-w-40 truncate text-xs text-muted-foreground" to={`/comic/projects/${projectId}`}>
          {project.title}
        </Link>
        <span className="text-xs text-muted-foreground">/</span>
        <span className="text-xs font-medium">
          第{episode.index}集 · {label}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="ghost" size="sm">
                切换剧集
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl">
              <DialogHeader>
                <DialogTitle>选择剧集</DialogTitle>
                <DialogDescription>保留当前阶段，切换到同项目的其他剧集。</DialogDescription>
              </DialogHeader>
              <EpisodeSwitcher
                episodes={projectEpisodes}
                currentId={episodeId}
                linkFor={(id) => `/comic/projects/${projectId}/episodes/${id}/${stage}`}
              />
            </DialogContent>
          </Dialog>
          <Dialog open={showScript} onOpenChange={onScriptChange}>
            <DialogTrigger asChild>
              <Button variant="ghost" size="sm">
                <FileText className="size-4" />
                本集原文
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl">
              <DialogHeader>
                <DialogTitle>本集原文 · 第{episode.index}集</DialogTitle>
                <DialogDescription>镜头事实与对白以当前源版本为依据。</DialogDescription>
              </DialogHeader>
              <div className="max-h-[70vh] overflow-y-auto">
                <ScriptReview episode={episode} projectId={projectId} readOnly />
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </header>
      <div className="shrink-0 border-b border-border bg-card px-3 py-3 md:px-8">
        <StageRail stages={gates} current={valid as EpisodeStage} linkFor={(key) => `${base}/${key}`} />
      </div>
      <main
        className={`min-h-0 min-w-0 flex-1 p-4 md:p-8 ${valid === 'directing' ? 'flex flex-col overflow-y-auto lg:overflow-hidden' : 'overflow-y-auto pb-28 lg:pb-8'}`}
      >
        {!episode.interpretationConfirmed && valid !== 'analyze' && (
          <p className="mb-4 rounded-xl border border-border bg-card p-4 text-xs leading-6 text-muted-foreground">
            导演方案尚未确认。可以查看现有草案和素材；正式生成与审核仍需核对当前原文。
            <Link className="ml-2 text-primary" to={`${base}/analyze`}>
              前往导演解读
            </Link>
          </p>
        )}
        {valid === 'analyze' && <InterpretStage episode={episode} projectId={projectId} />}
        {valid === 'assets' && <AssetStage episode={episode} tab={assetTab} />}
        {valid === 'directing' && <BlockingStage key={search} episode={episode} />}
        {valid === 'production' && (
          <ProductionStage
            key={`${episodeId}-${isReview}`}
            episode={episode}
            projectId={projectId}
            reviewOnly={isReview}
          />
        )}
      </main>
    </div>
  );
}
