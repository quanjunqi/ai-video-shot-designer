// EXPORTS: ShotEditDialog
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { applyCannedCamera, CANNED_CAMERA_LANGUAGE } from '@/config/rules/camera-defaults';
import { shotReviewToken } from '@/lib/storyboard-review';
import { blockingIssue } from '@/lib/storyboard-workspace';
import type { ShotCard } from '@/types';
import type { useStoryboardReview } from './useStoryboardReview';

interface Props { card: ShotCard; source: string; editor: Pick<ReturnType<typeof useStoryboardReview>, 'state' | 'busy' | 'saveShot' | 'refresh'>; onClose(): void }
export function ShotEditDialog({ card, source, editor, onClose }: Props) {
  const [original] = useState(() => shotReviewToken(card, source));
  const [draft, setDraft] = useState(() => structuredClone(card));
  const [error, setError] = useState('');
  const patch = (value: Partial<ShotCard>) => setDraft(current => ({ ...current, ...value }));
  const save = async () => {
    if (original !== shotReviewToken(card, source)) { setError('编辑期间本镜或原文已变化，请关闭后重新编辑'); return; }
    if (!draft.event.main.trim() || !Number.isFinite(draft.base.estSeconds) || draft.base.estSeconds < 1 || draft.base.estSeconds > 60) { setError('请填写主事件，并设置1–60秒的时长'); return; }
    if (shotReviewToken(draft, source) === original) { onClose(); return; }
    // 允许保存未完成草稿；审核和出图仍受完整调度校验约束。
    if (await editor.saveShot({ ...draft, storyboardReview: card.storyboardReview, status: 'AWAITING_USER' })) onClose();
  };
  return <Dialog open onOpenChange={open => { if (!open && editor.state.status !== 'saving') onClose(); }}>
    <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
      <DialogHeader><DialogTitle>修改本镜 · S{String(card.index).padStart(2, '0')}</DialogTitle><DialogDescription>保存后保留旧图与版本，相关核对随内容变化失效；对白与动作步骤保留原文。</DialogDescription></DialogHeader>
      <fieldset disabled={editor.busy} className="min-w-0 space-y-5">
        <label className="block space-y-2 text-xs">本镜事件<Textarea value={draft.event.main} onChange={e => patch({ event: { ...draft.event, main: e.target.value } })} /></label>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label className="block space-y-2 text-xs">时长（秒）<Input type="number" min={1} max={60} value={draft.base.estSeconds} onChange={e => patch({ base: { ...draft.base, estSeconds: Number(e.target.value) } })} /></label>
          <label className="block space-y-2 text-xs">摄影模板<NativeSelect aria-label="摄影模板" defaultValue="" onChange={e => { if (e.target.value) patch(applyCannedCamera(draft, e.target.value)); }}><NativeSelectOption value="">手动设置</NativeSelectOption>{CANNED_CAMERA_LANGUAGE.map(item => <NativeSelectOption key={item.id} value={item.id}>{item.name}</NativeSelectOption>)}</NativeSelect></label>
        </div>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">{(Object.entries({ shotSize: '景别', movement: '运镜', composition: '构图', lens: '焦段', cameraZone: '摄影机位置', movePurpose: '运镜目的' }) as [Exclude<keyof ShotCard['camera'], 'frameViews'>, string][]).map(([key, label]) => <label key={key} className="min-w-0 space-y-2 text-xs">{label}<Input value={draft.camera[key]} onChange={e => patch({ camera: { ...draft.camera, frameViews: undefined, [key]: e.target.value } })} /></label>)}</div>
        <section className="space-y-3"><h3 className="text-sm font-medium">开拍时人物状态</h3>{draft.world.characters.map((person, index) => <fieldset key={person.id} className="min-w-0 rounded-xl border border-border p-3"><legend className="px-1 text-xs font-medium">{person.name}{person.visibility === 'enters_later' ? ' · 稍后入画' : ''}</legend><div className="grid min-w-0 gap-3 sm:grid-cols-2">{(Object.entries({ position: '站位', facing: '身体朝向', headFacing: '头部朝向', gaze: '视线目标', bodyState: '身体姿态', costumeState: '服装状态' }) as [keyof Pick<typeof person, 'position' | 'facing' | 'headFacing' | 'gaze' | 'bodyState' | 'costumeState'>, string][]).map(([key, label]) => <label key={key} className="min-w-0 space-y-2 text-xs">{label}<Input value={person[key]} onChange={e => patch({ world: { ...draft.world, characters: draft.world.characters.map((item, i) => i === index ? { ...item, [key]: e.target.value } : item) } })} /></label>)}</div></fieldset>)}</section>
        <label className="block space-y-2 text-xs">收尾姿态<Textarea value={draft.event.endPose} onChange={e => patch({ event: { ...draft.event, endPose: e.target.value } })} /></label>
        <section className="space-y-2 text-xs"><h3 className="text-sm font-medium">对白 · 原文只读</h3>{draft.acting.dialog.map((line, index) => <p key={`${line.speaker}-${index}`}>{line.speaker}：{line.line}</p>)}{!draft.acting.dialog.length && <p className="text-muted-foreground">本镜无对白</p>}</section>
        <details className="space-y-3 rounded-xl border border-border p-3"><summary className="cursor-pointer text-xs">完整参数与动作依据</summary>
          <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">{(Object.entries({ keyLight: '主光方向', quality: '光线质感', colorTemp: '色温', overallTone: '整体色调', weatherFx: '天气表现' }) as [keyof ShotCard['visual'], string][]).map(([key, label]) => <label key={key} className="min-w-0 space-y-2 text-xs">{label}<Input value={draft.visual[key] ?? ''} onChange={e => patch({ visual: { ...draft.visual, [key]: e.target.value } })} /></label>)}</div>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">{(Object.entries({ emotion: '表演情绪', intensity: '情绪强度', expression: '表情', gaze: '表演视线' }) as [keyof Pick<ShotCard['acting'], 'emotion' | 'intensity' | 'expression' | 'gaze'>, string][]).map(([key, label]) => <label key={key} className="min-w-0 space-y-2 text-xs">{label}<Input value={draft.acting[key]} onChange={e => patch({ acting: { ...draft.acting, [key]: e.target.value } })} /></label>)}</div>
          <label className="block space-y-2 text-xs">收尾世界状态<Textarea value={draft.causal.endState} onChange={e => patch({ causal: { ...draft.causal, endState: e.target.value } })} /></label>
          <ol className="list-inside list-decimal text-xs leading-6">{draft.event.steps.map((step, index) => <li key={index}>{step}</li>)}</ol><pre className="whitespace-pre-wrap break-words text-xs leading-6">{JSON.stringify({ 道具: draft.world.props, 道具状态账本: draft.propContinuity, 因果: draft.causal, 参考: draft.refs, 实体数量: draft.entityCount, 构图分层: draft.compositionLayers }, null, 2)}</pre>
        </details>
        {blockingIssue(draft) && <p className="text-xs text-muted-foreground">草稿尚待补全：{blockingIssue(draft)}</p>}
        {(error || editor.state.status === 'error' || editor.state.status === 'unknown') && <p role="alert" className="text-xs text-destructive">{error || ('message' in editor.state ? editor.state.message : '')}</p>}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>取消</Button><Button onClick={save}>保存本镜</Button></div>
      </fieldset>
      {editor.state.status === 'unknown' && <Button variant="outline" onClick={editor.refresh}>重新读取镜头</Button>}
    </DialogContent>
  </Dialog>;
}
