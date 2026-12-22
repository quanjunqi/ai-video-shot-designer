// EXPORTS: ProjectScriptWorkspace
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { Project, Episode } from '@/types';
interface Props {
  project: Project;
  episodes: Episode[];
  onRevise(): void;
  onUnlock(): void;
}
export function ProjectScriptWorkspace({ project, episodes, onRevise, onUnlock }: Props) {
  const source = project.sourceVersions.find((v) => v.version === project.currentSourceVersion)?.text ?? '';
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap justify-between gap-4">
        <div>
          <p className="creation-eyebrow">SCRIPT / 源文 v{project.currentSourceVersion}</p>
          <h2 className="text-xl font-semibold">剧本与分集</h2>
          <p className="mt-2 text-sm text-muted-foreground">保留原文边界；场次属于剧集，不因换场自动拆成新集。</p>
        </div>
        <Button variant="outline" onClick={onRevise}>
          编辑源剧本
        </Button>
      </header>
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
        <section className="creation-panel min-w-0">
          <div className="mb-5 flex justify-between gap-3">
            <h3 className="text-base font-semibold">{project.title}</h3>
            <Badge variant="outline">{source.length} 字符</Badge>
          </div>
          <pre className="max-h-[65vh] overflow-y-auto whitespace-pre-wrap break-words font-sans text-sm leading-8">
            {source || '尚无源剧本，请先导入或编辑。'}
          </pre>
        </section>
        <aside className="space-y-4">
          <section className="creation-panel space-y-4">
            <h3 className="text-base font-semibold">分集边界 · {episodes.length} 集</h3>
            {[...episodes]
              .sort((a, b) => a.index - b.index)
              .map((e) => (
                <div key={e.id} className="space-y-2 border-b border-border pb-4">
                  <p className="text-sm font-medium">
                    第{e.index}集 · {e.title.replace(/^第\s*\d+\s*集[：:]?\s*/, '')}
                  </p>
                  <p className="font-mono text-2xs text-muted-foreground">
                    字符 {e.sourceSpan.start}–{e.sourceSpan.end}
                  </p>
                  <Button asChild size="sm" variant="outline">
                    <Link to={`/comic/projects/${project.id}/episodes/${e.id}/analyze`}>进入导演解读</Link>
                  </Button>
                </div>
              ))}
            {!episodes.length && <p className="text-sm text-muted-foreground">等待拆集与边界确认。</p>}
            <Button variant="ghost" className="w-full" onClick={onUnlock}>
              重新核对分集结构
            </Button>
          </section>
          <p className="text-xs leading-6 text-muted-foreground">
            修改原文形成新版本，旧版本留档。现有镜头和素材保留，需按新边界核对。
          </p>
        </aside>
      </div>
    </div>
  );
}
