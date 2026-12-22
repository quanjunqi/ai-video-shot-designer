// EXPORTS: default AssetBatchPanel
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { useStageModel } from './useGatewayModels';
import { useAssetStore } from '@/stores/useAssetStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { assetBatchBlock, assetGenerationOf, assetPreparationRole } from '@/lib/asset-generation';
import type { useFakeGeneration } from '@/hooks/useFakeGeneration';
import type { Asset, Episode } from '@/types';

interface AssetBatchPanelProps {
  episode: Episode; assets: Asset[]; selected: string[]; onSelect: (ids: string[]) => void;
  generation: ReturnType<typeof useFakeGeneration>;
}

const STATUS = { submitting: '提交中', unknown: '提交未知', running: '生成中', succeeded: '生成完成 · 待审核', failed: '失败 · 可重试' };

export default function AssetBatchPanel({ episode, assets, selected, onSelect, generation }: AssetBatchPanelProps) {
  const character = useStageModel('characters', 'image', episode.id);
  const scene = useStageModel('scenes', 'image', episode.id);
  const prop = useStageModel('props', 'image', episode.id);
  const project = useProjectStore(s => s.projects.find(p => p.id === episode.projectId));
  const [open, setOpen] = useState(false), [queue, setQueue] = useState(false), [remake, setRemake] = useState(false);
  const [snapshot, setSnapshot] = useState<{ ids: string[]; versions: string; look: number }>();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const lock = useRef(false);
  const model = (a: Asset) => a.kind === 'scene' ? scene : a.kind === 'prop' ? prop : character;
  const task = (a: Asset) => generation.tasks.find(t => t.asset_id === a.id && ['queued', 'running'].includes(t.status));
  const block = (a: Asset, remake: boolean) => assetBatchBlock(a, task(a), remake,
    assetPreparationRole(a, episode));
  const picked = assets.filter(a => (snapshot?.ids ?? selected).includes(a.id));
  const eligible = picked.filter(a => !block(a, remake) && model(a).code);
  const versions = (items: Asset[]) => JSON.stringify(items.map(a => [a.id, a.currentVersion, a.prompt, a.negativePrompt, model(a).code]));
  const begin = () => { setRemake(false); setMessage(''); setSnapshot({ ids: [...selected], versions: versions(assets.filter(a => selected.includes(a.id))), look: project?.projectLook?.revision ?? 0 }); setOpen(true); };
  const submit = async () => {
    if (lock.current || !eligible.length) return;
    if (versions(picked) !== snapshot?.versions || snapshot.look !== (project?.projectLook?.revision ?? 0)) { setMessage('输入版本或模型已变化，请关闭并重新核对'); return; }
    lock.current = true; setBusy(true); let accepted = 0, notAccepted = 0;
    try {
      for (const a of eligible) {
        const latest = useAssetStore.getState().assets.find(item => item.id === a.id);
        const p = useProjectStore.getState().getProject(episode.projectId);
        if (!latest || latest.currentVersion !== a.currentVersion || latest.prompt !== a.prompt || (p?.projectLook?.revision ?? 0) !== snapshot.look) { setMessage('生成过程中输入已变化，后续任务未提交，请重新核对'); break; }
        if (await generation.generate(a.id, { modelId: model(a).code, modelName: model(a).name })) accepted++; else notAccepted++;
      }
      setMessage(`已确认受理 ${accepted} 项，未确认受理 ${notAccepted} 项。请在队列核对；未知任务不会自动重发。`);
      setOpen(false); setQueue(true); onSelect([]); await generation.refresh();
    } finally { lock.current = false; setBusy(false); }
  };
  const jobs = assets.filter(a => assetGenerationOf(a) || task(a));
  return <section className="space-y-3" aria-label="批量资产制作">
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onSelect(assets.filter(a => !block(a, false)).map(a => a.id))}>选择全部待制作</Button>
      <Button size="sm" variant="ghost" disabled={busy || !selected.length} onClick={() => onSelect([])}>清空选择</Button>
      <span className="text-xs text-muted-foreground">已选 {selected.length} 项</span>
      <Button size="sm" disabled={busy || !selected.length} onClick={begin}>批量生成基准</Button>
      <Button size="sm" variant="outline" onClick={() => setQueue(true)}>制作队列 · {jobs.length}</Button>
    </div>
    {generation.error && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive"><span>{generation.error}；读取恢复前请勿重复提交</span><Button variant="outline" size="sm" onClick={() => void generation.refresh()}>重读任务</Button></div>}
    {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    <Dialog open={open} onOpenChange={v => { if (!busy) setOpen(v); }}><DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>核对批量制作清单</DialogTitle><DialogDescription>每项生成1张，成功只产生待审候选。旧基准与历史版本保留。</DialogDescription></DialogHeader>
      <p className="text-sm">项目画风：{project?.projectLook?.name ?? project?.styleId} · v{snapshot?.look || project?.styleVersion} · {project?.aspectRatio}</p>
      <label className="flex items-center gap-2 text-sm"><Checkbox checked={remake} disabled={busy} onCheckedChange={v => setRemake(v === true)} />重制已有基准或候选（保留旧图）</label>
      <div className="space-y-2">{picked.map(a => <div key={a.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"><span className="min-w-0 break-words">{a.name} · 输入v{a.currentVersion}</span><span className="text-xs text-muted-foreground">{model(a).name || '无可用图片模型'} · {block(a, remake) || (model(a).code ? '将提交1张' : '模型未就绪')}</span></div>)}</div>
      <p className="text-xs text-muted-foreground">本次可提交 {eligible.length} 项，跳过 {picked.length - eligible.length} 项。网关未返回本次准确报价，费用以实际账单为准。</p>
      <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>取消</Button><Button disabled={busy || !!generation.error || !eligible.length} onClick={() => void submit()}>{busy ? '逐项提交中…' : `确认生成 ${eligible.length} 张`}</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={queue} onOpenChange={setQueue}><DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>资产制作队列</DialogTitle><DialogDescription>任务状态来自执行服务；提交未知仅查原任务，图片生成成功后仍需逐张核对采纳。</DialogDescription></DialogHeader>
      {!jobs.length && <p className="py-6 text-center text-sm text-muted-foreground">暂无制作任务。</p>}
      {jobs.map(a => { const r = assetGenerationOf(a); return <div key={a.id} className="space-y-2 rounded-xl border border-border p-4"><div className="flex flex-wrap justify-between gap-2 text-sm"><span>{a.name}</span><Badge variant={r?.status === 'failed' ? 'danger' : r?.status === 'unknown' ? 'warning' : 'muted'}>{r ? STATUS[r.status] : '生成中'}</Badge></div><p className="break-all text-xs text-muted-foreground">{r?.model_code ?? '原任务模型'} · 输入v{r?.input_version ?? a.currentVersion} · {r?.task_id ?? r?.request_id ?? task(a)?.id}</p>{r?.error && <p className="text-xs text-destructive">{r.error}</p>}{r?.status === 'unknown' && <Button size="sm" variant="outline" onClick={() => void generation.refresh()}>查询原任务</Button>}{r?.status === 'failed' && <Button size="sm" variant="outline" disabled={busy} onClick={() => { onSelect([a.id]); setSnapshot({ ids: [a.id], versions: versions([a]), look: project?.projectLook?.revision ?? 0 }); setRemake(false); setQueue(false); setOpen(true); }}>核对后重试</Button>}</div>; })}
      <Button variant="outline" onClick={() => void generation.refresh()}>刷新原任务状态</Button>
    </DialogContent></Dialog>
  </section>;
}
