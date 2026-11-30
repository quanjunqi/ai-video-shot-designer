// EXPORTS: default ProjectCard
// 漫剧项目卡（UI 组件规范 v1 §08①）：封面 3:2 · 标题 · 集数进度 · 状态 · 最近编辑。
// 刻意不显示模型 / 渠道 / 单价 —— 工作台不感知模型（规范 §00 第 6 条）。
import type { ReactNode } from 'react';
import { format } from 'date-fns';
import { Trash2 } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { placeholderUrl } from '@/lib/placeholder';
import { STATUS_META, nextStep, projectBadgeVariant } from '@/lib/projectMeta';
import type { Project } from '@/types';

export interface ProjectCardProps {
  project: Project;
  selected: boolean;
  onOpen: () => void;
  onDelete: () => void;
  /** 多选勾选框（由页面注入，避免组件里再依赖选中状态实现） */
  checkbox: ReactNode;
}

export default function ProjectCard({ project, selected, onOpen, onDelete, checkbox }: ProjectCardProps) {
  const ratio = project.progress.totalEpisodes === 0
    ? 0
    : Math.round((project.progress.doneEpisodes / project.progress.totalEpisodes) * 100);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => { if (event.key === 'Enter') onOpen(); }}
      className={`group relative cursor-pointer overflow-hidden rounded-lg border bg-card transition-shadow hover:shadow-md ${selected ? 'border-primary/60 ring-1 ring-primary/30' : 'border-border'}`}
    >
      <div className="absolute left-2 top-2 z-20">{checkbox}</div>
      <div className="relative aspect-[3/2] overflow-hidden border-b border-border bg-muted">
        <img
          src={placeholderUrl(`proj-${project.id}`)}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
        <Badge variant={projectBadgeVariant(project.status)} dot className="absolute right-2 top-2 z-20">
          {STATUS_META[project.status].label}
        </Badge>
      </div>
      <div className="p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 truncate text-sm font-medium">{project.title}</div>
          <span
            role="button"
            tabIndex={0}
            title="删除该项目"
            onClick={(event) => { event.preventDefault(); event.stopPropagation(); onDelete(); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onDelete(); }
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-1 text-2xs text-muted-foreground">
          {project.episodeIds.length} 集 · 已完成 {project.progress.doneEpisodes} · 更新于 {format(project.updatedAt, 'MM-dd HH:mm')}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Progress value={ratio} className="h-1.5 flex-1" />
          <span className="font-mono text-2xs tabular-nums text-muted-foreground">
            {project.progress.doneEpisodes}/{project.progress.totalEpisodes}
          </span>
        </div>
        <div className="mt-2 truncate text-2xs text-muted-foreground">
          {nextStep(project)}
        </div>
      </div>
    </div>
  );
}



