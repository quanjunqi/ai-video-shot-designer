import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
// EXPORTS: StoryboardWorkspaceDrawer
import { useState, type ReactNode } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { assertStoryboardEndPlan } from '@/lib/storyboard-end-plan';
import { sameJson } from '@/lib/scene-look-persistence';
import { Button } from '@/components/ui/button';
import { Image } from '@/components/ui/image';
import { storyboardReferenceCaption } from '@/lib/keyframe-prompt';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { describeShotAction, describeShotBlocking } from '@/lib/shot-blocking';
import { latestStoryboard, shotSourceEvidence, shotReviewToken } from '@/lib/storyboard-review';
import { generationStatus } from '@/lib/storyboard-workspace';
import { storyboardEditPending } from '@/lib/storyboard-edit';
import type { ShotCard } from '@/types';
import type { useStoryboardReview } from './useStoryboardReview';

export type WorkspacePanel = 'source' | 'references' | 'tasks' | 'upload' | 'management';
interface Props { panel: WorkspacePanel; card: ShotCard; source: string; editor: ReturnType<typeof useStoryboardReview>; management?: ReactNode; onClose(): void }
export function StoryboardWorkspaceDrawer({ panel, card, source, editor, management, onClose }: Props) {
  const generation = card.storyboardReview?.generation;
  const revision = latestStoryboard(card);
  const editSource = [card.storyboardReview?.editIntent, ...(card.storyboardReview?.editHistory ?? [])].find(item => item && item.id === revision?.edit?.intentId);
  const [confirmEndReplacement, setConfirmEndReplacement] = useState(false);
  const [enabled, setEnabled] = useState(Boolean(card.storyboardReview?.endPlan));
  const [visible, setVisible] = useState(card.storyboardReview?.endPlan?.visibleCharacters ?? card.world.characters.map(ch => ch.name));
  const [framing, setFraming] = useState(card.storyboardReview?.endPlan?.framing ?? '');
  const [referenceFiles, setReferenceFiles] = useState<Record<'start' | 'end', { layout?: File; material?: File; composition?: boolean; confirmedToken?: string; instruction?: string }>>({ start: {}, end: {} });
  const referenceLocked = storyboardEditPending(card.storyboardReview) || generation && [generation.start, generation.end].some(frame => ['submitting', 'running', 'unknown'].includes(frame.status));
  const plan = enabled ? { visibleCharacters: visible, framing: framing.trim() } : undefined;
  const planDirty = !sameJson(plan, card.storyboardReview?.endPlan);
  const pending = generation && !generation.published;
  const savePlan = async () => {
    await editor.saveShot({ ...card, storyboardReview: { ...card.storyboardReview, revisions: card.storyboardReview?.revisions ?? [], endPlan: plan } }, () => assertStoryboardEndPlan(card, plan));
  };
  const titles = { source: '原文与动作依据', references: '参考与提示词', tasks: '任务与恢复', upload: '上传分镜图', management: '镜头管理' };
  return <Sheet open onOpenChange={open => { if (!open && (editor.state.status !== 'saving' || editor.generating)) onClose(); }}><SheetContent className="w-full overflow-y-auto sm:max-w-2xl"><SheetHeader><SheetTitle>{titles[panel]}</SheetTitle><SheetDescription>S{String(card.index).padStart(2, '0')} · {card.sceneLabel}</SheetDescription></SheetHeader>
    {panel === 'source' && <div className="space-y-4 text-xs leading-6"><p className="text-muted-foreground">逐字命中仅作定位，不代表已覆盖完整原文。</p>{shotSourceEvidence(card, source).map(item => <blockquote key={`${item.start}:${item.end}`} className="rounded-lg border-l-2 border-primary bg-muted/30 p-3">{item.text}<p className="text-muted-foreground">字符 [{item.start}, {item.end})</p></blockquote>)}<details><summary className="cursor-pointer">完整本集原文</summary><pre className="whitespace-pre-wrap break-words">{source || '未找到本集原文'}</pre></details><h3 className="text-sm font-medium">动作完整性</h3><p className="whitespace-pre-wrap break-words">{describeShotAction(card)}</p><details><summary className="cursor-pointer">完整开拍调度与道具</summary><p className="whitespace-pre-wrap break-words">{describeShotBlocking(card)}</p></details></div>}
    {panel === 'references' && <section className="min-w-0 space-y-4 text-xs leading-6">
      {revision?.edit && <div className="space-y-2 rounded-lg border border-border p-3"><h3 className="text-sm font-medium">本版局部修订来源</h3><p>本次参考为基底原图与区域标注图；下方身份、风格记录用于追溯基底依据。</p>{editSource ? <><a className="block text-primary underline" href={editSource.original.url} target="_blank" rel="noreferrer">查看修订原图</a><a className="block text-primary underline" href={editSource.annotated.url} target="_blank" rel="noreferrer">查看区域标注参考</a><p className="break-words">{editSource.instruction}<br />保留：{editSource.preserve}</p></> : <p>来源任务记录未加载，请重新读取镜头。</p>}</div>}
      <h3 className="text-sm font-medium">外观参考与本镜状态</h3>
      <p className="text-muted-foreground">人物图锁定身份与服装，道具图锁定外形。佩戴、持握与位置由本镜调度决定；可替换道具应独立准备，不作为固定服装。当前资产内容仍需实看核对。</p>
      <p className="break-words">本镜拍法：{card.camera.shotSize}；{card.camera.lens}；{card.camera.cameraZone}；{card.camera.movement}</p>
      <details><summary className="cursor-pointer">查看人物朝向、持握与道具状态</summary><p className="whitespace-pre-wrap break-words">{describeShotBlocking(card)}</p></details>
      {editor.preview.status === 'ready' && <div className="grid min-w-0 grid-cols-2 gap-3">{editor.preview.value.references.filter(ref => ref.kind === 'character' || ref.kind === 'prop').map(ref => <a key={`${ref.kind}:${ref.name}`} href={ref.url} target="_blank" rel="noreferrer" className="min-w-0 rounded-lg border border-border p-2"><Image src={ref.url} alt={`${ref.kind === 'character' ? '人物' : '道具'}参考：${ref.name}`} className="aspect-square w-full rounded-md bg-muted object-contain" /><p className="mt-2 break-words">{ref.name}</p><p className="text-muted-foreground">{ref.kind === 'character' ? '身份与服装' : '外形与材质'}</p></a>)}</div>}
      {(['start', 'end'] as const).map(pose => {
        const title = pose === 'start' ? '起始' : '结束';
        const saved = card.storyboardReview?.frameReferences?.[pose];
        const files = referenceFiles[pose];
        const composition = files.composition ?? Boolean(saved);
        const token = shotReviewToken(card, source);
        const confirmed = files.confirmedToken === token;
        return <fieldset key={pose} disabled={editor.busy || Boolean(referenceLocked)} className="min-w-0 space-y-3 rounded-xl border border-border p-4">
          <legend className="px-1 font-medium">{title}时点参考方案</legend>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={!composition ? 'secondary' : 'outline'} aria-pressed={!composition} onClick={() => setReferenceFiles(value => ({ ...value, [pose]: { composition: false } }))}>基础参考</Button>
            <Button size="sm" variant={composition ? 'secondary' : 'outline'} aria-pressed={composition} onClick={() => setReferenceFiles(value => ({ ...value, [pose]: { ...value[pose], composition: true } }))}>补充构图参考</Button>
          </div>
          {!composition ? <><p className="text-muted-foreground">使用已准备的人物、道具、场景及风格参考，数量按本时点实际入画需求确定。</p>{saved && <Button size="sm" variant="outline" onClick={async () => { if (await editor.saveFrameReferences(pose)) setReferenceFiles(value => ({ ...value, [pose]: { composition: false } })); }}>保存为基础参考</Button>}</> : <>
            <p className="text-muted-foreground">构图表达机位、人物朝向、人与道具接触及遮挡关系；身份和道具外形继续使用独立参考。这是提示词分工，不能保证模型严格执行几何关系。</p>
            {saved && <p className={saved.shotToken === token ? 'text-muted-foreground' : 'text-warning'}>{saved.shotToken === token ? `已保存：${saved.sceneName}${saved.mode ? ' · 构图模式' : ' · 旧版成对分离模式'}` : '镜头依据已变化，请重新核对并保存'}</p>}
            {(['layout', 'material'] as const).map(role => <div key={role} className="min-w-0 space-y-2">
              <Label htmlFor={`ref-${pose}-${role}`}>{role === 'layout' ? '构图参考图' : '材质采样（可选，避免完整房间构图）'}</Label>
              {saved?.[role] && <a className="block min-w-0 text-primary underline" href={saved[role].url} target="_blank" rel="noreferrer"><Image src={saved[role].url} alt={`${title}${role === 'layout' ? '构图' : '材质'}参考`} className="h-28 w-full rounded-md bg-muted object-contain" /><span className="break-words">{saved[role].name}</span></a>}
              <Input key={saved?.[role]?.assetId ?? role} id={`ref-${pose}-${role}`} type="file" accept="image/png,image/jpeg,image/webp" onChange={e => setReferenceFiles(value => ({ ...value, [pose]: { ...value[pose], [role]: e.target.files?.[0], confirmedToken: undefined } }))} />
            </div>)}
            <Label htmlFor={`ref-${pose}-instruction`}>补充说明（可选）</Label>
            <Textarea id={`ref-${pose}-instruction`} maxLength={1600} value={files.instruction ?? saved?.instruction ?? ''} onChange={e => setReferenceFiles(value => ({ ...value, [pose]: { ...value[pose], instruction: e.target.value, confirmedToken: undefined } }))} placeholder="只补充本时点的可见关系，不能覆盖镜头事实" />
            <label className="flex items-start gap-2"><Checkbox className="mt-1" checked={confirmed} onCheckedChange={v => setReferenceFiles(value => ({ ...value, [pose]: { ...value[pose], confirmedToken: v === true ? token : undefined } }))} />我已核对{title}构图与本镜机位、人物朝向和道具状态一致</label>
            <Button size="sm" variant="outline" disabled={!(files.layout || saved?.layout) || !confirmed} onClick={async () => { if (await editor.saveFrameReferences(pose, files, { confirmed, instruction: files.instruction ?? saved?.instruction ?? '' })) setReferenceFiles(value => ({ ...value, [pose]: { composition: true } })); }}>保存{title}参考方案</Button>
          </>}
        </fieldset>;
      })}
      {referenceLocked && <p className="text-warning">原图片任务进行中或提交未知，请先查询原任务。</p>}
      <p className="text-muted-foreground">先保存方案，再到任务入口生成。保存绑定当前原文、摄影与空间，旧图和历史保留；新结果仍需核对构图与切点。</p>
      <details className="min-w-0 rounded-lg border border-border p-3"><summary className="cursor-pointer font-medium">实际输入与提示词预览（已保存方案）</summary>
        {editor.preview.status === 'error' ? <p role="alert" className="break-words text-warning">{editor.preview.message}</p> : <div className="space-y-4 pt-3">
          <p className="text-muted-foreground">与新任务共用编译逻辑。生成前会重新读取并校验资产；未保存的选择不会进入请求。已有任务以其已保存输入为准。</p>
          {editor.preview.value.missingReferences.length > 0 && <p className="text-warning">缺少正式参考，仅作构图草案：{editor.preview.value.missingReferences.join('、')}</p>}
          {(['start', 'end'] as const).map(pose => <div key={pose} className="min-w-0 space-y-2"><h3 className="text-sm font-medium">{pose === 'start' ? '起始图' : '结束图'}</h3>
            {editor.preview.status === 'ready' && editor.preview.value[pose === 'start' ? 'startRefs' : 'endRefs'].map(ref => <p key={`${ref.index}:${ref.kind}:${ref.name}`} className="break-words">{storyboardReferenceCaption(ref, pose)}</p>)}
            {pose === 'end' && editor.preview.status === 'ready' && editor.preview.value.endUsesStart && <p className="text-muted-foreground">图{editor.preview.value.endRefs.length + 1}：本次任务交付的起始画面（生成后绑定，不使用旧图占位）</p>}
            <details><summary className="cursor-pointer">完整提示词</summary><pre className="whitespace-pre-wrap break-words">{editor.preview.status === 'ready' && editor.preview.value[pose === 'start' ? 'startPrompt' : 'endPrompt']}</pre></details>
          </div>)}
        </div>}
      </details>
      <details><summary className="cursor-pointer">当前画面与历史来源</summary><pre className="whitespace-pre-wrap break-words">{JSON.stringify(revision?.generated?.context ?? { message: '当前无模型生成参考记录，请核对上传来源' }, null, 2)}</pre></details>
    </section>}
    {panel === 'tasks' && card.storyboardReview?.editIntent && <section className="min-w-0 space-y-3 rounded-lg border border-border p-3 text-xs leading-6"><h3 className="text-sm font-medium">局部修订任务</h3><p>{generationStatus[card.storyboardReview.editIntent.frame.status]} · {card.storyboardReview.editIntent.pose === 'start' ? '起始图' : '结束图'}</p><p className="break-words">{card.storyboardReview.editIntent.instruction}</p><p className="break-words text-muted-foreground">请求：{card.storyboardReview.editIntent.frame.requestId}</p>{card.storyboardReview.editIntent.frame.error && <p className="break-words text-destructive">{card.storyboardReview.editIntent.frame.error}</p>}{card.storyboardReview.editIntent.candidateRevisionId ? <p>候选已保存。请关闭任务面板，在“版本”中对比后选作待审版本；当前画面未自动替换。</p> : <Button size="sm" variant="outline" disabled={editor.busy} onClick={() => editor.reviseFrame()}>仅查询原修订任务</Button>}{card.storyboardReview.editIntent.frame.status === 'ready' && <Button size="sm" variant="outline" disabled={editor.busy} onClick={editor.continueFrameEdit}>提交已保存修订（1张）</Button>}{card.storyboardReview.editIntent.frame.status === 'ready' && <Button size="sm" variant="ghost" disabled={editor.busy} onClick={editor.discardPreparedFrameEdit}>取消未提交修订</Button>}<p className="text-muted-foreground">未知只查询，不重复提交；局部改善不代表整图审核通过。</p></section>}
    {panel === 'tasks' && <div className="space-y-4 text-xs leading-6"><p>图片模型：{editor.imageModel.name || editor.imageModel.message || '读取中…'}</p><p>一组包含起始和结束两张图；仅重做结束图新增1次调用并保留起始图。缺少确认参考时只作构图草案。</p><details className="space-y-3 rounded-lg border border-border p-3"><summary className="cursor-pointer">结束图取景设置</summary><p className="text-muted-foreground">只控制结束画面，不删除剧情中的人物。跨空间启用后以终点场景锁定布局，不引用完整起始图。</p><label className="flex items-center gap-2"><Checkbox aria-label="指定结束图取景" checked={enabled} disabled={editor.busy || Boolean(pending)} onCheckedChange={v => setEnabled(v === true)} />指定结束图取景</label>{enabled && <><fieldset disabled={editor.busy || Boolean(pending)} className="min-w-0 space-y-2"><legend>结束图入画人物（全不选为空镜）</legend>{card.world.characters.map(ch => <label key={ch.id} className="flex items-center gap-2"><Checkbox aria-label={`结束图显示${ch.name}`} checked={visible.includes(ch.name)} onCheckedChange={v => setVisible(names => v === true ? [...names, ch.name] : names.filter(name => name !== ch.name))} />{ch.name}</label>)}</fieldset><label className="block space-y-2">结束图构图说明<Textarea aria-label="结束图构图说明" disabled={editor.busy || Boolean(pending)} value={framing} onChange={e => setFraming(e.target.value)} /></label></>}<Button size="sm" variant="outline" disabled={editor.busy || Boolean(pending) || !planDirty || (enabled && !framing.trim())} onClick={savePlan}>保存结束图取景</Button>{planDirty && <p className="text-warning">先保存设置，再重做结束图。</p>}</details>{generation ? <><p>起始图：{generationStatus[generation.start.status] ?? generation.start.status}<br />结束图：{generationStatus[generation.end.status] ?? generation.end.status}{generation.published ? ' · 已保存版本' : ''}</p>{generation.missingReferences.length > 0 && <p className="text-warning">未锁定参考：{generation.missingReferences.join('、')}</p>}{[generation.start, generation.end].map((frame, index) => <div key={frame.requestId} className="break-words rounded-lg border border-border p-3">{index ? '结束图' : '起始图'} · 请求 {frame.requestId}{frame.taskId && <a className="mt-1 block text-primary underline" href="/tasks" target="_blank" rel="noreferrer">查看任务 {frame.taskId}</a>}</div>)}{generation.published && <Button size="sm" variant="outline" disabled={editor.busy || planDirty} onClick={() => editor.generate('end')}>仅重做结束图（1张）</Button>}{!generation.published && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={editor.busy} onClick={() => editor.generate('query')}>仅查询原任务</Button><Button size="sm" variant="outline" disabled={editor.busy} onClick={() => editor.generate('continue')}>继续原任务 / 未完成帧</Button></div>}{!generation.published && generation.start.frame && ['unknown', 'failed'].includes(generation.end.status) && <Button size="sm" variant="outline" disabled={editor.busy || planDirty} onClick={() => setConfirmEndReplacement(true)}>保留起始图，另建结束图任务</Button>}</> : <p className="text-muted-foreground">本镜尚无图片任务</p>}<Button size="sm" variant="outline" disabled={editor.state.status === 'saving'} onClick={editor.refresh}>重新读取镜头</Button><p className="text-muted-foreground">提交未知时先查询或重新读取，不重复创建任务。继续未完成帧可能新增调用，以任务记录为准。</p></div>}
    {panel === 'upload' && <fieldset disabled={editor.busy} className="min-w-0 space-y-4"><div className="space-y-2"><Label htmlFor="storyboard-start">起始图（必选）</Label><Input id="storyboard-start" type="file" accept="image/png,image/jpeg,image/webp" onChange={e => editor.setStart(e.target.files?.[0])} /></div><div className="space-y-2"><Label htmlFor="storyboard-end">结束图</Label><Input id="storyboard-end" type="file" accept="image/png,image/jpeg,image/webp" onChange={e => editor.setEnd(e.target.files?.[0])} /></div><div className="space-y-2"><Label htmlFor="storyboard-reason">版本原因</Label><Input id="storyboard-reason" value={editor.reason} onChange={e => editor.setReason(e.target.value)} placeholder="说明这次修改的内容" /></div><Button disabled={!editor.start || !editor.reason.trim()} onClick={async () => { if (await editor.saveFrames()) onClose(); }}>保存画面版本</Button><p className="text-xs leading-6 text-muted-foreground">PNG、JPEG或WebP，不超过20MB。经资产服务上传与摘要核对，不自动替换生产静帧。</p></fieldset>}
    {panel === 'management' && <div className="space-y-4">{management}{[card.storyboardReview?.facts, card.storyboardReview?.composition, card.storyboardReview?.outgoingCut].some(item => item && item.status !== 'rejected') && <Button variant="outline" disabled={editor.busy} onClick={async () => { const review = card.storyboardReview!; const retainIssue = (value: typeof review.facts) => value?.status === 'rejected' ? value : undefined; if (await editor.saveShot({ ...card, status: [review.facts, review.composition, review.outgoingCut].some(item => item?.status === 'rejected') ? 'USER_REJECTED' : 'AWAITING_USER', storyboardReview: { ...review, facts: retainIssue(review.facts), composition: retainIssue(review.composition), outgoingCut: retainIssue(review.outgoingCut) } })) onClose(); }}>撤销本镜已通过核对</Button>}</div>}
    {(editor.state.status === 'error' || editor.state.status === 'unknown') && <p role="alert" className="break-words text-xs text-destructive">{editor.state.message}</p>}
  {editor.state.status === 'unknown' && panel !== 'tasks' && <Button variant="outline" onClick={editor.refresh}>重新读取镜头</Button>}
    {card.storyboardReview?.generationHistory?.length ? <details className="text-xs leading-6"><summary className="cursor-pointer">已保留的中断任务（{card.storyboardReview.generationHistory.length}组）</summary>{card.storyboardReview.generationHistory.map(g => <p key={g.id} className="break-words">起始：{g.start.taskId || g.start.requestId}；结束：{g.end.taskId || g.end.requestId} · {generationStatus[g.end.status]}。仅保留查询，不自动重发。</p>)}</details> : null}
    <Dialog open={confirmEndReplacement} onOpenChange={setConfirmEndReplacement}><DialogContent><DialogHeader><DialogTitle>另建结束图任务</DialogTitle><DialogDescription>原结束图任务可能已生成并计费。此操作新增1次调用，可能重复计费；保留原起始图与完整中断任务记录，不重发原请求。</DialogDescription></DialogHeader><div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={editor.busy} onClick={() => setConfirmEndReplacement(false)}>取消</Button><Button disabled={editor.busy || planDirty} onClick={() => { setConfirmEndReplacement(false); void editor.generate('replace-end'); }}>确认可能重复计费，新增1张结束图</Button></div></DialogContent></Dialog>
  </SheetContent></Sheet>;
}
