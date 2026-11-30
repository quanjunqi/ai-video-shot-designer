// EXPORTS: default ProjectRow
// 项目列表的紧凑行（与 ProjectCard 同一份字段，只是布局不同）：
// 勾选 · 缩略 · 标题+元信息 · 进度 · 待确认 · 状态 · 删除。
import type { ReactNode } from 'react';
import { format } from 'date-fns';
import { Trash2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { placeholderUrl } from '@/lib/placeholder';
import { STATUS_META, projectBadgeVariant } from '@/lib/projectMeta';
import type { Project } from '@/types';

export interface ProjectRowProps {
  project: Project;
  selected: boolean;
  onOpen: () => void;
  onDelete: () => void;
  checkbox: ReactNode;
}

export default function ProjectRow({ project, selected, onOpen, onDelete, checkbox }: ProjectRowProps) {
  const ratio = project.progress.totalEpisodes === 0
    ? 0
    : Math.round((project.progress.doneEpisodes / project.progress.totalEpisodes) * 100);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => { if (event.key === 'Enter') onOpen(); }}
      className={`group flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent/40 ${selected ? 'bg-accent' : ''}`}
    >
      {checkbox}
      <img src={placeholderUrl(`proj-${project.id}`)} alt="" loading="lazy" decoding="async" className="h-10 w-14 shrink-0 rounded object-cover" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{project.title}</div>
        <div className="text-2xs text-muted-foreground">
          {project.episodeIds.length} 集 · {format(project.updatedAt, 'MM-dd HH:mm')}
        </div>
      </div>
      <div className="hidden w-40 shrink-0 items-center gap-2 md:flex">
        <Progress value={ratio} className="h-1.5 flex-1" />
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {project.progress.doneEpisodes}/{project.progress.totalEpisodes}
        </span>
      </div>
      <Badge variant={projectBadgeVariant(project.status)} dot className="shrink-0">
        {STATUS_META[project.status].label}
      </Badge>
      <span
        role="button"
        tabIndex={0}
        title="删除该项目"
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); onDelete(); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onDelete(); }
        }}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </span>
    </div>
  );
}

