// EXPORTS: StoryboardApprovalDialog
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { compositionToken, cutReviewToken, shotReviewToken } from '@/lib/storyboard-review';
import { workspaceReview } from '@/lib/storyboard-workspace';
import type { ShotCard } from '@/types';
import type { useStoryboardReview } from './useStoryboardReview';

interface Props { mode: 'approve' | 'reject'; card: ShotCard; next?: ShotCard; source: string; isCurrent(card: ShotCard): boolean; editor: Pick<ReturnType<typeof useStoryboardReview>, 'state' | 'busy' | 'saveShot' | 'refresh'>; onClose(): void }
export function StoryboardApprovalDialog({ mode, card, next, source, isCurrent, editor, onClose }: Props) {
  const review = card.storyboardReview ?? { revisions: [] };
  const status = workspaceReview(card, next, source, isCurrent);
  const cut = cutReviewToken(card, next, source);
  const identity = JSON.stringify([review, shotReviewToken(card, source), compositionToken(card, source), cut, isCurrent(card), next && isCurrent(next)]);
  const [openedIdentity] = useState(identity);
  const [checks, setChecks] = useState({ facts: false, composition: false, outgoingCut: false });
  const [reason, setReason] = useState('');
  const [kind, setKind] = useState<'facts' | 'composition' | 'outgoingCut'>('composition');
  const changed = openedIdentity !== identity;
  const ready = !changed && !status.issue && source.trim() && status.frameReady && status.cutReady;
  const save = async () => {
    if (changed || (mode === 'approve' && !ready)) return;
    const now = Date.now();
    const updated = mode === 'approve' ? { ...review,
      facts: { token: shotReviewToken(card, source), approvedAt: now },
      composition: { token: compositionToken(card, source), approvedAt: now },
      outgoingCut: cut ? { token: cut, approvedAt: now } : review.outgoingCut,
    } : { ...review, [kind]: { token: kind === 'facts' ? shotReviewToken(card, source) : kind === 'composition' ? compositionToken(card, source) : cut!, approvedAt: now, status: 'rejected' as const, reason: reason.trim() } };
    if (await editor.saveShot({ ...card, status: mode === 'approve' ? 'USER_APPROVED' : 'USER_REJECTED', storyboardReview: updated })) onClose();
  };
  return <Dialog open onOpenChange={open => { if (!open && editor.state.status !== 'saving') onClose(); }}><DialogContent className="max-w-3xl"><DialogHeader><DialogTitle>{mode === 'approve' ? '通过本镜' : '标记问题'} · S{String(card.index).padStart(2, '0')}</DialogTitle><DialogDescription>{mode === 'approve' ? '分别确认剧情调度、起止画面与同场切点；保存后回读服务端结果。' : '问题保存在对应核对项，旧图和历史版本继续保留。'}</DialogDescription></DialogHeader>
    {mode === 'approve' ? <div className="space-y-4 text-sm">
      {(['facts', 'composition', 'outgoingCut'] as const).map(key => <label key={key} className="flex items-start gap-3"><Checkbox checked={checks[key]} disabled={editor.busy || (key === 'outgoingCut' && !cut)} onCheckedChange={value => setChecks(current => ({ ...current, [key]: value === true }))} /><span>{key === 'facts' ? '剧情、对白、人物朝向与道具调度符合原文' : key === 'composition' ? '起始与结束图的姿态、身份、光色已核对' : cut ? '本镜收尾与下一镜开拍的同场衔接已核对' : '本镜为场尾，无同场切点'}</span></label>)}
      {!ready && <p role="alert" className="text-xs text-destructive">{changed ? '核对期间依据已变化，请关闭后重新核对。' : status.issue || (!source.trim() ? '缺少本集原文。' : !status.frameReady ? '本镜缺少有效起止图，或画面已过期。' : '下一镜缺少有效开拍图，暂不能确认衔接。')}</p>}
      {[review.facts, review.composition, cut ? review.outgoingCut : undefined].filter(item => item?.status === 'rejected').map((item, index) => <p key={index} className="text-xs text-destructive">待解决：{item?.reason}。勾选对应项表示已复核此问题。</p>)}
    </div> : <div className="space-y-3"><div className="flex flex-wrap gap-2">{(['facts', 'composition', 'outgoingCut'] as const).map(key => <Button key={key} size="sm" variant={kind === key ? 'secondary' : 'outline'} disabled={editor.busy || (key === 'outgoingCut' && !cut)} onClick={() => setKind(key)}>{key === 'facts' ? '剧情调度' : key === 'composition' ? '画面' : '衔接'}</Button>)}</div><label className="block space-y-2 text-sm">具体问题<Textarea value={reason} onChange={e => setReason(e.target.value)} placeholder="例如：结束图中道具的持有者不对" disabled={editor.busy} /></label>{changed && <p role="alert" className="text-xs text-destructive">核对依据已变化，请关闭后重开。</p>}</div>}
    {(editor.state.status === 'error' || editor.state.status === 'unknown') && <p role="alert" className="text-xs text-destructive">{editor.state.message}</p>}
    {editor.state.status === 'unknown' && <Button variant="outline" onClick={editor.refresh}>重新读取镜头</Button>}
    <div className="flex justify-end gap-2"><Button variant="outline" disabled={editor.busy} onClick={onClose}>取消</Button><Button disabled={editor.busy || changed || (mode === 'approve' ? !ready || !checks.facts || !checks.composition || Boolean(cut && !checks.outgoingCut) : !reason.trim())} onClick={save}>{editor.state.status === 'saving' ? '保存并核对中…' : mode === 'approve' ? '确认通过' : '保存问题'}</Button></div>
  </DialogContent></Dialog>;
}
