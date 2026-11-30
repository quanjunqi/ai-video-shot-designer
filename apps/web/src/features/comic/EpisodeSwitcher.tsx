// EXPORTS: default EpisodeSwitcher
// 单集工坊左侧「剧集切换」（UI 组件规范 v1 §09 单集工坊骨架）：
//   集号 → 集名 → 状态点；选中行左 2px 橙条 + 浅橙底，不用整行加粗。
// 作用：在工坊内部就能换集，不必退回项目页再点进来。
import { Link } from 'react-router-dom';

import { cn } from '@/lib/utils';
import type { Episode, EpisodeStatus } from '@/types';

/** 状态点色（与 EpisodeCard 的 STATUS_META 同口径；这里只要点，不要文案） */
const DOT: Record<EpisodeStatus, string> = {
  pending: 'bg-muted-foreground/40',
  analyzing: 'bg-primary animate-pulse',
  needs_review: 'bg-warning',
  in_work: 'bg-primary',
  blocked: 'bg-destructive',
  done: 'bg-success',
};

export interface EpisodeSwitcherProps {
  episodes: Episode[];
  currentId: string;
  /** 切集时保留当前阶段：href 由页面按同一 stage 拼 */
  linkFor: (episodeId: string) => string;
}

export default function EpisodeSwitcher({ episodes, currentId, linkFor }: EpisodeSwitcherProps) {
  return (
    <nav aria-label="切换剧集" className="flex flex-col gap-1">
      <div className="px-1 pb-1 text-2xs text-muted-foreground">本集所在项目 · {episodes.length} 集</div>
      {episodes.map((episode) => {
        const isCurrent = episode.id === currentId;
        return (
          <Link
            key={episode.id}
            to={linkFor(episode.id)}
            className={cn(
              'relative flex items-center gap-2 rounded px-2 py-1.5 text-xs transition-colors',
              isCurrent
                ? 'bg-accent font-medium text-accent-foreground'
                : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
            )}
          >
            {isCurrent && <span className="absolute inset-y-0 left-0 w-0.5 rounded-l bg-primary" />}
            <span className="shrink-0 font-mono text-2xs">EP{String(episode.index).padStart(2, '0')}</span>
            <span className="min-w-0 flex-1 truncate">{episode.title.replace(/^第 \d+ 集：/, '')}</span>
            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT[episode.status])} />
          </Link>
        );
      })}
    </nav>
  );
}
