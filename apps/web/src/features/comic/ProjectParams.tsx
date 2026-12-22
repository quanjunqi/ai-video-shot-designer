// EXPORTS: default ProjectParams
// 项目设置面板（默认收起，不占据功能页首要空间）：
//   核心参数（5 项）：视觉风格 / 画面比例 / 默认文本模型 / 默认图片模型 / 默认视频模型
//   拆集规则已移出至 SplitRulePicker（置于分集候选核对区，功能上下文）
//   视频衔接 / 环节提示词规则等高级设置按用户要求移除，后续阶段需要时在对应阶段添加
// 风格切换逻辑在 StylePickerDialog：记录新版本 + 旧风格资产 markStale（待复核/重新生成）
import { useState, useMemo } from 'react';
import { ChevronDown, Settings2 } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useStyleStore } from '@/stores/useStyleStore';
import { filterByKind, useGatewayModels } from '@/features/comic/useGatewayModels';
import { useProjectStore } from '@/stores/useProjectStore';
import StylePickerDialog from '@/features/comic/StylePickerDialog';
import type { AspectRatio } from '@/types';
import { cn } from '@/lib/utils';

export default function ProjectParams({ projectId }: { projectId: string }) {
  const project = useProjectStore((s) => s.projects.find((p) => p.id === projectId));
  const updateProject = useProjectStore((s) => s.updateProject);
  const [styleOpen, setStyleOpen] = useState(false);
  const [open, setOpen] = useState(true);
  const allStyles = useStyleStore((s) => s.styles);
  // 默认模型选项：只来自网关模型清单（A：Owner 2026-11-24 拍板），存的是 model_code
  const gateway = useGatewayModels();
  const textModelOptions = useMemo(() => filterByKind(gateway.models, 'text'), [gateway.models]);
  const imageModelOptions = useMemo(() => filterByKind(gateway.models, 'image'), [gateway.models]);
  const videoModelOptions = useMemo(() => filterByKind(gateway.models, 'video'), [gateway.models]);
  const gatewayNotice =
    gateway.status === 'ready'
      ? null
      : gateway.status === 'loading'
        ? '正在读取网关模型清单…'
        : gateway.message ?? '网关模型不可用';
  if (!project) return null;

  const currentStyle = allStyles.find((s) => s.id === project.styleId);
  // 下拉是单行省略（宽度有限），悬浮用 title 给全文，避免长显示名看不全
  const titleOf = (code: string | undefined, opts: { model_code: string; display_name: string }[]) =>
    opts.find((m) => m.model_code === code)?.display_name ?? (code ? `（旧值）${code}` : '');

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      {/* 折叠头 */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-muted/50"
      >
        <Settings2 className="h-4 w-4 shrink-0 text-primary" />
        <span className="whitespace-nowrap text-sm font-semibold">项目设置</span>
        <span className="ml-auto hidden truncate text-2xs text-muted-foreground xl:inline">
          {project.projectLook?.name ?? currentStyle?.name ?? '未选风格'} · {project.aspectRatio}
        </span>
        <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} />
      </button>

      {/* 展开内容：grid 过渡 */}
      <div
        className={cn(
          'grid transition-all duration-200 ease-in-out',
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
        )}
      >
        <div className="overflow-hidden">
          <div className="space-y-3 border-t border-border p-4">
            {/* 视觉风格：全宽突出卡片 */}
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
              <Label className="text-2xs font-medium uppercase tracking-wider text-primary">项目画风 · 项目独立方案</Label>
              <Button
                type="button"
                variant="outline"
                className="mt-2 h-10 w-full justify-start gap-3 border-border bg-background px-3"
                onClick={() => setStyleOpen(true)}
                title="打开风格库选择（可搜索）"
              >
                {currentStyle && (
                  <img src={currentStyle.cover} alt="" className="h-7 w-10 shrink-0 rounded object-cover" />
                )}
                <span className="truncate text-sm font-medium">{currentStyle?.name ?? '未选择风格'}</span>
                <span className="ml-auto shrink-0 font-mono text-2xs text-muted-foreground">{currentStyle?.version}</span>
              </Button>
            </div>

            {/* 画面比例 + 默认文本模型 */}
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">画面比例</Label>
                <Select value={project.aspectRatio} onValueChange={(v) => updateProject(projectId, { aspectRatio: v as AspectRatio })}>
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="16:9">16:9 横屏</SelectItem>
                    <SelectItem value="9:16">9:16 竖屏</SelectItem>
                    <SelectItem value="1:1">1:1 方屏</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">默认文本模型</Label>
                <Select value={project.defaultTextModel || textModelOptions[0]?.model_code || ''} onValueChange={(v) => updateProject(projectId, { defaultTextModel: v })} disabled={textModelOptions.length === 0}>
                  <SelectTrigger className="h-9" title={titleOf(project.defaultTextModel, textModelOptions)}>
                    <SelectValue placeholder={gateway.status === 'ready' ? '未配置' : '网关不可用'} />
                  </SelectTrigger>
                  <SelectContent>
                    {textModelOptions.map((m) => (
                      <SelectItem key={m.model_code} value={m.model_code}>{m.display_name}</SelectItem>
                    ))}
                    {/* 历史项目存的是旧目录名：如实保留为「旧值」，不让下拉看起来像「没配置」 */}
                    {project.defaultTextModel && !textModelOptions.some((m) => m.model_code === project.defaultTextModel) && (
                      <SelectItem value={project.defaultTextModel}>{project.defaultTextModel}（旧值）</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* 图片模型 + 视频模型 */}
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">默认图片模型</Label>
                <Select value={project.defaultImageModel ?? ''} onValueChange={(v) => updateProject(projectId, { defaultImageModel: v })} disabled={imageModelOptions.length === 0}>
                  <SelectTrigger className="h-9" title={titleOf(project.defaultImageModel, imageModelOptions)}>
                    <SelectValue placeholder={gateway.status === 'ready' ? '未配置' : '网关不可用'} />
                  </SelectTrigger>
                  <SelectContent>
                    {imageModelOptions.map((m) => (
                      <SelectItem key={m.model_code} value={m.model_code}>{m.display_name}</SelectItem>
                    ))}
                    {project.defaultImageModel && !imageModelOptions.some((m) => m.model_code === project.defaultImageModel) && (
                      <SelectItem value={project.defaultImageModel}>{project.defaultImageModel}（旧值）</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">默认视频模型</Label>
                <Select value={project.defaultVideoModel ?? ''} onValueChange={(v) => updateProject(projectId, { defaultVideoModel: v })} disabled={videoModelOptions.length === 0}>
                  <SelectTrigger className="h-9" title={titleOf(project.defaultVideoModel, videoModelOptions)}>
                    <SelectValue placeholder={gateway.status === 'ready' ? '未配置' : '网关不可用'} />
                  </SelectTrigger>
                  <SelectContent>
                    {videoModelOptions.map((m) => (
                      <SelectItem key={m.model_code} value={m.model_code}>{m.display_name}</SelectItem>
                    ))}
                    {project.defaultVideoModel && !videoModelOptions.some((m) => m.model_code === project.defaultVideoModel) && (
                      <SelectItem value={project.defaultVideoModel}>{project.defaultVideoModel}（旧值）</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {gatewayNotice && (
              <p className="text-2xs text-muted-foreground">模型下拉来自网关：{gatewayNotice}</p>
            )}
          </div>
        </div>
      </div>

      <StylePickerDialog key={String(styleOpen)} projectId={projectId} open={styleOpen} onOpenChange={setStyleOpen} />
    </div>
  );
}
