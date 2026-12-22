// EXPORTS: default SceneLookPanel
// 生产阶段场次质感：固定媒体、明确影响范围，保存不触发生成。
import { useEffect, useId, useState } from 'react';
import { Loader2, Palette } from 'lucide-react';
import type { Asset, Episode } from '@/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ZoomImage } from '@/components/ui/image-lightbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { sceneLookGroups } from '@/lib/scene-look';
import { cn } from '@/lib/utils';
import { useSceneLook } from './useSceneLook';

export default function SceneLookPanel({ episode, assets, onPendingChange }: { episode: Episode; assets: Asset[]; onPendingChange: (pending: boolean) => void }) {
  const groups = sceneLookGroups(episode);
  const [selectedScene, setSelectedScene] = useState('');
  const sceneId = groups.find(group => group.id === selectedScene)?.id ?? groups[0]?.id ?? '';
  const group = groups.find(item => item.id === sceneId);
  const look = useSceneLook(episode, assets, sceneId);
  const inputId = useId();
  const active = look.binding?.enabled ? look.binding : undefined;
  const saving = look.saveState.status === 'saving';
  const error = look.saveState.status === 'error' || look.saveState.status === 'unknown' ? look.saveState.message : '';
  const running = (episode.production ?? []).some(shot => (group?.shotIndexes.includes(shot.index)) && (shot.takeStatus === 'running' || shot.keyframeStatus === 'running'));
  const disabled = look.busy || running || episode.status === 'done';
  useEffect(() => { onPendingChange(look.busy); }, [look.busy, onPendingChange]);
  if (!group) return null;
  const scope = group.shotIndexes.length ? `片段 ${group.shotIndexes.join('、')}` : '本场尚无生产片段';
  const openPicker = () => { look.setPicker(true); void look.loadCandidates(); };
  const errors = error ? <div role="alert" className="space-y-2 text-xs text-destructive"><p>{error}</p><Button variant="outline" size="sm" disabled={saving} onClick={() => void look.refresh()}>重新读取保存结果</Button></div> : null;
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label="场次质感">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 whitespace-nowrap text-sm font-medium"><Palette className="h-4 w-4 text-primary" />场次质感</h2>
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">当前场次
          <NativeSelect aria-label="当前场次" value={sceneId} disabled={look.busy} onChange={event => { look.resetCandidates(); setSelectedScene(event.target.value); }}>
            {groups.map(item => <NativeSelectOption key={item.id} value={item.id}>{item.label}</NativeSelectOption>)}
          </NativeSelect>
        </label>
      </div>
      <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <div className="min-w-0">
          {active ? <ZoomImage src={active.url} alt={active.name} label={`${active.name} · v${active.version}`} className="aspect-video w-full rounded-lg object-cover" />
            : <div className="flex aspect-video flex-col items-center justify-center rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground"><p className="font-medium text-foreground">本场尚未绑定质感基准</p><p className="mt-2">选择已确认静帧，或上传并审核一张质感图。</p></div>}
        </div>
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center gap-2"><h3 className="min-w-0 truncate text-sm font-medium">{active?.name ?? '为本场选择一张基准图'}</h3><Badge variant="outline">{active ? `已绑定 · v${active.version}` : '未绑定'}</Badge></div>
          <p className="text-xs text-muted-foreground">覆盖{scope}；仅统一曝光、明暗对比、饱和度、纹理与成像质感。</p>
          <div className="grid min-w-0 gap-3 text-xs sm:grid-cols-2">
            <div className="min-w-0"><p className="text-muted-foreground">固定版本</p><p>{active ? `v${active.version} · 固定媒体快照` : '尚未选择'}</p></div>
            <div className="min-w-0"><p className="text-muted-foreground">提交用途</p><p>作为质感参考用于本场静帧与视频</p></div>
            <div className="min-w-0"><p className="text-muted-foreground">来源</p><p className="truncate">{active?.source.label ?? '已确认静帧 / 用户审核上传图'}</p></div>
            <div className="min-w-0"><p className="text-muted-foreground">参考图额度</p><p>独立图片占1张，同图双用途只占1张</p></div>
          </div>
          <p className="border-l-2 border-primary/50 pl-3 text-xs text-muted-foreground">本镜光源方向、材质本色、人物、道具与开拍姿态仍按镜头卡。更换基准会使相关旧静帧和旧 Take 失效，历史结果保留，不自动生成。</p>
          <div className="flex flex-wrap gap-2"><Button size="sm" disabled={disabled} onClick={openPicker}>{active ? '替换基准图' : '选择基准图'}</Button>{active && <Button size="sm" variant="outline" disabled={disabled} onClick={() => look.setRemoving(true)}>移除基准</Button>}</div>
          {running && <p className="text-xs text-warning">本场正在生成，完成后可更换质感基准。</p>}
          <p className="text-xs text-muted-foreground">场次质感独立保存，无需先锁定视频模型。</p>
          {!look.picker && !look.removing && errors}
        </div>
      </div>
      <Dialog open={look.picker} onOpenChange={open => { if (!saving) look.setPicker(open); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader><DialogTitle>选择本场质感基准</DialogTitle><DialogDescription>选择有有效来源的已确认静帧，或上传图片并明确确认其质感。不会修改其他场次。</DialogDescription></DialogHeader>
          {look.load.status === 'loading' && <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />正在读取可用画面…</p>}
          {look.load.status === 'error' && <div role="alert" className="space-y-2 py-4 text-sm"><p className="text-destructive">{look.load.message}</p><Button variant="outline" size="sm" onClick={() => void look.loadCandidates()}>重试读取候选</Button></div>}
          {look.load.status === 'ready' && look.candidates.length === 0 && <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">本场暂无可用已确认静帧。请先生成并确认一张来源有效的静帧，或在下方上传质感图。</p>}
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {look.candidates.map(candidate => <button type="button" key={candidate.id} aria-label={candidate.label} aria-pressed={look.selection === candidate.id} disabled={saving} onClick={() => look.setSelection(candidate.id)} className={cn('min-w-0 overflow-hidden rounded-lg border text-left transition-colors hover:border-primary/60', look.selection === candidate.id ? 'border-primary bg-accent/30' : 'border-border')}><img src={candidate.url} alt={candidate.label} className="aspect-video w-full object-cover" /><span className="block truncate p-3 text-xs">{candidate.label}</span></button>)}
          </div>
          <div className="space-y-2 rounded-lg border border-border p-3"><label htmlFor={inputId} className="text-xs font-medium">上传质感图（PNG / JPEG / WebP）</label><Input id={inputId} type="file" accept="image/png,image/jpeg,image/webp" disabled={look.busy} onChange={event => look.chooseFile(event.target.files?.[0])} />
            {look.upload && <div className="space-y-2"><ZoomImage src={look.upload.url} alt="待确认上传的质感图" className="max-h-48 w-full rounded object-contain" /><Button variant="outline" size="sm" disabled={look.busy} onClick={() => look.setSelection('upload')}>{look.selection === 'upload' ? '已选择上传图' : '使用这张上传图'}</Button><p className="text-xs text-muted-foreground">保存表示你已审核此图适合作为本场质感参考。</p></div>}
          </div>
          <p className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">影响范围：{scope}。保存为 v{(look.binding?.version ?? 0) + 1} 后，相关旧静帧需重新生成，旧 Take 保留供历史查看。仅保存设置，不提交模型任务。</p>
          {errors}
          <DialogFooter><Button variant="outline" disabled={saving} onClick={() => look.setPicker(false)}>取消</Button><Button disabled={look.busy || !look.selection} onClick={() => void look.save()}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}确认质感并保存</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={look.removing} onOpenChange={open => { if (!saving) look.setRemoving(open); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>移除本场质感基准？</AlertDialogTitle><AlertDialogDescription>影响{scope}。相关静帧需重新生成；已有图片与 Take 保留，其他场次保持不变。没有自动生成任务。</AlertDialogDescription></AlertDialogHeader>{errors}<AlertDialogFooter><Button variant="outline" disabled={saving} onClick={() => look.setRemoving(false)}>取消</Button><Button variant="destructive" disabled={look.busy} onClick={() => void look.save(true)}>确认移除</Button></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </section>
  );
}
