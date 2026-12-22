// EXPORTS: default BlockingStage
// 工作台只负责镜头选择、单镜设计与低频管理；画面和调度共用同一事实源。
import { useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import { toast } from 'sonner';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useDirectingDesign } from '@/hooks/useDirectingDesign';
import { useShotPlanning } from '@/hooks/useShotPlanning';
import { useProjectStore } from '@/stores/useProjectStore';
import { getEpisodeScriptText } from '@/config/script/script-parser';
import { shotPlanBasis } from '@/lib/shot-planning';
import { planningJsonKey, samePlanningJsonKey } from '@/lib/planning-json-key';
import { shotPlanDiagnostics } from '@/lib/shot-plan-diagnostics';
import { assertShotPlanReviewed } from '@/lib/shot-plan-review';
import { buildDirecting } from '@/mocks/directing';
import { StoryboardReviewWorkbench } from './StoryboardReviewWorkbench';
import type { Episode, ShotCard } from '@/types';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { splitDirectingShot } from '@/lib/directing-split';
import { persistStoryboard } from '@/lib/storyboard-persistence';
import { Checkbox } from '@/components/ui/checkbox';
import { useAssetStore } from '@/stores/useAssetStore';
import { sceneSpatialKey, sceneSpatialReferences } from '@/lib/scene-spatial';
export default function BlockingStage({ episode }: { episode: Episode }) {
  const design = useDirectingDesign(episode);
  const planning = useShotPlanning(episode);
  const project = useProjectStore(s => s.projects.find(p => p.id === episode.projectId));
  const candidate = episode.interpretation?.shotPlanning?.candidate;
  const spatialAssets = useAssetStore(s => s.assets);
  const spatialReferences = sceneSpatialReferences(spatialAssets, episode.projectId, episode.id);
  const planCurrent = samePlanningJsonKey(candidate?.basis, shotPlanBasis(getEpisodeScriptText(episode, project?.sourceVersions, project?.currentSourceVersion), episode.interpretation?.directorInterpretation, project?.aspectRatio ?? '9:16', spatialReferences));
  const layout = candidate?.strategy?.spatialLayout;
  const layoutKey = layout ? sceneSpatialKey(layout) : '';
  const layoutConfirmationKey = planningJsonKey([candidate?.id, candidate?.basis, layoutKey]);
  const [layoutApproval, setLayoutApproval] = useState({ key: '', checked: false });
  const layoutApproved = !layout || (layoutApproval.key === layoutConfirmationKey && layoutApproval.checked);
  const planDiagnostics = candidate ? shotPlanDiagnostics(candidate) : [];
  const planReviewed = (() => { try { if (!candidate) return false; assertShotPlanReviewed(candidate); return true; } catch { return false; } })();
  const updateEpisode = useEpisodeStore(s => s.updateEpisode);
  const cards = (episode.directing ?? []).filter((card): card is ShotCard => Boolean(card && 'camera' in card));
  const [searchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('shot'));
  const [reviewBusy, setReviewBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [rebuildOpen, setRebuildOpen] = useState(false);
  const [feedbackDraft, setFeedbackDraft] = useState({ planId: candidate?.id, value: '' });
  const planFeedback = feedbackDraft.planId === candidate?.id ? feedbackDraft.value : '';
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitBoundary, setSplitBoundary] = useState(1);
  const [splitScene, setSplitScene] = useState('');
  const [splitError, setSplitError] = useState('');
  const [splitSaving, setSplitSaving] = useState(false);
  const activeCard = cards.find(card => card.id === selectedId) ?? cards[0];
  const activeIdx = cards.findIndex(card => card.id === activeCard?.id);
  const splitShot = async () => {
    if (!activeCard || splitSaving) return;
    setSplitSaving(true); setSplitError('');
    try {
      const next = splitDirectingShot(cards, activeCard.id, splitBoundary, splitScene);
      await persistStoryboard(episode, next);
      await useEpisodeStore.getState().loadFromServer(episode.projectId, true);
      setSplitOpen(false);
      toast.success('已按原文拆成两镜，请依次重新设计调度；旧图保留为历史');
    } catch (cause) { setSplitError(cause instanceof Error ? cause.message : '拆镜保存失败，请重新读取镜头'); }
    finally { setSplitSaving(false); }
  };
  useEffect(() => {
    if (episode.directing?.length && !('camera' in episode.directing[0])) updateEpisode(episode.id, { directing: buildDirecting(episode, episode.executionTarget) });
  }, [episode, updateEpisode]);
  useEffect(() => {
    if (reviewBusy || design.generating) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, button, [contenteditable=true], [role=dialog], [role=tablist]')) return;
      if (event.altKey || event.ctrlKey || event.metaKey || document.querySelector('[role=dialog]')) return;
      const next = event.key === 'ArrowLeft' ? cards[activeIdx - 1] : event.key === 'ArrowRight' ? cards[activeIdx + 1] : undefined;
      if (next) { event.preventDefault(); setSelectedId(next.id); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [reviewBusy, design.generating, cards, activeIdx]);
  // 创建空白镜头（继承当前镜头的场景/角色基础信息）
  const createEmptyShot = (after: ShotCard, newIndex: number): ShotCard => ({
    id: `${episode.id}-shot-${Date.now().toString(36)}`,
    index: newIndex,
    sceneId: after.sceneId,
    sceneLabel: after.sceneLabel,
    base: {
      storyTime: after.base.storyTime,
      location: after.base.location,
      weather: after.base.weather,
      ratio: after.base.ratio,
      estSeconds: 5,
    },
    refs: { characters: [], scene: after.base.location, props: [], style: '项目全局风格', other: [] },
    world: {
      characters: after.world.characters.map((c) => ({ ...c })),
      props: [],
      sceneState: after.world.sceneState,
      timeState: after.world.timeState,
      weatherState: after.world.weatherState,
      lightingState: after.world.lightingState,
      priorCause: `承接上镜：${after.causal.endState || '上一镜收尾状态'}`,
    },
    event: {
      main: '',
      trigger: '',
      steps: [],
      complete: '',
      endPose: '',
    },
    acting: {
      characterId: after.acting.characterId,
      emotion: after.acting.emotion,
      intensity: '轻微',
      expression: '',
      breathing: '平稳',
      gaze: '',
      dialog: [],
    },
    camera: {
      shotSize: '中景',
      movement: '固定机位',
      composition: '三分构图',
      lens: '标准镜头',
      movePurpose: '',
      cameraZone: '',
    },
    visual: {
      keyLight: after.visual.keyLight,
      quality: after.visual.quality,
      colorTemp: after.visual.colorTemp,
      overallTone: after.visual.overallTone,
      weatherFx: after.visual.weatherFx,
      groundState: '',
      windEffect: '无风',
    },
    audio: {
      ambient: after.audio.ambient,
      sfx: '',
      sync: '',
      reverb: '自然混响',
      sourcePosition: '',
    },
    causal: {
      priorNeeded: `承接上镜：${after.causal.endState || '上一镜收尾状态'}`,
      outcome: '',
      nextAffect: '',
      irreversible: [],
      endState: '',
    },
    constraints: [],
    checklist: [],
    status: 'DRAFT',
  });

  // 插入镜头（在当前选中镜头之后）
  const insertShot = () => {
    if (!activeCard) {
      toast.error('请先选择一个镜头');
      return;
    }
    const cur = (useEpisodeStore.getState().episodes.find((e) => e.id === episode.id)?.directing ?? []) as ShotCard[];
    const insertIdx = activeIdx + 1;
    const newShot = createEmptyShot(activeCard, insertIdx + 1);
    const next = [
      ...cur.slice(0, insertIdx),
      newShot,
      ...cur.slice(insertIdx),
    ].map((c, i) => ({ ...c, index: i + 1 }));
    updateEpisode(episode.id, { directing: next });
    setSelectedId(newShot.id);
    toast.success(`已在 S${String(activeCard.index).padStart(2, '0')} 之后插入新镜头 S${String(newShot.index).padStart(2, '0')}`);
  };

  // 删除镜头
  const deleteShot = () => {
    if (!activeCard) {
      toast.error('请先选择一个镜头');
      return;
    }
    if (cards.length <= 1) {
      toast.error('至少保留一个镜头');
      return;
    }
    const cur = (useEpisodeStore.getState().episodes.find((e) => e.id === episode.id)?.directing ?? []) as ShotCard[];
    const next = cur
      .filter((c) => c.id !== activeCard.id)
      .map((c, i) => ({ ...c, index: i + 1 }));
    // 选中前一个或后一个
    const newSelected = next[Math.max(0, activeIdx - 1)];
    updateEpisode(episode.id, { directing: next });
    setSelectedId(newSelected?.id ?? null);
    toast.success(`已删除镜头 S${String(activeCard.index).padStart(2, '0')}，剩余 ${next.length} 镜`);
  };

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
    {design.error && <p role="alert" className="rounded-lg border border-destructive/30 p-3 text-xs text-destructive">{design.error}</p>}
    {design.generating && <p role="status" className="text-xs text-muted-foreground">正在调用文本模型设计调度，请等待当前任务完成…</p>}
    {activeCard ? <StoryboardReviewWorkbench episode={episode} cards={cards} selected={activeCard} busy={reviewBusy || design.generating} onSelect={setSelectedId} onBusyChange={setReviewBusy} onDesignShot={() => design.generateShot(activeCard.id)} management={<div className="space-y-4 text-xs leading-6"><p>调整镜头顺序或数量会使相关审核依据失效。已有生产素材保留，请在生产页核对覆盖范围。</p><Button className="w-full" variant="outline" disabled={reviewBusy || design.generating || activeCard.event.steps.length < 2 || !!activeCard.sourceSplit} onClick={() => { setSplitBoundary(1); setSplitScene(activeCard.sceneId); setSplitError(''); setSplitOpen(true); }}>按动作段拆分本镜</Button><Button className="w-full" variant="outline" disabled={reviewBusy || design.generating} onClick={insertShot}>在本镜后插入镜头</Button><Button className="w-full" variant="outline" disabled={reviewBusy || design.generating || cards.length <= 1} onClick={() => setDeleteOpen(true)}>删除当前镜头</Button><Button className="w-full" variant="outline" disabled={reviewBusy || design.generating} onClick={() => setRebuildOpen(true)}>导演镜头方案</Button><p className="text-muted-foreground">整集重建会重新调用模型并替换分镜设计。只改本镜请用“修改本镜”或“重新设计调度”。</p></div>} /> : <div className="rounded-xl border border-border p-6 text-center"><p className="mb-4 text-sm text-muted-foreground">分镜表尚未生成</p><Button disabled={design.generating} onClick={() => setRebuildOpen(true)}>生成分镜</Button></div>}
    <Dialog open={splitOpen} onOpenChange={open => { if (!splitSaving) setSplitOpen(open); }}><DialogContent><DialogHeader><DialogTitle>按原文动作段拆成两镜</DialogTitle><DialogDescription>动作逐字保留，原对白和后期注记放在后半镜。两镜调度需重新设计，已有画面保留为历史，生产素材不会自动替换。</DialogDescription></DialogHeader>
      {activeCard && <fieldset disabled={splitSaving} className="space-y-4">
        <label className="block space-y-2 text-xs">第一镜结束于<NativeSelect aria-label="拆镜动作边界" value={String(splitBoundary)} onChange={e => setSplitBoundary(Number(e.target.value))}>{activeCard.event.steps.slice(0, -1).map((step, i) => <NativeSelectOption key={i} value={String(i + 1)}>{i + 1}. {step}</NativeSelectOption>)}</NativeSelect></label>
        <label className="block space-y-2 text-xs">第一镜开拍场景<NativeSelect aria-label="第一镜开拍场景" value={splitScene} onChange={e => setSplitScene(e.target.value)}>{cards.filter((item, i) => cards.findIndex(other => other.sceneId === item.sceneId) === i).map(item => <NativeSelectOption key={item.sceneId} value={item.sceneId}>{item.base.location}</NativeSelectOption>)}</NativeSelect></label>
        <p className="text-xs text-muted-foreground">后半镜场景：{activeCard.base.location}。前半镜跨空间时同时要求起点与终点场景参考。</p>
        <Button disabled={!!splitError} onClick={() => void splitShot()}>{splitSaving ? '保存并核对中…' : '确认拆成两镜'}</Button>
      </fieldset>}
      {splitError && <div role="alert" className="space-y-2 text-xs text-destructive"><p>{splitError}；暂勿重复保存，请重新读取。</p><Button variant="outline" onClick={async () => { await useEpisodeStore.getState().loadFromServer(episode.projectId, true); setSplitOpen(false); }}>重新读取镜头</Button></div>}
    </DialogContent></Dialog>
    <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>删除当前镜头？</AlertDialogTitle><AlertDialogDescription>将删除此镜头及其分镜审核记录，请确认已保留需要的资料。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={deleteShot}>确认删除</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    <Dialog open={rebuildOpen} onOpenChange={open => { if (!planning.busy && !design.generating) setRebuildOpen(open); }}><DialogContent className="max-h-[92dvh] max-w-4xl overflow-y-auto"><DialogHeader><DialogTitle>导演镜头方案</DialogTitle><DialogDescription>先依据导演解读规划叙事、切点和时长。候选不替换现有镜头；采纳后再调用文本模型设计调度，旧镜头和图片归档保留。</DialogDescription></DialogHeader>
      {planning.busy && <p role="status" className="text-sm">正在建立共享空间、制定拍摄策略、规划物理镜头并独立复核…</p>}
      {design.generating && <p role="status" className="text-sm">正在逐镜设计和核对调度，全部通过后才替换旧镜头…</p>}
      {(planning.error || design.error) && <p role="alert" className="text-sm text-destructive">{planning.error || design.error}</p>}
      {!candidate && <p className="py-4 text-sm text-muted-foreground">尚无候选方案。正常需拍摄策略、镜头规划、独立复核共3次文本调用；审阅响应格式或证据矛盾时最多额外复核1次。方案未通过会显示问题，继续修订可能新增调用。不会生成图片或视频。</p>}
      {candidate && <div className="max-h-[55dvh] min-w-0 space-y-3 overflow-y-auto">
        <p className="text-sm">{candidate.shots.length} 镜 · 预计 {candidate.shots.reduce((n, shot) => n + shot.durationSeconds, 0)} 秒 · {candidate.modelCode}</p>
        {!planCurrent && <p role="alert" className="text-sm text-destructive">剧本、导演解读或画幅已变化，此方案已过期，请重新规划。</p>}
        {!planReviewed && <p role="alert" className="text-sm text-destructive">此版本未通过事实与拍摄策略复核，不能采纳，请重新规划。</p>}
        {planReviewed && <p className="text-xs text-muted-foreground">自动复核已通过，仍需你审阅实际拍法与画面可行性。</p>}
        {layout && <details open className="space-y-2 rounded-lg border border-border p-3 text-xs leading-6"><summary>共享空间布局草案 · 待你核对</summary>
          <p className="text-muted-foreground">俯视草图：右为东、上为北。坐标是导演设计，不是原文实测；当前只读取场景资产文字和版本，尚未自动核对图片。线条为机位路径，圆点为机位；人物起止占位见逐镜说明，不代表新增移动动作。</p>
          <svg viewBox="0 0 100 100" role="img" aria-label="共享空间与机位路径草图" className="h-64 w-full rounded border border-border bg-muted/20">
            {layout.floorAreas?.map(floor => <rect key={floor.id} x={floor.x} y={100 - floor.y - floor.height} width={floor.width} height={floor.height} className="fill-none stroke-border" strokeDasharray="1 1" strokeWidth={0.4}><title>可拍地面 · {floor.id} · {floor.note}</title></rect>)}
            {layout.anchors.map(anchor => <g key={anchor.id}><title>{anchor.name} · {anchor.id} · {anchor.note}</title><rect x={anchor.x} y={100 - anchor.y - anchor.height} width={anchor.width} height={anchor.height} className={anchor.kind === 'solid' ? 'fill-muted stroke-muted-foreground' : 'fill-transparent stroke-primary'} strokeWidth={0.4} /><text x={anchor.x} y={100 - anchor.y} fontSize={3} className="fill-current">{anchor.id}</text></g>)}
            {candidate.shots.map((shot, index) => shot.spatialRoute && <g key={index}><title>S{index + 1} · {shot.spatialRoute.note}</title><polyline points={shot.spatialRoute.cameraPath.map(p => `${p.x},${100 - p.y}`).join(' ')} className="fill-none stroke-primary" strokeWidth={0.5} /><circle cx={shot.spatialRoute.cameraPath[0].x} cy={100 - shot.spatialRoute.cameraPath[0].y} r={0.8} className="fill-primary" /></g>)}
          </svg>
          {layout.spaces.map(space => <p key={space.id} className="break-words"><b>{space.name}：</b>{space.sceneIds.join('、')}；{layout.anchors.filter(a => a.spaceId === space.id).map(a => `${a.id}=${a.name}（${a.provenance === 'script' ? '有原文依据，坐标仍为设计' : '设计补充'}）${a.note}`).join('；')}</p>)}
          {layout.assumptions.map((note, index) => <p key={index} className="break-words text-muted-foreground">待核对：{note}</p>)}
        </details>}
        {candidate.strategy && <details className="text-xs leading-6"><summary>本次场景拍摄策略</summary>{candidate.strategy.scenes.map(scene => <p key={scene.sceneId} className="break-words">{scene.sceneId} · {scene.viewpoint} · {scene.informationOrder} · {scene.performanceRhythm} · {scene.coverage} · {scene.cutPolicy}</p>)}</details>}
        {candidate.shots.map((shot, i) => <article key={i} className="min-w-0 space-y-2 rounded-lg border border-border p-3 text-xs leading-6">
          <h3 className="text-sm font-medium">S{String(i + 1).padStart(2, '0')} · {shot.camera.shotSize} · {shot.durationSeconds}秒</h3>
          <p className="break-words"><b>叙事目的：</b>{shot.purpose} · {shot.narrativeBeat}</p><p className="break-words"><b>观众信息：</b>{shot.audienceInfo}</p>
          <p className="break-words"><b>画面重点：</b>{shot.visualFocus}</p><p className="break-words"><b>切镜理由：</b>{shot.cutReason}</p>
          {shot.screenAction && <p className="break-words"><b>实际画面：</b>{shot.screenAction}</p>}
          <p className="break-words"><b>时长依据：</b>{shot.timingReason}</p><p className="break-words text-muted-foreground">{shot.camera.cameraZone} · {shot.camera.movement}</p>
          {shot.spatialRoute?.actors && <p className="break-words"><b>人物占位：</b>{shot.spatialRoute.actors.map(actor => `${actor.name}：${actor.openingSiteId ?? '开拍不在场'} → ${actor.endingSiteId ?? '收尾不在场'}；${actor.note}`).join('；')}。site-X-Y 为俯视坐标，不能当作必须同框的人物名单。</p>}
          <p className="break-words text-muted-foreground"><b>原文依据：</b>{candidate.sourceExcerpts.filter(item => shot.sourceIds.includes(item.id)).map(item => `${item.speaker ? `${item.speaker}${item.tone ? `（${item.tone}）` : ''}：` : ''}${item.text}`).join(' ')}</p>
        </article>)}
      </div>}
      {candidate && <label className="block space-y-2 text-xs">审阅意见（可选）<Textarea aria-label="镜头方案审阅意见" value={planFeedback} maxLength={3000} disabled={planning.busy || design.generating} onChange={event => setFeedbackDraft({ planId: candidate.id, value: event.target.value })} placeholder="例如：门在桌东侧；取物起点仍在店内；这段不要因为换人说话切镜。" /><span className="block text-muted-foreground">填写后重新核对共享布局与拍摄策略；新方案仍须独立复核。旧镜头与图片保留。</span></label>}
      {layout && <label className="flex items-start gap-2 text-xs leading-6"><Checkbox aria-label="已核对共享空间布局" checked={layoutApproved} disabled={!planCurrent || !planReviewed || planning.busy || design.generating} onCheckedChange={checked => setLayoutApproval({ key: layoutConfirmationKey, checked: checked === true })} />我已核对门、桌、通道与机位关系，并接受上述布局设计；场景图不符时先修订，不直接采纳。</label>}
      {!!episode.interpretation?.shotPlanning?.candidateHistory?.length && <details className="text-xs leading-6"><summary>旧候选方案（{episode.interpretation.shotPlanning.candidateHistory.length}版）</summary>{episode.interpretation.shotPlanning.candidateHistory.map(plan => <details key={plan.id}><summary>{plan.createdAt} · {plan.shots.length}镜</summary>{plan.shots.map((shot, index) => <p key={index} className="break-words">S{index + 1} · {shot.screenAction ?? shot.visualFocus}</p>)}</details>)}</details>}
      {episode.interpretation?.shotPlanning?.history?.length > 0 && <details className="max-h-32 overflow-y-auto text-xs"><summary>旧方案与画面归档</summary>{episode.interpretation.shotPlanning.history.map((item, i) => <div key={i} className="space-y-1 py-2"><p>{item.at} · {item.cards.length} 镜</p>{item.cards.map(card => <p key={card.id}>S{card.index} {card.event.main} {card.storyboardReview?.revisions.map((revision, j) => <a key={revision.id} className="ml-2 underline" href={revision.start.url} target="_blank" rel="noreferrer">起始图v{j + 1}</a>)}</p>)}</div>)}</details>}
      {!!planDiagnostics.length && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs leading-6">{planDiagnostics.map(issue => <p key={`${issue.shotIndex}-${issue.category}`}>S{issue.shotIndex}：{issue.description}</p>)}</div>}
      <p className="text-2xs text-muted-foreground">自动检查通过后仍需在预演中核对整场切点、人物视线与持物连续性；生成片段数量不等于物理镜头数量。</p>
      <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={planning.busy || design.generating} onClick={() => void useEpisodeStore.getState().loadFromServer(episode.projectId, true)}>重新读取方案</Button><Button variant="outline" disabled={planning.busy || design.generating} onClick={() => void planning.generate(planFeedback)}>{planFeedback.trim() ? '按审阅意见修订' : candidate ? '重新规划镜头' : '生成镜头方案'}</Button><Button disabled={!candidate || !planCurrent || !planReviewed || !layoutApproved || !!planFeedback.trim() || planning.busy || design.generating} onClick={async () => { await design.generatePlan(layout ? { ...candidate!, spatialApproval: layoutKey } : candidate!); if (useEpisodeStore.getState().getEpisode(episode.id)?.interpretation?.shotPlanning?.applied?.id === candidate!.id) setRebuildOpen(false); }}>采纳方案并设计调度</Button></div>
    </DialogContent></Dialog>
  </div>;
}
