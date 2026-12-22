// EXPORTS: default AssetStage, type AssetTab
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, ImageIcon, ArrowRight, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { ZoomImage } from '@/components/ui/image-lightbox';
import { useAssetStore } from '@/stores/useAssetStore';
import { useShallow } from 'zustand/react/shallow';
import { useFakeGeneration } from '@/hooks/useFakeGeneration';
import { useStageModel } from './useGatewayModels';
import CharacterStage from './CharacterStage';
import PropStage from './PropStage';
import SceneStage from './SceneStage';
import AssetPromptCard from './asset/AssetPromptCard';
import AssetVersionItem from './asset/AssetVersionItem';
import SceneLookPanel from './SceneLookPanel';
import { shotCardsOf } from './storyboard-assets';
import { assetUsedBy, shotAssetReadiness } from '@/lib/creation-workflow';
import { versionImage } from '@/lib/asset-readiness';
import type { Episode } from '@/types';
import { toast } from 'sonner';
import AssetBatchPanel from './AssetBatchPanel';
import ProjectLookDialog from './ProjectLookDialog';
import { useProjectStore } from '@/stores/useProjectStore';
import { assetGenerationPending, assetGenerationOf, assetPreparationNote, assetPreparationRole } from '@/lib/asset-generation';

export type AssetTab = 'all' | 'characters' | 'props' | 'scenes';
const TABS = [
  { key: 'all', label: '全部', kind: '' },
  { key: 'characters', label: '角色', kind: 'character' },
  { key: 'scenes', label: '场景', kind: 'scene' },
  { key: 'props', label: '道具', kind: 'prop' },
] as const;

export default function AssetStage({ episode, tab }: { episode: Episode; tab: AssetTab }) {
  const navigate = useNavigate(),
    [params] = useSearchParams();
  const assets = useAssetStore(useShallow((s) => s.assets.filter((a) => a.episodeId === episode.id)));
  const approve = useAssetStore((s) => s.approveAsset),
    reject = useAssetStore((s) => s.rejectAsset);
  const generation = useFakeGeneration();
  const { generate, getTaskByAsset } = generation;
  const project = useProjectStore(s => s.projects.find(p => p.id === episode.projectId));
  const [lookOpen, setLookOpen] = useState(params.get('look') === 'edit');
  const [batchSelection, setBatchSelection] = useState<string[]>([]);
  const [tool, setTool] = useState('');
  const [toolOpen, setToolOpen] = useState(false);
  const [relatedScene, setRelatedScene] = useState('');
  const [query, setQuery] = useState(''),
    [pending, setPending] = useState(false),
    [selected, setSelected] = useState<string>(),
    [manager, setManager] = useState(false),
    [confirmGenerate, setConfirmGenerate] = useState(false);
  const [saving, setSaving] = useState(false),
    [error, setError] = useState<string>();
  const cards = shotCardsOf(episode),
    card = cards.find((c) => c.id === params.get('shot')) ?? cards[0];
  const readiness = card ? shotAssetReadiness(card, assets, window.location.origin) : undefined;
  const activeKind = TABS.find((t) => t.key === tab)?.kind;
  const list = useMemo(
    () =>
      assets.filter(
        (a) =>
          (!activeKind || a.kind === activeKind) &&
          (!pending || a.status !== 'USER_APPROVED' || a.stale) &&
          `${a.name} ${a.description}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
      ),
    [assets, activeKind, pending, query],
  );
  const asset = assets.find((a) => a.id === selected),
    used = asset ? cards.filter((c) => assetUsedBy(c, asset)) : [];
  const { code: modelId, name: modelName } = useStageModel(
    asset?.kind === 'scene' ? 'scenes' : asset?.kind === 'prop' ? 'props' : 'characters',
    'image',
    episode.id,
  );
  const version = asset?.versions.find((v) => v.version === asset.currentVersion);
  const base = `/comic/projects/${episode.projectId}/episodes/${episode.id}`;
  const run = async (action: () => void | Promise<unknown>) => {
    if (saving) return;
    setSaving(true);
    setError(undefined);
    try {
      await action();
      if (asset) await useAssetStore.getState().saveAssetToServer(asset.id);
    } catch (cause) {
      if (asset) await useAssetStore.getState().loadAssetsFromServer(asset.projectId, asset.episodeId);
      setError(cause instanceof Error ? cause.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="creation-assets space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="creation-eyebrow">VISUAL FOUNDATION / 视觉基准</p>
          <h1 className="text-2xl font-semibold">资产准备</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            锁定人物身份、场景光色与道具外形，逐镜准备可靠的视觉参照。
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setManager(true)}>
            <Settings2 className="size-4" />
            资产管理
          </Button>
          <Button asChild>
            <Link to={`${base}/directing`}>
              分镜预演
              <ArrowRight className="size-4" />
            </Link>
          </Button>
        </div>
      </header>
      <section className="creation-panel flex min-w-0 flex-wrap items-center justify-between gap-4" aria-label="项目画风基准">
        <div className="min-w-0"><p className="creation-eyebrow">PROJECT LOOK / 项目画风</p><h2 className="mt-2 text-base font-semibold">{project?.projectLook?.name ?? project?.styleId ?? '尚未选择'} · {project?.projectLook ? `v${project.projectLook.revision}` : project?.styleVersion}</h2><p className="mt-2 text-xs text-muted-foreground">{project?.projectLook?.requirements || '全项目共用画风；角色身份、场景空间与单镜动作分别设置。'}</p></div>
        <Button variant="outline" onClick={() => setLookOpen(true)}>设置项目画风</Button>
      </section>
      {lookOpen && <ProjectLookDialog projectId={episode.projectId} open={lookOpen} onOpenChange={setLookOpen} />}
      <AssetBatchPanel episode={episode} assets={assets} selected={batchSelection} onSelect={setBatchSelection} generation={generation} />
      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <section className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1" aria-label="资产分类">
              {TABS.map((t) => (
                <Button
                  key={t.key}
                  size="sm"
                  variant={t.key === tab ? 'outline' : 'ghost'}
                  aria-pressed={t.key === tab}
                  onClick={() => navigate(`${base}/assets?tab=${t.key}`)}
                >
                  {t.label}
                  <span className="text-xs text-muted-foreground">
                    {assets.filter((a) => !t.kind || a.kind === t.kind).length}
                  </span>
                </Button>
              ))}
            </div>
            <div className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-card px-3">
              <Search className="size-4 text-muted-foreground" />
              <Input
                className="border-0 shadow-none"
                aria-label="搜索资产"
                placeholder="搜索名称或描述"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
            <label className="flex items-center gap-2">
              <Checkbox checked={pending} onCheckedChange={(v) => setPending(v === true)} />
              只看待准备
            </label>
            <span>
              {assets.filter((a) => a.status === 'USER_APPROVED' && !a.stale).length} / {assets.length} 已采纳基准
            </span>
          </div>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2 2xl:grid-cols-3">
            {list.map((a) => (
              <div key={a.id} className="relative min-w-0 rounded-2xl border border-border bg-card">
                <div className="absolute left-3 top-3 z-10 rounded bg-background p-1"><Checkbox aria-label={`选择资产 ${a.name}`} checked={batchSelection.includes(a.id)} onCheckedChange={v => setBatchSelection(ids => v === true ? [...new Set([...ids, a.id])] : ids.filter(id => id !== a.id))} /></div>
              <button
                className="w-full min-w-0 overflow-hidden rounded-2xl text-left transition-shadow hover:shadow-md"
                onClick={() => {
                  setSelected(a.id);
                  setError(undefined);
                }}
              >
                <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-muted">
                  {versionImage(a) ? (
                    <img src={versionImage(a)} alt={a.name} loading="lazy" className="size-full object-contain" />
                  ) : (
                    <div className="flex flex-col items-center gap-3 px-4 text-center">
                      <ImageIcon className="size-10 text-muted-foreground/40" />
                      <p className="text-xs text-muted-foreground">{assetPreparationNote(a, episode)}</p>
                    </div>
                  )}
                  <Badge
                    className="absolute right-3 top-3"
                    variant={a.stale ? 'warning' : a.status === 'USER_APPROVED' ? 'success' : 'muted'}
                  >
                    {a.stale
                      ? '需复核'
                      : a.status === 'USER_APPROVED'
                        ? '已选基准'
                        : (getTaskByAsset(a.id) || assetGenerationPending(a))
                          ? (assetGenerationOf(a)?.status === 'unknown' ? '提交未知' : '生成中')
                          : versionImage(a)
                            ? '待采纳'
                            : assetPreparationRole(a, episode) === 'scene' ? '归入场景'
                              : assetPreparationRole(a, episode) === 'wardrobe' ? '归入人物'
                                : '未出图'}
                  </Badge>
                </div>
                <div className="space-y-2 p-4">
                  <h2 className="truncate text-sm font-semibold">{a.name}</h2>
                  <p className="line-clamp-2 min-h-10 text-xs leading-5 text-muted-foreground">
                    {a.description || '补充身份、材质和外形后制作基准'}
                  </p>
                  <div className="flex justify-between text-2xs text-muted-foreground">
                    <span>
                      v{a.currentVersion} ·{' '}
                      {a.kind === 'scene' ? '空间与光色' : a.kind === 'prop' ? '外形与尺寸' : '身份基准'}
                    </span>
                    <span>关联 {cards.filter((c) => assetUsedBy(c, a)).length} 镜 ↗</span>
                  </div>
                </div>
              </button>
              </div>
            ))}
          </div>
          {!list.length && (
            <div className="rounded-2xl border border-dashed border-border p-8 text-center">
              <ImageIcon className="mx-auto mb-4 size-8 text-muted-foreground" />
              <h2 className="text-base">{assets.length ? '没有匹配的资产' : '还没有资产需求'}</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {assets.length ? '调整搜索或筛选条件。' : '先在导演解读建立镜头草案，系统会补齐角色、场景和道具需求。'}
              </p>
              <Button
                className="mt-4"
                variant="outline"
                onClick={() => {
                  setQuery('');
                  setPending(false);
                  if (assets.length) navigate(`${base}/assets?tab=all`);
                  else navigate(`${base}/analyze`);
                }}
              >
                {assets.length ? '清除筛选' : '前往导演解读'}
              </Button>
            </div>
          )}
        </section>
        <aside className="min-w-0 space-y-5">
          <section className="creation-panel space-y-4">
            <h2 className="text-base font-semibold">本镜可用性</h2>
            {card ? (
              <>
                <p className="text-sm">
                  S{String(card.index).padStart(2, '0')} · {card.base.location}
                </p>
                <div className="flex flex-wrap gap-2">
                  {assets
                    .filter((a) => assetUsedBy(card, a))
                    .map((a) => (
                      <Button key={a.id} size="sm" variant="secondary" onClick={() => setSelected(a.id)}>
                        {a.name} · v{a.currentVersion}
                      </Button>
                    ))}
                </div>
                <p className="rounded-xl bg-muted p-4 text-xs leading-6 text-muted-foreground">
                  {readiness?.error ||
                    (readiness?.missingReferences.length
                      ? `还缺：${readiness.missingReferences.join('、')}。只补齐本镜所需基准即可继续，不必等待整集资产。`
                      : '本镜参考已齐，可进入正式分镜生成与核对。')}
                </p>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">镜头草案建立后可查看所需参考。</p>
            )}
          </section>
          <section className="creation-panel space-y-3">
            <h2 className="text-base font-semibold">外形固定，状态逐镜变化</h2>
            <p className="text-xs leading-6 text-muted-foreground">
              角色身份与服装、场景布局和光色、道具外形与尺寸保存在资产基准中。持有者、人物朝向、开关灯和物体位置由镜头记录。
            </p>
            <Button
              className="w-full"
              variant="outline"
              onClick={() => {
                navigate(`${base}/assets?tab=scenes`);
                setManager(true);
              }}
            >
              场景空间与光色
            </Button>
          </section>
        </aside>
      </div>
      <Sheet
        open={!!asset}
        onOpenChange={(open) => {
          if (!open) setSelected(undefined);
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{asset?.name}</SheetTitle>
            <SheetDescription>外形基准、引用镜头和版本记录；换版保留旧图，不自动重生成下游。</SheetDescription>
          </SheetHeader>
          {asset && (
            <div className="space-y-5 p-4">
              <div className="flex aspect-video items-center justify-center rounded-xl bg-muted">
                {versionImage(asset) ? (
                  <ZoomImage src={versionImage(asset)} alt={asset.name} className="size-full object-contain" />
                ) : (
                    <p className="px-4 text-center text-sm text-muted-foreground">{assetPreparationNote(asset, episode)}</p>
                )}
              </div>
              <Badge variant="outline">当前 v{asset.currentVersion}</Badge>
              <section className="space-y-3">
                <h3 className="text-sm font-semibold">引用与换版影响 · {used.length} 镜</h3>
                <div className="flex flex-wrap gap-2">
                  {used.map((c) => (
                    <Button asChild variant="outline" size="sm" key={c.id}>
                      <Link to={`${base}/directing?shot=${encodeURIComponent(c.id)}`}>
                        S{String(c.index).padStart(2, '0')}
                      </Link>
                    </Button>
                  ))}
                </div>
                <p className="text-xs leading-6 text-muted-foreground">
                  新版本会使以上镜头的旧引用需要复核；已审画面、生产帧和旧Take保留，不能沿用旧审批冒充新版本。
                </p>
              </section>
              <div className="flex flex-wrap gap-2">
                <Button disabled={saving || (!!getTaskByAsset(asset.id) || assetGenerationPending(asset))} onClick={() => setConfirmGenerate(true)}>
                  {' '}
                  {versionImage(asset) ? '制作新基准' : '生成基准图'}
                </Button>
                {versionImage(asset) && asset.status !== 'USER_APPROVED' && (
                  <Button
                    disabled={saving}
                    onClick={() => void run(() => approve(asset.id, '核对身份/外形/光色后采纳'))}
                  >
                    采纳这一版
                  </Button>
                )}
                {versionImage(asset) && (
                  <Button
                    variant="outline"
                    disabled={saving}
                    onClick={() => void run(() => reject(asset.id, '用户退回，需调整基准'))}
                  >
                    退回
                  </Button>
                )}
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {versionImage(asset) && <section className="space-y-3"><h3 className="text-sm font-semibold">针对性调整</h3><div className="flex flex-wrap gap-2">{(asset.kind === 'character' ? ['换角度 / 三视图', '调整打光', '局部修改'] : ['调整打光', '局部修改']).map(label => <Button key={label} size="sm" variant="outline" disabled={saving || assetGenerationPending(asset)} onClick={() => { setTool(label === '换角度 / 三视图' ? '制作此角色正面、侧面、背面三视图；保持同一身份、服装和身体比例。' : label === '调整打光' ? '只调整光线：' : '只修改以下细节：'); setRelatedScene(''); setToolOpen(true); }}>{label}</Button>)}</div><p className="text-xs text-muted-foreground">以当前图片为参考，生成新候选；模型未提供蒙版编辑，细节仍需审核。</p></section>}
              <details>
                <summary className="cursor-pointer text-sm">编辑描述与提示词（保存新版本）</summary>
                <div className="mt-4">
                  <AssetPromptCard key={`${asset.id}-${asset.currentVersion}`} asset={asset} episode={episode} />
                </div>
              </details>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">版本历史</h3>
                {asset.versions.map((v) => (
                  <AssetVersionItem
                    key={v.version}
                    version={v.version}
                    hash={v.sha256}
                    status={v.status}
                    current={v.version === asset.currentVersion}
                    thumbUrl={v.imageUrl}
                  />
                ))}
              </section>
              {version && (
                <p className="break-all text-2xs text-muted-foreground">本版摘要：{version.sha256 || '尚未绑定'}</p>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
      <Dialog open={toolOpen} onOpenChange={setToolOpen}><DialogContent><DialogHeader><DialogTitle>调整{asset?.name} · 新候选</DialogTitle><DialogDescription>当前图片作为外形参考，使用 {modelName || '当前图片模型'} 生成1张，不自动替换已审基准。</DialogDescription></DialogHeader>{asset?.kind === 'scene' && <label className="block space-y-2 text-xs">关联场景参考（可选）<NativeSelect aria-label="关联场景参考" value={relatedScene} disabled={saving} onChange={e => setRelatedScene(e.target.value)}><NativeSelectOption value="">不使用关联场景</NativeSelectOption>{assets.filter(a => a.kind === 'scene' && a.id !== asset.id && !a.stale && !assetGenerationPending(a) && versionImage(a)).map(a => <NativeSelectOption key={a.id} value={a.id}>{a.name} · v{a.currentVersion} · {a.status === 'USER_APPROVED' ? '已审基准' : '待审候选'}</NativeSelectOption>)}</NativeSelect><span className="block text-muted-foreground">关联图仅用于核对门窗、布帘和通道结构；本场光色仍以当前场景为准，候选参考不会自动采纳。</span></label>}<Textarea aria-label="资产调整要求" value={tool} onChange={e => setTool(e.target.value)} /><Button disabled={saving || !modelId || !asset || !tool.trim()} onClick={() => void run(async () => { if (asset) { const ok = await generate(asset.id, { modelId, modelName, prompt: `${asset.prompt}\n【本次修改】${tool}`, referenceImageUrl: versionImage(asset), relatedSceneAssetId: asset.kind === 'scene' ? relatedScene || undefined : undefined }); if (!ok) throw new Error('本次调整未确认受理，请查询队列'); setToolOpen(false); } })}>确认生成1张调整候选</Button></DialogContent></Dialog>
      <Dialog open={confirmGenerate} onOpenChange={setConfirmGenerate}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认制作{asset?.name}的新基准</DialogTitle>
            <DialogDescription>
              使用 {modelName || '当前图片模型'} 提交1次图片任务，可能产生费用。旧图和版本保留；相关 {used.length}{' '}
              镜需要复核。
            </DialogDescription>
          </DialogHeader>
          <Button
            disabled={!modelId || saving}
            onClick={() => {
              setConfirmGenerate(false);
              void run(async () => {
                if (asset) {
                  const ok = await generate(asset.id, { modelId, modelName });
                  if (!ok) throw new Error('生成未受理，请查看任务或错误提示');
                  toast.info('任务已提交，可在资产管理查看进度');
                }
              });
            }}
          >
            确认生成1张
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={manager} onOpenChange={setManager}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle>资产管理 · 图库引用与详细制作</DialogTitle>
            <DialogDescription>保留原有项目库引用、批量制作和场景细节能力。</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2">
            {TABS.filter((t) => t.key !== 'all').map((t) => (
              <Button
                key={t.key}
                variant={tab === t.key ? 'secondary' : 'ghost'}
                onClick={() => navigate(`${base}/assets?tab=${t.key}`)}
              >
                {t.label}
              </Button>
            ))}
          </div>
          {tab === 'scenes' ? (
            <>
              <SceneLookPanel episode={episode} assets={assets} onPendingChange={setSaving} />
              <SceneStage episode={episode} />
            </>
          ) : tab === 'props' ? (
            <PropStage episode={episode} />
          ) : (
            <CharacterStage episode={episode} embedded />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
