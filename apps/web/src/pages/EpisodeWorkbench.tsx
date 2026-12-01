// EXPORTS: default EpisodeWorkbenchPage
// 单集导演工坊（5）：固定布局，顶部上下文 / 左侧阶段导航 / 中央决策 / 右侧来源版本依赖
import { Link, Navigate, useParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { ArrowLeft, Lock, ChevronRight, FileText, Database, PartyPopper, Clapperboard } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import EmptyState from '@/components/common/EmptyState';
import ScriptReview from '@/features/comic/ScriptReview';
import InterpretStage from '@/features/comic/InterpretStage';
import CharacterStage from '@/features/comic/CharacterStage';
import PropStage from '@/features/comic/PropStage';
import SceneStage from '@/features/comic/SceneStage';
import BlockingStage from '@/features/comic/BlockingStage';
import UnitsStage from '@/features/comic/UnitsStage';
import StageRail from '@/features/comic/StageRail';
import EpisodeSwitcher from '@/features/comic/EpisodeSwitcher';
import ProductionStage from '@/features/comic/ProductionStage';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { useShallow } from 'zustand/react/shallow';
import type { Episode, EpisodeStage } from '@/types';
import { belongsToProject, firstIncompleteGate } from '@/lib/workflow';
import { useTaskStore } from '@/stores/useTaskStore';

// short = 步骤条上的两字短名（整页一行放得下）；label = 面包屑与阻塞文案用的全称
const STAGE_DEFS: Array<{ key: EpisodeStage; label: string; short: string }> = [
  { key: 'analyze', label: '首次解读', short: '解读' },
  { key: 'directing', label: '分镜设计', short: '分镜' },
  { key: 'characters', label: '角色资产', short: '角色' },
  { key: 'props', label: '道具资产', short: '道具' },
  { key: 'scenes', label: '场景资产', short: '场景' },
  { key: 'units', label: '单元规划', short: '单元' },
  { key: 'production', label: '视频生产', short: '生产' },
];

const EP_STATUS_LABEL: Record<string, string> = {
  pending: '待解读',
  analyzing: '解读中',
  needs_review: '待确认',
  in_work: '制作中',
  blocked: '阻塞',
  done: '已完成',
};

export default function EpisodeWorkbenchPage() {
  const { projectId = '', episodeId = '', stage = 'analyze' } = useParams();
  const [showScript, setShowScript] = useState(false);
  const episode = useEpisodeStore((s) => s.episodes.find((e) => e.id === episodeId));
  const allEpisodes = useEpisodeStore((s) => s.episodes);
  const project = useProjectStore((s) => s.projects.find((p) => p.id === projectId));
  const assets = useAssetStore(useShallow((s) => s.getAssetsByEpisode(episodeId)));
  const jobs = useTaskStore((s) => s.jobs);
  // 左侧剧集切换列表：同项目、按集序排；不可用 useMemo 之外的派生，避免每次渲染新数组触发重渲染
  const projectEpisodes = useMemo(
    () => allEpisodes.filter((e) => belongsToProject(e, projectId)).sort((a, b) => a.index - b.index),
    [allEpisodes, projectId],
  );
  if (!episode || !project || !belongsToProject(episode, projectId)) {
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState icon={Clapperboard} title="未找到该剧集" description="项目或剧集可能已被删除" />
      </div>
    );
  }

  const validStage: EpisodeStage = STAGE_DEFS.some((s) => s.key === stage) ? (stage as EpisodeStage) : 'analyze';
  if (stage !== validStage) {
    return <Navigate replace to={`/comic/projects/${projectId}/episodes/${episodeId}/${stage === 'done' ? 'production' : 'analyze'}`} />;
  }
  const chars = assets.filter((a) => a.kind === 'character');
  const props = assets.filter((a) => a.kind === 'prop');
  const scenes = assets.filter((a) => a.kind === 'scene');
  // Gate 代表该类产物全部通过审核；道具是可选资产，没有道具时直接通过。
  const allApproved = (items: typeof assets) => items.length > 0 && items.every((a) =>
    a.status === 'USER_APPROVED' && !a.stale && !jobs.some((job) => job.assetId === a.id && ['queued', 'running'].includes(job.status)),
  );
  const charApproved = allApproved(chars);
  const propApproved = props.length === 0 || allApproved(props);
  const sceneApproved = allApproved(scenes);
  // 导演阶段产物（表演基调/状态变体/调度镜头/单元资产与 Prompt）：存在则须全部批准
  // 门槛只做判读，不因为历史脏数据（数组里有 null、单元缺 assets/prompt）把整页炸掉。
  const approved = (item: { status?: string } | null | undefined) => item?.status === 'USER_APPROVED';
  const allItemsApproved = (items: { status?: string }[] | null | undefined) =>
    !items || items.length === 0 || items.every(approved);
  const perfApproved = allItemsApproved(episode.performance);
  const variantApproved = allItemsApproved(episode.sceneVariants);
  const directingApproved =
    Boolean(episode.directing?.length) && (episode.directing ?? []).every(approved);
  const unitsApproved =
    Boolean(episode.executableUnits?.length) &&
    (episode.executableUnits ?? []).every((u) => {
      const unitAssets = Array.isArray(u?.assets) ? u.assets : [];
      return unitAssets.length > 0 && unitAssets.every(approved) && approved(u?.prompt);
    });

  const gates = STAGE_DEFS.map((s) => ({
    ...s,
    done:
      s.key === 'analyze'
        ? Boolean(episode.interpretation) && Boolean(episode.interpretationConfirmed)
        : s.key === 'characters'
          ? charApproved && perfApproved
          : s.key === 'props'
            ? propApproved
            : s.key === 'scenes'
              ? sceneApproved && variantApproved
              : s.key === 'directing'
                ? directingApproved
                : s.key === 'units'
                  ? unitsApproved
                  : episode.status === 'done',
  }));
  const currentIdx = gates.findIndex((g) => g.key === validStage);
  const prevGate = firstIncompleteGate(gates, currentIdx);
  const blocked = Boolean(prevGate);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 顶部：项目 > 剧集 > 当前阶段 */}
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <ButtonLink to={`/comic/projects/${projectId}`} />
        <Link to={`/comic/projects/${projectId}`} className="max-w-40 truncate text-xs text-muted-foreground hover:text-foreground">
          {project.title}
        </Link>
        <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="truncate text-xs font-medium">
          第 {episode.index} 集 · {episode.title.replace(/^第 \d+ 集：/, '')}
        </span>
        <span className="text-xs text-muted-foreground">/ {STAGE_DEFS.find((s) => s.key === validStage)?.label}</span>
        <Badge variant="outline" className="font-mono text-2xs">
          {EP_STATUS_LABEL[episode.status]}
        </Badge>
        <span className="ml-auto flex items-center gap-2">
          <Dialog open={showScript} onOpenChange={setShowScript}>
            <DialogTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 text-xs">
                <FileText className="h-3.5 w-3.5" />
                本集剧本
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl">
              <DialogHeader>
                <DialogTitle className="text-sm">本集剧本 · 第 {episode.index} 集 · {episode.title.replace(/^第 \d+ 集：/, '')}</DialogTitle>
              </DialogHeader>
              <div className="max-h-[70vh] overflow-y-auto">
                <ScriptReview episode={episode} projectId={projectId} readOnly />
              </div>
            </DialogContent>
          </Dialog>
          <span className="flex items-center gap-1 font-mono text-2xs text-muted-foreground">
            <Database className="h-3 w-3" />
            已保存
          </span>
        </span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* 左侧：剧集切换（同项目内换集，不用退回项目页） */}
        <aside className="w-full shrink-0 overflow-x-auto border-b border-border p-2 lg:w-52 lg:overflow-y-auto lg:overflow-x-hidden lg:border-b-0 lg:border-r lg:p-3">
          <EpisodeSwitcher
            episodes={projectEpisodes}
            currentId={episodeId}
            linkFor={(id) => `/comic/projects/${projectId}/episodes/${id}/${validStage}`}
          />
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* 顶部：阶段步骤条（整页宽度、只占一行） */}
          <div className="shrink-0 px-3 pt-2 md:px-4">
            <StageRail
              stages={gates.map((g, i) => ({
                key: g.key,
                label: g.short,
                done: g.done,
                // 只有「当前之后且前置未完成」才算阻塞；当前之前的未完成阶段是回看，不算阻塞
                blocked: i > currentIdx && Boolean(firstIncompleteGate(gates, i)),
              }))}
              current={validStage}
              linkFor={(key) => `/comic/projects/${projectId}/episodes/${episodeId}/${key}`}
            />
            {blocked && (
              <p className="mt-1.5 text-2xs text-destructive">
                被前置阶段阻塞：「{prevGate?.label}」尚未完成，先把它做完再推进。
              </p>
            )}
          </div>

        {/* 中央：当前阶段内容 */}
        <main className="min-h-[480px] min-w-0 flex-1 overflow-y-auto p-3 md:p-4">
          {blocked ? (
            <div className="mx-auto max-w-md rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center">
              <Lock className="mx-auto h-6 w-6 text-destructive" />
              <div className="mt-2 text-sm font-medium text-destructive">被前置 Gate 阻塞</div>
              <p className="mt-1 text-xs text-muted-foreground">
                「{prevGate?.label}」尚未完成，无法推进「{STAGE_DEFS.find((s) => s.key === validStage)?.label}」。
                <br />
                请先完成前置阶段的资产确认。
              </p>
              <Link to={`/comic/projects/${projectId}/episodes/${episodeId}/${prevGate?.key}`}>
                <Badge variant="outline" className="mt-3 cursor-pointer">前往 {prevGate?.label}</Badge>
              </Link>
            </div>
          ) : (
            <>
              {validStage === 'analyze' && <InterpretStage episode={episode} projectId={projectId} />}
              {validStage === 'characters' && <CharacterStage episode={episode} />}
              {validStage === 'props' && <PropStage episode={episode} />}
              {validStage === 'scenes' && <SceneStage episode={episode} />}
              {validStage === 'directing' && <BlockingStage episode={episode} />}
              {validStage === 'units' && <UnitsStage episode={episode} />}
              {validStage === 'production' && episode.status !== 'done' && <ProductionStage episode={episode} projectId={projectId} />}
              {validStage === 'production' && episode.status === 'done' && (
                <DoneSummary episode={episode} projectId={projectId} />
              )}
            </>
          )}
        </main>
        </div>
      </div>
    </div>
  );
}

function ButtonLink({ to }: { to: string }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" asChild>
      <Link to={to}>
        <ArrowLeft className="h-3.5 w-3.5" />
      </Link>
    </Button>
  );
}

function DoneSummary({ episode, projectId }: { episode: Episode; projectId: string }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-success/30 bg-success/5 p-6 text-center">
      <PartyPopper className="mx-auto h-7 w-7 text-success" />
      <div className="mt-2 text-sm font-semibold">第 {episode.index} 集已完成</div>
      <p className="mt-1 text-xs text-muted-foreground">演示工作流已结束。真实媒体、覆盖与哈希仍待服务端验收。</p>
      <Link to={`/comic/projects/${projectId}`} className="mt-3 inline-block">
        <Badge variant="outline" className="cursor-pointer">返回剧集列表</Badge>
      </Link>
    </div>
  );
}

