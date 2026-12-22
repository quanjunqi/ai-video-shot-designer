// EXPORTS: default ProjectLookDialog
import { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useProjectStore } from '@/stores/useProjectStore';
import { useStyleStore } from '@/stores/useStyleStore';
import { useAssetStore } from '@/stores/useAssetStore';
import { api } from '@/lib/api/client';
import { toast } from 'sonner';
import { PROJECT_LOOK_EXAMPLES } from '@/lib/project-look-examples';

interface ProjectLookDialogProps { projectId: string; open: boolean; onOpenChange: (open: boolean) => void }

export default function ProjectLookDialog({ projectId, open, onOpenChange }: ProjectLookDialogProps) {
  const project = useProjectStore(s => s.projects.find(p => p.id === projectId));
  const styles = useStyleStore(s => s.styles);
  const original = project?.projectLook;
  const initial = styles.find(s => s.id === project?.styleId);
  const [selected, setSelected] = useState(original?.template_id ?? initial?.id ?? '');
  const [prompt, setPrompt] = useState(original?.prompt ?? initial?.prompt ?? initial?.description ?? '');
  const [requirements, setRequirements] = useState(original?.requirements ?? '');
  const [reference, setReference] = useState(original?.reference_asset_id ?? '');
  const [state, setState] = useState<'idle' | 'uploading' | 'saving' | 'unknown'>('idle');
  const [error, setError] = useState('');
  const [review, setReview] = useState(false);
  const lock = useRef(false);
  const active = styles.find(s => s.id === selected);
  const assets = useAssetStore(s => s.assets);
  const affected = assets.filter(a => a.projectId === projectId && a.versions.some(v => v.imageUrl)).length;
  const busy = state !== 'idle';
  const upload = async (file?: File) => {
    if (!file || lock.current) return;
    lock.current = true; setError(''); setState('uploading');
    try {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) throw new Error('请选择8MB以内的PNG、JPEG或WebP图片');
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      const session = await api.createAssetUpload({ project_id: projectId, kind: 'other', scope: 'project', name: `项目画风·${file.name}`, prompt: '仅参考画风，不复制人物身份、空间和构图', sha256 });
      await api.uploadAssetContent(session.id, file);
      const saved = await api.commitAssetUpload(session.id);
      if (saved.sha256 !== sha256 || !saved.content_type.startsWith('image/')) throw new Error('上传图片核验失败');
      setReference(saved.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '上传失败'); }
    finally { lock.current = false; setState('idle'); }
  };
  const save = async () => {
    if (!project || !active || lock.current || busy) return;
    lock.current = true; setState('saving'); setError('');
    try {
      await useProjectStore.getState().saveProjectLook(projectId, { revision: (original?.revision ?? 0) + 1, template_id: active.id, template_version: active.version, name: active.name, prompt: prompt.trim(), requirements: requirements.trim(), ...(reference ? { reference_asset_id: reference } : {}) });
      toast.success('项目画风已保存并回读，生成结果仍需逐张审核'); onOpenChange(false); setState('idle');
    } catch (cause) { setState('unknown'); setError(cause instanceof Error ? cause.message : '保存未确认'); }
    finally { lock.current = false; }
  };
  const readback = async () => {
    if (lock.current) return;
    lock.current = true;
    try { const saved = await api.getProject(projectId); useProjectStore.getState().upsertServerProject(saved); onOpenChange(false); toast.info('已重新读取项目画风，请核对后重新打开编辑'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '回读失败'); }
    finally { lock.current = false; }
  };
  return <Dialog open={open} onOpenChange={v => { if (!busy) onOpenChange(v); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
    <DialogHeader><DialogTitle>项目画风</DialogTitle><DialogDescription>选择接近目标的画风，再补充要求。保存到本项目，不修改共享风格库。</DialogDescription></DialogHeader>
    {!review ? <div className="space-y-5">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">{styles.filter(s => s.enabled && PROJECT_LOOK_EXAMPLES[s.id]).map(s => <div key={s.id} className="min-w-0"><button type="button" className={`w-full min-w-0 overflow-hidden rounded-xl border text-left ${selected === s.id ? 'border-primary ring-1 ring-primary' : 'border-border'}`} aria-pressed={selected === s.id} disabled={busy} onClick={() => { setSelected(s.id); setPrompt(s.prompt || s.description); }}><img src={PROJECT_LOOK_EXAMPLES[s.id].url} alt={`${PROJECT_LOOK_EXAMPLES[s.id].label}外部示例`} className="aspect-video w-full object-cover" /><span className="block p-4 text-sm font-medium">{PROJECT_LOOK_EXAMPLES[s.id].label}</span></button><p className="mt-2 text-xs text-muted-foreground">外部画风样例，模型效果待实测。<a href={PROJECT_LOOK_EXAMPLES[s.id].source} target="_blank" rel="noreferrer" className="underline">样例出处 ↗</a></p></div>)}</div>
      <details><summary className="cursor-pointer text-sm">其他模板与当前方案 · {active?.name ?? '未选'}</summary><div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">{styles.filter(s => s.enabled).map(s => <Button key={s.id} variant={selected === s.id ? 'secondary' : 'outline'} className="h-auto min-w-0 flex-col items-start whitespace-normal p-4 text-left" aria-pressed={selected === s.id} disabled={busy} onClick={() => { setSelected(s.id); setPrompt(s.prompt || s.description); }}><span>{s.name}</span><span className="mt-2 text-xs font-normal text-muted-foreground">{s.description}</span></Button>)}</div><p className="mt-2 text-xs text-muted-foreground">其他模板尚未补齐经审核的代表样片，不用随机图片代替。</p></details>
      {!styles.some(s => s.enabled) && <p className="text-sm text-muted-foreground">暂无可用画风，请先在风格库启用模板。</p>}
      <label className="block space-y-2 text-sm">参考图 · 可选<Input type="file" aria-label="项目画风参考图" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e => void upload(e.target.files?.[0])} /></label>
      {reference ? <div className="space-y-2"><img src={`/api/v1/assets/${encodeURIComponent(reference)}/content`} alt="项目画风参考" className="max-h-48 w-full rounded-xl object-contain" /><Button variant="ghost" disabled={busy} onClick={() => setReference('')}>不使用参考图</Button></div> : <p className="text-xs text-muted-foreground">没有参考图也可继续。角色外形与场景布局在资产中确认。</p>}
      <label className="block space-y-2 text-sm">补充要求 · 可选<Textarea aria-label="项目画风补充要求" maxLength={4000} value={requirements} disabled={busy} onChange={e => setRequirements(e.target.value)} placeholder="例如：颜色清淡一点，保留自然肤色，不要整幅泛蓝。" /></label>
      <details><summary className="cursor-pointer text-sm">高级描述 · 通常无需修改</summary><Textarea className="mt-3" aria-label="画风高级描述" rows={5} maxLength={8000} value={prompt} disabled={busy} onChange={e => setPrompt(e.target.value)} /></details>
    </div> : <div className="space-y-4 rounded-xl bg-muted p-4"><h2 className="text-base font-semibold">{active?.name} · v{(original?.revision ?? 0) + 1}</h2><p className="whitespace-pre-wrap text-sm">{requirements || '沿用模板描述'}</p><p className="text-sm text-muted-foreground">影响本项目 {affected} 个已有图片资产，标记需复核；旧图、旧Take保留。场次光线与单镜动作继续由各自设置决定。本次只保存设置，不提交生成任务。</p><details><summary className="cursor-pointer text-sm">实际画风描述</summary><p className="mt-2 whitespace-pre-wrap text-xs">{prompt}</p></details></div>}
    {state === 'uploading' && <p role="status" className="text-sm">正在上传并核验参考图…</p>}
    {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p>{state === 'unknown' && <Button variant="outline" onClick={() => void readback()}>重新读取保存结果</Button>}</div>}
    <DialogFooter><Button variant="outline" disabled={busy} onClick={() => review ? setReview(false) : onOpenChange(false)}>{review ? '返回修改' : '取消'}</Button><Button disabled={busy || !active || !prompt.trim()} onClick={() => review ? void save() : setReview(true)}>{state === 'saving' ? '保存并回读中…' : review ? '确认保存项目画风' : '核对方案'}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
