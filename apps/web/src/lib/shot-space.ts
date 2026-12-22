import type { ShotCard } from '@/types';

/** 跨空间镜头的收尾位于终点；不把原开拍场次当作下一镜起点。 */
export function shotEndsInScene(previous: ShotCard | undefined, next: ShotCard | undefined): boolean {
  if (!previous || !next) return false;
  return previous.refs.endScene
    ? previous.refs.endScene === (next.refs.scene || next.base.location)
    : previous.sceneId === next.sceneId;
}
