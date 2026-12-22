// EXPORTS: StoryboardFrameEditDialog
import { useRef, useState, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Image } from '@/components/ui/image';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { storyboardAnnotation } from '@/lib/storyboard-annotation';
import { assertStoryboardRegion } from '@/lib/storyboard-edit';
import type { StoryboardRegion, StoryboardRevision } from '@/types/storyboard-review';
import type { useStoryboardReview } from './useStoryboardReview';

interface Props { revision: StoryboardRevision; pose: 'start' | 'end'; editor: ReturnType<typeof useStoryboardReview>; onClose(): void }
export function StoryboardFrameEditDialog({ revision, pose, editor, onClose }: Props) {
  const image = useRef<HTMLImageElement>(null);
  const anchor = useRef<{ x: number; y: number } | undefined>(undefined);
  const [region, setRegion] = useState<StoryboardRegion>({ x: .2, y: .2, width: .2, height: .2 });
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>('loading');
  const [instruction, setInstruction] = useState('');
  const [preserve, setPreserve] = useState('保留人物身份与衣着、现有机位和构图、原文动作时点、持物关系与光色。');
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const preparingLock = useRef(false);
  const frame = revision[pose];
  const busy = editor.busy || preparing;
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const submit = async () => {
    if (!image.current || busy || preparingLock.current) return;
    preparingLock.current = true; setPreparing(true); setError('');
    try {
      assertStoryboardRegion(region);
      const color = getComputedStyle(image.current).getPropertyValue('--primary').trim();
      const annotatedFile = await storyboardAnnotation(image.current, region, color);
      if (await editor.reviseFrame({ baseRevisionId: revision.id, pose, region, instruction, preserve, annotatedFile })) onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : '标注图准备失败'); }
    finally { setPreparing(false); preparingLock.current = false; }
  };
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto sm:max-w-4xl"><DialogHeader><DialogTitle>局部修订 · {pose === 'start' ? '起始图' : '结束图'}</DialogTitle><DialogDescription>原图与区域标注作为参考，新增1张待审候选。旧版保留，生成后不会自动替换当前画面。</DialogDescription></DialogHeader>
    <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_256px]">
      <div className="min-w-0 space-y-3"><div className="relative min-w-0 overflow-hidden rounded-xl bg-muted/30">
        {frame ? <Image ref={image} src={frame.url} alt="局部修订基底" className="block h-auto w-full" onLoad={() => setLoad('ready')} onError={() => setLoad('error')} /> : <p className="p-6 text-sm text-muted-foreground">当前时点没有图片，请先生成或上传。</p>}
        {load === 'ready' && <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full touch-none text-primary" role="img" aria-label="拖动框选修订区域，也可在下方用百分比设置" onPointerDown={e => { if (busy) return; anchor.current = point(e); e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={e => { if (!anchor.current || busy) return; const p = point(e); setRegion({ x: Math.min(anchor.current.x, p.x), y: Math.min(anchor.current.y, p.y), width: Math.abs(anchor.current.x - p.x), height: Math.abs(anchor.current.y - p.y) }); }} onPointerUp={() => { anchor.current = undefined; }} onPointerCancel={() => { anchor.current = undefined; }}><rect x={region.x * 100} y={region.y * 100} width={region.width * 100} height={region.height * 100} fill="currentColor" fillOpacity=".3" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>}
      </div>{load === 'loading' && frame && <p role="status" className="text-xs text-muted-foreground">正在加载原图…</p>}{load === 'error' && <p role="alert" className="text-xs text-destructive">原图读取失败，请关闭后重新打开。</p>}
      <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4"><legend className="mb-2 text-xs text-muted-foreground">区域百分比（支持键盘调整）</legend>{([['x', '左'], ['y', '上'], ['width', '宽'], ['height', '高']] as const).map(([key, name]) => <div key={key} className="min-w-0 space-y-1"><Label htmlFor={`region-${key}`}>{name} %</Label><Input id={`region-${key}`} type="number" min={0} max={100} step={.1} value={Math.round(region[key] * 1000) / 10} onChange={e => setRegion(r => ({ ...r, [key]: e.target.valueAsNumber / 100 }))} /></div>)}</fieldset><Button size="sm" variant="ghost" disabled={busy} onClick={() => setRegion({ x: .2, y: .2, width: .2, height: .2 })}>重置区域</Button></div>
      <fieldset disabled={busy} className="min-w-0 space-y-3"><div className="min-w-0 space-y-2"><Label htmlFor="frame-edit-instruction">修改要求</Label><Textarea id="frame-edit-instruction" value={instruction} onChange={e => setInstruction(e.target.value)} placeholder="例如：删除近侧包状残留，保留远侧唯一背包" /></div><div className="min-w-0 space-y-2"><Label htmlFor="frame-edit-preserve">需要保留</Label><Textarea id="frame-edit-preserve" value={preserve} onChange={e => setPreserve(e.target.value)} /></div><p className="text-xs leading-6 text-muted-foreground">区域仅帮助定位，不保证框外像素不变。{pose === 'start' ? '修改起始图后，候选不继承旧结束图，需重新准备并核对衔接。' : '候选保留本版起始图，仍需重新核对构图与切点。'}</p><Button className="w-full" disabled={!frame || load !== 'ready' || !instruction.trim() || !preserve.trim() || !editor.imageModel.code} onClick={submit}>{busy ? '正在准备修订…' : '生成修订候选（1张）'}</Button></fieldset>
    </div>{error && <p role="alert" className="break-words text-xs text-destructive">{error}</p>}{(editor.state.status === 'error' || editor.state.status === 'unknown') && <p role="alert" className="break-words text-xs text-destructive">{editor.state.message}</p>}{editor.state.status === 'unknown' && <Button variant="outline" onClick={editor.refresh}>重新读取镜头</Button>}
  </DialogContent></Dialog>;
}
