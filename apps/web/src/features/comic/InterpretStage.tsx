// EXPORTS: default InterpretStage
// 首次解读（5.1）：剧本核对（解析事实）→ 导演解读规则 + 解读文本模型 → 生成导演解读 → 用户确认解读
import { Link, useNavigate } from 'react-router-dom';
import { useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Check, Loader2, RefreshCw, BookOpenCheck, ListOrdered } from 'lucide-react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { buildInterpretationPrompt } from '@/lib/interpretation-prompt';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { shotCardsOf } from './storyboard-assets';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import ScriptReview from '@/features/comic/ScriptReview';
import { useInterpretFlow, INTERPRET_STEPS, stashRealDirectorNote, stashRealDirectorInterpretation, startInterpretation, restoreInterpretationProjection } from '@/hooks/useInterpretFlow';
import type { DirectorInterpretation } from '@/types';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { usePromptRuleStore } from '@/stores/usePromptRuleStore';
import { resolvePromptRule } from '@/lib/ruleResolver';
import { parseScript } from '@/config/script/script-parser';
import { useTaskStore } from '@/stores/useTaskStore';
import StageModelPicker from '@/features/comic/StageModelPicker';
import { useStageModel } from '@/features/comic/useGatewayModels';
import { api, ApiError } from '@/lib/api/client';
import type { Episode } from '@/types';
import { cn } from '@/lib/utils';
import { directorRuleCurrent, directorRuleSnapshot } from '@/lib/director-rule';
import { buildInterpretation } from '@/mocks/assets';
import { persistShotPlanning } from '@/lib/shot-planning-persistence';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { getEpisodeScriptText } from '@/config/script/script-parser';

const STEP_PROGRESS_FALLBACK = 100 / INTERPRET_STEPS.length;

/** 将导演解读规则文本解析为「解读重点」和「解读产出」两栏；无法解析时返回 null */
function parseDirectorRule(content: string): { inputs: string[]; outputs: string[] } | null {
  const outputMatch = content.match(/[输产]出\s*[:：]/);
  if (!outputMatch || outputMatch.index === undefined) return null;
  const inputRaw = content.slice(0, outputMatch.index).replace(/^[^：:]*[：:]\s*/, '').replace(/[。.]\s*$/, '');
  const outputRaw = content.slice(outputMatch.index + outputMatch[0].length).replace(/[。.]\s*$/, '');
  // 按顿号/逗号/分号拆分，但忽略括号（）()【】内的分隔符
  const split = (t: string) => {
    const items: string[] = [];
    let depth = 0;
    let current = '';
    for (const ch of t) {
      if ('（(['.includes(ch)) depth++;
      if (')）]'.includes(ch)) depth--;
      if (depth === 0 && '、，,；;'.includes(ch)) {
        if (current.trim()) items.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) items.push(current.trim());
    return items;
  };
  const inputs = split(inputRaw);
  const outputs = split(outputRaw);
  if (inputs.length === 0 || outputs.length === 0) return null;
  return { inputs, outputs };
}

/** 内部术语 → 用户可读语言 */
function translateTerm(text: string): string {
  return text
    .replace(/\bEV\b/g, '事件')
    .replace(/\bDLG\b/g, '对白')
    .replace(/\bLOCK\b/g, '状态锁定')
    .replace(/事实提取/g, '解读重点')
    .replace(/创作层节拍分段/g, '剧情节拍分段')
    .replace(/平台层容量映射/g, '生成单元映射')
    .replace(/连续性锁定项/g, '需跨镜头保持一致的项');
}

export default function InterpretStage({ episode, projectId }: { episode: Episode; projectId: string }) {
  const { steps } = useInterpretFlow(episode.id);
  const navigate = useNavigate();
  const project = useProjectStore((s) => s.projects.find((p) => p.id === projectId));
  const [generating, setGenerating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmationError, setConfirmationError] = useState<string | null>(null);
  const [generationError, setGenerationError] = useState<string | null>(null);
  // 导演解读规则（内联展示生效规则全文，默认展开可见内容；规则编辑在规则中心）
  const [showRule, setShowRule] = useState(true);
  const [showFacts, setShowFacts] = useState(false);
  const [interpretTab,setInterpretTab]=useState('vision');
  const promptTemplates = usePromptRuleStore((s) => s.templates);
  const [selectedRuleId, setSelectedRuleId] = useState(episode.interpretation?.directorInterpretation?.ruleSnapshot?.id ?? '');
  const savedRule = episode.interpretation?.directorInterpretation?.ruleSnapshot;
  const directorRule = promptTemplates.find(rule => rule.id === selectedRuleId && rule.stage === 'interpretation' && rule.enabled)
    ?? (selectedRuleId && savedRule?.id === selectedRuleId ? { ...savedRule, stage: 'interpretation' as const, enabled: true, createdAt: 0, updatedAt: 0 } : resolvePromptRule(project ?? {}, 'interpretation', promptTemplates));
  const job = useTaskStore((s) =>
    s.jobs.find((j) => j.episodeId === episode.id && j.kind === 'interpret' && j.status === 'running'),
  );
  const updateEpisode = useEpisodeStore((s) => s.updateEpisode);

  // 解读任务运行中才显示进度；pending=已锁定待解读（引导区），needs_review=解读完成待确认
  const running = episode.status === 'analyzing' || (job !== undefined && job.status === 'running');
  const interp = episode.interpretation;

  // 生效解读文本模型：阶段覆盖 → 项目默认 → 网关文本能力首项（A：选项只来自网关清单）
  const { code: textModelId } = useStageModel('analyze', 'text', episode.id);

  // 本集剧本文本（草稿优先，否则源版本切片）
  const scriptText = useMemo(() => {
    return getEpisodeScriptText(episode, project?.sourceVersions, project?.currentSourceVersion);
  }, [episode, project]);
  // 事实始终从当前原文派生，避免旧解读缓存或展示标签差异隐藏事实。
  const scriptFacts = useMemo(() => parseScript(scriptText), [scriptText]);
  const factSections = [
    { label: 'EV', items: scriptFacts.evs },
    { label: 'DLG', items: scriptFacts.dlg },
    { label: 'LOCK', items: scriptFacts.locks.map((lock) => lock.text) },
  ].flatMap(({ label, items }) => items.map((text) => ({ label, text })));

  const confirmTarget = async () => {
    if (generating) return;
    if (scriptFacts.unparsed.length) { setGenerationError(`剧本有 ${scriptFacts.unparsed.length} 行未识别，请先核对标记；尚未调用模型`); return; }
    // 解读前置：真实文本模型同步产出导演解读（质量交用户评审）；执行目标/视频模型/衔接后移至视频生产阶段
    if (!textModelId) {
      toast.error('未找到可用的解读文本模型，请先在模型配置启用文本模型');
      return;
    }
    setGenerating(true);
    setGenerationError(null);
    let directorNote = '';
    let directorDI: DirectorInterpretation | null = null;
    try {
      // 三层提示词：角色职责与边界（System）→ 生效导演解读规则 → 输出契约（JSON Schema）+ 剧本
      const prompt = buildInterpretationPrompt(scriptText, directorRule, project);
      const res = await api.runModelTest(textModelId, {
        messages: [{ role: 'user', content: prompt }],
      });
      const note = res.run?.extracted?.['choices.0.message.content'];
      if (res.ok && typeof note === 'string' && note.trim()) {
        const raw = note.trim();
        // 解析 JSON：支持纯 JSON 或被 ```json 包裹的情况
        const jsonStr = raw.startsWith('```')
          ? raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
          : raw;
        try {
          const parsed = JSON.parse(jsonStr);
          if (parsed.directorNote) directorNote = String(parsed.directorNote);
          if (parsed.directorInterpretation && typeof parsed.directorInterpretation === 'object') {
            directorDI = { ...parsed.directorInterpretation as DirectorInterpretation, ruleSnapshot: directorRuleSnapshot(directorRule) };
          }
          // 如果 JSON 解析成功但 directorNote 为空，用 JSON 整体作为备注
          if (!directorNote) directorNote = jsonStr.slice(0, 500);
        } catch {
          // JSON 解析失败：降级为自由文本，结构化板块留空（UI 会显示占位+降级）
          directorNote = raw;
        }
      }
    } catch (error) {
      setGenerating(false);
      const detail = error instanceof ApiError
        ? `${error.message}（${error.code}）`
        : error instanceof Error ? error.message : '未能取得模型响应，请检查网络及调用记录。';
      setGenerationError(detail);
      toast.error('未取得导演解读结果，请查看页面中的调用提示');
      return;
    }
    setGenerating(false);
    if (!directorNote || directorNote.trim().length < 10) {
      setGenerationError('模型返回的解读内容为空或过短，未生成可用解读。');
      toast.error('未取得可用导演解读，请查看页面中的调用提示');
      return;
    }
    // 真实解读原文 + 结构化数据暂存，并直接启动解读任务
    if (episode.interpretation) {
      if (!directorDI) { setGenerationError('未返回结构化导演解读，旧解读与镜头保留'); return; }
      setGenerating(true);
      try {
        const currentProject = useProjectStore.getState().getProject(projectId);
        const selected = usePromptRuleStore.getState().templates.find(rule => rule.id === directorRule?.id) ?? directorRule;
        if (JSON.stringify(directorRuleSnapshot(selected)) !== JSON.stringify(directorRuleSnapshot(directorRule))) throw new Error('生成期间导演规则已变化，旧解读保留');
        const current = useEpisodeStore.getState().getEpisode(episode.id);
        if (!current || getEpisodeScriptText(current, currentProject?.sourceVersions, currentProject?.currentSourceVersion) !== scriptText) throw new Error('生成期间剧本已变化，旧解读保留');
        const next = { ...buildInterpretation(episode, project, episode.executionTarget), directorNote, directorInterpretation: directorDI,
          directorHistory: [...(episode.interpretation.directorHistory ?? []), { at: new Date().toISOString(), note: episode.interpretation.directorNote, interpretation: episode.interpretation.directorInterpretation }],
          shotPlanning: episode.interpretation.shotPlanning };
        await persistShotPlanning(episode, { interpretation: next });
        await useEpisodeStore.getState().loadFromServer(projectId, true);
        toast.success('已按所选导演规则重新解读，旧镜头和图片保留；请评审新镜头方案');
      } catch (cause) { setGenerationError(cause instanceof Error ? cause.message : '保存失败，请重新读取'); }
      finally { setGenerating(false); }
      return;
    }
    stashRealDirectorNote(episode.id, directorNote);
    if (directorDI) stashRealDirectorInterpretation(episode.id, directorDI);
    const started = startInterpretation(episode.id);
    if (started) {
      toast.success(directorDI ? '导演解读已真实生成（结构化），正在整理解读产物' : '导演解读已真实生成，正在整理解读产物');
    } else {
      toast.success('导演解读已真实生成');
    }
  };

  const confirmInterpretation = async () => {
    if (confirming) return;
    setConfirming(true);
    setConfirmationError(null);
    updateEpisode(episode.id, { interpretationConfirmed: true });
    try {
      await useEpisodeStore.getState().saveToServer(episode.id);
      toast.success('解读方案已确认，进入资产准备');
      navigate(`/comic/projects/${projectId}/episodes/${episode.id}/assets`);
    } catch (cause: unknown) {
      updateEpisode(episode.id, { interpretationConfirmed: false });
      setConfirmationError(cause instanceof Error ? cause.message : '保存失败，请重试确认');
    } finally { setConfirming(false); }
  };

  const handleRetry = () => {
    void confirmTarget();
  };

  // 未解读：第 1 步剧本核对 → 第 2 步导演解读规则 → 第 3 步解读文本模型 → 确认并生成解读
  if (!interp) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 py-6">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-2xs font-bold text-primary-foreground">1</span>
          <span className="text-sm font-medium">剧本核对</span>
          <span className="text-2xs text-muted-foreground">查看本集剧本，判断是否需要编辑；源剧本为不可变版本</span>
        </div>
        <ScriptReview episode={episode} projectId={projectId} />

        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-2xs font-bold text-primary-foreground">2</span>
          <span className="text-sm font-medium">导演解读规则</span>
          <span className="text-2xs text-muted-foreground">本次解读将按生效规则执行；编辑规则请到规则中心</span>
        </div>
        <label className="block space-y-2 text-sm">导演规则<NativeSelect aria-label="选择导演规则" value={directorRule?.id ?? ''} onChange={event => setSelectedRuleId(event.target.value)}>{promptTemplates.filter(rule => rule.stage === 'interpretation' && rule.enabled).map(rule => <NativeSelectOption key={rule.id} value={rule.id}>{rule.name}</NativeSelectOption>)}</NativeSelect></label>
        {directorRule && (() => {
          const parsed = parseDirectorRule(directorRule.content);
          const isBuiltin = directorRule.builtin && !project?.promptRuleOverrides?.interpretation;
          return (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {/* 标题行 */}
              <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2.5">
                <BookOpenCheck className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{directorRule.name}</span>
                <span className={cn(
                  'shrink-0 rounded px-1.5 py-0.5 text-2xs',
                  isBuiltin ? 'bg-muted/60 text-muted-foreground' : 'bg-primary/10 text-primary',
                )}>
                  {isBuiltin ? '平台默认' : '已覆盖'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowRule((v) => !v)}
                  className="shrink-0 text-2xs text-muted-foreground hover:text-foreground"
                >
                  {showRule ? '收起' : '完整规则'}
                </button>
              </div>

              {/* 结构化展示：解读重点 + 解读产出 */}
              {parsed ? (
                <div className="grid grid-cols-2 gap-0">
                  <div className="border-r border-border/60 p-3">
                    <div className="mb-1.5 flex items-center gap-1 text-2xs font-medium uppercase tracking-wide text-primary">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      解读重点
                    </div>
                    <ul className="space-y-1">
                      {parsed.inputs.map((item, i) => (
                        <li key={i} className="flex gap-1.5 text-2xs leading-relaxed text-muted-foreground">
                          <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/40" />
                          <span>{translateTerm(item)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="p-3">
                    <div className="mb-1.5 flex items-center gap-1 text-2xs font-medium uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      解读产出
                    </div>
                    <ul className="space-y-1">
                      {parsed.outputs.map((item, i) => (
                        <li key={i} className="flex gap-1.5 text-2xs leading-relaxed text-muted-foreground">
                          <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-muted-foreground/40" />
                          <span>{translateTerm(item)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <div className="p-3">
                  <p className="text-2xs leading-relaxed text-muted-foreground">{translateTerm(directorRule.content)}</p>
                </div>
              )}

              {/* 完整规则（折叠） */}
              {showRule && (
                <div className="border-t border-border/60 bg-muted/30 px-3 py-2.5">
                  <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap font-sans text-2xs leading-relaxed text-muted-foreground">
                    {directorRule.content}
                  </pre>
                </div>
              )}

              {/* 底部操作引导 */}
              <div className="flex items-center justify-between border-t border-border/60 px-3 py-2">
                <span className="text-2xs text-muted-foreground">想调整解读侧重点？</span>
                <Link to="/comic/rules" className="text-2xs font-medium text-primary hover:underline">
                  去规则中心自定义 →
                </Link>
              </div>
            </div>
          );
        })()}

        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-2xs font-bold text-primary-foreground">3</span>
          <span className="text-sm font-medium">解读文本模型</span>
          <span className="ml-auto text-2xs text-muted-foreground">每阶段可随时换模型</span>
        </div>
        <div className="rounded-xl border border-border bg-card p-3">
          <StageModelPicker
            stage="analyze"
            type="text"
            label="解读文本模型"
            episodeId={episode.id}
            hint="导演解读由真实文本模型生成，可随时更换"
          />
          <p className="mt-2 text-2xs text-muted-foreground">
            解读由所选文本模型真实调用生成；质量由你评审，系统只负责制片。
          </p>
        </div>
        {generationError && (
          <Alert variant="destructive">
            <AlertTitle>未取得可用的导演解读</AlertTitle>
            <AlertDescription>
              <p>{generationError}</p>
              <p>请求可能已被受理，请先核实调用记录和计费。系统不会自动重发；再次生成会新增一次模型调用。</p>
            </AlertDescription>
          </Alert>
        )}
        <div className="flex items-center justify-end gap-3">
          {!episode.scriptChecked && (
            <span className="text-2xs text-amber-600 dark:text-amber-400">请先核对剧本（第 1 步）再生成解读</span>
          )}
          <Button type="button" size="sm" disabled={!episode.scriptChecked || generating} onClick={confirmTarget}>
            {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {generating ? '解读生成中…' : generationError ? '重新生成解读（新增调用）' : '确认并生成解读'}
            {!generating && <ArrowRight className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>
    );
  }

  if (episode.interpretation && (episode.status === 'analyzing' || episode.status === 'blocked')) {
    return <Alert><AlertTitle>解读已保存，资产与镜头草案尚未整理完成</AlertTitle><AlertDescription><p>可使用已返回的解读恢复后续产物，不新增模型调用。</p><Button className="mt-3" disabled={confirming} onClick={async () => { setConfirming(true); try { await restoreInterpretationProjection(episode.id); } catch (cause) { toast.error(cause instanceof Error ? cause.message : '恢复失败'); } finally { setConfirming(false); } }}>恢复资产与镜头草案</Button></AlertDescription></Alert>;
  }

  if (running) {
    const progress = job?.progress ?? (episode.status === 'analyzing' ? STEP_PROGRESS_FALLBACK : 0);
    return (
      <div className="mx-auto max-w-lg py-10">
        <div className="mb-4 flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span className="text-sm font-medium">正在运行导演解读任务</span>
          <span className="ml-auto font-mono text-2xs text-muted-foreground">{progress}%</span>
        </div>
        <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-muted">
          <motion.div
            className="h-full bg-primary"
            initial={false}
            animate={{ width: `${progress}%` }}
            transition={{ ease: 'easeOut', duration: 0.3 }}
          />
        </div>
        <div className="space-y-2">
          {steps.map((s, i) => {
            const done = progress >= (i + 1) * (100 / steps.length);
            const active = !done && progress < (i + 1) * (100 / steps.length) && (i === 0 || progress >= i * (100 / steps.length));
            return (
              <div
                key={s.label}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs',
                  done ? 'border-success/30 bg-success/5' : active ? 'border-primary/40 bg-accent/40' : 'border-border text-muted-foreground',
                )}
              >
                {done ? (
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-success text-success-foreground">
                    <Check className="h-3 w-3" />
                  </span>
                ) : active ? (
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                ) : (
                  <span className="h-4 w-4 rounded-full border border-border" />
                )}
                <span className={cn(done && 'text-success')}>{s.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (!interp) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        解读任务尚未开始或已重置
        <div className="mt-3">
          <Button type="button" variant="outline" size="sm" onClick={handleRetry}>
            <RefreshCw className="h-3.5 w-3.5" />
            重新解读
          </Button>
        </div>
      </div>
    );
  }

  const di = interp.directorInterpretation;

  return (
    <div className="space-y-4">
      <section className="creation-panel space-y-3"><label className="block space-y-2 text-sm">导演规则<NativeSelect aria-label="选择导演规则" disabled={generating} value={directorRule?.id ?? ''} onChange={event => setSelectedRuleId(event.target.value)}>{promptTemplates.filter(rule => rule.stage === 'interpretation' && rule.enabled).map(rule => <NativeSelectOption key={rule.id} value={rule.id}>{rule.name}</NativeSelectOption>)}{savedRule && !promptTemplates.some(rule => rule.id === savedRule.id && rule.enabled) && <NativeSelectOption value={savedRule.id}>{savedRule.name}（已保存快照）</NativeSelectOption>}</NativeSelect></label>
        <p className="text-xs text-muted-foreground">本次解读依据：{savedRule ? `${savedRule.name} · v${savedRule.version}` : '旧解读未记录规则来源'}。选择其他规则后重新解读，才会改变后续镜头方案；旧镜头与图片保留。</p>
        {!directorRuleCurrent(di, directorRule) && <p className="text-xs text-warning">所选规则尚未应用到当前解读。</p>}
        {generationError && <p role="alert" className="text-xs text-destructive">{generationError}</p>}
        <Button size="sm" disabled={generating} onClick={handleRetry}>{generating ? '正在按所选规则解读…' : '按所选规则重新解读'}</Button>
      </section>
      <header className="flex flex-wrap justify-between gap-4"><div><p className="creation-eyebrow">DIRECTOR / 规划与事实</p><h1 className="text-2xl font-semibold">导演解读</h1><p className="mt-2 text-sm text-muted-foreground">确认故事与视觉方向，形成镜头草案及资产需求。</p></div><Button asChild variant="outline"><Link to={`/comic/projects/${projectId}/episodes/${episode.id}/assets`}>查看资产需求</Link></Button></header>
      <Tabs value={interpretTab} onValueChange={setInterpretTab}><TabsList><TabsTrigger value="vision">导演方案</TabsTrigger><TabsTrigger value="planning">镜头草案</TabsTrigger><TabsTrigger value="facts">原文与事实</TabsTrigger></TabsList></Tabs>
      {interpretTab==='planning'&&<div className="creation-panel space-y-4"><h2 className="text-base font-semibold">镜头草案 · {shotCardsOf(episode).length} 镜</h2><p className="text-sm text-muted-foreground">草案用于登记人物、场景和道具需求，画面审核留在分镜预演。</p>{shotCardsOf(episode).map(c=><Link className="flex min-w-0 justify-between gap-4 rounded-xl border border-border p-4 hover:bg-muted" key={c.id} to={`/comic/projects/${projectId}/episodes/${episode.id}/directing?shot=${encodeURIComponent(c.id)}`}><div className="min-w-0"><h3 className="text-sm font-medium">S{String(c.index).padStart(2,'0')} · {c.event.main||'调度待设计'}</h3><p className="mt-2 text-xs text-muted-foreground">{c.base.location} · {c.world.characters.map(p=>p.name).join(' / ')} · {c.refs.props.join(' / ')}</p></div><span className="shrink-0 text-xs text-muted-foreground">{c.base.estSeconds}秒</span></Link>)}{!shotCardsOf(episode).length&&<p className="text-sm text-muted-foreground">尚无镜头草案，请确认解读后到分镜页设计。</p>}</div>}
      {interpretTab==='facts'&&<div className="creation-panel"><ScriptReview episode={episode} projectId={projectId} readOnly/></div>}
            {/* 顶部状态条 */}
      <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
        <BookOpenCheck className="h-3.5 w-3.5 shrink-0 text-primary" />
        导演解读已生成，确认故事与视觉方向，再准备资产基准
        {episode.interpretationConfirmed && (
          <Badge className="ml-auto bg-success/15 text-success">
            <Check className="h-3 w-3" />
            已确认
          </Badge>
        )}
      </div>

      {interpretTab==='vision'&&<>
      {/* ═══════ 导演创作决策（6 个核心板块，直接服务分镜与视频生成）═══════ */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 px-1">
          <span className="text-2xs font-bold uppercase tracking-widest text-primary">导演创作决策</span>
          <span className="h-px flex-1 bg-border" />
          <span className="text-2xs text-muted-foreground">文本模型产出 · 质量交用户评审</span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* 1. 主题与核心冲突 */}
          <InterpretCard icon="💡" title="主题与核心冲突" hasContent={Boolean(di?.themeAndConflict)}>
            {di?.themeAndConflict ? (
              <div className="space-y-2">
                <Field label="核心主题" value={di.themeAndConflict.theme} />
                <Field label="核心冲突" value={di.themeAndConflict.coreConflict} />
                {di.themeAndConflict.subtext && <Field label="潜台词" value={di.themeAndConflict.subtext} />}
              </div>
            ) : <EmptyHint />}
          </InterpretCard>

          {/* 2. 人物弧光与动机 */}
          <InterpretCard icon="🎭" title="人物弧光与动机" hasContent={Boolean(di?.characterArc?.length)}>
            {di?.characterArc?.length ? (
              <div className="space-y-2">
                {di.characterArc.map((c, i) => (
                  <div key={i} className="rounded-lg bg-muted/30 p-2">
                    <div className="mb-1 text-2xs font-medium">{c.character}</div>
                    <Field label="开场状态" value={c.startingState} />
                    <Field label="结尾状态" value={c.endingState} />
                    <Field label="核心动机" value={c.motivation} />
                    {c.keyDecision && <Field label="关键决策" value={c.keyDecision} />}
                  </div>
                ))}
              </div>
            ) : <EmptyHint />}
          </InterpretCard>

          {/* 3. 情绪弧线 */}
          <InterpretCard icon="🌊" title="情绪弧线" hasContent={Boolean(di?.emotionalArc || interp.lookAndFeel?.moodArc)}>
            {di?.emotionalArc ? (
              <div className="space-y-2">
                <Field label="整体情绪" value={di.emotionalArc.overallMood} />
                {di.emotionalArc.climax && <Field label="高潮位置" value={di.emotionalArc.climax} />}
                <div className="space-y-1">
                  {di.emotionalArc.beats.map((b, i) => (
                    <div key={i} className="flex items-center gap-2 text-2xs">
                      <span className="w-2 h-2 rounded-full bg-primary/60" />
                      <span className="font-medium">{b.label}</span>
                      <span className="text-muted-foreground">{b.emotion}</span>
                      <span className="ml-auto font-mono text-2xs">{b.intensity}/10</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : interp.lookAndFeel?.moodArc ? (
              <Field label="情绪弧线" value={interp.lookAndFeel.moodArc} />
            ) : <EmptyHint />}
          </InterpretCard>

          {/* 4. 视觉基调（直接指导图片/视频生成） */}
          <InterpretCard icon="🎨" title="画风建议" hasContent={Boolean(di?.visualTone || interp.lookAndFeel)}>
            <p className="mb-3 text-xs text-muted-foreground">导演解读提供建议，不自动覆盖项目画风。场次光线在场次中设置。</p>
            <Button asChild size="sm" variant="outline" className="mb-3"><Link to={`/comic/projects/${episode.projectId}/episodes/${episode.id}/assets?look=edit`}>查看项目画风</Link></Button>
            {di?.visualTone ? (
              <div className="space-y-2">
                <Field label="色彩方案" value={di.visualTone.colorPalette} />
                <Field label="光线风格" value={di.visualTone.lighting} />
                <Field label="氛围" value={di.visualTone.atmosphere} />
                {di.visualTone.keyVisualMotif && <Field label="视觉母题" value={di.visualTone.keyVisualMotif} />}
                {di.visualTone.colorNarrative && <Field label="色彩叙事" value={di.visualTone.colorNarrative} />}
                {di.visualTone.lightingNarrative && <Field label="光线叙事" value={di.visualTone.lightingNarrative} />}
              </div>
            ) : interp.lookAndFeel ? (
              <div className="space-y-2">
                <Field label="影调" value={interp.lookAndFeel.tone} />
                <Field label="节奏曲线" value={interp.lookAndFeel.rhythmCurve} />
              </div>
            ) : <EmptyHint />}
          </InterpretCard>

          {/* 5. 节奏设计（指导单元划分与剪辑） */}
          <InterpretCard icon="⏱️" title="节奏设计" hasContent={Boolean(di?.rhythmDesign || interp.coverage?.beats?.length)}>
            {di?.rhythmDesign ? (
              <div className="space-y-2">
                <Field label="整体节奏" value={di.rhythmDesign.overallPace} />
                {di.rhythmDesign.fastScenes.length > 0 && <Field label="快节奏场次" value={di.rhythmDesign.fastScenes.join('、')} />}
                {di.rhythmDesign.slowScenes.length > 0 && <Field label="慢节奏/停顿" value={di.rhythmDesign.slowScenes.join('、')} />}
              </div>
            ) : interp.coverage?.beats?.length ? (
              <div className="space-y-1">
                <p className="text-2xs text-muted-foreground mb-1">叙事节拍</p>
                {interp.coverage.beats.map((b, i) => (
                  <div key={b.id} className="flex items-center gap-2 text-2xs">
                    <span className="w-4 h-4 flex items-center justify-center rounded-full bg-muted font-mono text-2xs">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{b.label}</span>
                    <span className="font-mono text-2xs text-muted-foreground">{b.beatSeconds}s</span>
                  </div>
                ))}
              </div>
            ) : <EmptyHint />}
          </InterpretCard>

          {/* 6. 关键场景处理重点（直接指导分镜设计） */}
          <InterpretCard icon="🎯" title="关键场景处理重点" hasContent={Boolean(di?.keySceneFocus?.length)}>
            {di?.keySceneFocus?.length ? (
              <div className="space-y-2">
                {di.keySceneFocus.map((k, i) => (
                  <div key={i} className="rounded-lg bg-muted/30 p-2">
                    <div className="mb-1 text-2xs font-medium">{k.scene}</div>
                    <Field label="导演意图" value={k.directorIntent} />
                    {k.performanceNote && <Field label="表演要求" value={k.performanceNote} />}
                    {k.cameraSuggestion && <Field label="镜头建议" value={k.cameraSuggestion} />}
                  </div>
                ))}
              </div>
            ) : <EmptyHint />}
          </InterpretCard>

          {/* 7. 叙事结构与关键节点（指导分镜镜头量分配） */}
          <InterpretCard icon="🏗️" title="叙事结构与关键节点" hasContent={Boolean(di?.narrativeStructure)}>
            {di?.narrativeStructure ? (
              <div className="space-y-2">
                <div>
                  <div className="mb-1 text-2xs font-medium text-muted-foreground">起承转合</div>
                  <div className="space-y-1">
                    {di.narrativeStructure.actBreakdown.map((a, i) => (
                      <div key={i} className="flex gap-2 text-2xs">
                        <span className="w-12 shrink-0 font-medium text-primary">{a.act}</span>
                        <span className="w-16 shrink-0 font-mono text-2xs text-muted-foreground">{a.scenes}</span>
                        <span className="min-w-0 flex-1">{a.description}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-2xs font-medium text-muted-foreground">关键节点</div>
                  <div className="space-y-1">
                    {di.narrativeStructure.keyNodes.map((n, i) => (
                      <div key={i} className="flex gap-2 text-2xs">
                        <span className="w-16 shrink-0 rounded bg-primary/10 px-1 py-0.5 text-center text-2xs font-medium text-primary">{n.type}</span>
                        <span className="w-12 shrink-0 font-mono text-2xs text-muted-foreground">{n.location}</span>
                        <span className="min-w-0 flex-1">{n.description}</span>
                      </div>
                    ))}
                  </div>
                </div>
                {di.narrativeStructure.storylines?.length > 0 && (
                  <div>
                    <div className="mb-1 text-2xs font-medium text-muted-foreground">故事线</div>
                    <div className="space-y-1">
                      {di.narrativeStructure.storylines.map((s, i) => (
                        <div key={i} className="flex gap-2 text-2xs">
                          <span className="w-16 shrink-0 font-medium">{s.name}</span>
                          <span className="min-w-0 flex-1 text-muted-foreground">{s.progression}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : <EmptyHint />}
          </InterpretCard>

          {/* 8. 场景优先级与转场策略 */}
          <InterpretCard icon="🎬" title="场景优先级与转场" hasContent={Boolean(di?.scenePriorityAndTransitions)}>
            {di?.scenePriorityAndTransitions ? (
              <div className="space-y-2">
                <div>
                  <div className="mb-1 text-2xs font-medium text-rose-600">关键场景（精心设计）</div>
                  <div className="space-y-1">
                    {di.scenePriorityAndTransitions.keyScenes.map((k, i) => (
                      <div key={i} className="flex gap-2 text-2xs">
                        <span className="w-20 shrink-0 font-medium">{k.scene}</span>
                        <span className="min-w-0 flex-1 text-muted-foreground">{k.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
                {di.scenePriorityAndTransitions.transitionScenes?.length > 0 && (
                  <Field label="过渡场景" value={di.scenePriorityAndTransitions.transitionScenes.join('、')} />
                )}
                <div>
                  <div className="mb-1 text-2xs font-medium text-muted-foreground">转场策略</div>
                  <div className="space-y-1">
                    {di.scenePriorityAndTransitions.transitions.map((t, i) => (
                      <div key={i} className="flex items-center gap-1 text-2xs">
                        <span className="font-medium">{t.from}</span>
                        <span className="text-muted-foreground">→</span>
                        <span className="font-medium">{t.to}</span>
                        <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-2xs">{t.method}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : <EmptyHint />}
          </InterpretCard>

          {/* 9. 表演指导要点 */}
          <InterpretCard icon="🎭" title="表演指导要点" hasContent={Boolean(di?.performanceDirection)}>
            {di?.performanceDirection ? (
              <div className="space-y-2">
                <div className="space-y-1">
                  {di.performanceDirection.characterTone.map((c, i) => (
                    <div key={i} className="rounded-lg bg-muted/30 p-2">
                      <div className="flex items-center gap-2">
                        <span className="text-2xs font-medium">{c.character}</span>
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-2xs text-primary">{c.tone}</span>
                      </div>
                      {c.keyMoment && <p className="mt-1 text-2xs text-muted-foreground">关键表演：{c.keyMoment}</p>}
                    </div>
                  ))}
                </div>
                {di.performanceDirection.interactionNotes?.length > 0 && (
                  <div>
                    <div className="mb-1 text-2xs font-medium text-muted-foreground">对手戏张力</div>
                    <ul className="space-y-0.5">
                      {di.performanceDirection.interactionNotes.map((n, i) => (
                        <li key={i} className="flex gap-2 text-2xs">
                          <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-muted-foreground" />
                          <span>{n}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : <EmptyHint />}
          </InterpretCard>
        </div>
      </div>

      </>}
      {interpretTab==='facts'&&<>
      {/* ═══════ 剧本事实依据（系统提取，折叠，不占主视觉）═══════ */}
      <div className="rounded-xl border border-border/60 bg-muted/20">
        <button
          type="button"
          onClick={() => setShowFacts((v) => !v)}
          className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          <ListOrdered className="h-3.5 w-3.5" />
          剧本事实依据（场次 / EV / DLG / LOCK · 系统提取）
          <span className="ml-auto text-2xs">{showFacts ? '收起' : '展开'}</span>
        </button>
        {(showFacts||interpretTab==='facts') && (
          <div className="border-t border-border/60 p-4 space-y-3">
            {/* 场次清单 */}
            <div>
              <div className="mb-1.5 text-2xs font-medium uppercase text-muted-foreground">场次清单（{scriptFacts.scenes.length} 场）</div>
              <div className="space-y-1">
                {scriptFacts.scenes.map((scene, i) => ({ id: scene.id, label: `场次 ${scene.id} · ${scene.location ?? scene.label}`, span: `${scene.lines.length} 行`, index: i })).map((s) => (
                  <div key={s.id} className="flex items-center gap-2 rounded bg-card px-2 py-1.5 text-2xs">
                    <span className="w-8 shrink-0 font-mono text-2xs text-muted-foreground">{s.label.split('·')[0]?.trim() || `${s.index + 1}`}</span>
                    <span className="min-w-0 flex-1 truncate">{s.label.split('·').slice(1).join('·').trim() || s.label}</span>
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground">{s.span}</span>
                  </div>
                ))}
              </div>
            </div>
            {/* EV / DLG / LOCK 三栏 */}
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              <div className="rounded bg-card p-2">
                <div className="mb-1 text-2xs font-medium text-blue-600">EV 事件</div>
                <div className="space-y-0.5">
                  {factSections.filter((f) => f.label === 'EV').map((f, i) => (
                    <p key={i} className="text-2xs leading-relaxed text-muted-foreground">{f.text}</p>
                  ))}
                  {!factSections.some((f) => f.label === 'EV') && <p className="text-2xs text-muted-foreground/40">无</p>}
                </div>
              </div>
              <div className="rounded bg-card p-2">
                <div className="mb-1 text-2xs font-medium text-emerald-600">DLG 对白</div>
                <div className="space-y-0.5">
                  {factSections.filter((f) => f.label === 'DLG').map((f, i) => (
                    <p key={i} className="text-2xs leading-relaxed text-muted-foreground">{f.text}</p>
                  ))}
                  {!factSections.some((f) => f.label === 'DLG') && <p className="text-2xs text-muted-foreground/40">无</p>}
                </div>
              </div>
              <div className="rounded bg-card p-2">
                <div className="mb-1 text-2xs font-medium text-amber-600">LOCK 连续性</div>
                <div className="space-y-0.5">
                  {factSections.filter((f) => f.label === 'LOCK').map((f, i) => (
                    <p key={i} className="text-2xs leading-relaxed text-muted-foreground">{f.text}</p>
                  ))}
                  {!factSections.some((f) => f.label === 'LOCK') && <p className="text-2xs text-muted-foreground/40">无</p>}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      </>}
      {/* 底部操作 */}
      {confirmationError && <p role="alert" className="text-xs text-destructive">确认未保存：{confirmationError}</p>}
      <div className="flex items-center gap-2 border-t border-border pt-4">
        <Button type="button" variant="outline" size="sm" disabled={generating} onClick={handleRetry}>
          <RefreshCw className="h-3.5 w-3.5" />
          重新解读
        </Button>
        {episode.interpretationConfirmed ? (
          <Link to={`/comic/projects/${projectId}/episodes/${episode.id}/assets`} className="ml-auto">
            <Button type="button" size="sm">
              准备资产基准
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        ) : (
          <>
            <span className="ml-auto text-2xs text-muted-foreground">确认创作决策后准备视觉基准</span>
            <Button type="button" size="sm" onClick={confirmInterpretation} disabled={confirming}>
              <Check className="h-3.5 w-3.5" />
              确认解读
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function InterpretCard({ icon, title, hasContent, children }: {
  icon: string;
  title: string;
  hasContent: boolean;
  children: ReactNode;
}) {
  // 空板块直接不渲染：短剧本本来就用不上全部板块，留一排「待生成」占位只会让解读看着更臃肿。
  if (!hasContent) return null;
  return (
    <div className="rounded-xl border border-border bg-card p-4 transition-colors">
      <div className="mb-3 flex items-center gap-2 text-xs font-medium">
        <span className="text-sm">{icon}</span>
        {title}
      </div>
      {children}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-2 text-2xs leading-relaxed">
      <span className="w-16 shrink-0 text-muted-foreground/70">{label}</span>
      <span className="min-w-0 flex-1 text-foreground/90">{value}</span>
    </div>
  );
}

function EmptyHint() {
  return <p className="text-2xs text-muted-foreground/40">后端结构化解读尚未输出，当前为占位状态</p>;
}
