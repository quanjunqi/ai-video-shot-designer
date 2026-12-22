// EXPORTS: StoryboardReviewWorkbench
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAssetStore } from '@/stores/useAssetStore';
import { shotAssetReadiness } from '@/lib/creation-workflow';
import { List, Play, Square, MoreHorizontal, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Image } from '@/components/ui/image';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { useProjectStore } from '@/stores/useProjectStore';
import { latestStoryboard, shotReviewToken } from '@/lib/storyboard-review';
import { adjacentShot, generationStatus, workspaceReview, storyboardRailFrame } from '@/lib/storyboard-workspace';
import { useStoryboardReview, useStoryboardCurrency } from './useStoryboardReview';
import { StoryboardFrameView } from './StoryboardFrameView';
import { StoryboardFrameEditDialog } from './StoryboardFrameEditDialog';
import { storyboardEditPending } from '@/lib/storyboard-edit';
import { ShotEditDialog } from './ShotEditDialog';
import { StoryboardApprovalDialog } from './StoryboardApprovalDialog';
import { StoryboardWorkspaceDrawer, type WorkspacePanel } from './StoryboardWorkspaceDrawer';
import type { Episode, ShotCard } from '@/types';

interface WorkbenchProps {
  episode: Episode; busy: boolean; cards: ShotCard[]; selected: ShotCard;
  onSelect(id: string): void; onBusyChange(busy: boolean): void;
  onDesignShot(): void; management?: ReactNode;
}
interface RailProps { cards: ShotCard[]; selected: ShotCard; source: string; disabled: boolean; isCurrent(card: ShotCard): boolean; onSelect(id: string): void }
function ShotRail({ cards, selected, source, disabled, isCurrent, onSelect }: RailProps) {
  const [query, setQuery] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const filtered = cards.filter(card => (!pendingOnly || !workspaceReview(card, adjacentShot(cards, card), source, isCurrent).approved)
    && `${card.index} ${card.sceneLabel} ${card.event.main}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const scenes = [...new Map(filtered.map(card => [card.sceneId, card.sceneLabel])).entries()];
  return <nav aria-label="镜头列表" className="min-w-0 space-y-4">
    <div className="flex items-center justify-between"><h2 className="text-sm font-medium">本集镜头</h2><span className="text-xs text-muted-foreground">{cards.length} 镜</span></div>
    <Input aria-label="搜索镜头" placeholder="搜索镜号、事件…" value={query} onChange={e => setQuery(e.target.value)} />
    <div className="flex gap-1"><Button size="sm" variant={!pendingOnly ? 'secondary' : 'ghost'} onClick={() => setPendingOnly(false)}>全部</Button><Button size="sm" variant={pendingOnly ? 'secondary' : 'ghost'} onClick={() => setPendingOnly(true)}>待处理</Button></div>
    {scenes.map(([sceneId, label]) => <section key={sceneId} className="space-y-2"><h3 className="px-1 text-xs font-medium text-muted-foreground">{label || sceneId}</h3>{filtered.filter(card => card.sceneId === sceneId).map(card => {
      const frame = storyboardRailFrame(card, source);
      const status = workspaceReview(card, adjacentShot(cards, card), source, isCurrent);
      return <button type="button" key={card.id} disabled={disabled} aria-current={selected.id === card.id ? 'step' : undefined} onClick={() => onSelect(card.id)} className={`grid w-full min-w-0 grid-cols-[56px_minmax(0,1fr)] gap-2 rounded-xl border p-2 text-left transition-colors focus-visible:outline-primary disabled:opacity-50 ${selected.id === card.id ? 'border-primary/40 bg-primary/5' : 'border-transparent hover:bg-muted/60'}`}>
        {frame ? <Image src={frame.url} alt={`S${card.index}缩略图`} className="aspect-video w-full self-center rounded object-contain" /> : <span className="flex aspect-video items-center justify-center self-center rounded bg-muted text-2xs text-muted-foreground">{status.label}</span>}
        <span className="min-w-0"><span className="flex justify-between gap-1 text-xs"><b>S{String(card.index).padStart(2, '0')}</b><span className="text-muted-foreground">{card.base.estSeconds}秒</span></span><span className="mt-1 block truncate text-xs">{card.event.main || '主事件待设计'}</span><span className={`mt-1 block text-2xs ${status.approved ? 'text-success' : 'text-muted-foreground'}`}>{status.label}</span></span>
      </button>;
    })}</section>)}
    {!filtered.length && <p className="py-4 text-xs text-muted-foreground">没有符合条件的镜头</p>}
  </nav>;
}

interface EditorProps extends WorkbenchProps { source: string; playing: boolean; elapsed: number; onTogglePlay(): void; onStop(): void; }
function WorkspaceEditor({ episode, selected: card, cards, source, busy, onBusyChange, onDesignShot, management, playing, elapsed, onTogglePlay, onStop }: EditorProps) {
  const editor = useStoryboardReview(episode, card, source);
  const isCurrent = useStoryboardCurrency(episode, source);
  const assets=useAssetStore(s=>s.assets);
  const readiness=shotAssetReadiness(card,assets.filter(a=>a.episodeId===episode.id),window.location.origin);
  const next = adjacentShot(cards, card);
  const latest = latestStoryboard(card);
  const review = card.storyboardReview ?? { revisions: [] };
  const status = workspaceReview(card, next, source, isCurrent);
  const [view, setView] = useState('shot');
  const [pose, setPose] = useState<'start' | 'end'>('start');
  const [pair, setPair] = useState(false);
  const [beforeId, setBeforeId] = useState('');
  const [panel, setPanel] = useState<WorkspacePanel>();
  const [dialog, setDialog] = useState<'edit' | 'approve' | 'reject' | 'frame-edit'>();
  const generation = review.generation;
  const pending = generation && !generation.published && generation.shotToken === shotReviewToken(card, source) && ![generation.start, generation.end].some(frame => frame.status === 'failed');
  const editPending = storyboardEditPending(review);
  const unresolved = editPending || Boolean(generation && !generation.published && [generation.start, generation.end].some(frame => ['submitting', 'running', 'unknown'].includes(frame.status)));
  const alternatives = review.revisions.filter(item => item.id !== latest?.id);
  const previous = alternatives.find(item => item.id === beforeId) ?? alternatives.at(-1);
  const disabled = busy || editor.busy || playing;
  const issues = [review.facts, review.composition, next ? review.outgoingCut : undefined].filter(item => item?.status === 'rejected');
  const displayPose = playing ? elapsed < Math.max(1, card.base.estSeconds) / 2 ? 'start' : 'end' : pose;
  useEffect(() => { onBusyChange(editor.busy || playing || Boolean(dialog)); return () => onBusyChange(false); }, [editor.busy, playing, dialog, onBusyChange]);
  const action = unresolved ? '查询原任务' : pending ? '恢复未完成任务' : status.issue ? '设计本镜调度' : latest ? '重新生成起止图' : '生成起止图';
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col pb-28 lg:pb-0">
    <div className="grid min-w-0 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_256px] 2xl:grid-cols-[minmax(0,1fr)_288px]">
      <section className="min-w-0 bg-muted/20 p-4 lg:overflow-y-auto xl:p-6" aria-label="分镜画布">
        <div className="mb-5 flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0"><h2 className="text-base font-semibold">S{String(card.index).padStart(2, '0')} <span className="ml-2 text-xs font-normal text-muted-foreground">{card.camera.shotSize} · {card.base.estSeconds}秒</span></h2><p className="mt-1 truncate text-xs text-muted-foreground">{card.sceneLabel}</p></div>
          <Tabs value={playing ? 'shot' : view} onValueChange={setView}><TabsList><TabsTrigger disabled={playing} value="shot">本镜</TabsTrigger><TabsTrigger disabled={playing} value="cut">衔接</TabsTrigger><TabsTrigger disabled={playing} value="versions">版本</TabsTrigger></TabsList></Tabs>
        </div>
        {(editor.state.status === 'error' || editor.state.status === 'unknown') && <div role="alert" className="mb-4 space-y-2 rounded-lg border border-destructive/30 p-3 text-xs text-destructive"><p>{editor.state.message}</p><Button size="sm" variant="outline" onClick={editor.refresh}>重新读取镜头</Button></div>}
        {editor.state.status === 'saving' && <p role="status" className="mb-3 text-xs text-muted-foreground">{editor.generating ? '正在等待原图片任务…' : '正在保存并回读…'}</p>}
        {latest && !isCurrent(card) && <p role="status" className="mb-4 rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs text-warning">当前画面尚未满足正式参考要求，或调度、原文、参考已变化；修订草案不能直接通过生产审核。</p>}
        {(playing || view === 'shot') && <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div className="flex gap-1"><Button size="sm" variant={displayPose === 'start' && !pair ? 'secondary' : 'ghost'} disabled={playing} onClick={() => { setPose('start'); setPair(false); }}>起始图</Button><Button size="sm" variant={displayPose === 'end' && !pair ? 'secondary' : 'ghost'} disabled={playing} onClick={() => { setPose('end'); setPair(false); }}>结束图</Button></div><Button size="sm" variant={pair ? 'secondary' : 'ghost'} disabled={playing} onClick={() => setPair(value => !value)}>起止对照</Button></div>
          {pair && !playing ? <div className="grid min-w-0 gap-4 xl:grid-cols-2"><StoryboardFrameView key={`${latest?.id}-start`} frame={latest?.start} label="本镜 · 起始图" /><StoryboardFrameView key={`${latest?.id}-end`} frame={latest?.end} label="本镜 · 结束图" /></div> : <StoryboardFrameView key={`${latest?.id}-${displayPose}`} frame={latest?.[displayPose]} label={`本镜 · ${displayPose === 'start' ? '起始图' : '结束图'}`} />}
          {!playing && !pair && latest?.[pose] && <Button size="sm" variant="outline" className="mt-4" disabled={disabled || unresolved || Boolean(pending)} onClick={() => setDialog('frame-edit')}>标注并局部修订</Button>}
          <p className="mt-5 border-t border-border pt-4 text-xs leading-6 text-muted-foreground">{playing ? `静态预演 · ${elapsed.toFixed(1)} / ${card.base.estSeconds}秒。起止图按时长切换。` : latest ? `v${review.revisions.findIndex(item => item.id === latest.id) + 1} · ${latest.reason}` : '画面将展示在这里，文字调度见右侧。'}</p>
        </>}
        {!playing && view === 'cut' && <>{next ? <><div className="grid min-w-0 gap-4 xl:grid-cols-2"><StoryboardFrameView key={`${latest?.id}-cut-end`} frame={latest?.end} label={`S${card.index} · 结束图`} /><StoryboardFrameView key={`${latestStoryboard(next)?.id}-cut-start`} frame={latestStoryboard(next)?.start} label={`S${next.index} · 起始图`} /></div><p className="mt-5 text-xs leading-6 text-muted-foreground">{status.outgoingCut} · 核对屏幕方向、视线、持物与光色。{!status.cutReady && ' 下一镜缺图或画面过期，暂不能通过。'}</p></> : <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">本镜为场尾，不把下一场当作同场衔接。</p>}</>}
        {!playing && view === 'versions' && <div className="min-w-0 space-y-4">{previous ? <><NativeSelect aria-label="选择历史分镜版本" value={previous.id} onChange={e => setBeforeId(e.target.value)}>{alternatives.map(item => <NativeSelectOption key={item.id} value={item.id}>v{review.revisions.findIndex(revision => revision.id === item.id) + 1} · {item.reason}</NativeSelectOption>)}</NativeSelect><Button size="sm" variant="outline" onClick={() => setPose(value => value === 'start' ? 'end' : 'start')}>{pose === 'start' ? '对照结束图' : '对照起始图'}</Button><div className="grid min-w-0 gap-4 xl:grid-cols-2"><StoryboardFrameView key={`${previous.id}-${pose}`} frame={previous[pose]} label={`对照版本 · ${pose === 'start' ? '起始图' : '结束图'}`} /><StoryboardFrameView key={`${latest?.id}-${pose}`} frame={latest?.[pose]} label={`当前待审 · ${pose === 'start' ? '起始图' : '结束图'}`} /></div></> : <p className="py-6 text-sm text-muted-foreground">尚无前一版本，保存新画面后可对照。</p>}<ol className="space-y-2 text-xs">{review.revisions.map((item, index) => <li key={item.id} className="rounded-xl border border-border p-3"><b>v{index + 1}</b> · {item.reason}{item.id === latest?.id ? <Badge variant="outline" className="ml-2">当前待审版本</Badge> : <Button size="sm" variant="outline" className="ml-2" disabled={disabled || unresolved || item.shotToken !== shotReviewToken(card, source)} onClick={() => editor.selectRevision(item.id)}>选作待审版本</Button>}<span className="mt-1 block break-words text-muted-foreground">{new Date(item.createdAt).toISOString()} · {item.start.name}{item.end ? ` / ${item.end.name}` : ' / 无结束图'}</span></li>)}</ol></div>}
      </section>
      <aside className="flex min-w-0 flex-col border-t border-border bg-card lg:min-h-0 lg:border-l lg:border-t-0" aria-label="本镜调度">
        <div className="space-y-5 p-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto"><div className="flex items-center justify-between"><h2 className="text-sm font-semibold">本镜调度</h2><Badge variant="outline">{status.label}</Badge></div>
        <section className="space-y-2"><h3 className="text-xs text-muted-foreground">本镜事件</h3><p className="break-words text-sm leading-6">{card.event.main || '尚未设计'}</p>{card.acting.dialog.map((line, index) => <p key={`${line.speaker}-${index}`} className="break-words rounded-lg bg-muted/50 p-3 text-xs leading-6">{line.speaker}：{line.line}</p>)}</section>
        <section className="space-y-3"><h3 className="text-xs text-muted-foreground">开拍状态</h3>{card.world.characters.map(person => <div key={person.id} className="break-words text-xs leading-6"><b>{person.name}</b>{person.visibility === 'enters_later' && <span className="text-muted-foreground"> · 稍后入画</span>}<p className="text-muted-foreground">{[person.position, person.facing, person.headFacing, person.gaze, person.bodyState].filter(Boolean).join('；') || '站位与朝向待设计'}</p></div>)}{card.world.props.length > 0 && <p className="break-words text-xs leading-6 text-muted-foreground">{card.world.props.map(prop => `${prop.name}：${prop.holder || prop.position}，${prop.state}`).join('；')}</p>}</section>
        <section className="space-y-2"><h3 className="text-xs text-muted-foreground">本镜参考基准</h3><div className="flex flex-wrap gap-2">{readiness.references.map(ref=><Badge key={ref.assetId} variant="outline">{ref.name} · v{ref.version}</Badge>)}</div>{(readiness.error||readiness.missingReferences.length>0)&&<p className="text-xs leading-6 text-warning">{readiness.error||'还缺：'+readiness.missingReferences.join('、')}。可做构图草案，暂不能正式通过。</p>}<Button asChild size="sm" variant="outline"><Link to={`/comic/projects/${episode.projectId}/episodes/${episode.id}/assets?shot=${encodeURIComponent(card.id)}`}>准备本镜资产</Link></Button></section>
        <section className="space-y-2"><h3 className="text-xs text-muted-foreground">收尾状态</h3><p className="break-words text-xs leading-6">{(card.event.endPose || card.causal.endState).split('道具收尾账本：')[0] || '待设计'}</p></section>
        <p className="break-words text-xs leading-6 text-muted-foreground">{card.camera.shotSize} · {card.camera.movement} · {card.base.estSeconds}秒<br />{card.camera.cameraZone || '摄影机位置待设计'}</p>
        {card.planning && <section className="space-y-2 text-xs leading-6"><h3 className="text-xs text-muted-foreground">导演意图</h3><p className="break-words">{card.planning.purpose}</p><p className="break-words text-muted-foreground">画面重点：{card.planning.visualFocus}<br />切镜理由：{card.planning.cutReason}<br />时长依据：{card.planning.timingReason}</p></section>}
        {issues.length > 0 && <section className="space-y-2 rounded-xl border border-destructive/20 bg-destructive/5 p-3"><h3 className="text-xs font-medium text-destructive">当前问题</h3>{issues.map((item, index) => <p key={index} className="break-words text-xs leading-6 text-destructive">{item?.reason}</p>)}</section>}
        <div className="flex flex-wrap gap-1"><Button size="sm" variant="ghost" onClick={() => setPanel('source')}>原文依据</Button><Button size="sm" variant="ghost" onClick={() => setPanel('references')}>参考与提示词</Button></div>
        </div><div className="shrink-0 space-y-2 border-t border-border p-4"><Button className="w-full" disabled={disabled || (!unresolved && !pending && !status.issue && !editor.imageModel.code)} onClick={() => { if (unresolved) { setPanel('tasks'); if (editPending) void editor.reviseFrame(); else void editor.generate('query'); } else if (pending) setPanel('tasks'); else if (status.issue) onDesignShot(); else editor.generate('new'); }}>{action}<ArrowRight className="ml-2 size-4" /></Button><Button asChild variant="outline" className="w-full" disabled={disabled||!status.approved}><Link aria-disabled={disabled||!status.approved} onClick={e=>{if(disabled||!status.approved)e.preventDefault()}} to={`/comic/projects/${episode.projectId}/episodes/${episode.id}/production?shot=${encodeURIComponent(card.id)}`}>送入视频生产</Link></Button><Button variant="ghost" className="w-full" disabled={disabled} onClick={() => setDialog('edit')}>修改本镜</Button><Button variant="ghost" size="sm" className="w-full" disabled={disabled || Boolean(unresolved)} onClick={onDesignShot}>重新设计调度</Button><p className="text-2xs leading-5 text-muted-foreground">{generation && !generation.published ? `起始：${generationStatus[generation.start.status]} / 结束：${generationStatus[generation.end.status]}` : latest?.generated?.missingReferences.length ? '当前为构图草案，身份参考未齐' : '生成与重设计会调用已配置的模型'}</p></div>
      </aside>
    </div>
    <footer className="fixed inset-x-0 bottom-0 z-10 flex shrink-0 flex-wrap lg:static items-center justify-between gap-3 border-t border-border bg-card px-4 py-3" aria-label="本镜审核">
      <div className="min-w-0 text-xs"><p className="font-medium">{status.approved ? '本镜已通过核对' : '核对后再通过本镜'}</p><p className="mt-1 text-2xs text-muted-foreground">剧情 {status.facts} · 画面 {status.composition} · 衔接 {status.outgoingCut}</p></div>
      <div className="flex gap-2"><Button size="sm" variant="outline" disabled={disabled} onClick={() => setDialog('reject')}>标记问题</Button><Button size="sm" disabled={disabled || status.approved} onClick={() => setDialog('approve')}>通过本镜</Button></div>
    </footer>
    <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-2"><Button size="sm" variant="ghost" disabled={(busy && !playing) || editor.busy || Boolean(dialog)} onClick={onTogglePlay}>{playing ? <Square className="mr-2 size-3" /> : <Play className="mr-2 size-3" />}{playing ? '停止预演' : '预演本场'}</Button><span className="mr-auto text-2xs text-muted-foreground">静态分镜预演</span><Button size="sm" variant="ghost" onClick={() => { onStop(); setPanel('tasks'); }}>任务与恢复</Button><Button size="sm" variant="ghost" disabled={disabled} onClick={() => setPanel('upload')}>上传图</Button><Button size="sm" variant="ghost" disabled={disabled} onClick={() => setPanel('management')} aria-label="镜头管理"><MoreHorizontal className="size-4" /></Button></div>
    {panel && <StoryboardWorkspaceDrawer panel={panel} card={card} source={source} editor={editor} management={management} onClose={() => setPanel(undefined)} />}
    {dialog === 'edit' && <ShotEditDialog card={card} source={source} editor={editor} onClose={() => setDialog(undefined)} />}
    {dialog === 'frame-edit' && latest && <StoryboardFrameEditDialog key={`${latest.id}-${pose}`} revision={latest} pose={pose} editor={editor} onClose={() => { setDialog(undefined); setPanel('tasks'); }} />}
    {(dialog === 'approve' || dialog === 'reject') && <StoryboardApprovalDialog mode={dialog} card={card} next={next} source={source} isCurrent={isCurrent} editor={editor} onClose={() => setDialog(undefined)} />}
  </div>;
}

export function StoryboardReviewWorkbench(props: WorkbenchProps) {
  const { episode, cards, selected, onSelect, busy } = props;
  const project = useProjectStore(s => s.projects.find(item => item.id === episode.projectId));
  const fullSource = project?.sourceVersions.find(item => item.version === project.currentSourceVersion)?.text ?? '';
  const source = episode.scriptDraft ?? fullSource.slice(episode.sourceSpan.start, episode.sourceSpan.end);
  const isCurrent = useStoryboardCurrency(episode, source);
  const [railOpen, setRailOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const scene = useMemo(() => cards.filter(card => card.sceneId === selected.sceneId), [cards, selected.sceneId]);
  const index = scene.findIndex(card => card.id === selected.id);
  const approved = cards.filter(card => workspaceReview(card, adjacentShot(cards, card), source, isCurrent).approved).length;
  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    const duration = Math.max(1, selected.base.estSeconds || 1);
    const timer = window.setInterval(() => {
      const seconds = (performance.now() - start) / 1000;
      setElapsed(Math.min(seconds, duration));
      if (seconds >= duration) { const next = scene[index + 1]; if (next) { setElapsed(0); onSelect(next.id); } else setPlaying(false); }
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, selected.id, selected.base.estSeconds, scene, index, onSelect]);
  const select = (id: string) => { setPlaying(false); setElapsed(0); onSelect(id); setRailOpen(false); };
  const railProps = { cards, selected, source, disabled: busy || playing, isCurrent, onSelect: select };
  return <section className="flex min-h-0 min-w-0 shrink-0 flex-col rounded-xl lg:flex-1 lg:shrink lg:overflow-hidden border border-border bg-card" aria-label="分镜工作台">
    <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3"><Button size="sm" variant="outline" className="lg:hidden" onClick={() => setRailOpen(true)}><List className="mr-2 size-4" />镜头</Button><h1 className="text-sm font-semibold">分镜预演</h1><span className="text-xs text-muted-foreground">{cards.length}镜 · {cards.reduce((sum, card) => sum + card.base.estSeconds, 0)}秒</span><span className="ml-auto text-xs text-muted-foreground">{approved} / {cards.length} 已核对</span></header>
    <div className="flex min-h-0 min-w-0 flex-1"><aside className="hidden w-48 shrink-0 overflow-y-auto border-r border-border bg-card p-3 lg:block 2xl:w-56"><ShotRail {...railProps} /></aside><WorkspaceEditor key={selected.id} {...props} source={source} playing={playing} elapsed={elapsed} onStop={() => setPlaying(false)} onTogglePlay={() => { setElapsed(0); setPlaying(value => !value); }} /></div>
    <Sheet open={railOpen} onOpenChange={setRailOpen}><SheetContent side="left" className="overflow-y-auto"><SheetHeader><SheetTitle>选择镜头</SheetTitle><SheetDescription>按场分组，选择后回到画布</SheetDescription></SheetHeader>{railOpen && <ShotRail {...railProps} />}</SheetContent></Sheet>
  </section>;
}
