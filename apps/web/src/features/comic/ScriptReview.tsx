// EXPORTS: default ScriptReview
// analyze 第 1 步：本集剧本查看/编辑。源剧本为不可变源版本（切片展示）；
// 草稿保存到服务端；应用时原子追加源版本并重映射分集。保留已有产物供复核。
import { useState } from 'react';
import { FileText, Pencil, Check, Save, X, AlertTriangle, RefreshCw, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { getEpisodeScriptText } from '@/config/script/script-parser';
import { pendingScriptContent } from '@/lib/script-persistence';
import type { Episode } from '@/types';

export default function ScriptReview({
  episode,
  projectId,
  onRetry,
  readOnly = false,
}: {
  episode: Episode;
  projectId: string;
  onRetry?: () => void;
  readOnly?: boolean;
}) {
  const project = useProjectStore((s) => s.projects.find((p) => p.id === projectId));
  const updateEpisode = useEpisodeStore((s) => s.updateEpisode);
  const reviseEpisodeScript = useEpisodeStore((s) => s.reviseEpisodeScript);
  const saveScriptDraft = useEpisodeStore(s => s.saveScriptDraft);
  const clearScriptDraft = useEpisodeStore(s => s.clearScriptDraft);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [showImpact, setShowImpact] = useState(false);

  const source = project?.sourceVersions.find((v) => v.version === project.currentSourceVersion);
  const baseText = getEpisodeScriptText({ ...episode, scriptDraft: undefined }, project?.sourceVersions, project?.currentSourceVersion);
  const display = getEpisodeScriptText(episode, project?.sourceVersions, project?.currentSourceVersion);
  const sourceHash = source?.hash.slice(0, 12) ?? '—';

  // 下游影响清单：仅列出本集已存在的产物（剧本变更是事实源变更 → 全部依赖产物需重跑）
  const impactItems = [
    episode.interpretation && {
      label: '导演解读',
      desc: 'EV/DLG/LOCK 提取、场次清单与覆盖两段式基于原剧本',
      status: episode.interpretationConfirmed ? '已确认 → 将失效' : '待确认',
    },
    episode.performance && { label: '角色表演基调', desc: '由解读派生，每角色一条', status: '待复核' },
    episode.sceneVariants && { label: '场次状态变体', desc: '时间 / 天气 / 光线 / 氛围差异', status: '待复核' },
    episode.directing && { label: '分镜设计', desc: '走位 / 机位 / 剪辑 / 节奏表', status: '待复核' },
    episode.executableUnits && { label: '可执行单元与 Prompt', desc: '单元打包与目标模型 Prompt', status: '待复核' },
    episode.production && { label: '生产 Take', desc: '已采纳 Take 与连续性台账', status: '受上游影响' },
  ].filter(Boolean) as { label: string; desc: string; status: string }[];

  const startEdit = () => {
    const recovered = pendingScriptContent(projectId, episode.id);
    setDraft(recovered ?? episode.scriptDraft ?? baseText);
    if (recovered !== undefined) toast.info('已恢复上次未确认保存的输入，请核对后使用原操作继续保存');
    setEditing(true);
  };

  const saveScript = async (action: 'draft' | 'apply' | 'clear_draft') => {
    const content = editing ? draft : display;
    if (action !== 'clear_draft' && !content.trim()) { toast.error('剧本内容不能为空'); return; }
    setSaving(true);
    try {
      if (action === 'draft') await saveScriptDraft(episode.id, content);
      else if (action === 'apply') await reviseEpisodeScript(episode.id, content);
      else await clearScriptDraft(episode.id);
      setEditing(false);
      if (episode.interpretation) setShowImpact(true);
      toast.success(action === 'draft' ? '草稿已保存到服务端，原文未改变' : action === 'apply' ? '已应用到项目剧本，原文新版本与分集范围已保存' : '已清除草稿，恢复本集源文');
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : '保存失败，修改已保留'); }
    finally { setSaving(false); }
  };

  const confirmScript = () => {
    updateEpisode(episode.id, { scriptChecked: true });
    toast.success(episode.interpretation ? '剧本已重新核对；如需同步解读请重试解读' : '剧本已核对，可继续生成导演解读');
  };

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs font-medium">
        <FileText className="h-3.5 w-3.5 text-primary" />
        剧本核对
        <span className="text-muted-foreground">{episode.title}</span>
        <span className="ml-auto flex items-center gap-1.5">
          <Badge variant="outline" className="font-mono text-2xs">
            源版本 v{project?.currentSourceVersion} · {sourceHash}
          </Badge>
          {episode.scriptDraft && (
            <Badge variant="outline" className="border-amber-500/40 font-mono text-2xs text-amber-600 dark:text-amber-400">
              草稿（未锁版）
            </Badge>
          )}
          {episode.scriptChecked ? (
            <Badge className="bg-success/15 text-success">
              <Check className="h-3 w-3" />
              已核对
            </Badge>
          ) : (
            <Badge variant="outline" className="text-muted-foreground">
              未核对
            </Badge>
          )}
        </span>
      </div>

      <div className="mb-2 flex items-center gap-3 text-2xs text-muted-foreground">
        <span>原文字符范围 {episode.sourceSpan.start}–{episode.sourceSpan.end}</span>
        {episode.scriptDraft && (
          <span className="text-amber-600 dark:text-amber-400">
            已编辑：草稿优先于源版本切片展示；编辑后需重新核对
          </span>
        )}
      </div>

      {editing ? (
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={10}
          className="w-full resize-y rounded-lg border border-border bg-background p-3 font-mono text-xs leading-relaxed outline-none focus:border-primary/50"
          aria-label="本集剧本正文"
          disabled={saving}
          placeholder="保存草稿不改原文；应用到项目剧本将创建新源版本"
        />
      ) : (
        <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-3 font-mono text-xs leading-relaxed text-muted-foreground">
          {display || '（本集源文缺失或范围无效，请重新读取项目）'}
        </pre>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {readOnly ? (
          <span className="text-2xs text-muted-foreground">只读浏览 · 编辑剧本请到首次解读阶段</span>
        ) : editing ? (
          <>
            <Button type="button" size="sm" disabled={saving} onClick={() => void saveScript('draft')}>
              <Save className="h-3.5 w-3.5" />
              {saving ? '正在保存…' : '保存草稿'}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => setEditing(false)}>
              <X className="h-3.5 w-3.5" />
              取消
            </Button>
          </>
        ) : (
          <>
            <Button type="button" size="sm" variant="outline" disabled={saving || !display} onClick={startEdit}>
              <Pencil className="h-3.5 w-3.5" />
              编辑
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={saving || !display} onClick={confirmScript}>
              <Check className="h-3.5 w-3.5" />
              {episode.scriptChecked ? '重新核对剧本' : '剧本已核对，继续'}
            </Button>
          </>
        )}
        {!readOnly && (editing || episode.scriptDraft !== undefined) && (
          <Button type="button" size="sm" disabled={saving} onClick={() => void saveScript('apply')}>应用到项目剧本</Button>
        )}
        {!readOnly && !editing && episode.scriptDraft !== undefined && (
          <AlertDialog>
            <AlertDialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={saving}>清除草稿</Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader><AlertDialogTitle>清除本集草稿？</AlertDialogTitle><AlertDialogDescription>清除后恢复显示当前源版本中的本集正文。需要保留的草稿请先复制。</AlertDialogDescription></AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={() => void saveScript('clear_draft')}>确认清除</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
        {!readOnly && (
          <span className="ml-auto text-2xs text-muted-foreground">
            草稿独立保存；应用后创建不可变源版本并同步分集范围
          </span>
        )}
      </div>

      {showImpact && !readOnly && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <div className="mb-2 flex items-center gap-1.5 text-2xs font-medium text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" />
            剧本草稿变更影响预览
            <span className="font-normal text-muted-foreground">本集已有解读产物，以下下游项基于旧剧本，需同步</span>
          </div>
          <div className="space-y-1">
            {impactItems.map((it) => (
              <div key={it.label} className="flex items-center gap-2 rounded bg-muted/40 px-2.5 py-1 text-2xs">
                <span className="w-32 shrink-0 font-medium">{it.label}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{it.desc}</span>
                <span className="shrink-0 font-mono text-2xs text-amber-600 dark:text-amber-400">{it.status}</span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {onRetry ? (
              <Button type="button" size="sm" variant="outline" onClick={onRetry}>
                <RefreshCw className="h-3.5 w-3.5" />
                重新解读本集（清解读与导演产物，资产标 STALE）
              </Button>
            ) : (
              <span className="text-2xs text-muted-foreground">解读产物重置需回到解读页执行</span>
            )}
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowImpact(false)}>
              <EyeOff className="h-3.5 w-3.5" />
              暂不处理，保留现状
            </Button>
            <span className="ml-auto text-2xs text-muted-foreground">
              系统不自动清空产物；由用户决定何时同步，未同步前解读与草稿不一致
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
