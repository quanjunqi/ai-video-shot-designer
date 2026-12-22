// EXPORTS: StoryboardFrameView
import { useState } from 'react';
import { Image } from '@/components/ui/image';
import { Button } from '@/components/ui/button';
import type { StoryboardFrame } from '@/types/storyboard-review';

export function StoryboardFrameView({ frame, label }: { frame?: StoryboardFrame; label: string }) {
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  return <figure className="min-w-0 space-y-3" data-testid="storyboard-frame">
    <div className="relative flex aspect-video min-w-0 lg:max-h-[calc(100dvh-512px)] items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/30">
      {frame ? <><Image src={retry ? `${frame.url}${frame.url.includes('?') ? '&' : '?'}storyboard_retry=${retry}` : frame.url} alt={`${label} · ${frame.name}`} loading="eager" className={`absolute inset-0 h-full w-full object-contain ${state === 'ready' ? '' : 'invisible'}`} onLoad={() => setState('ready')} onError={() => setState('error')} />
        {state === 'loading' && <span role="status" className="text-xs text-muted-foreground">正在读取分镜图…</span>}
        {state === 'error' && <div role="alert" className="p-4 text-center text-xs text-destructive">图片读取失败<Button size="sm" variant="outline" className="ml-2" onClick={() => { setState('loading'); setRetry(value => value + 1); }}>重试图片</Button></div>}
      </> : <div className="space-y-2 p-6 text-center text-sm text-muted-foreground"><p>尚无{label.includes('结束') ? '结束图' : '起始图'}</p><p className="text-xs">先完成本镜调度，再生成或上传起止图</p></div>}
    </div><figcaption className="text-center text-xs text-muted-foreground">{label}</figcaption>
  </figure>;
}
