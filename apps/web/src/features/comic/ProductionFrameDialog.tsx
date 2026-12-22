// EXPORTS: ProductionFrameDialog
// Existing production frame selection, with explicit visual cast correspondence.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { assertFrameCastReview, type FrameCastContext, type FrameCastReview } from '@/lib/frame-cast';

interface Props {
  continuation: boolean;
  firstUrl?: string;
  context?: FrameCastContext;
  previous?: FrameCastReview | null;
  staticEligible: boolean;
  error?: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (review: FrameCastReview | undefined, staticEnd: boolean) => void;
}

export function ProductionFrameDialog(props: Props) {
  const [basis] = useState(props.context?.basis);
  const [actors, setActors] = useState(() => {
    if (props.previous && props.previous.basis === basis) return props.previous.actors;
    return props.context?.actors ?? [];
  });
  const [checked, setChecked] = useState(false), [staticEnd, setStaticEnd] = useState(false);
  const sameImage = props.context?.firstUrl === props.context?.lastUrl;
  const review = props.context ? { basis: props.context.basis, actors, confirmedAt: 1 } : undefined;
  let issue = props.error;
  try { if (props.context) assertFrameCastReview(props.context, review); } catch (cause) { issue ??= cause instanceof Error ? cause.message : '请核对人物'; }
  if (basis !== props.context?.basis) issue = '核对期间依据已变化，请关闭后重新选帧';
  const change = (id: string, key: 'opening' | 'ending', value: string) => {
    setChecked(false);
    setActors(current => current.map(actor => actor.id === id ? { ...actor, [key]: value, ...(sameImage ? { opening: value, ending: value } : {}) } : actor));
  };
  return <Dialog open onOpenChange={open => { if (!open) props.onClose(); }}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader>
    <DialogTitle>{props.continuation ? '选用前段真实尾帧' : '选用已审分镜首帧'}</DialogTitle>
    <DialogDescription>{props.continuation ? '前段真实尾帧只在已核视频通过后可用。核对人物和动作状态，再接拍本段。' : '复用已审图，不生成新图片。确认图中人物与镜头调度相符，旧视频保留。'}</DialogDescription>
  </DialogHeader>
    {props.firstUrl && <img src={props.firstUrl} alt="将复用的起始图" className="aspect-video w-full rounded-xl bg-muted object-contain" />}
    {props.context && !sameImage && <img src={props.context.lastUrl} alt="将使用的结束图" className="aspect-video w-full rounded-xl bg-muted object-contain" />}
    {props.context && <div className="space-y-4"><p className="text-sm font-medium">人物对应 · {sameImage ? '首尾同图' : '起始图与结束图'}</p><p className="text-xs text-muted-foreground">填写图中可辨识的外观和画面位置。此处由你核对图片，不代表系统已经识别人脸；不要填写图中看不到的细节。</p>
      {actors.map(actor => <div key={actor.id} className="space-y-2 rounded-lg border border-border p-3"><p className="text-sm font-medium">{actor.name}</p>
        {(['opening', 'ending'] as const).filter(key => !sameImage || key === 'opening').map(key => actor[key] === null ? <p key={key} className="text-xs text-muted-foreground">{key === 'opening' ? '开拍' : '结束'}不入画；人物身份保留</p> : <label key={key} className="block space-y-1 text-xs"><span>{actor.name} · {sameImage ? '首尾图' : key === 'opening' ? '起始图' : '结束图'}</span><Input aria-label={`${actor.name} · ${sameImage ? '首尾图' : key === 'opening' ? '起始图' : '结束图'}`} value={actor[key] ?? ''} onChange={event => change(actor.id, key, event.target.value)} placeholder="例如：左前景、黑色齐肩发、白大褂的女性背影" maxLength={240} /></label>)}
      </div>)}
      {!actors.length && <p className="text-sm text-muted-foreground">本段没有画面人物，仍须核对道具与构图。</p>}
      <label className="flex items-start gap-3 text-sm"><Checkbox checked={checked} onCheckedChange={value => setChecked(value === true)} />已对照镜头卡核对人物身份、站位、朝向、视线、手部接触、嘴型和道具状态；图文一致。</label>
    </div>}
    {props.staticEligible && <label className="flex items-start gap-3 text-sm"><Checkbox checked={staticEnd} onCheckedChange={value => setStaticEnd(value === true)} />已核对本段只有静态状态建立，确认结束使用同一起始图；不省略剧情动作。</label>}
    {issue && <p role="alert" className="text-sm text-warning">{issue}</p>}
    <Button disabled={props.busy || !!issue || (!!props.context && !checked) || (props.staticEligible && !staticEnd)} onClick={() => props.onConfirm(review ? { ...review, confirmedAt: Date.now() } : undefined, staticEnd)}>{props.busy ? '保存并核对…' : '确认选用'}</Button>
  </DialogContent></Dialog>;
}
