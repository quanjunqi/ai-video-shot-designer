// EXPORTS: default ComicProjectDetailPage
// 项目总览：拆集任务 → 候选确认 → 剧集卡 + 项目资产库
import { useEffect, useState } from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Clapperboard, FolderOpen, FilePenLine, Unlock, Users, Package, MapPin } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import EmptyState from '@/components/common/EmptyState';
import { ProjectScriptWorkspace } from '@/features/comic/ProjectScriptWorkspace';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import ProjectParams from '@/features/comic/ProjectParams';
import ProjectProgress from '@/features/comic/ProjectProgress';
import EpisodeCard from '@/features/comic/EpisodeCard';
import EpisodeAnalysisRun from '@/features/comic/EpisodeAnalysisRun';
import ProjectCharacterLibrary from '@/features/comic/ProjectCharacterLibrary';
import ProjectPropLibrary from '@/features/comic/ProjectPropLibrary';
import ProjectSceneLibrary from '@/features/comic/ProjectSceneLibrary';
import SourceVersionDialog from '@/features/comic/SourceVersionDialog';
import AddEpisodeDialog from '@/features/comic/AddEpisodeDialog';
import { STATUS_META } from '@/lib/projectMeta';
import { useSplitFlow } from '@/hooks/useSplitFlow';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectCharacterStore } from '@/stores/useProjectCharacterStore';
import { useProjectPropStore } from '@/stores/useProjectPropStore';
import { useProjectSceneStore } from '@/stores/useProjectSceneStore';
import { useShallow } from 'zustand/react/shallow';
import { api } from '@/lib/api/client';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

export default function ComicProjectDetailPage() {
  const { projectId = '' } = useParams();
  const [loaded,setLoaded]=useState(''),[loadError,setLoadError]=useState<string>(),[loadAttempt,setLoadAttempt]=useState(0);
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabFromUrl = searchParams.get('tab');
  const [activeTab, setActiveTabState] = useState<'episodes' | 'script' | 'characters' | 'props' | 'scenes'>(
    tabFromUrl === 'script' || tabFromUrl === 'characters' || tabFromUrl === 'props' || tabFromUrl === 'scenes' ? tabFromUrl : 'episodes'
  );
  const setActiveTab = (tab: 'episodes' | 'script' | 'characters' | 'props' | 'scenes') => {
    setActiveTabState(tab);
    setSearchParams({ tab }, { replace: true });
  };
  const unlockSplit = useProjectStore((s) => s.unlockSplit);
  const project = useProjectStore((s) => s.projects.find((p) => p.id === projectId));
  const upsertServerProject = useProjectStore((s) => s.upsertServerProject);
  const addEpisode = useEpisodeStore((s) => s.insertEpisode);
  const episodes = useEpisodeStore(useShallow((s) => s.episodes.filter((e) => e.projectId === projectId)));
  const allProjectCharacters = useProjectCharacterStore(useShallow((s) => s.characters));
  const characterCount = allProjectCharacters.filter((c) => c.projectId === projectId).length;
  const allProjectProps = useProjectPropStore(useShallow((s) => s.props));
  const propCount = allProjectProps.filter((p) => p.projectId === projectId).length;
  const allProjectScenes = useProjectSceneStore(useShallow((s) => s.scenes));
  const sceneCount = allProjectScenes.filter((s) => s.projectId === projectId).length;
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    const load=async()=>{try{const item=await api.getProject(projectId);if(!active)return;upsertServerProject(item,item.source_text??'');await useEpisodeStore.getState().loadFromServer(projectId,true);if(!active)return;
      const current=useProjectStore.getState().getProject(projectId),existing=useEpisodeStore.getState().episodes.filter(e=>e.projectId===projectId);
      // 服务端已有已确认剧集，新浏览器不能因项目旧状态再次自动拆集覆盖它们。
      if(current&&!current.split&&existing.some(e=>!['candidate','pending'].includes(e.status))){useProjectStore.getState().updateProject(projectId,{status:'in_production',split:{jobId:'restored-existing-episodes',step:4,totalSteps:4,locked:true},episodeIds:existing.map(e=>e.id)});}
      const assetReads=await Promise.all(existing.map(e=>useAssetStore.getState().loadAssetsFromServer(projectId,e.id)));
      if(!active)return;
      if(assetReads.some(ok=>!ok))toast.error('部分资产清单未能读取，请进入资产页重新核对');
      setLoaded(projectId);setLoadError(undefined);
    }catch(cause){if(active)setLoadError(cause instanceof Error?cause.message:'读取项目失败');}};void load();
    return () => { active = false; };
  }, [projectId, upsertServerProject, loadAttempt]);
  useSplitFlow(projectId,loaded===projectId);
  if(loadError)return <div className="space-y-4 p-6"><p role="alert">{loadError}</p><Button onClick={()=>{setLoadError(undefined);setLoadAttempt(v=>v+1)}}>重新读取项目</Button></div>;
  if(loaded!==projectId)return <p role="status" className="p-6 text-sm">正在读取项目与分集…</p>;

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState icon={FolderOpen} title="项目不存在" description="该项目可能已被删除" />
      </div>
    );
  }

  const locked = Boolean(project.split?.locked) || ['in_production', 'review', 'archived'].includes(project.status);
  const splitting = ['pending_parse', 'parsing', 'awaiting_confirm'].includes(project.status) && !locked;
  const meta = STATUS_META[project.status];

  return (
    <div className="creation-workspace min-h-full w-full space-y-6 p-4 md:p-8">
      {/* 项目头部 */}
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <ButtonLink to="/comic/projects" />
        <h1 className="min-w-0 truncate text-2xl font-semibold">{project.title}</h1>
        <Badge variant={meta.tone}>{meta.label}</Badge>
        <span className="ml-auto font-mono text-2xs text-muted-foreground">
          源版本 v{project.currentSourceVersion} · 风格 {project.styleVersion}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5 text-xs"
          disabled={project.status === 'parsing'}
          onClick={() => setReviseOpen(true)}
          title="修订全文并保存为新版本，旧版本留档；保存后重新拆集候选核对"
        >
          <FilePenLine className="h-3.5 w-3.5" />
          修订原文
        </Button>
      </div>

      {activeTab==='episodes'&&<section className="creation-panel flex flex-wrap items-center justify-between gap-6 bg-muted"><div className="space-y-3"><p className="creation-eyebrow">YOUR STUDIO / 创作空间</p><h2 className="text-2xl font-semibold">让每个镜头，都有可靠的视觉依据。</h2><p className="text-sm text-muted-foreground">从剧本规划到资产基准、分镜预演与视频评审，在同一条路径继续创作。</p><div className="flex flex-wrap gap-2"><Button onClick={()=>setActiveTab('script')}>剧本与分集</Button>{episodes[0]&&<Button asChild variant="outline"><Link to={`/comic/projects/${projectId}/episodes/${[...episodes].sort((a,b)=>a.index-b.index)[0].id}/assets`}>准备视觉基准</Link></Button>}</div></div><div className="flex gap-8"><div><b className="text-3xl font-semibold">{episodes.length}</b><p className="mt-2 text-xs text-muted-foreground">剧集工作区</p></div><div><b className="text-3xl font-semibold">v{project.currentSourceVersion}</b><p className="mt-2 text-xs text-muted-foreground">当前源文</p></div></div></section>}
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">项目总览 / 创作资料</p><Button variant="ghost" onClick={()=>setSettingsOpen(true)}>项目风格与设置</Button></div>
      {/* Tab 导航 */}
      <div className="flex max-w-full items-center gap-1 overflow-x-auto border-b border-border">
        <Button variant={activeTab==='script'?'secondary':'ghost'} className="shrink-0" onClick={()=>setActiveTab('script')}>剧本与分集</Button>
        <button
          type="button"
          onClick={() => setActiveTab('episodes')}
          className={cn(
            'flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
            activeTab === 'episodes'
              ? 'border-amber-500 text-amber-500'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <Clapperboard className="h-4 w-4" />
          剧集
          <Badge variant="outline" className="ml-1 font-mono text-2xs">{episodes.length}</Badge>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('characters')}
          className={cn(
            'flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
            activeTab === 'characters'
              ? 'border-amber-500 text-amber-500'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <Users className="h-4 w-4" />
          角色库
          <Badge variant="outline" className="ml-1 font-mono text-2xs">{characterCount}</Badge>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('props')}
          className={cn(
            'flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
            activeTab === 'props'
              ? 'border-emerald-500 text-emerald-500'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <Package className="h-4 w-4" />
          道具库
          <Badge variant="outline" className="ml-1 font-mono text-2xs">{propCount}</Badge>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('scenes')}
          className={cn(
            'flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
            activeTab === 'scenes'
              ? 'border-sky-500 text-sky-500'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          )}
        >
          <MapPin className="h-4 w-4" />
          场景库
          <Badge variant="outline" className="ml-1 font-mono text-2xs">{sceneCount}</Badge>
        </button>
      </div>

      {/* 两栏：左=功能主体（剧集 / 角色库），右=项目设置 + 项目资产侧栏 */}
      <div className="grid min-w-0 grid-cols-1 items-start gap-6">
        <div className="min-w-0 space-y-4">
          {activeTab === 'script' ? <><ProjectScriptWorkspace project={project} episodes={episodes} onRevise={()=>setReviseOpen(true)} onUnlock={()=>setUnlockOpen(true)}/>{splitting&&<EpisodeAnalysisRun projectId={projectId} onAddEpisode={()=>setAddOpen(true)}/>}</> : activeTab === 'episodes' ? (
            <>
              {locked && <ProjectProgress projectId={projectId} />}

              {/* 拆集区域 */}
              {splitting ? (
                <EpisodeAnalysisRun projectId={projectId} onAddEpisode={() => setAddOpen(true)} />
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold">剧集卡</h2>
                    <Badge variant="outline" className="font-mono text-2xs">
                      {episodes.length} 集
                    </Badge>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="ml-auto h-7 gap-1 text-2xs"
                      onClick={() => setUnlockOpen(true)}
                      title="解锁分集结构，回到候选核对态（可重新拆分、插入或删除剧集）；已制作的剧集产物保留"
                    >
                      <Unlock className="h-3 w-3" />
                      解锁分集
                    </Button>
                  </div>
                  {episodes.length === 0 ? (
                    <EmptyState icon={Clapperboard} title="还没有剧集" description="完成拆集后这里会出现剧集卡" />
                  ) : (
                    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 2xl:grid-cols-3">
                      {episodes.map((e) => (
                        <EpisodeCard key={e.id} episode={e} projectId={projectId} />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : activeTab === 'characters' ? (
            <ProjectCharacterLibrary projectId={projectId} />
          ) : activeTab === 'props' ? (
            <ProjectPropLibrary projectId={projectId} />
          ) : (
            <ProjectSceneLibrary projectId={projectId} />
          )}
        </div>

        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>项目风格与设置</DialogTitle><DialogDescription>项目的视觉、模型和规则配置。调整后需重新核对受影响的镜头及素材。</DialogDescription></DialogHeader><ProjectParams projectId={projectId}/></DialogContent></Dialog>
      </div>

      <SourceVersionDialog key={String(reviseOpen)} projectId={projectId} open={reviseOpen} onOpenChange={setReviseOpen} />
      <AddEpisodeDialog
        key={String(addOpen)}
        open={addOpen}
        onOpenChange={setAddOpen}
        sourceText={project?.sourceVersions[project.currentSourceVersion - 1]?.text ?? ''}
        episodeLabels={episodes
          .slice()
          .sort((a, b) => a.index - b.index)
          .map((e) => ({ index: e.index, title: e.title }))}
        defaultTitle={`第 ${episodes.length + 1} 集`}
        onSave={(input) => {
          const id = addEpisode(projectId, input);
          const inserted = useEpisodeStore.getState().getEpisode(id);
          const label = inserted ? `第 ${inserted.index} 集 · ${inserted.title.replace(/^第 \d+ 集：/, '')}` : input.title;
          toast.success(`已插入剧集「${label}」并并入源剧本（新版本 v${project?.currentSourceVersion ?? 1 + 1}），后续剧集已自动顺延`);
        }}
      />

      {/* 解锁分集确认弹窗 */}
      <AlertDialog open={unlockOpen} onOpenChange={setUnlockOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>解锁分集结构？</AlertDialogTitle>
            <AlertDialogDescription>
              解锁后回到候选核对态，可重新拆分、插入或删除剧集。已制作的解读 / 分镜 / 资产产物保留，但剧集边界变更后可能与已有产物不一致，需重新核对。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                unlockSplit(projectId);
                setUnlockOpen(false);
                toast.success('已解锁分集，可重新核对剧集结构');
              }}
            >
              确认解锁
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ButtonLink({ to }: { to: string }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" asChild>
      <Link to={to}>
        <ArrowLeft className="h-4 w-4" />
      </Link>
    </Button>
  );
}
