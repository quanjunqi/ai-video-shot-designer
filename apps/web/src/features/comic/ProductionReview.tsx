// EXPORTS: ProductionReview
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Film, Check, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { shotSourceCurrent } from '@/lib/scene-look';
import type { StoryboardContext } from '@/lib/creation-workflow';
import type { Episode, Asset } from '@/types';
interface Props {
  context: StoryboardContext;
  episode: Episode;
  assets: Asset[];
  onDecide(id: string, accept: boolean): Promise<void>;
  onFinish(): void;
  canFinish: boolean;
}
export function ProductionReview({ context, episode, assets, onDecide, onFinish, canFinish }: Props) {
  const [selected, setSelected] = useState(episode.production?.[0]?.id ?? ''),
    [time, setTime] = useState('00:00.0'),
    [text, setText] = useState(''),
    [checks, setChecks] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string>();
  const shot = episode.production?.find((s) => s.id === selected) ?? episode.production?.[0];
  const valid = !!shot?.takeVideoUrl && shotSourceCurrent(episode, shot, assets, window.location.origin, true, context);
  const updateEpisode = useEpisodeStore((s) => s.updateEpisode);
  const saveIssues = async (issues: NonNullable<typeof shot>['reviewIssues']) => {
    if (!shot || busy) return;
    setBusy(true);
    setError(undefined);
    const previous = shot.reviewIssues;
    try {
      const current = useEpisodeStore.getState().getEpisode(episode.id)!;
      updateEpisode(episode.id, {
        production: current.production?.map((s) => (s.id === shot.id ? { ...s, reviewIssues: issues } : s)),
      });
      await useEpisodeStore.getState().saveToServer(episode.id);
      setText('');
    } catch (cause) {
      const current = useEpisodeStore.getState().getEpisode(episode.id);
      updateEpisode(episode.id, {
        production: current?.production?.map((s) => (s.id === shot.id ? { ...s, reviewIssues: previous } : s)),
      });
      setError(cause instanceof Error ? cause.message : '问题未能保存');
    } finally {
      setBusy(false);
    }
  };
  const labels = ['动作顺序与人物朝向', '对白、说话人与口型', '道具、服装和场景一致性', '片段切点与叙事衔接'];
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="creation-eyebrow">REVIEW / 成片复核</p>
          <h1 className="text-2xl font-semibold">成片评审</h1>
          <p className="mt-2 text-sm text-muted-foreground">将问题落到具体片段和时间点，核对真实视频后再采纳。</p>
        </div>
        <Button asChild variant="outline">
          <Link to={`/comic/projects/${episode.projectId}/episodes/${episode.id}/production`}>
            <ArrowLeft className="size-4" />
            返回视频生产
          </Link>
        </Button>
      </header>
      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <section className="min-w-0 space-y-5">
          <div className="creation-panel space-y-4">
            <NativeSelect
              aria-label="评审片段"
              value={shot?.id ?? ''}
              onChange={(e) => {
                setSelected(e.target.value);
                setChecks([]);
              }}
            >
              {episode.production?.map((s) => (
                <NativeSelectOption value={s.id} key={s.id}>
                  片段 {s.index} · {s.takeStatus === 'accepted' ? '已采纳' : s.takeVideoUrl ? '视频候选' : '待视频'}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {shot?.takeVideoUrl ? (
              <video
                key={shot.takeVideoUrl}
                src={shot.takeVideoUrl}
                controls
                playsInline
                preload="metadata"
                className="aspect-video w-full rounded-xl bg-muted object-contain"
                onTimeUpdate={(e) => {
                  const seconds = e.currentTarget.currentTime;
                  setTime(
                    `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${(seconds % 60).toFixed(1).padStart(4, '0')}`,
                  );
                }}
              />
            ) : (
              <div className="flex aspect-video flex-col items-center justify-center gap-4 rounded-xl bg-muted p-6 text-center">
                <Film className="size-10 text-muted-foreground/40" />
                <h2 className="text-base font-medium">尚无可评审视频</h2>
                <p className="text-sm text-muted-foreground">分镜图片不能替代真实视频验收，请先完成片段拍摄。</p>
              </div>
            )}
            {shot?.takeVideoUrl && !valid && (
              <p role="alert" className="text-sm text-warning">
                此视频的镜头或参考来源已变化，需要重新复核，暂不能采纳。
              </p>
            )}
            {shot?.takeVideoUrl && shot.takeAudioPolicy === 'silent' && (
              <p className="text-xs text-muted-foreground">此候选已移除音轨；仍须检查人物闭口与动作。
                {shot.takeSourceVideoUrl && <a className="ml-2 text-primary underline" href={shot.takeSourceVideoUrl} target="_blank" rel="noreferrer">查看模型原片（含原音轨）</a>}
              </p>
            )}
          </div>
          <section className="creation-panel space-y-4">
            <h2 className="text-base font-semibold">问题与返修</h2>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (shot && text.trim())
                  void saveIssues([
                    ...(shot.reviewIssues ?? []),
                    { id: crypto.randomUUID(), time, text: text.trim(), resolved: false },
                  ]);
              }}
            >
              <Input
                aria-label="问题时间点"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                pattern="[0-9]{2}:[0-9]{2}(\.[0-9]+)?"
                required
              />
              <Textarea
                aria-label="返修问题"
                placeholder="记录朝向、道具、对白或切点的具体问题"
                value={text}
                onChange={(e) => setText(e.target.value)}
                required
              />
              <Button disabled={!shot || busy || !text.trim()} type="submit">
                {busy ? '保存中…' : '保存时间点问题'}
              </Button>
            </form>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {!shot?.reviewIssues?.length && (
              <p className="text-xs text-muted-foreground">暂无问题记录；记录将保存在当前片段。</p>
            )}
            {shot?.reviewIssues?.map((issue) => (
              <div key={issue.id} className="flex min-w-0 items-start gap-3 border-t border-border pt-3">
                <span className="font-mono text-xs text-primary">{issue.time}</span>
                <p className="min-w-0 flex-1 break-words text-sm">{issue.text}</p>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void saveIssues(
                      shot.reviewIssues?.map((i) => (i.id === issue.id ? { ...i, resolved: !i.resolved } : i)),
                    )
                  }
                >
                  {issue.resolved ? '重开' : '标记已复核'}
                </Button>
              </div>
            ))}
          </section>
        </section>
        <aside className="min-w-0 space-y-5">
          <section className="creation-panel space-y-4">
            <h2 className="text-base font-semibold">采纳前核对</h2>
            {labels.map((label) => (
              <label key={label} className="flex items-start gap-3 text-sm leading-6">
                <Checkbox
                  checked={checks.includes(label)}
                  disabled={!valid || busy}
                  onCheckedChange={(value) =>
                    setChecks((old) => (value === true ? [...old, label] : old.filter((v) => v !== label)))
                  }
                />
                {label}
              </label>
            ))}
            <Button
              className="w-full"
              disabled={
                !shot ||
                !valid ||
                checks.length !== 4 ||
                busy ||
                !!shot.reviewIssues?.some((i) => !i.resolved) ||
                shot.takeStatus === 'accepted'
              }
              onClick={async () => {
                if (!shot) return;
                setBusy(true);
                try {
                  await onDecide(shot.id, true);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : '采纳未能保存');
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Check className="size-4" />
              采纳当前Take
            </Button>
            <Button
              className="w-full"
              variant="outline"
              disabled={!shot?.takeVideoUrl || busy}
              onClick={async () => {
                if (!shot) return;
                setBusy(true);
                try {
                  await onDecide(shot.id, false);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : '退回未能保存');
                } finally {
                  setBusy(false);
                }
              }}
            >
              退回片段
            </Button>
          </section>
          <section className="creation-panel space-y-4">
            <h2 className="text-base font-semibold">本集状态</h2>
            <p className="text-sm text-muted-foreground">
              {episode.production?.filter((s) => s.takeStatus === 'accepted').length ?? 0} /{' '}
              {episode.production?.length ?? 0} 片段已采纳
            </p>
            <p className="text-xs leading-6 text-muted-foreground">
              目前按片段复核；本页不将分段预览冒充合成后的完整影片。合成与完整实片质量仍需验收。
            </p>
            <Button className="w-full" disabled={!canFinish || busy} onClick={onFinish}>
              完成本集流程
            </Button>
          </section>
        </aside>
      </div>
    </div>
  );
}
