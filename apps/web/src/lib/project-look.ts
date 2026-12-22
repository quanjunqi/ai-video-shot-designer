import type { Project } from '@/types';

/** All image-generation entry points consume the project-owned snapshot first. */
export function projectLookPrompt(project: Pick<Project, 'projectLook'> | undefined, fallback?: { prompt?: string; description?: string }): string {
  const look = project?.projectLook;
  if (!look?.revision) return fallback?.prompt?.trim() || fallback?.description?.trim() || '';
  return [`【项目画风 v${look.revision}】`, look.prompt.trim(), look.requirements.trim()].filter(Boolean).join('\n');
}

export function projectLookReference(project: Pick<Project, 'projectLook'> | undefined): string | undefined {
  const id = project?.projectLook?.reference_asset_id;
  return id ? `/api/v1/assets/${encodeURIComponent(id)}/content` : undefined;
}
