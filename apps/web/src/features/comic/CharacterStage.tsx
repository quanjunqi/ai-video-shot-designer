// EXPORTS: default CharacterStage
// 角色资产（网格+抽屉布局）：角色资产网格为主，点击卡片滑出详情抽屉
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users, Loader2, Check, X, Globe, Sparkles, CheckCircle2, ChevronRight,
  Film, Search, User,
  Download, Trash2, Plus, RefreshCw, BookOpen, Link2, ExternalLink, Zap, RotateCcw,
  Pencil, ChevronDown, Save,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { useAssetStore } from '@/stores/useAssetStore';
import { collectActorNames } from './actor-names';
import { buildCharacterPrompt, buildProfileSnapshot, missingKeyFields, missingSuggestedFields, promptHasProfile, snapshotSummary } from './character-prompt';
import { useCharacterExtractionRuleStore } from '@/stores/useCharacterExtractionRuleStore';
import { useProjectCharacterStore } from '@/stores/useProjectCharacterStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useStyleStore } from '@/stores/useStyleStore';
import { DEFAULT_STYLE_OPTIONS } from '@/mocks/styles';
import { useShallow } from 'zustand/react/shallow';
import { useFakeGeneration } from '@/hooks/useFakeGeneration';
import StageModelPicker from '@/features/comic/StageModelPicker';
import { useStageModel } from '@/features/comic/useGatewayModels';
import { getEpisodeScriptText } from '@/config/script/script-parser';
import { designProfilesFromScript, extractProfilesFromScript, hasUsableProfile } from '@/lib/character-profile-extract';
import VersionCompareButton from '@/features/comic/asset/VersionCompareButton';
import type { ArtifactStatus, Asset, AssetVersion, Episode, Project, ProjectCharacter, ShotCard, StyleEntry } from '@/types';
import { cn } from '@/lib/utils';
import { api, type ServerTask } from '@/lib/api/client';
import { resolveTaskResult } from '@/features/genworkbench/result-utils';

const STATUS_META: Record<ArtifactStatus, { label: string; className: string; dot: string }> = {
  DRAFT: { label: '草稿', className: 'bg-muted text-muted-foreground', dot: 'bg-muted-foreground' },
  AWAITING_USER: { label: '待审核', className: 'bg-amber-500/15 text-amber-700 dark:text-amber-400', dot: 'bg-amber-500' },
  USER_APPROVED: { label: '已批准', className: 'bg-success/15 text-success', dot: 'bg-success' },
  USER_REJECTED: { label: '已拒绝', className: 'bg-destructive/10 text-destructive', dot: 'bg-destructive' },
  STALE: { label: '失效', className: 'bg-destructive/10 text-destructive', dot: 'bg-destructive' },
  SUPERSEDED: { label: '已取代', className: 'bg-muted text-muted-foreground', dot: 'bg-muted-foreground' },
};

type FilterType = 'all' | 'draft' | 'pending' | 'approved';

// 角色档案结构
interface CharacterProfile {
  // 基本信息
  name: string;
  gender: string;
  age: string;
  identity: string;
  // 外貌特征
  hairstyle: string;
  hairColor: string;
  eyeColor: string;
  facialFeatures: string;
  bodyType: string;
  height: string;
  // 服装描述
  top: string;
  bottom: string;
  shoes: string;
  accessories: string;
  clothingStyle: string;
  // 性格特征
  personality: string;
  typicalExpression: string;
  behavior: string;
  // 其他
  specialMarks: string;
  background: string;
}

// 空角色档案模板
const EMPTY_PROFILE: CharacterProfile = {
  name: '', gender: '', age: '', identity: '',
  hairstyle: '', hairColor: '', eyeColor: '', facialFeatures: '', bodyType: '', height: '',
  top: '', bottom: '', shoes: '', accessories: '', clothingStyle: '',
  personality: '', typicalExpression: '', behavior: '',
  specialMarks: '', background: '',
};

/**
 * 抽屉里可编辑的项目级设定字段。
 * 顺序按「先定人、后定衣」排：性别/年龄/身份/体型/发型决定这是谁，
 * 服装决定观众第一眼认不认得出。关键字段与 character-prompt 的 KEY_PROFILE_FIELDS 对齐。
 */
const PROFILE_FIELD_GROUPS: Array<{
  title: string;
  fields: Array<{ key: string; label: string; wide?: boolean; placeholder?: string }>;
}> = [
  {
    title: '基本信息',
    fields: [
      { key: 'gender', label: '性别', placeholder: '男 / 女' },
      { key: 'age', label: '年龄', placeholder: '28岁' },
      { key: 'identity', label: '身份', placeholder: '夜班护士' },
      { key: 'height', label: '身高', placeholder: '170cm' },
    ],
  },
  {
    title: '外貌特征',
    fields: [
      { key: 'hairstyle', label: '发型', placeholder: '长直发过肩' },
      { key: 'hairColor', label: '发色', placeholder: '黑色' },
      { key: 'eyeColor', label: '瞳色', placeholder: '深棕' },
      { key: 'bodyType', label: '体型', placeholder: '纤瘦高挑' },
      { key: 'skinTexture', label: '肤质', placeholder: '冷白皮' },
      { key: 'facialFeatures', label: '面部特征', wide: true, placeholder: '丹凤眼、薄唇、眉骨明显' },
      { key: 'specialMarks', label: '特殊标记', wide: true, placeholder: '左颈有旧疤' },
    ],
  },
  {
    title: '服装造型',
    fields: [
      { key: 'top', label: '上装', placeholder: '红色长风衣' },
      { key: 'bottom', label: '下装', placeholder: '黑色西裤' },
      { key: 'shoes', label: '鞋子', placeholder: '红色高跟鞋' },
      { key: 'clothingStyle', label: '风格', placeholder: '成熟艳丽都市风' },
      { key: 'accessories', label: '配饰', wide: true, placeholder: '金属耳饰、黑色手包' },
    ],
  },
  {
    title: '性格与表演',
    fields: [
      { key: 'personality', label: '性格', placeholder: '冷静、狠利' },
      { key: 'performance', label: '典型表情/习惯', wide: true, placeholder: '习惯性挑眉，语速慢' },
    ],
  },
];

/** 读取模式下按组展示（与编辑表单一套字段，避免两处口径漂移）。 */
const PROFILE_DISPLAY_GROUPS = PROFILE_FIELD_GROUPS.map((group) => ({
  title: group.title,
  fields: group.fields.map((f) => ({ key: f.key, label: f.label, wide: f.wide })),
}));

// 分镜统计（与 buildShotStats 产物结构一致）
interface ShotStat {
  name: string;
  shotCount: number;
  sceneCount: number;
  emotions: string[];
  shotIds: string[];
  bodyStates: string[];
  costumeStates: string[];
}

// 从角色描述字符串解析档案
function parseProfileFromDescription(description: string): CharacterProfile {
  const profile = { ...EMPTY_PROFILE };
  if (!description) return profile;
  
  // 简单的关键词匹配解析
  const patterns: [keyof CharacterProfile, RegExp][] = [
    ['gender', /(男|女|男性|女性|男孩|女孩|少年|少女)/],
    ['age', /(\d+)\s*岁/],
    ['hairstyle', /(长发|短发|卷发|直发|马尾|辫子|光头|齐刘海)/],
    ['hairColor', /(黑色|棕色|金色|银色|白色|红色|蓝色|粉色)头发/],
    ['eyeColor', /(黑色|棕色|蓝色|绿色|金色|红色)眼睛/],
    ['bodyType', /(瘦弱|健壮|苗条|丰满|高大|矮小|匀称)/],
    ['clothingStyle', /(古装|现代|军装|西装|休闲|运动|礼服|校服)/],
  ];
  
  patterns.forEach(([key, regex]) => {
    const match = description.match(regex);
    if (match) {
      profile[key] = match[0];
    }
  });
  
  return profile;
}

// 项目级角色设定的展示视图：允许读取合并描述（performance）之外的细分展示字段
interface ProjectCharacterView extends ProjectCharacter {
  typicalExpression?: string;
  behavior?: string;
  background?: string;
}

function ProgressRing({ progress, size = 80 }: { progress: number; size?: number }) {
  const r = (size - 12) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - progress / 100);
  return (
    <div className="relative text-primary" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth="6" className="stroke-muted" />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={c}
          initial={false}
          animate={{ strokeDashoffset: offset }}
          transition={{ ease: 'easeOut', duration: 0.25 }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center font-mono text-sm font-semibold">{progress}%</div>
    </div>
  );
}

// 角色资产网格卡片
function CharacterGridCard({
  char,
  projectCharacter,
  shotCount,
  selected,
  generatingTask,
  onSelect,
  onToggleCheck,
  onDelete,
}: {
  char: Asset;
  projectCharacter?: ProjectCharacterView;
  shotCount?: number;
  selected: boolean;
  generatingTask?: { progress: number };
  onSelect: () => void;
  onToggleCheck: (checked: boolean) => void;
  onDelete?: () => void;
}) {
  const meta = STATUS_META[char.status];
  // 封面显示「这张卡当前那一版候选」优先，而不是角色库那张基准图：
  // 以前这里是 projectCharacter.imageUrl 优先，重出之后卡片还是旧图，
  // 用户看到的就是「我明明重新生成了，封面却没变」。
  // 只有在角色库里单独重画过（时间更新）时才让库图盖过候选。
  const assetImageAt = char.versions.find((v) => v.imageUrl && v.imageUrl === char.imageUrl)?.createdAt ?? 0;
  const libraryImageAt = projectCharacter?.imageGeneratedAt ?? 0;
  const libraryIsNewer = Boolean(projectCharacter?.imageUrl) && libraryImageAt > assetImageAt;
  const displayImage = char.variantImageUrl
    || (libraryIsNewer ? projectCharacter?.imageUrl : char.imageUrl)
    || char.imageUrl
    || projectCharacter?.imageUrl;
  // 这一版是不是"空档案时代"画的：提示词里没有外貌设定，脸是模型自己编的。
  // 不标出来，用户会以为"设定改了链路没生效"，实际只是这一版早于档案。
  const drawnWithoutProfile =
    Boolean(char.imageUrl) &&
    !promptHasProfile((char.versions ?? []).find((v) => v.version === char.currentVersion)?.prompt);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95 }}
      whileHover={{ y: -4 }}
      className="group relative cursor-pointer overflow-hidden rounded-2xl border border-border/60 bg-card/80 shadow-sm backdrop-blur-sm transition-all hover:border-primary/30 hover:shadow-xl hover:shadow-primary/5"
      onClick={onSelect}
    >
      {/* 多选框 */}
      <div
        className="absolute left-3 top-3 z-10"
        onClick={(e) => e.stopPropagation()}
      >
        <Checkbox
          checked={selected}
          onCheckedChange={(v) => onToggleCheck(Boolean(v))}
          className="h-5 w-5 rounded-md border-2 border-white/30 bg-black/30 backdrop-blur-sm data-[state=checked]:border-primary data-[state=checked]:bg-primary"
        />
      </div>

      {/* 状态标签 */}
      <div className="absolute right-3 top-3 z-10">
        <Badge className={cn('rounded-full px-2.5 py-1 text-2xs font-semibold shadow-lg backdrop-blur-sm', meta?.className)}>
          {meta?.label ?? char.status ?? '未知'}
        </Badge>
      </div>

      {/* 预览图区域 */}
      <div className="relative aspect-square overflow-hidden bg-gradient-to-br from-muted/50 to-muted/20">
        {generatingTask ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            {/* 网关任务排队阶段没有百分比，只有 0 → 100；这时显示 0% 看着像卡死 */}
            {generatingTask.progress > 0 ? (
              <ProgressRing progress={generatingTask.progress} size={64} />
            ) : (
              <Loader2 className="h-8 w-8 animate-spin text-primary/70" />
            )}
            <div className="text-center">
              <p className="text-xs font-medium text-foreground">生成中...</p>
              <p className="mt-0.5 text-2xs text-muted-foreground">
                {generatingTask.progress > 0 ? '正在绘制角色立绘' : '已提交，等待模型回图'}
              </p>
            </div>
          </div>
        ) : displayImage ? (
          <img
            src={displayImage}
            alt={char.name}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-muted/50">
              <User className="h-8 w-8 text-muted-foreground/40" />
            </div>
            <p className="text-2xs text-muted-foreground">点开卡片补设定后即可出图</p>
          </div>
        )}

        {/* hover 遮罩 */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />

        {/* hover 操作按钮 */}
        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between opacity-0 transition-opacity duration-300 group-hover:opacity-100">
          <span className="rounded-full bg-black/50 px-2.5 py-1 text-2xs text-white backdrop-blur-sm">
            v{char.currentVersion}
          </span>
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8 rounded-full bg-white/10 text-white backdrop-blur-sm hover:bg-white/20"
              onClick={(e) => { e.stopPropagation(); onDelete?.(); }}
              title="删除角色"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* 卡片底部信息 */}
      <div className="p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground truncate">{char.name}</h3>
          {char.scope === 'global' && (
            <Globe className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="全局资产" />
          )}
        </div>
        <div className="mt-1.5 flex items-center gap-2 text-2xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Film className="h-3 w-3" />
            {shotCount || 0} 镜
          </span>
          <span className="text-border">·</span>
          <span>v{char.currentVersion}</span>
          {drawnWithoutProfile && (
            <>
              <span className="text-border">·</span>
              <span
                className="font-medium text-amber-600 dark:text-amber-400"
                title="这一版生成时角色档案是空的，提示词里没有外形设定；按现在的设定重出才会换脸"
              >
                旧档案
              </span>
            </>
          )}
          {/* 有上一版才出现；点它不触发卡片选中 */}
          <span className="ml-auto" onClick={(e) => e.stopPropagation()}>
            <VersionCompareButton versions={char.versions} currentVersion={char.currentVersion} ratio="1:1" title={char.name} />
          </span>
        </div>
      </div>
    </motion.div>
  );
}

// 分镜需求统计（纯函数：按生效规则过滤群体角色）
function buildShotStats(directing: unknown, isGroupCharacter: (name: string) => boolean, isPropName: (name: string) => boolean = () => false): Array<{
  name: string;
  shotCount: number;
  sceneCount: number;
  emotions: string[];
  shotIds: string[];
  bodyStates: string[];
  costumeStates: string[];
}> {
  const shots = (directing ?? []) as ShotCard[];
  const charMap = new Map<string, { count: number; scenes: Set<string>; emotions: Set<string>; shotIds: string[]; bodyStates: Set<string>; costumeStates: Set<string> }>();
  shots.forEach((shot) => {
    // 与分镜派生出场统计同口径：在场者 ∪ 有台词的人（去掉「（叹气）」这类语气标注）。
    collectActorNames(shot, isGroupCharacter, isPropName).forEach((name) => {
      if (!charMap.has(name)) charMap.set(name, { count: 0, scenes: new Set(), emotions: new Set(), shotIds: [], bodyStates: new Set(), costumeStates: new Set() });
      const entry = charMap.get(name)!;
      entry.count += 1;
      entry.scenes.add(shot.sceneLabel);
      entry.shotIds.push(shot.id);
      const ch = shot.world.characters.find((c) => c.name === name);
      if (!ch) return;
      if (ch.emotion && ch.emotion !== '正常') entry.emotions.add(ch.emotion);
      if (ch.bodyState && ch.bodyState !== '正常') entry.bodyStates.add(ch.bodyState);
      if (ch.costumeState && ch.costumeState !== '正常') entry.costumeStates.add(ch.costumeState);
    });
  });
  return Array.from(charMap.entries()).map(([name, data]) => ({
    name,
    shotCount: data.count,
    sceneCount: data.scenes.size,
    emotions: Array.from(data.emotions),
    shotIds: data.shotIds,
    bodyStates: Array.from(data.bodyStates),
    costumeStates: Array.from(data.costumeStates),
  }));
}

// 详情抽屉
function CharacterDetailDrawer({
  char,
  shotCount,
  generatingTask,
  imageModelId,
  statement,
  setStatement,
  projectCharacter,
  onClose,
  onGenerate,
  onApprove,
  onReject,
  onRevoke,
  onToggleGlobal,
  onSaveProfile,
  onFillProfile,
  fillingProfile,
  profilePrompt,
}: {
  char: Asset;
  shotCount?: number;
  charShots: ShotCard[];
  shotStat?: ShotStat;
  generatingTask?: { progress: number };
  imageModelId: string;
  imageModelName: string;
  statement: string;
  setStatement: (v: string) => void;
  projectCharacter?: ProjectCharacterView;
  onClose: () => void;
  onGenerate: () => void;
  onApprove: () => void;
  onReject: () => void;
  onRevoke: () => void;
  onToggleGlobal: () => void;
  onUpdateDescription: (v: string) => void;
  onUpdatePrompt: (v: string) => void;
  /** 保存项目级标准设定（写入 project_characters，全剧生效） */
  onSaveProfile: (form: Record<string, string>) => Promise<void>;
  /** 只补空字段：从剧本原文再抽一次设定 */
  onFillProfile: () => void;
  fillingProfile?: boolean;
  /** 按当前设定组装出来的提示词，让用户先看见"档案有没有真的进提示词" */
  profilePrompt: { prompt: string; negativePrompt: string };
}) {
  const [activeTab, setActiveTab] = useState<'info' | 'versions'>('info');
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  const [, setProfile] = useState<CharacterProfile>(EMPTY_PROFILE);
  // 标准设定就地编辑：设定是输入、立绘是输出，改设定→重出必须同屏完成，
  // 原来抽屉里标「只读」、要跳到角色库才能改，一来一回选中态和刚看的图都丢了。
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState<Record<string, string>>({});
  const [savingProfile, setSavingProfile] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [showProjectDetail, setShowProjectDetail] = useState(false);
  const [episodeVariant, setEpisodeVariant] = useState({
    emotionState: '',
    appearanceChange: '',
    temporaryOutfit: '',
    specialProp: '',
  });
  const [variantInitialized, setVariantInitialized] = useState(false);
  const [imageTab, setImageTab] = useState<'standard' | 'variant'>('standard');
  const meta = STATUS_META[char.status];
  // 抽屉里要审的是「这一版候选」，之前优先显示角色库那张旧基准图，
  // 结果用户在看 A 图、批准的是 B 图，两边对不上。
  const standardImage = char.imageUrl || projectCharacter?.imageUrl || '';
  // 抽屉里正在审的这一版是不是空档案时代画的（提示词里没有外形设定）
  const currentVersionPrompt = (char.versions ?? []).find((v) => v.version === char.currentVersion)?.prompt;
  const currentDrawnWithoutProfile = Boolean(char.imageUrl) && !promptHasProfile(currentVersionPrompt);
  const missingFields = missingKeyFields(projectCharacter);
  const suggestedMissing = missingSuggestedFields(projectCharacter);
  const profileValue = (key: string) => String((projectCharacter as unknown as Record<string, unknown>)?.[key] ?? '').trim();
  const startEditProfile = () => {
    const draft: Record<string, string> = {};
    PROFILE_FIELD_GROUPS.forEach((group) => group.fields.forEach((f) => {
      draft[f.key] = profileValue(f.key);
    }));
    setProfileDraft(draft);
    setEditingProfile(true);
  };
  const submitProfile = async () => {
    setSavingProfile(true);
    try {
      await onSaveProfile(profileDraft);
      setEditingProfile(false);
    } finally {
      setSavingProfile(false);
    }
  };
  // 生成只在「真跑不了」时禁用（正在生成/没有档案）。
  // 缺设定不把按钮变灰——灰按钮点不动也不说为什么，用户只会卡在这里；
  // 改为可点：点了直接把设定区打开并点名缺哪几项。
  const blockedReason = generatingTask
    ? '正在生成本集立绘，等它回来'
    : !projectCharacter
      ? '这个角色还没有项目级档案'
      : '';
  const handleGenerateClick = () => {
    if (blockedReason) {
      toast.info(blockedReason);
      return;
    }
    if (missingFields.length > 0) {
      startEditProfile();
      toast.warning(`还没填 ${missingFields.join('、')}：先补上，否则画出来和剧本无关`);
      return;
    }
    onGenerate();
  };

  // 当角色切换时，在渲染期间重新解析档案与状态变体（React 19：避免在 effect 内同步 setState）
  const [syncedCharId, setSyncedCharId] = useState<string | null>(null);
  if (syncedCharId !== char.id) {
    setSyncedCharId(char.id);
    const parsed = parseProfileFromDescription(char.description || '');
    parsed.name = char.name;
    setProfile(parsed);
    setVariantInitialized(false);
    if (char.episodeVariant) {
      setEpisodeVariant({
        emotionState: char.episodeVariant.emotionState || '',
        appearanceChange: char.episodeVariant.appearanceChange || '',
        temporaryOutfit: char.episodeVariant.temporaryOutfit || '',
        specialProp: char.episodeVariant.specialProp || '',
      });
    } else {
      setEpisodeVariant({ emotionState: '', appearanceChange: '', temporaryOutfit: '', specialProp: '' });
    }
  }

  // 初始化宽限期：100ms 内不把「角色切换触发的状态变体重置」误判为用户编辑并保存
  useEffect(() => {
    const t = setTimeout(() => setVariantInitialized(true), 100);
    return () => clearTimeout(t);
  }, [char.id]);

  // 状态变体变化时保存到后端
  useEffect(() => {
    if (!variantInitialized) return;
    const { updateAsset } = useAssetStore.getState();
    updateAsset(char.id, { episodeVariant: { ...episodeVariant } });
  }, [episodeVariant, char.id, variantInitialized]);

  // 生成本集变体立绘（图生图模式：以标准立绘为参考，只描述状态变体）
  const [generatingVariant, setGeneratingVariant] = useState(false);

  const generateVariantImage = async () => {
    console.log('[变体立绘调试] episodeVariant:', JSON.stringify(episodeVariant));
    const hasVariant = episodeVariant.emotionState || episodeVariant.appearanceChange || episodeVariant.temporaryOutfit || episodeVariant.specialProp;
    if (!hasVariant) {
      toast.info('当前没有状态变体，无需生成变体立绘');
      return;
    }
    if (!imageModelId) {
      toast.error('未找到可用的图片生成模型，请先在模型配置启用图片模型');
      return;
    }
    // 图生图模式需要标准立绘作为参考
    // 图生图参考图优先用「本集当前候选」（就是刚审过的那张），库图只是兜底
    const referenceImageUrl = char.imageUrl || projectCharacter?.imageUrl;
    if (!referenceImageUrl) {
      toast.error('请先生成项目级标准立绘，再生成本集变体立绘');
      return;
    }
    if (generatingVariant) return;

    setGeneratingVariant(true);
    try {
      // 1. 只构建状态变体描述（不重复描述角色外貌，由参考图保证一致性）
      const variantParts: string[] = [];
      if (episodeVariant.emotionState) variantParts.push(`表情状态：${episodeVariant.emotionState}`);
      if (episodeVariant.appearanceChange) variantParts.push(`外观变化：${episodeVariant.appearanceChange}`);
      if (episodeVariant.temporaryOutfit) variantParts.push(`临时换装：${episodeVariant.temporaryOutfit}`);
      if (episodeVariant.specialProp) variantParts.push(`持有道具：${episodeVariant.specialProp}`);
      const variantDesc = variantParts.join('，');

      // 2. 注入项目全局风格（保证色调一致）
      const projectState = useProjectStore.getState?.();
      const project = projectState?.projects?.find((p: Project) => p.id === char.projectId);
      let stylePrompt = '';
      if (project) {
        const styleState = useStyleStore.getState?.();
        const style = styleState?.styles?.find((s: StyleEntry) => s.id === project.styleId) ?? DEFAULT_STYLE_OPTIONS.find((s: StyleEntry) => s.id === project.styleId);
        stylePrompt = style?.prompt?.trim() || style?.description?.trim() || '';
      }

      // 3. 组合最终提示词：状态变体 + 风格（角色外貌由参考图保证）
      const finalPrompt = [variantDesc, stylePrompt].filter(Boolean).join('，');
      const aspectRatio = projectCharacter?.imageAspectRatio || project?.aspectRatio || '9:16';
      console.log('[变体立绘生成-图生图]', {
        charName: char.name,
        referenceImageUrl,
        variantParts,
        stylePrompt,
        finalPromptLength: finalPrompt.length,
        modelId: imageModelId,
        aspectRatio,
      });

      // 4. 调用统一网关API创建异步任务（图生图模式）
      const genRes = await api.generate({
        modelId: imageModelId,
        modality: 'image',
        mode: 'image-to-image',
        input: {
          prompt: finalPrompt,
          reference_images: [{ url: referenceImageUrl, role: 'identity' }],
        },
        parameters: {
          strength: 0.6,
          aspect_ratio: aspectRatio,
          n: 1,
        },
        metadata: {
          product: 'comic',
          project_id: char.projectId,
          episode_id: char.episodeId,
          asset_id: char.id,
        },
      });

      if (!genRes.task_id) {
        // 同步分支（GenerateResponse）：失败时 ok=false 且带 error
        const err = 'error' in genRes && genRes.error ? genRes.error : '未知错误';
        toast.error(`变体立绘生成失败：${err}`);
        return;
      }
      const taskId: string = genRes.task_id as string;

      // 5. 轮询任务状态（最多6分钟）
      const maxPolls = 120;
      let finalTask: ServerTask | null = null;
      for (let i = 0; i < maxPolls; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        finalTask = await api.getTask(taskId);
        if (finalTask.status === 'succeeded' || finalTask.status === 'failed' || finalTask.status === 'cancelled') {
          break;
        }
      }

      if (!finalTask || finalTask.status !== 'succeeded') {
        const rawError = finalTask?.error || '生成任务未完成（可能超时）';
        toast.error(`变体立绘生成失败：${rawError}`);
        return;
      }

      // 6. 提取图片URL（结果优先读 result_payload，回退历史行的 intent_payload.result）
      let url: string | undefined;
      for (let retry = 0; retry < 10; retry++) {
        if (retry > 0) {
          await new Promise((r) => setTimeout(r, 2000));
          finalTask = await api.getTask(taskId);
        }
        const result = resolveTaskResult(finalTask);
        url = (result['output.image_urls.0'] || result['output.data.0.url'] || result['data.0.url'] || result['url']) as string | undefined;
        if (url) break;
      }

      if (!url) {
        toast.error('变体立绘生成失败：响应未包含图片地址');
        return;
      }

      // 7. 保存到asset的variantImageUrl
      useAssetStore.getState().updateAsset(char.id, { variantImageUrl: url });
      toast.success(`「${char.name}」变体立绘生成完成`);
      // 自动切换到变体立绘标签
      setImageTab('variant');
    } catch (cause) {
      toast.error(cause instanceof Error ? `变体立绘生成失败：${cause.message}` : '变体立绘生成失败');
    } finally {
      setGeneratingVariant(false);
    }
  };

  return (
    <>
    <AnimatePresence>
      {/* 弹窗遮罩 */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-40 bg-black/60 backdrop-blur-md"
        onClick={onClose}
      />

      {/* 弹窗 */}
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        transition={{ type: 'spring', damping: 25, stiffness: 300 }}
        className="fixed left-1/2 top-1/2 z-50 flex max-h-[90vh] w-[95vw] max-w-5xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-3xl border border-border/60 bg-card shadow-2xl"
      >
        {/* 抽屉头部 */}
        <div className="flex shrink-0 items-center justify-between border-b border-border/60 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary/70 shadow-lg shadow-primary/20">
              <User className="h-5 w-5 text-white" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-foreground">{char.name}</h2>
              <div className="flex items-center gap-2 text-2xs text-muted-foreground">
                <Badge className={cn('rounded-full px-2 py-0.5 text-2xs', meta?.className)}>{meta?.label ?? char.status ?? '未知'}</Badge>
                <span>出场 {shotCount || 0} 镜</span>
                <span>·</span>
                <span>v{char.currentVersion}</span>
              </div>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 rounded-full hover:bg-accent"
            onClick={onClose}
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        {/* 主体内容：左右两栏 */}
        <div className="flex min-h-0 flex-1">
          {/* 左侧栏：立绘预览 + 摘要 */}
          <div className="flex w-[38%] shrink-0 flex-col border-r border-border/60 bg-gradient-to-b from-muted/20 to-transparent">
            {/* 立绘切换标签 */}
            <div className="flex shrink-0 gap-1.5 px-5 pt-4">
              <button
                type="button"
                onClick={() => setImageTab('standard')}
                className={cn(
                  'flex-1 rounded-lg px-3 py-1.5 text-2xs font-medium transition-all',
                  imageTab === 'standard'
                    ? 'bg-primary/15 text-primary border border-primary/30'
                    : 'text-muted-foreground hover:bg-accent/50 border border-transparent',
                )}
              >
                标准立绘
              </button>
              <button
                type="button"
                onClick={() => setImageTab('variant')}
                className={cn(
                  'flex-1 rounded-lg px-3 py-1.5 text-2xs font-medium transition-all',
                  imageTab === 'variant'
                    ? 'bg-primary/15 text-primary border border-primary/30'
                    : 'text-muted-foreground hover:bg-accent/50 border border-transparent',
                )}
              >
                变体立绘
              </button>
            </div>
            {/* 大预览图 */}
            <div className="shrink-0 p-5">
              <div className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-border/40 bg-gradient-to-br from-muted/50 to-muted/20 shadow-inner">
            {generatingTask ? (
              <div className="flex h-full flex-col items-center justify-center gap-4">
                {generatingTask.progress > 0 ? (
                  <ProgressRing progress={generatingTask.progress} size={100} />
                ) : (
                  <Loader2 className="h-10 w-10 animate-spin text-primary/70" />
                )}
                <div className="text-center">
                  <p className="text-base font-semibold text-foreground">AI 生成中...</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {generatingTask.progress > 0 ? '正在绘制角色立绘，请稍候' : '已提交，等待模型回图'}
                  </p>
                </div>
              </div>
            ) : imageTab === 'standard' ? (
              standardImage ? (
                <button
                  type="button"
                  className="group/img relative h-full w-full cursor-zoom-in"
                  onClick={() => setZoomImage(standardImage)}
                  title="点击放大查看"
                >
                  <img src={standardImage} alt={char.name} className="h-full w-full object-cover" />
                  <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-gradient-to-t from-black/60 to-transparent py-2 text-2xs text-white opacity-0 transition-opacity group-hover/img:opacity-100">
                    <Search className="h-3 w-3" />点击放大查看
                  </span>
                </button>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-4">
                  <div className="flex h-24 w-24 items-center justify-center rounded-3xl bg-muted/50">
                    <User className="h-12 w-12 text-muted-foreground/40" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-medium text-foreground">暂无标准立绘</p>
                    <p className="mt-1 text-2xs text-muted-foreground">补齐设定后点下方「按当前设定生成」</p>
                  </div>
                  <Link to={`/comic/projects/${char.projectId}?tab=characters`}>
                    <Button
                      type="button"
                      size="sm"
                      className="gap-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 border border-primary/20"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      前往生成
                    </Button>
                  </Link>
                </div>
              )
            ) : (
              char.variantImageUrl ? (
                <button
                  type="button"
                  className="group/img relative h-full w-full cursor-zoom-in"
                  onClick={() => setZoomImage(char.variantImageUrl ?? null)}
                  title="点击放大查看"
                >
                  <img
                    src={char.variantImageUrl}
                    alt={`${char.name} 变体`}
                    className="h-full w-full object-cover"
                  />
                  <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-gradient-to-t from-black/60 to-transparent py-2 text-2xs text-white opacity-0 transition-opacity group-hover/img:opacity-100">
                    <Search className="h-3 w-3" />点击放大查看
                  </span>
                </button>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-4">
                  <div className="flex h-24 w-24 items-center justify-center rounded-3xl bg-muted/50">
                    <User className="h-12 w-12 text-muted-foreground/40" />
                  </div>
                  <div className="text-center">
                    <p className="text-sm font-medium text-foreground">暂无变体立绘</p>
                    <p className="mt-1 text-2xs text-muted-foreground">有状态变体时可生成</p>
                  </div>
                </div>
              )
            )}
            {char.status === 'USER_APPROVED' && imageTab === 'standard' && (
              <div className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full bg-success/90 px-3 py-1.5 text-2xs font-semibold text-success-foreground shadow-lg backdrop-blur-sm">
                <Check className="h-3.5 w-3.5" />
                Canonical
              </div>
            )}
              </div>
            </div>

            {/* 角色摘要信息 */}
            <div className="flex-1 overflow-y-auto px-5 pb-5">
              <div className="space-y-4">
                {/* 身份标签 */}
                <div className="flex flex-wrap gap-1.5">
                  {projectCharacter?.identity && (
                    <Badge variant="outline" className="border-primary/30 bg-primary/5 text-primary text-2xs">
                      {projectCharacter.identity}
                    </Badge>
                  )}
                  {projectCharacter?.gender && (
                    <Badge variant="outline" className="border-border/40 text-2xs">{projectCharacter.gender}</Badge>
                  )}
                  {projectCharacter?.age && (
                    <Badge variant="outline" className="border-border/40 text-2xs">{projectCharacter.age}</Badge>
                  )}
                </div>

                {/* 外貌摘要 */}
                <div className="rounded-xl bg-muted/30 p-3">
                  <p className="mb-1.5 text-2xs font-semibold text-muted-foreground/70">外貌特征</p>
                  <p className="text-2xs leading-relaxed text-foreground/80">
                    {[projectCharacter?.hairColor, projectCharacter?.hairstyle, projectCharacter?.eyeColor && `${projectCharacter.eyeColor}瞳`, projectCharacter?.bodyType].filter(Boolean).join('，') || '未设置'}
                  </p>
                </div>

                {/* 服装摘要 */}
                <div className="rounded-xl bg-muted/30 p-3">
                  <p className="mb-1.5 text-2xs font-semibold text-muted-foreground/70">服装造型</p>
                  <p className="text-2xs leading-relaxed text-foreground/80">
                    {[projectCharacter?.top, projectCharacter?.bottom, projectCharacter?.shoes, projectCharacter?.clothingStyle].filter(Boolean).join('，') || '未设置'}
                  </p>
                </div>

                {/* 出场统计 */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-muted/30 p-3 text-center">
                    <p className="text-lg font-bold text-primary">{shotCount || 0}</p>
                    <p className="text-2xs text-muted-foreground">出场镜头</p>
                  </div>
                  <div className="rounded-xl bg-muted/30 p-3 text-center">
                    <p className="text-lg font-bold text-primary">v{char.currentVersion}</p>
                    <p className="text-2xs text-muted-foreground">当前版本</p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 右侧栏：Tab + 内容 */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Tab 切换 */}
            <div className="flex shrink-0 gap-1 border-b border-border/60 px-5 py-3">
          {([
            { key: 'info', label: '基本信息' },
            { key: 'versions', label: '版本历史' },
          ] as const).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'rounded-lg px-4 py-2 text-xs font-medium transition-all',
                activeTab === tab.key
                  ? 'bg-primary text-primary-foreground shadow-md shadow-primary/20'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
            </div>

            {/* 内容区域 */}
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {activeTab === 'info' && (
            <div className="space-y-5">
              {/* 标准设定：项目级档案，就地可编辑，改设定→出图→审核同屏闭环 */}
              {projectCharacter ? (
                <div className="rounded-2xl border border-border/40 bg-background/30">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/20">
                        <BookOpen className="h-3.5 w-3.5 text-amber-500" />
                      </div>
                      <span className="text-xs font-semibold text-foreground">标准设定</span>
                      <Badge variant="outline" className="border-amber-500/30 text-amber-500 text-2xs">项目级 · 全剧通用</Badge>
                      {projectCharacter.profileSource === 'designed' && (
                        <Badge
                          variant="outline"
                          className="border-orange-500/50 bg-orange-500/10 text-orange-600 text-2xs dark:text-orange-400"
                          title="剧本里几乎没写这个人的外形，这版是文本模型按身份/关系/风格设计的草案，改过后会变回普通设定"
                        >
                          AI 设计 · 待核对
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-2xs text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
                        disabled={fillingProfile}
                        onClick={onFillProfile}
                        title="只用剧本原文补空着的字段，已填的不覆盖"
                      >
                        {fillingProfile ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}
                        从剧本补全
                      </Button>
                      {!editingProfile ? (
                        <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-2xs" onClick={startEditProfile}>
                          <Pencil className="mr-1 h-3 w-3" />
                          编辑
                        </Button>
                      ) : (
                        <>
                          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-2xs" onClick={() => setEditingProfile(false)} disabled={savingProfile}>
                            取消
                          </Button>
                          <Button type="button" size="sm" className="h-7 px-2 text-2xs" onClick={submitProfile} disabled={savingProfile}>
                            {savingProfile ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Save className="mr-1 h-3 w-3" />}
                            保存
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 缺必填点名；建议项单独提示，不拦生成 */}
                  {missingFields.length > 0 && (
                    <div className="mx-4 mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-2xs leading-relaxed text-amber-700 dark:text-amber-400">
                      还缺必填 <span className="font-semibold">{missingFields.join('、')}</span>：画出来是谁基本由这几项决定，补上再出图。
                    </div>
                  )}
                  {missingFields.length === 0 && suggestedMissing.length > 0 && (
                    <div className="mx-4 mt-3 rounded-xl border border-border/50 bg-muted/30 px-3 py-2 text-2xs leading-relaxed text-muted-foreground">
                      建议补 <span className="font-medium text-foreground/80">{suggestedMissing.join('、')}</span>：不补也能出图，补了更像这个人。
                    </div>
                  )}

                  {editingProfile ? (
                    <div className="space-y-4 p-4">
                      {PROFILE_FIELD_GROUPS.map((group) => (
                        <div key={group.title}>
                          <p className="mb-2 text-2xs font-semibold text-muted-foreground/70">{group.title}</p>
                          <div className="grid grid-cols-2 gap-2">
                            {group.fields.map((field) => {
                              const isRequired = missingFields.includes(field.label);
                              const isSuggested = suggestedMissing.includes(field.label);
                              return (
                                <div key={field.key} className={field.wide ? 'col-span-2' : undefined}>
                                  <label className="mb-1 flex items-center gap-1 text-2xs font-medium text-muted-foreground">
                                    {field.label}
                                    {isRequired && <span className="text-amber-600 dark:text-amber-400">必填</span>}
                                    {!isRequired && isSuggested && <span className="text-muted-foreground/50">建议</span>}
                                  </label>
                                  <Input
                                    value={profileDraft[field.key] ?? ''}
                                    onChange={(e) => setProfileDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                                    placeholder={field.placeholder}
                                    className={cn('h-8 rounded-lg text-xs', isRequired && 'border-amber-500/50 bg-amber-500/5')}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-muted/30 px-3 py-2">
                        <p className="text-2xs leading-relaxed text-muted-foreground">
                          改动写回项目级档案（全剧通用）；已出图会标记过期，需按新设定重出。
                        </p>
                        <Button type="button" size="sm" className="h-7 shrink-0 text-2xs" onClick={submitProfile} disabled={savingProfile}>
                          {savingProfile ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Save className="mr-1 h-3 w-3" />}
                          保存设定
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4 p-4">
                      {PROFILE_DISPLAY_GROUPS.map((group) => (
                        <div key={group.title}>
                          <p className="mb-2 text-2xs font-semibold text-muted-foreground/70">{group.title}</p>
                          <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-2xs">
                            {group.fields.map((field) => {
                              const value = profileValue(field.key);
                              const isRequired = missingFields.includes(field.label);
                              const isSuggested = suggestedMissing.includes(field.label);
                              return (
                                <div key={field.key} className={cn('flex', field.wide && 'col-span-2')}>
                                  <span className="w-14 shrink-0 text-muted-foreground/60">{field.label}</span>
                                  <span
                                    className={cn(
                                      'break-words',
                                      value
                                        ? 'text-foreground'
                                        : isRequired
                                          ? 'font-medium text-amber-600 dark:text-amber-400'
                                          : 'text-muted-foreground/50',
                                    )}
                                  >
                                    {value || (isRequired ? '未设置（必填）' : isSuggested ? '未设置（建议）' : '未设置')}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => setShowProjectDetail(true)}
                        className="flex items-center gap-1 text-2xs text-primary hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        查看设定详情
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-border/40 bg-muted/20 p-4">
                  <div className="flex items-center gap-2">
                    <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-muted/50">
                      <Link2 className="h-3.5 w-3.5 text-muted-foreground" />
                    </div>
                    <span className="text-xs font-medium text-muted-foreground">未引用项目级设定</span>
                  </div>
                  <p className="mt-2 text-2xs text-muted-foreground">
                    这个角色还没有项目级档案，直接出图只会得到模型随手编的一张脸。可以按剧本原文自动建一份，再在这里微调。
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-2 h-7 px-2 text-2xs"
                    disabled={fillingProfile}
                    onClick={onFillProfile}
                  >
                    {fillingProfile ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}
                    按剧本建档案
                  </Button>
                </div>
              )}

              {/* 提示词预览：让「档案有没有真的进提示词」变成看得见的事 */}
              <div className="rounded-2xl border border-border/40 bg-muted/20">
                <button
                  type="button"
                  onClick={() => setShowPromptPreview((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-2.5"
                >
                  <span className="flex items-center gap-2 text-2xs font-semibold text-muted-foreground">
                    <Sparkles className="h-3 w-3" />
                    生成提示词预览
                  </span>
                  <ChevronDown className={cn('h-3.5 w-3.5 text-muted-foreground transition-transform', showPromptPreview && 'rotate-180')} />
                </button>
                {showPromptPreview && (
                  <div className="border-t border-border/40 p-3">
                    <p className="font-mono text-2xs leading-relaxed break-words text-foreground/75">
                      {profilePrompt.prompt}
                    </p>
                    <p className="mt-2 text-2xs leading-relaxed text-muted-foreground/60">
                      负面词：{profilePrompt.negativePrompt}
                    </p>
                    <p className="mt-2 text-2xs text-muted-foreground/60">
                      出图用的就是这段文字。如果这里没出现档案里的设定，说明档案没写进去，先补设定再重出。
                    </p>
                  </div>
                )}
              </div>

              {/* 本集状态变体（可编辑，覆盖标准设定） */}
              <div className="rounded-2xl border border-primary/30 bg-primary/5">
                <div className="flex items-center gap-2 border-b border-primary/20 px-4 py-3">
                  <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/20">
                    <Zap className="h-3.5 w-3.5 text-primary" />
                  </div>
                  <span className="text-xs font-semibold text-foreground">本集状态变体</span>
                  <Badge variant="outline" className="border-primary/30 text-primary text-2xs">覆盖标准设定</Badge>
                </div>
                <div className="space-y-3 p-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-2xs font-medium text-muted-foreground">情绪状态</label>
                      <Input
                        value={episodeVariant.emotionState}
                        onChange={(e) => setEpisodeVariant(prev => ({ ...prev, emotionState: e.target.value }))}
                        placeholder="如：疲惫、愤怒、悲伤"
                        className="h-8 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-2xs font-medium text-muted-foreground">外观变化</label>
                      <Input
                        value={episodeVariant.appearanceChange}
                        onChange={(e) => setEpisodeVariant(prev => ({ ...prev, appearanceChange: e.target.value }))}
                        placeholder="如：眼角淤青、嘴角血迹"
                        className="h-8 rounded-lg text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-2xs font-medium text-muted-foreground">临时换装</label>
                      <Input
                        value={episodeVariant.temporaryOutfit}
                        onChange={(e) => setEpisodeVariant(prev => ({ ...prev, temporaryOutfit: e.target.value }))}
                        placeholder="如：睡衣、战斗服、便装"
                        className="h-8 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-2xs font-medium text-muted-foreground">特殊道具</label>
                      <Input
                        value={episodeVariant.specialProp}
                        onChange={(e) => setEpisodeVariant(prev => ({ ...prev, specialProp: e.target.value }))}
                        placeholder="如：断剑、信件、玉佩"
                        className="h-8 rounded-lg text-xs"
                      />
                    </div>
                  </div>
                  <p className="text-2xs text-muted-foreground/70">
                    状态变体会在生成提示词时覆盖标准设定中的对应字段，仅作用于本集
                  </p>
                </div>
              </div>

              {/* 提示信息 */}
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
                <p className="text-2xs leading-relaxed text-primary/80">
                  💡 换装或明显受伤建议生成「单集变体立绘」，作为视频参考图保证角色一致性。情绪变化可通过提示词控制，无需重新生图。
                </p>
              </div>

              {/* 操作按钮 */}
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={generatingVariant}
                  className="flex-1 rounded-xl bg-gradient-to-r from-primary to-primary/80 shadow-md shadow-primary/20 disabled:opacity-60"
                  onClick={generateVariantImage}
                >
                  {generatingVariant ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      生成中...
                    </>
                  ) : (
                    <>
                      <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                      生成本集变体立绘
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}

          {activeTab === 'versions' && (
            <div className="space-y-3">
              {(char.versions || []).slice().reverse().map((ver: AssetVersion) => (
                <div
                  key={ver.version}
                  className={cn(
                    'rounded-2xl border p-4 transition-all',
                    ver.version === char.currentVersion
                      ? 'border-primary/40 bg-primary/5 shadow-md shadow-primary/5'
                      : 'border-border/40 bg-background/30 hover:border-border/60',
                  )}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className={cn(
                        'flex h-10 w-10 items-center justify-center rounded-xl font-mono text-sm font-bold',
                        ver.version === char.currentVersion
                          ? 'bg-primary text-primary-foreground shadow-md shadow-primary/20'
                          : 'bg-muted/50 text-muted-foreground',
                      )}>
                        v{ver.version}
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-foreground">
                          版本 {ver.version}
                          {ver.version === char.currentVersion && (
                            <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-2xs font-medium text-primary">当前</span>
                          )}
                        </p>
                        <p className="text-2xs text-muted-foreground">
                          {new Date(ver.createdAt).toLocaleString('zh-CN')}
                        </p>
                        {/* 每版都绑生成时的档案快照：改了设定之后才分得清哪版按哪份设定画的 */}
                        {snapshotSummary(ver.profileSnapshot) && (
                          <p className="mt-0.5 text-2xs text-muted-foreground/70">
                            本版设定：{snapshotSummary(ver.profileSnapshot)}
                          </p>
                        )}
                        {ver.imageUrl && !promptHasProfile(ver.prompt) && (
                          <p className="mt-0.5 text-2xs text-amber-600 dark:text-amber-400">
                            旧档案：这一版提示词里没有外形设定，重出才会用上现在这份
                          </p>
                        )}
                      </div>
                    </div>
                    <Badge className={cn('rounded-full px-2 py-0.5 text-2xs', STATUS_META[ver.status as ArtifactStatus]?.className)}>
                      {STATUS_META[ver.status as ArtifactStatus]?.label || ver.status}
                    </Badge>
                  </div>
                  {ver.prompt && (
                    <p className="mt-3 line-clamp-2 rounded-lg bg-muted/30 p-2 font-mono text-2xs text-muted-foreground">
                      {ver.prompt}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
            </div>
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="shrink-0 border-t border-border/60 bg-card/95 px-5 py-4 backdrop-blur-sm">
          {/* 待审核状态 */}
          {char.status === 'AWAITING_USER' && (
            <div className="mb-3 space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="text-2xs font-medium text-amber-700 dark:text-amber-400">候选 v{char.currentVersion} 待审核</div>
              {currentDrawnWithoutProfile && (
                <p className="text-2xs leading-relaxed text-amber-700 dark:text-amber-400">
                  这一版生成时档案是空的，提示词里没有外形设定——脸是模型自己编的，不是右边这份设定。
                  先点下面「按当前设定重出」，再批准。
                </p>
              )}
              <Input
                value={statement}
                onChange={(e) => setStatement(e.target.value)}
                className="h-8 rounded-lg border-amber-500/30 bg-background/50 text-xs"
                placeholder="选择理由 / 确认声明"
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  className="flex-1 rounded-lg bg-success hover:bg-success/90 text-success-foreground"
                  disabled={!statement.trim()}
                  onClick={onApprove}
                >
                  <Check className="mr-1.5 h-3.5 w-3.5" />批准
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-lg border-destructive/30 text-destructive hover:bg-destructive/10"
                  onClick={onReject}
                >
                  <X className="mr-1.5 h-3.5 w-3.5" />退回
                </Button>
              </div>
            </div>
          )}

          {/* 已批准状态：批准不是终局，发现图不对可以退回再判断 */}
          {char.status === 'USER_APPROVED' && (
            <div className="mb-3 flex items-center gap-3 rounded-xl border border-border/60 bg-muted/20 p-3">
              <p className="text-2xs text-muted-foreground">
                v{char.currentVersion} 已批准并作为本集 canonical。
                {char.stale && <span className="ml-1 font-medium text-amber-600 dark:text-amber-400">角色设定已改，这一版按旧设定画的，建议撤销后重出。</span>}
                {' '}发现不对可以撤销，退回待审核后重出或退回。
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="ml-auto h-8 shrink-0 text-xs"
                onClick={onRevoke}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                撤销批准
              </Button>
            </div>
          )}

          <div className="flex items-center gap-3">
            {/* 生成按钮就在审核同屏：改设定→出图→看大图→批准/退回，不用换页面 */}
            <div className="min-w-0 flex-1">
              {missingFields.length > 0 && (
                <p className="mb-1.5 text-2xs text-amber-600 dark:text-amber-400">
                  缺必填 {missingFields.join('、')}：点下方按钮会先打开设定区
                </p>
              )}
              <Button
                type="button"
                className="h-11 w-full rounded-xl bg-gradient-to-r from-primary to-primary/80 shadow-md shadow-primary/20"
                onClick={handleGenerateClick}
                disabled={Boolean(generatingTask)}
                title={blockedReason || '按当前角色设定重新出图'}
              >
                {generatingTask ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    生成中…
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-2 h-4 w-4" />
                    {char.imageUrl ? '按当前设定重出' : '按当前设定生成'}
                  </>
                )}
              </Button>
              {suggestedMissing.length > 0 && missingFields.length === 0 && (
                <p className="mt-1.5 text-2xs text-muted-foreground/70">
                  建议补 {suggestedMissing.join('、')}，画面会更像这个人（不补也能出图）
                </p>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-11 w-11 shrink-0 rounded-xl border-border/60 transition-all hover:scale-105 hover:border-primary/30"
              onClick={onToggleGlobal}
              title={char.scope === 'global' ? '取消全局' : '标记全局'}
            >
              <Globe className={cn('h-4 w-4', char.scope === 'global' && 'text-primary')} />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-11 w-11 shrink-0 rounded-xl border-border/60 transition-all hover:scale-105 hover:border-primary/30"
              title="下载"
            >
              <Download className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>

    {/* 项目级设定详情弹窗 */}
    <Dialog open={showProjectDetail} onOpenChange={setShowProjectDetail}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg shadow-amber-500/20">
              <BookOpen className="h-5 w-5 text-white" />
            </div>
            <div>
              <DialogTitle>{projectCharacter?.name || '角色设定'}</DialogTitle>
              <p className="text-2xs text-muted-foreground">项目级角色设定 · 全剧通用 · 只读</p>
            </div>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto py-4">
          {projectCharacter && (
            <div className="space-y-5 px-6">
              {/* 基本信息 */}
              <div>
                <h4 className="mb-3 text-xs font-semibold text-primary">基本信息</h4>
                <div className="grid grid-cols-2 gap-3 rounded-xl bg-muted/30 p-4">
                  <DetailRow label="性别" value={projectCharacter.gender || '未设置'} />
                  <DetailRow label="年龄" value={projectCharacter.age || '未设置'} />
                  <DetailRow label="身份" value={projectCharacter.identity || '未设置'} />
                  <DetailRow label="身高" value={projectCharacter.height || '未设置'} />
                </div>
              </div>

              {/* 外貌特征 */}
              <div>
                <h4 className="mb-3 text-xs font-semibold text-primary">外貌特征</h4>
                <div className="grid grid-cols-2 gap-3 rounded-xl bg-muted/30 p-4">
                  <DetailRow label="发型" value={projectCharacter.hairstyle || '未设置'} />
                  <DetailRow label="发色" value={projectCharacter.hairColor || '未设置'} />
                  <DetailRow label="瞳色" value={projectCharacter.eyeColor || '未设置'} />
                  <DetailRow label="体型" value={projectCharacter.bodyType || '未设置'} />
                  <DetailRow label="面部特征" value={projectCharacter.facialFeatures || '未设置'} />
                  <DetailRow label="特殊标记" value={projectCharacter.specialMarks || '未设置'} />
                </div>
              </div>

              {/* 服装描述 */}
              <div>
                <h4 className="mb-3 text-xs font-semibold text-primary">服装描述</h4>
                <div className="grid grid-cols-2 gap-3 rounded-xl bg-muted/30 p-4">
                  <DetailRow label="上装" value={projectCharacter.top || '未设置'} />
                  <DetailRow label="下装" value={projectCharacter.bottom || '未设置'} />
                  <DetailRow label="鞋子" value={projectCharacter.shoes || '未设置'} />
                  <DetailRow label="配饰" value={projectCharacter.accessories || '未设置'} />
                  <DetailRow label="服装风格" value={projectCharacter.clothingStyle || '未设置'} />
                </div>
              </div>

              {/* 性格特征 */}
              <div>
                <h4 className="mb-3 text-xs font-semibold text-primary">性格特征</h4>
                <div className="space-y-3 rounded-xl bg-muted/30 p-4">
                  <DetailRow label="性格" value={projectCharacter.personality || '未设置'} />
                  <DetailRow label="典型表情" value={projectCharacter.typicalExpression || '未设置'} />
                  <DetailRow label="行为习惯" value={projectCharacter.behavior || '未设置'} />
                </div>
              </div>

              {/* 背景故事 */}
              {projectCharacter.background && (
                <div>
                  <h4 className="mb-3 text-xs font-semibold text-primary">背景故事</h4>
                  <div className="rounded-xl bg-muted/30 p-4">
                    <p className="text-xs leading-relaxed text-foreground">{projectCharacter.background}</p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="border-t border-border/60 pt-4">
          <p className="mr-auto text-2xs text-muted-foreground">
            项目级设定为全剧通用，修改后所有引用剧集自动同步
          </p>
          <Button
            type="button"
            size="sm"
            className="mr-2 h-8 text-xs"
            onClick={() => {
              setShowProjectDetail(false);
              startEditProfile();
            }}
          >
            <Pencil className="mr-1.5 h-3.5 w-3.5" />
            在此编辑
          </Button>
          <Link to={`/comic/projects/${char.projectId}?tab=characters`} className="mr-2">
            <Button type="button" variant="outline" size="sm" className="h-8 text-xs">
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
              去角色库管理
            </Button>
          </Link>
          <Button type="button" onClick={() => setShowProjectDetail(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* 大图预览：批准之前先看清这张图，别在缩略图上做判断 */}
    <Dialog open={!!zoomImage} onOpenChange={(open) => !open && setZoomImage(null)}>
      <DialogContent className="max-w-[92vw] border-0 bg-transparent p-0 shadow-none [&>button]:hidden">
        <div className="relative flex max-h-[92vh] items-center justify-center">
          {zoomImage && (
            <img
              src={zoomImage}
              alt={char.name}
              className="max-h-[92vh] max-w-[92vw] rounded-lg bg-white object-contain shadow-2xl"
            />
          )}
          <div className="absolute right-3 top-3 flex items-center gap-2">
            {zoomImage && (
              <a
                href={zoomImage}
                download={`${char.name}-v${char.currentVersion}.png`}
                className="flex h-9 items-center gap-1.5 rounded-full bg-black/50 px-3 text-2xs text-white backdrop-blur-sm transition-colors hover:bg-black/70"
              >
                <Download className="h-3.5 w-3.5" />
                下载原图
              </a>
            )}
            <button
              type="button"
              onClick={() => setZoomImage(null)}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-2xs text-white backdrop-blur-sm">
            {char.name} · 候选 v{char.currentVersion}
          </p>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}

export default function CharacterStage({ episode, embedded = false }: { episode: Episode; embedded?: boolean }) {
  const {
    assets,
    upsertAssets,
    removeAsset,
    approveAsset,
    rejectAsset,
    revokeApproval,
    toggleGlobal,
    loadAssetsFromServer,
    updateAsset,
  } = useAssetStore(
    useShallow((s) => ({
      assets: s.assets,
      upsertAssets: s.upsertAssets,
      removeAsset: s.removeAsset,
      approveAsset: s.approveAsset,
      rejectAsset: s.rejectAsset,
      revokeApproval: s.revokeApproval,
      toggleGlobal: s.toggleGlobal,
      loadAssetsFromServer: s.loadAssetsFromServer,
      updateAsset: s.updateAsset,
    })),
  );

  // 同一角色可能因为历史派生/结果回填留下多个资产 id，按名字收敛成一张卡：
  // 有图优先，其次更早创建的（保留原有 id，避免把图片或引用换掉）。
  const chars = useMemo(() => {
    const byName = new Map<string, Asset>();
    assets
      .filter((a) => a.kind === 'character' && a.episodeId === episode.id)
      .forEach((a) => {
        const prev = byName.get(a.name);
        if (!prev) {
          byName.set(a.name, a);
          return;
        }
        const hasImage = (x: Asset) => Boolean(x.variantImageUrl || x.imageUrl || x.versions.some((v) => v.imageUrl));
        if (hasImage(a) && !hasImage(prev)) byName.set(a.name, a);
      });
    return Array.from(byName.values());
  }, [assets, episode.id]);
  const { generate, getTaskByAsset } = useFakeGeneration();

  const [selected, setSelected] = useState<string[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [statement, setStatement] = useState('确认此版本用于本集');
  const [filter] = useState<FilterType>('all');
  const [search, setSearch] = useState('');
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [newCharName, setNewCharName] = useState('');
  const [newCharDesc, setNewCharDesc] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [showDrawer, setShowDrawer] = useState(false);
  const [showCharacterLibrary, setShowCharacterLibrary] = useState(false);
  const [showExtractConfirm, setShowExtractConfirm] = useState(false);
  const [selectedExtractNames, setSelectedExtractNames] = useState<Set<string>>(new Set());
  const [selectedLibraryIdMap, setSelectedLibraryIdMap] = useState<Record<string, string>>({}); // 角色名 -> 档案ID 或 'new'
  const [libraryPickerName, setLibraryPickerName] = useState<string | null>(null); // 当前选择档案的角色名
  const [showAllLibraryInPicker, setShowAllLibraryInPicker] = useState(false); // 档案选择弹窗中是否显示全部
  const [showBatchGenerate, setShowBatchGenerate] = useState(false); // 一键生成/重出全部立绘的确认

  // 项目级角色库
  const allProjectCharacters = useProjectCharacterStore(useShallow((s) => s.characters));
  const projectCharacters = allProjectCharacters.filter((c) => c.projectId === episode.projectId);
  // 补角色设定用的文本模型（网关 chat.text）：档案空着就画不出剧本里的人
  const { code: textModelId } = useStageModel('characters', 'text', episode.id);
  // 缺外形设定的角色：这些人现在点生成只会画出一张和剧本无关的脸，先提示补设定
  const charsMissingProfile = chars.filter((c) => {
    const profile =
      projectCharacters.find((pc) => pc.id === c.projectCharacterId) ??
      projectCharacters.find((pc) => pc.name === c.name);
    return !hasUsableProfile(profile);
  });

  // 分镜需求统计（纯函数 + React Compiler 自动 memo）
  // 提到前面：自动派生资产与手动提取都依赖它
  const isGroupCharacter = useCharacterExtractionRuleStore((s) => s.isGroupCharacter);
  // 已登记为道具的名字（如「铜钱」）即使有台词也不建角色资产
  const isPropName = useMemo(() => {
    const names = new Set(
      assets.filter((a) => a.kind === 'prop' && a.episodeId === episode.id).map((a) => a.name),
    );
    return (name: string) => names.has(name);
  }, [assets, episode.id]);
  const shotStats = buildShotStats(episode.directing, isGroupCharacter, isPropName);

  const current = currentId ? chars.find((c) => c.id === currentId) ?? null : null;

  // 删除角色
  const handleDelete = (id: string) => {
    const char = chars.find((c) => c.id === id);
    if (!char) return;
    removeAsset(id);
    if (currentId === id) {
      setCurrentId(null);
      setShowDrawer(false);
    }
    setSelected((prev) => prev.filter((sid) => sid !== id));
    setPendingDelete(null);
    toast.success(`已删除角色「${char.name}」`);
  };

  // 打开提取确认弹窗
  const handleReextract = () => {
    if (shotStats.length === 0) {
      toast.info('分镜中没有角色数据');
      return;
    }
    // 默认选中所有角色库中没有的角色
    const existingNames = new Set(chars.map((c) => c.name));
    const toSelect = new Set(shotStats.filter((s) => !existingNames.has(s.name)).map((s) => s.name));
    setSelectedExtractNames(toSelect);

    // 初始化档案选择：角色库中有匹配的默认选第一个，没有的选 'new'
    const libMap: Record<string, string> = {};
    shotStats.forEach((s) => {
      const matches = projectCharacters.filter((pc) => pc.name === s.name);
      libMap[s.name] = matches.length > 0 ? matches[0].id : 'new';
    });
    setSelectedLibraryIdMap(libMap);
    setShowExtractConfirm(true);
  };

  // 确认提取选中的角色 —— 逻辑抽成 applyExtract：
  // 手动弹窗（选择档案）和进入资产页时的自动派生走同一条路，
  // 后者只是把「选谁、引用哪个档案」按名字自动定好，不再拦一次确认。
  const applyExtract = useCallback((names: Set<string>, libraryIdMap: Record<string, string>) => {
    const existingMap = new Map(chars.map((c) => [c.name, c]));
    // 档案一律以 store 当前状态为准：自动补设定刚写入的档案要能立刻生效，
    // 否则这次派生用的还是上一次渲染的旧空档案，提示词又只剩名字。
    const libraryChars = useProjectCharacterStore.getState().characters.filter((pc) => pc.projectId === episode.projectId);
    const libraryByIdMap = new Map(libraryChars.map((pc) => [pc.id, pc]));
    const selectedStats = shotStats.filter((s) => names.has(s.name));
    const assetsToUpsert = selectedStats.map((s) => {
      const existing = existingMap.get(s.name);
      // 使用用户选择的角色库档案ID，如果没有选择则按名称匹配第一个
      const selectedLibraryId = libraryIdMap[s.name];
      const libraryChar = selectedLibraryId
        ? libraryByIdMap.get(selectedLibraryId)
        : libraryChars.find((pc) => pc.name === s.name);
      const appearanceInfo = [
        s.emotions.length > 0 ? `情绪变化：${s.emotions.join('、')}` : '',
        s.costumeStates.length > 0 ? `服装变化：${s.costumeStates.join('、')}` : '',
        s.bodyStates.length > 0 ? `身体状态：${s.bodyStates.join('、')}` : '',
      ].filter(Boolean).join('；');

      // description 只用于展示「引用自角色库」的来源；prompt 一律由
      // buildCharacterPrompt 按当前档案组装，避免再退回「只差名字」的模板。
      let description = existing?.description || '';

      if (libraryChar && !existing) {
        // 从角色库填充基本设定
        const profileParts = [
          libraryChar.gender ? `性别：${libraryChar.gender}` : '',
          libraryChar.age ? `年龄：${libraryChar.age}` : '',
          libraryChar.identity ? `身份：${libraryChar.identity}` : '',
          libraryChar.hairstyle ? `发型：${libraryChar.hairstyle}` : '',
          libraryChar.hairColor ? `发色：${libraryChar.hairColor}` : '',
          libraryChar.eyeColor ? `瞳色：${libraryChar.eyeColor}` : '',
          libraryChar.bodyType ? `体型：${libraryChar.bodyType}` : '',
          libraryChar.height ? `身高：${libraryChar.height}` : '',
          libraryChar.clothingStyle ? `服装风格：${libraryChar.clothingStyle}` : '',
          libraryChar.top ? `上装：${libraryChar.top}` : '',
          libraryChar.bottom ? `下装：${libraryChar.bottom}` : '',
          libraryChar.shoes ? `鞋子：${libraryChar.shoes}` : '',
          libraryChar.accessories ? `配饰：${libraryChar.accessories}` : '',
        ].filter(Boolean);
        description = `引用自角色库\n${profileParts.join('\n')}`;
      }

      const built = buildCharacterPrompt(s.name, libraryChar);
      const prompt = built.prompt;
      const negativePrompt = built.negativePrompt;

      const stableId = `${episode.id}-char-${s.name.replace(/\s+/g, '-')}`;
      const sourceLabel = libraryChar ? '引用自角色库' : '分镜提取';
      // 建立角色库外键引用：用户选择了引用档案且不是新建
      const projectCharacterId = (selectedLibraryId && selectedLibraryId !== 'new') ? selectedLibraryId : undefined;

      return {
        id: existing?.id || stableId,
        projectId: episode.projectId,
        episodeId: episode.id,
        kind: 'character' as const,
        name: s.name,
        description,
        scope: 'episode' as const,
        sourceScene: `${sourceLabel}（出场${s.shotCount}镜，覆盖${s.sceneCount}场次）${appearanceInfo ? `；${appearanceInfo}` : ''}`,
        projectCharacterId,
        currentVersion: existing?.currentVersion || 1,
        // 角色库里已经有基准图时，单集资产直接复用它当底图：
        // 卡片上本来显示的就是这张图，资产却记成"没图"，就会出现「明明有图还说缺 2 张」，
        // 还把「推进下一阶段」卡在一张其实已经存在的图上。想换成单集专属立绘再点重出。
        imageUrl: existing?.imageUrl || libraryChar?.imageUrl || '',
        versions: existing?.versions || [{
          version: 1,
          prompt,
          negativePrompt,
          imageUrl: libraryChar?.imageUrl || '',
          sha256: `storyboard-derived-${stableId}`,
          status: 'DRAFT' as const,
          createdAt: Date.now(),
        }],
        prompt,
        negativePrompt,
        status: existing?.status || ('DRAFT' as const),
        model: existing?.model || 'derived-from-storyboard',
        stale: false,
        createdAt: existing?.createdAt || Date.now(),
        source: 'local' as const,
      };
    });

    const newCount = assetsToUpsert.filter((a) => !existingMap.has(a.name)).length;
    const updatedCount = assetsToUpsert.length - newCount;

    upsertAssets(assetsToUpsert);
    // 不再在这里登记「空档案」：以前角色表里从此多出一条只有名字的记录，
    // 界面上看着像「已引用角色库」，实际一个设定字段都没有，出图照样瞎编。
    // 档案的补全统一走 fillProfilesFromScript（文本模型按剧本原文抽）。

    return { total: assetsToUpsert.length, newCount, updatedCount };
  }, [chars, shotStats, episode.id, episode.projectId, upsertAssets]);

  const confirmExtract = () => {
    if (selectedExtractNames.size === 0) {
      toast.info('请至少选择一个角色');
      return;
    }
    const { total, newCount, updatedCount } = applyExtract(selectedExtractNames, selectedLibraryIdMap);
    setShowExtractConfirm(false);
    if (newCount > 0 && updatedCount > 0) {
      toast.success(`提取 ${total} 个角色（新增 ${newCount}，更新 ${updatedCount}）`);
    } else if (newCount > 0) {
      toast.success(`新增 ${newCount} 个角色资产`);
    } else {
      toast.success(`已更新 ${updatedCount} 个角色的出场统计`);
    }
  };

  // 手动添加角色
  const handleAddChar = () => {
    if (!newCharName.trim()) {
      toast.error('请输入角色名称');
      return;
    }
    const prompt = [
      `${newCharName}，角色立绘设定图`,
      `四视图身份资产：正面全身、90度侧面全身、背面全身、正面胸部以上脸部特写`,
      newCharDesc || '完整服装造型，细节清晰',
      '中性表情基线',
      '纯白色背景，Studio Lighting，无阴影，专业设定图风格',
      '双脚完全入镜，绝不裁切，横向多视图无分割线呈现',
      'masterpiece, best quality, ultra detailed, 8k',
    ].join(', ');

    const negativePrompt = [
      'low quality, blurry, distorted, deformed, watermark, text, signature',
      'extra fingers, missing fingers, fused fingers, too many fingers',
      'bad anatomy, bad proportions, missing limbs, extra limbs',
      'cropped, out of frame, cut off',
      'ugly, duplicate, morbid, mutilated',
      'shadow, dark background, cluttered background',
      'dynamic pose, action scene, environment, props',
    ].join(', ');

    const newAsset = {
      id: `${episode.id}-char-manual-${Date.now().toString(36)}`,
      projectId: episode.projectId,
      episodeId: episode.id,
      kind: 'character' as const,
      name: newCharName.trim(),
      description: newCharDesc.trim() || '手动创建的角色资产',
      scope: 'episode' as const,
      sourceScene: '手动创建',
      currentVersion: 1,
      versions: [{
        version: 1,
        prompt,
        negativePrompt,
        sha256: `manual-${Date.now()}`,
        status: 'DRAFT' as const,
        createdAt: Date.now(),
      }],
      prompt,
      negativePrompt,
      status: 'DRAFT' as const,
      model: 'manually-created',
      stale: false,
      createdAt: Date.now(),
      source: 'local' as const,
    };
    upsertAssets([newAsset]);
    setShowAddDialog(false);
    setNewCharName('');
    setNewCharDesc('');
    toast.success(`已手动添加角色「${newAsset.name}」`);
  };

  // 页面加载时从后端拉取资产数据和项目级角色库
  // 用「加载完的剧集 id」判断就绪，避免在 effect 里同步 setState（会触发级联渲染）
  // 两个请求都要等：只等资产不等角色库时，自动派生会在档案还是空的时候跑，
  // 拿不到角色库基准图，四张卡就会变成"有图却说缺图"。
  const [assetsLoadedFor, setAssetsLoadedFor] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.allSettled([
      loadAssetsFromServer(episode.projectId, episode.id),
      useProjectCharacterStore.getState().loadFromBackend(episode.projectId),
    ]).finally(() => {
      if (alive) setAssetsLoadedFor(episode.id);
    });
    return () => {
      alive = false;
    };
  }, [episode.projectId, episode.id, loadAssetsFromServer]);

  // 角色立绘的提示词完全来自角色档案。档案空着，提示词就只剩「名字，四视图…」，
  // 模型只能自己编一张脸——这就是「生成的角色跟剧本完全不像」的根因。
  // 所以这里在派生/生成之前，先用文本模型按剧本原文把设定抽出来入库。
  const [fillingProfiles, setFillingProfiles] = useState(false);
  const project = useProjectStore((s) => s.projects.find((p) => p.id === episode.projectId));
  const scriptText = useMemo(
    () => (project ? getEpisodeScriptText(episode, project.sourceVersions, project.currentSourceVersion) : ''),
    [project, episode],
  );

  const fillProfilesFromScript = useCallback(
    async (names: string[], opts?: { fillGaps?: boolean }): Promise<number> => {
      // fillGaps：抽屉里点「从剧本补全」——哪怕已经有部分设定，也把空着的字段补上；
      // 默认模式只处理"完全没设定"的角色，避免自动流程反复拉文本模型。
      const needed = opts?.fillGaps
        ? names
        : names.filter((name) => {
            const profile = useProjectCharacterStore.getState().characters.find(
              (pc) => pc.projectId === episode.projectId && pc.name === name,
            );
            return !hasUsableProfile(profile);
          });
      if (needed.length === 0) return 0;
      if (!textModelId) {
        toast.error('没有可用的文本模型，无法从剧本补角色设定；可到模型配置启用文本模型后重试');
        return 0;
      }
      if (scriptText.trim().length < 50) {
        toast.error('本集剧本原文过短，抽不出角色设定，请手动补全角色档案');
        return 0;
      }
      setFillingProfiles(true);
      try {
        const profiles = await extractProfilesFromScript(textModelId, scriptText);
        let picked = profiles.filter((p) => needed.includes(p.name));
        // 剧本里几乎没描写的角色（"跟班乙""白衬衫男人"）抽不出来——不许直接判死。
        // 退一步让文本模型当美术指导**设计**一版：以剧本线索为边界、与同片其他角色拉开差异，
        // 标成 designed，界面上明确是「AI 设计 · 待核对」，不冒充剧本原文。
        const covered = new Set(picked.map((p) => p.name));
        const thin = needed.filter((name) => !covered.has(name));
        let designedCount = 0;
        const designedNames = new Set<string>();
        if (thin.length > 0) {
          const library = useProjectCharacterStore
            .getState()
            .characters.filter((pc) => pc.projectId === episode.projectId && hasUsableProfile(pc))
            .map((pc) => ({
              name: pc.name,
              gender: pc.gender,
              age: pc.age,
              identity: pc.identity,
              hairstyle: pc.hairstyle,
              top: pc.top,
              clothingStyle: pc.clothingStyle,
            }));
          const styleState = useStyleStore.getState?.();
          const style =
            styleState?.styles?.find((s: StyleEntry) => s.id === project?.styleId) ??
            DEFAULT_STYLE_OPTIONS.find((s: StyleEntry) => s.id === project?.styleId);
          const designed = await designProfilesFromScript(textModelId, {
            scriptText,
            names: thin,
            existingProfiles: library,
            styleHint: style?.description?.trim() || style?.name,
          });
          if (designed.length > 0) {
            designedCount = designed.length;
            designed.forEach((p) => designedNames.add(p.name));
            picked = [...picked, ...designed];
          }
        }
        if (picked.length === 0) {
          toast.warning(
            '剧本里这几个角色几乎没有线索，也没能设计出设定；可以到项目角色库手动填最少的性别/发型/上装三项再生成',
          );
          return 0;
        }
        const store = useProjectCharacterStore.getState();
        for (const profile of picked) {
          const source: 'script' | 'designed' = designedNames.has(profile.name) ? 'designed' : 'script';
          const existing = store.characters.find(
            (pc) => pc.projectId === episode.projectId && pc.name === profile.name,
          );
          if (existing) {
            // 已有档案但有字段空着：只补空字段，不覆盖用户手填的内容
            const patch: Record<string, string> = {};
            (Object.keys(profile) as Array<keyof typeof profile>).forEach((key) => {
              const next = profile[key];
              const current = existing[key as keyof typeof existing];
              if (typeof next === 'string' && next.trim() && typeof current === 'string' && !current.trim()) {
                patch[key as string] = next;
              }
            });
            if (Object.keys(patch).length > 0) {
              await store.updateCharacter(existing.id, { ...patch, profileSource: source });
            }
          } else {
            await store.addCharacter(episode.projectId, { ...profile, profileSource: source });
          }
          // 设定变了，之前用空档案画出来的立绘就不再可信
          chars
            .filter((c) => c.name === profile.name && (c.imageUrl || c.versions.some((v) => v.imageUrl)))
            .forEach((c) => updateAsset(c.id, { stale: true }));
        }
        const fromScript = picked.length - designedCount;
        toast.success(
          designedCount > 0
            ? `已补全 ${picked.length} 个角色设定：${fromScript} 个来自剧本，${designedCount} 个剧本描写太少、由 AI 设计了外形（标记为待核对）`
            : `已从剧本补全 ${picked.length} 个角色设定，立绘会按设定重画`,
        );
        return picked.length;
      } finally {
        setFillingProfiles(false);
      }
    },
    [chars, episode, project, scriptText, textModelId, updateAsset],
  );

  // 分镜里有、本集资产里没有的角色，进页面就自动补齐（原来要「点从分镜提取 → 勾选 → 选档案 → 确认」四步）。
  // 必须等服务端资产列表回来再跑，否则会在列表未到时抢先建壳子；档案按名字自动匹配，匹配不到就先补设定。
  const autoExtractedEpisode = useRef<string | null>(null);
  useEffect(() => {
    if (assetsLoadedFor !== episode.id || shotStats.length === 0) return;
    if (autoExtractedEpisode.current === episode.id) return;
    const existingNames = new Set(chars.map((c) => c.name));
    const missing = shotStats.filter((s) => !existingNames.has(s.name));
    if (missing.length === 0) return;
    autoExtractedEpisode.current = episode.id;
    void (async () => {
      // 先补档案再派生：applyExtract 读 store 当前档案，补完的设定会直接进提示词
      await fillProfilesFromScript(missing.map((s) => s.name));
      const library = useProjectCharacterStore
        .getState()
        .characters.filter((pc) => pc.projectId === episode.projectId);
      const libraryMap: Record<string, string> = {};
      missing.forEach((s) => {
        const match = library.find((pc) => pc.name === s.name);
        libraryMap[s.name] = match ? match.id : 'new';
      });
      const { newCount } = applyExtract(new Set(missing.map((s) => s.name)), libraryMap);
      if (newCount > 0) toast.info(`已按分镜自动补上 ${newCount} 个角色资产，可直接生成`);
    })();
  }, [assetsLoadedFor, shotStats, chars, episode.id, episode.projectId, applyExtract, fillProfilesFromScript]);

  // 已有资产但档案是空的老数据（升级前派生的）：进页面自动补一次设定，
  // 并把已经画过的图标记为过期，让「这张脸是瞎编的」这件事在界面上说得清。
  const profilesFilledFor = useRef<string | null>(null);
  useEffect(() => {
    if (assetsLoadedFor !== episode.id) return;
    if (profilesFilledFor.current === episode.id) return;
    if (charsMissingProfile.length === 0) return;
    profilesFilledFor.current = episode.id;
    const names = charsMissingProfile.map((c) => c.name);
    // 放到下一帧再跑：补设定会拉文本模型并更新 store，不在 effect 里同步改状态
    const timer = window.setTimeout(() => void fillProfilesFromScript(names), 0);
    return () => window.clearTimeout(timer);
  }, [assetsLoadedFor, episode.id, charsMissingProfile, fillProfilesFromScript]);

  // 角色库的基准图是异步回来的，可能晚于自动派生（那时档案还是空的，派生出来的资产没图）。
  // 这里补一次：本集资产没图、但同名角色库有基准图的，直接把库图记到资产上。
  // 卡片本来就显示这张图，不补的话会出现「明明有图还说缺 2 张」。
  useEffect(() => {
    if (projectCharacters.length === 0) return;
    const byName = new Map(projectCharacters.map((pc) => [pc.name, pc]));
    chars.forEach((c) => {
      if (c.imageUrl || c.versions.some((v) => v.imageUrl)) return;
      const libraryImage = byName.get(c.name)?.imageUrl;
      if (libraryImage) updateAsset(c.id, { imageUrl: libraryImage });
    });
  }, [projectCharacters, chars, updateAsset]);

  // 筛选角色
  const filteredChars = useMemo(() => {
    return chars.filter((c) => {
      if (search && !c.name.toLowerCase().includes(search.toLowerCase())) return false;
      if (filter === 'draft') return c.status === 'DRAFT';
      if (filter === 'pending') return c.status === 'AWAITING_USER';
      if (filter === 'approved') return c.status === 'USER_APPROVED';
      return true;
    });
  }, [chars, filter, search]);

  // 统计
  const stats = useMemo(() => ({
    total: chars.length,
    draft: chars.filter((c) => c.status === 'DRAFT').length,
    pending: chars.filter((c) => c.status === 'AWAITING_USER').length,
    approved: chars.filter((c) => c.status === 'USER_APPROVED').length,
    shotNeeds: shotStats.length,
  }), [chars, shotStats]);

  const allDone = stats.approved === stats.total && stats.total > 0;
  const anyRunning = selected.some((id) => Boolean(getTaskByAsset(id)));
  const generatingTask = current ? getTaskByAsset(current.id) : undefined;

  // 一键生成/重出：把「进单集 → 逐个点生成」压成一次操作，确认后按角色顺序排队。
  const batchTargets = chars.filter((c) => !getTaskByAsset(c.id));
  const batchWithImage = batchTargets.filter((c) => Boolean(c.imageUrl || c.variantImageUrl)).length;

  const toggleSelect = (id: string, checked: boolean) =>
    setSelected((prev) => (checked ? [...prev, id] : prev.filter((x) => x !== id)));

  // 生效图片生成模型：阶段覆盖 → 项目默认 → 网关图片能力首项（A：选项只来自网关清单）
  const { code: imageModelId, name: imageModelName } = useStageModel('characters', 'image', episode.id);

  const runGenerate = async (id: string): Promise<boolean> => {
    if (getTaskByAsset(id)) return false;
    const target = chars.find((c) => c.id === id);
    if (!target) return false;
    const findProfile = () =>
      projectCharacters.find((pc) => pc.id === target.projectCharacterId) ??
      projectCharacters.find((pc) => pc.name === target.name);
    let profile = findProfile();

    // 没有设定就先暂停生成：拿「名字 + 四视图模板」去画，出来的只是模型随手编的一张脸，
    // 和剧本里这个人毫无关系，用户还得回头删。先尝试从剧本补，补不到就明确拦下来。
    if (!hasUsableProfile(profile)) {
      await fillProfilesFromScript([target.name]);
      profile =
        useProjectCharacterStore.getState().characters.find(
          (pc) => pc.projectId === episode.projectId && pc.name === target.name,
        ) ?? findProfile();
      if (!hasUsableProfile(profile)) {
        toast.error(`「${target.name}」还没有外形设定，先到项目角色库补全再生成（否则画出来和剧本没关系）`);
        return false;
      }
    }

    // 生成前按「当前角色档案」重组 prompt：资产上存的只是上次派生时的快照，
    // 设定补全后再用旧快照重出图，出来的还是同一张脸。
    const built = buildCharacterPrompt(target.name, profile);
    upsertAssets([{ ...target, prompt: built.prompt, negativePrompt: built.negativePrompt }]);
    return generate(id, {
      modelId: imageModelId,
      modelName: imageModelName,
      prompt: built.prompt,
      negativePrompt: built.negativePrompt,
      // 版本绑档案快照：改完设定后，v3/v4 谁按哪份设定画的还能分清
      profileSnapshot: buildProfileSnapshot(profile),
    });
  };

  // 按真实受理数汇报，模型不可用/网关挂掉时不能还报「已提交 N 个」。
  const runBatch = async () => {
    const ids = [...selected];
    const results = await Promise.all(ids.map((id) => runGenerate(id)));
    const okCount = results.filter(Boolean).length;
    const failed = results.length - okCount;
    if (okCount === 0) toast.error(`${failed} 个生成任务没有提交成功，原因见上面的提示`);
    else if (failed > 0) toast.warning(`已提交 ${okCount} 个生成任务，${failed} 个没提交成功（原因见上面的提示）`);
    else toast.info(`已提交 ${okCount} 个生成任务`);
  };

  const getShotCount = (name: string) => shotStats.find((s) => s.name === name)?.shotCount;
  const getCharShots = (name: string) => {
    const stat = shotStats.find((s) => s.name === name);
    if (!stat) return [];
    return (episode.directing ?? []).filter((s: ShotCard) => stat.shotIds.includes(s.id));
  };
  const getShotStat = (name: string) => shotStats.find((s) => s.name === name);

  const handleCardClick = (id: string) => {
    setCurrentId(id);
    setShowDrawer(true);
  };

  const handleUpdateDescription = (value: string) => {
    if (!current) return;
    upsertAssets([{ ...current, description: value }]);
  };

  const handleUpdatePrompt = (value: string) => {
    if (!current) return;
    upsertAssets([{ ...current, prompt: value }]);
  };

  // 抽屉里改标准设定：写项目级档案（全剧通用），并把已出过的图标成过期。
  // 不自动撤销批准：自动撤销会让下游已生成的分镜图突然失去基准，
  // 交由人看着「过期」提示决定是撤销还是直接重出。
  const handleSaveProfile = async (form: Record<string, string>) => {
    if (!current) return;
    const profile = useProjectCharacterStore.getState().characters.find(
      (pc) => pc.projectId === episode.projectId && (pc.id === current.projectCharacterId || pc.name === current.name),
    );
    if (!profile) {
      toast.error('这个角色还没有项目级档案，先点「按剧本建档案」再改设定');
      return;
    }
    // 人一旦亲手改过设定，就不再是「AI 设计草案」，去掉待核对标记
    await useProjectCharacterStore.getState().updateCharacter(profile.id, { ...form, profileSource: 'manual' });
    const affected = useAssetStore
      .getState()
      .assets
      // 老数据可能没写 projectCharacterId，按名字兜底，否则「设定改了但图没标过期」会漏
      .filter((a) => (a.projectCharacterId === profile.id || a.name === profile.name) && (a.imageUrl || a.versions.some((v) => v.imageUrl)));
    affected.forEach((a) => updateAsset(a.id, { stale: true }));
    if (affected.length > 0) {
      toast.success(`设定已保存，${affected.length} 张已出图标记为过期，按新设定重出即可`);
    } else {
      toast.success('设定已保存，可以按新设定出图了');
    }
  };

  const handleFillProfile = () => {
    if (!current) return;
    void fillProfilesFromScript([current.name], { fillGaps: true });
  };

  // 抽屉里的提示词预览必须跟真正提交的一致：都用「当前档案 + 同一套组装函数」。
  const profilePrompt = useMemo(() => {
    const profile =
      projectCharacters.find((pc) => pc.id === current?.projectCharacterId) ??
      projectCharacters.find((pc) => pc.name === current?.name);
    return buildCharacterPrompt(current?.name ?? '', profile);
  }, [projectCharacters, current?.name, current?.projectCharacterId]);

  return (
    <div className={embedded ? 'flex flex-col gap-4' : 'flex h-full min-h-0 flex-col gap-4'}>
      {/* 顶部工具栏：左侧标题固定不缩，右侧工具组整体换行而不是把文字挤成竖排 */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-border/60 bg-card/80 px-6 py-4 shadow-sm backdrop-blur-sm">
        <div className="flex shrink-0 items-center gap-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary/70 shadow-lg shadow-primary/20">
            <Users className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="whitespace-nowrap text-lg font-bold text-foreground">角色资产</h1>
            <p className="whitespace-nowrap text-2xs text-muted-foreground">
              共 {stats.total} 个 · 草稿 {stats.draft} · 待审核 {stats.pending} · 已批准 {stats.approved}
            </p>
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 shrink-0 whitespace-nowrap rounded-xl border-amber-500/30 text-amber-500 hover:bg-amber-500/10"
            onClick={() => setShowCharacterLibrary(true)}
          >
            <BookOpen className="mr-1.5 h-3.5 w-3.5" />
            角色库
            <Badge variant="outline" className="ml-1.5 font-mono text-2xs">{projectCharacters.length}</Badge>
          </Button>
          <div className="h-8 w-px shrink-0 bg-border" />
          <StageModelPicker
            stage="characters"
            type="image"
            label="角色图模型"
            episodeId={episode.id}
          />
          {/* 嵌在「资产准备」页里时，一键生成由外层统一操作带提供，这里不重复出现 */}
          {!embedded && (
            <>
              <div className="h-8 w-px shrink-0 bg-border" />
              <Button
                type="button"
                size="sm"
                className="h-9 shrink-0 whitespace-nowrap rounded-xl bg-gradient-to-r from-primary to-primary/80 shadow-md shadow-primary/20"
                disabled={batchTargets.length === 0}
                onClick={() => setShowBatchGenerate(true)}
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                {batchWithImage > 0 ? '一键重出立绘' : '一键生成立绘'}
                <Badge variant="outline" className="ml-1.5 bg-white/20 font-mono text-2xs text-white">
                  {batchTargets.length}
                </Badge>
              </Button>
            </>
          )}
          {/* 分镜角色现在进页面自动补齐，工具栏不再摆「从分镜提取」；
              分镜改过、想重扫时用空态里的手动入口 */}
          <Button
            type="button"
            size="sm"
            className="h-9 shrink-0 whitespace-nowrap rounded-xl bg-gradient-to-r from-primary to-primary/80 shadow-md shadow-primary/20"
            onClick={() => setShowAddDialog(true)}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            手动添加
          </Button>
        </div>
      </div>

      {/* 缺设定提示：没有档案就没有外形，出图等于瞎编，先把话说明白 */}
      {charsMissingProfile.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-2.5">
          <p className="text-xs text-amber-600 dark:text-amber-400">
            {charsMissingProfile.length} 个角色还没有外形设定（
            {charsMissingProfile.slice(0, 4).map((c) => c.name).join('、')}
            {charsMissingProfile.length > 4 ? ' 等' : ''}
            ）。空设定生成出来的立绘只是模型随手编的脸，和剧本里的人对不上。
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto h-8 shrink-0 text-xs"
            disabled={fillingProfiles}
            onClick={() => void fillProfilesFromScript(charsMissingProfile.map((c) => c.name))}
          >
            {fillingProfiles ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
            {fillingProfiles ? '正在按剧本补设定' : '从剧本补全设定'}
          </Button>
        </div>
      )}

      {/* 完成状态提示 */}
      {allDone && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex shrink-0 items-center gap-4 rounded-2xl border border-success/30 bg-success/10 px-6 py-4"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-success/20">
            <CheckCircle2 className="h-5 w-5 text-success" />
          </div>
          <div className="flex-1">
            <div className="text-sm font-semibold text-success">角色资产已完成</div>
            <div className="text-2xs text-muted-foreground">全部 {stats.total} 个角色立绘已批准；道具/场景就在同一屏的页签里</div>
          </div>
          <Link to={`/comic/projects/${episode.projectId}/episodes/${episode.id}/assets?tab=props`}>
            <Button type="button" size="sm" className="h-9 rounded-xl bg-success hover:bg-success/90 text-success-foreground">
              查看道具资产
              <ChevronRight className="ml-1 h-3.5 w-3.5" />
            </Button>
          </Link>
        </motion.div>
      )}

      {/* 搜索栏 */}
      <div className="flex shrink-0 items-center gap-4">
        <div className="relative min-w-[240px] flex-1 max-w-md">
          <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索角色..."
            className="h-10 rounded-xl border-border/60 bg-card/80 pl-11 text-sm backdrop-blur-sm focus:border-primary/50 focus:ring-2 focus:ring-primary/20"
          />
        </div>
      </div>

      {/* 角色资产网格 */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {filteredChars.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-4">
            <div className="flex h-24 w-24 items-center justify-center rounded-3xl bg-muted/30">
              <Users className="h-12 w-12 text-muted-foreground/30" />
            </div>
            <div className="text-center">
              <p className="text-base font-semibold text-foreground">暂无角色资产</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {projectCharacters.length > 0
                  ? `角色库中有 ${projectCharacters.length} 个角色，可直接引用`
                  : '分镜里还没有可提取的角色，也可以手动添加'}
              </p>
            </div>
            <div className="flex gap-3">
              {projectCharacters.length > 0 && (
                <Button
                  type="button"
                  size="lg"
                  className="h-11 rounded-xl border-amber-500/30 bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 shadow-md shadow-amber-500/10"
                  onClick={() => setShowCharacterLibrary(true)}
                >
                  <BookOpen className="mr-2 h-4 w-4" />
                  从角色库引用
                </Button>
              )}
              {shotStats.length > 0 && (
                // 正常情况进页面就自动补齐了；这里只留给「分镜改过、想重扫」的场景
                <Button
                  type="button"
                  size="lg"
                  variant="outline"
                  className="h-11 rounded-xl"
                  onClick={handleReextract}
                >
                  <RefreshCw className="mr-2 h-4 w-4" />
                  重新扫描分镜
                </Button>
              )}
              <Button
                type="button"
                size="lg"
                variant="outline"
                className="h-11 rounded-xl"
                onClick={() => setShowAddDialog(true)}
              >
                <Plus className="mr-2 h-4 w-4" />
                手动添加
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            <AnimatePresence>
              {filteredChars.map((char) => (
                <CharacterGridCard
                  key={char.id}
                  char={char}
                  projectCharacter={projectCharacters.find((pc) => pc.name === char.name)}
                  shotCount={getShotCount(char.name)}
                  selected={selected.includes(char.id)}
                  generatingTask={getTaskByAsset(char.id)}
                  onSelect={() => handleCardClick(char.id)}
                  onToggleCheck={(checked) => toggleSelect(char.id, checked)}
                  onDelete={() => setPendingDelete(char.id)}
                />
              ))}
            </AnimatePresence>

            {/* 添加角色卡片 */}
            <motion.div
              whileHover={{ y: -4, scale: 1.02 }}
              className="group flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-border/60 bg-card/30 p-8 transition-all hover:border-primary/40 hover:bg-primary/5"
              onClick={() => setShowAddDialog(true)}
            >
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 transition-all group-hover:bg-primary/20 group-hover:scale-110">
                <Plus className="h-7 w-7 text-primary" />
              </div>
              <div className="text-center">
                <p className="text-sm font-semibold text-foreground">添加角色</p>
                <p className="mt-0.5 text-2xs text-muted-foreground">手动创建角色资产</p>
              </div>
            </motion.div>
          </div>
        )}
      </div>

      {/* 一键生成/重出立绘确认 */}
      <Dialog open={showBatchGenerate} onOpenChange={setShowBatchGenerate}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{batchWithImage > 0 ? '重新生成本集立绘' : '生成本集立绘'}</DialogTitle>
            <p className="text-2xs text-muted-foreground">
              按各角色当前档案组装提示词，逐个排队提交；已在生成中的角色会跳过。
            </p>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="rounded-xl border border-border/60 bg-muted/20 p-3 text-xs text-foreground">
              <div className="flex justify-between"><span>角色数</span><span className="font-mono">{batchTargets.length}</span></div>
              <div className="mt-1.5 flex justify-between"><span>其中已有立绘（会被覆盖）</span><span className="font-mono">{batchWithImage}</span></div>
              <div className="mt-1.5 flex justify-between text-muted-foreground">
                <span>预估费用</span><span className="font-mono">¥{(batchTargets.length * 0.06).toFixed(2)}</span>
              </div>
            </div>
            <div className="max-h-40 space-y-1 overflow-auto text-2xs text-muted-foreground">
              {batchTargets.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2">
                  <span className="truncate text-foreground">{c.name}</span>
                  <span>{c.imageUrl ? '重出' : '新生成'}</span>
                </div>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShowBatchGenerate(false)}>取消</Button>
            <Button
              type="button"
              className="bg-primary"
              onClick={async () => {
                const targets = [...batchTargets];
                setShowBatchGenerate(false);
                const results = await Promise.all(targets.map((c) => runGenerate(c.id)));
                const okCount = results.filter(Boolean).length;
                const failed = results.length - okCount;
                if (okCount === 0) toast.error(`${failed} 个立绘任务没有提交成功，原因见上面的提示`);
                else if (failed > 0) toast.warning(`已提交 ${okCount} 个立绘任务，${failed} 个没提交成功（原因见上面的提示）`);
                else toast.info(`已提交 ${okCount} 个立绘任务，可在卡片上查看进度`);
              }}
            >
              确认生成
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量操作栏 */}
      <AnimatePresence>
        {selected.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="flex shrink-0 items-center gap-4 rounded-2xl border border-primary/30 bg-primary/10 px-6 py-4 shadow-lg shadow-primary/10 backdrop-blur-sm"
          >
            <Checkbox
              checked={selected.length === filteredChars.length}
              onCheckedChange={(v) => setSelected(v ? filteredChars.map((c) => c.id) : [])}
              className="h-5 w-5 rounded-md border-2"
            />
            <div>
              <span className="text-sm font-semibold text-foreground">已选 {selected.length} 个角色</span>
              <span className="ml-2 text-2xs text-muted-foreground">预估费用 ¥{(selected.length * 0.06).toFixed(2)}</span>
            </div>
            <div className="ml-auto flex gap-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 rounded-xl"
                onClick={() => setSelected([])}
              >
                <X className="mr-1.5 h-3.5 w-3.5" />
                取消选择
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-9 rounded-xl bg-gradient-to-r from-primary to-primary/80 shadow-md shadow-primary/20"
                disabled={anyRunning}
                onClick={runBatch}
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                批量生成
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 详情抽屉 */}
      {showDrawer && current && (
        <CharacterDetailDrawer
          char={current}
          shotCount={getShotCount(current.name)}
          charShots={getCharShots(current.name)}
          shotStat={getShotStat(current.name)}
          generatingTask={generatingTask}
          imageModelId={imageModelId}
          imageModelName={imageModelName}
          statement={statement}
          setStatement={setStatement}
          projectCharacter={projectCharacters.find((pc) => pc.name === current.name)}
          onClose={() => setShowDrawer(false)}
          onGenerate={() => runGenerate(current.id)}
          onApprove={() => approveAsset(current.id, statement.trim())}
          onReject={() => rejectAsset(current.id, statement || '不符合预期')}
          onRevoke={() => revokeApproval(current.id, `撤销批准 v${current.currentVersion}`)}
          onToggleGlobal={() => toggleGlobal(current.id)}
          onUpdateDescription={handleUpdateDescription}
          onUpdatePrompt={handleUpdatePrompt}
          onSaveProfile={handleSaveProfile}
          onFillProfile={handleFillProfile}
          fillingProfile={fillingProfiles}
          profilePrompt={profilePrompt}
        />
      )}

      {/* 提取确认弹窗 */}
      <Dialog open={showExtractConfirm} onOpenChange={setShowExtractConfirm}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary/70 shadow-lg shadow-primary/20">
                <Users className="h-5 w-5 text-white" />
              </div>
              <div>
                <DialogTitle>从分镜提取角色</DialogTitle>
                <p className="text-2xs text-muted-foreground">
                  检测到分镜中有 {shotStats.length} 个角色，角色库中已有 {shotStats.filter((s) => projectCharacters.some((pc) => pc.name === s.name)).length} 个可引用
                </p>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto py-4">
            <div className="space-y-2 px-6">
              {shotStats.map((s) => {
                const libraryMatches = projectCharacters.filter((pc) => pc.name === s.name);
                const inEpisode = chars.some((c) => c.name === s.name);
                const selected = selectedExtractNames.has(s.name);
                const selectedLibId = selectedLibraryIdMap[s.name];
                const selectedLibChar = selectedLibId && selectedLibId !== 'new'
                  ? projectCharacters.find((pc) => pc.id === selectedLibId)
                  : null;

                return (
                  <div
                    key={s.name}
                    className={cn(
                      'rounded-xl border transition-all overflow-hidden',
                      selected ? 'border-primary/50 bg-primary/5' : 'border-border/40 bg-card/50',
                    )}
                  >
                    {/* 角色栏 */}
                    <div className="flex items-center gap-3 p-3">
                      <div
                        className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border-2 transition-colors"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedExtractNames((prev) => {
                            const next = new Set(prev);
                            if (next.has(s.name)) next.delete(s.name); else next.add(s.name);
                            return next;
                          });
                        }}
                      >
                        <div className={cn(
                          'flex h-full w-full items-center justify-center rounded transition-colors',
                          selected ? 'border-primary bg-primary' : 'border-transparent',
                        )}>
                          {selected && <Check className="h-3 w-3 text-white" />}
                        </div>
                      </div>
                      <div
                        className="min-w-0 flex-1 cursor-pointer"
                        onClick={() => {
                          setLibraryPickerName(s.name);
                          setShowAllLibraryInPicker(false);
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold">{s.name}</span>
                          {libraryMatches.length > 0 ? (
                            <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-600 text-2xs">
                              <BookOpen className="mr-1 h-2.5 w-2.5" />
                              角色库 {libraryMatches.length} 个档案
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="border-border/40 text-muted-foreground text-2xs">
                              新建角色
                            </Badge>
                          )}
                          {inEpisode && (
                            <Badge variant="outline" className="border-success/30 text-success text-2xs">已在本集</Badge>
                          )}
                        </div>
                        <p className="mt-0.5 text-2xs text-muted-foreground">
                          出场 {s.shotCount} 镜 · 覆盖 {s.sceneCount} 个场景
                          {selectedLibChar && ` · 已选：${selectedLibChar.identity || selectedLibChar.gender || '角色档案'}`}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground cursor-pointer"
                        onClick={() => {
                          setLibraryPickerName(s.name);
                          setShowAllLibraryInPicker(false);
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <DialogFooter className="flex items-center justify-between border-t border-border/60 px-6 py-3">
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedExtractNames(new Set(shotStats.map((s) => s.name)))}
              >
                全选
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedExtractNames(new Set())}
              >
                取消全选
              </Button>
              <span className="text-2xs text-muted-foreground">已选 {selectedExtractNames.size} 个</span>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowExtractConfirm(false)}>
                取消
              </Button>
              <Button
                type="button"
                size="sm"
                className="bg-gradient-to-r from-primary to-primary/80 shadow-md shadow-primary/20"
                onClick={confirmExtract}
                disabled={selectedExtractNames.size === 0}
              >
                确认提取
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 项目角色设定集选择弹窗 */}
      <Dialog open={libraryPickerName !== null} onOpenChange={(open) => !open && setLibraryPickerName(null)}>
        <DialogContent className="max-w-xl max-h-[80vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-amber-600 shadow-lg shadow-amber-500/20">
                <BookOpen className="h-5 w-5 text-white" />
              </div>
              <div>
                <DialogTitle>项目角色设定集</DialogTitle>
                <p className="text-2xs text-muted-foreground">
                  为「{libraryPickerName}」选择要引用的角色档案（同一角色可能有多个设定版本）
                </p>
              </div>
            </div>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto py-4">
            <div className="px-6">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-2xs font-medium text-muted-foreground">
                  {showAllLibraryInPicker
                    ? `全部角色库（${projectCharacters.length} 个档案，同名优先）`
                    : `同名匹配（${projectCharacters.filter((pc) => pc.name === libraryPickerName).length} 个档案）`}
                </p>
                {projectCharacters.length > projectCharacters.filter((pc) => pc.name === libraryPickerName).length && (
                  <button
                    type="button"
                    className="text-2xs text-primary hover:underline"
                    onClick={() => setShowAllLibraryInPicker(!showAllLibraryInPicker)}
                  >
                    {showAllLibraryInPicker ? '只看同名' : '查看全部角色库'}
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {(() => {
                  const sameName = projectCharacters.filter((pc) => pc.name === libraryPickerName);
                  const otherName = projectCharacters.filter((pc) => pc.name !== libraryPickerName);
                  const displayList = showAllLibraryInPicker ? [...sameName, ...otherName] : sameName;

                  return displayList.map((pc) => {
                    const isSelected = selectedLibraryIdMap[libraryPickerName || ''] === pc.id;
                    const isSameName = pc.name === libraryPickerName;
                    return (
                      <div
                        key={pc.id}
                        className={cn(
                          'cursor-pointer rounded-xl border p-3 transition-all',
                          isSelected ? 'border-amber-500/50 bg-amber-500/10' : 'border-border/40 hover:border-border/60',
                          !isSameName && 'opacity-70',
                        )}
                        onClick={() => {
                          if (libraryPickerName) {
                            setSelectedLibraryIdMap((prev) => ({ ...prev, [libraryPickerName]: pc.id }));
                            setSelectedExtractNames((prev) => {
                              const next = new Set(prev);
                              next.add(libraryPickerName);
                              return next;
                            });
                            setLibraryPickerName(null);
                            toast.success(`已选择引用「${pc.name}」的角色档案`);
                          }
                        }}
                      >
                        <div className="flex gap-3">
                          {/* 标准立绘预览 */}
                          <div className="h-20 w-14 shrink-0 overflow-hidden rounded-lg border border-border/40 bg-muted/30">
                            {pc.imageUrl ? (
                              <img src={pc.imageUrl} alt={pc.name} className="h-full w-full object-cover" />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center">
                                <User className="h-6 w-6 text-muted-foreground/40" />
                              </div>
                            )}
                          </div>
                          {/* 角色信息 */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <div className={cn(
                                'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                                isSelected ? 'border-amber-500 bg-amber-500' : 'border-border',
                              )}>
                                {isSelected && <Check className="h-3 w-3 text-white" />}
                              </div>
                              <span className="text-sm font-semibold truncate">{pc.name}</span>
                              {!isSameName && <Badge variant="outline" className="text-2xs border-border/40 text-muted-foreground shrink-0">不同名</Badge>}
                              {pc.imageStatus === 'generated' && <Badge variant="outline" className="text-2xs border-emerald-500/30 text-emerald-600 shrink-0">有立绘</Badge>}
                            </div>
                            {pc.identity && <p className="mt-0.5 ml-7 text-2xs text-muted-foreground truncate">{pc.identity}</p>}
                            <div className="mt-1.5 ml-7 grid grid-cols-2 gap-x-3 gap-y-0.5 text-2xs text-muted-foreground">
                              {pc.gender && <span>性别：{pc.gender}</span>}
                              {pc.age && <span>年龄：{pc.age}</span>}
                              {pc.hairstyle && <span className="truncate">发型：{pc.hairstyle}</span>}
                              {pc.eyeColor && <span>瞳色：{pc.eyeColor}</span>}
                              {pc.bodyType && <span>体型：{pc.bodyType}</span>}
                              {pc.clothingStyle && <span className="truncate">风格：{pc.clothingStyle}</span>}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  });
                })()}

                {/* 新建空白角色选项 */}
                <div
                  className={cn(
                    'cursor-pointer rounded-xl border border-dashed p-3 transition-all',
                    selectedLibraryIdMap[libraryPickerName || ''] === 'new' ? 'border-primary/50 bg-primary/5' : 'border-border/40 hover:border-border/60',
                  )}
                  onClick={() => {
                    if (libraryPickerName) {
                      setSelectedLibraryIdMap((prev) => ({ ...prev, [libraryPickerName]: 'new' }));
                      setSelectedExtractNames((prev) => {
                        const next = new Set(prev);
                        next.add(libraryPickerName);
                        return next;
                      });
                      setLibraryPickerName(null);
                      toast.success('已选择新建空白角色');
                    }
                  }}
                >
                  <div className="flex items-center gap-2">
                    <div className={cn(
                      'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                      selectedLibraryIdMap[libraryPickerName || ''] === 'new' ? 'border-primary bg-primary' : 'border-border',
                    )}>
                      {selectedLibraryIdMap[libraryPickerName || ''] === 'new' && <Check className="h-3 w-3 text-white" />}
                    </div>
                    <span className="text-sm font-semibold">新建空白角色</span>
                  </div>
                  <p className="mt-1.5 ml-7 text-2xs text-muted-foreground">不引用角色库，创建空白档案后手动填写设定</p>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="border-t border-border/60 px-6 py-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setLibraryPickerName(null)}>
              取消
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 添加角色弹窗 */}
      <AnimatePresence>
        {showAddDialog && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
              onClick={() => setShowAddDialog(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border/60 bg-card p-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-5 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-primary/70 shadow-lg shadow-primary/20">
                    <Plus className="h-5 w-5 text-white" />
                  </div>
                  <h3 className="text-lg font-bold text-foreground">手动添加角色</h3>
                </div>
                <button
                  type="button"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  onClick={() => setShowAddDialog(false)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="mb-2 block text-xs font-semibold text-foreground">角色名称 *</label>
                  <Input
                    value={newCharName}
                    onChange={(e) => setNewCharName(e.target.value)}
                    placeholder="如：李明、王芳"
                    className="h-10 rounded-xl border-border/60 bg-background/50 text-sm focus:border-primary/50 focus:ring-2 focus:ring-primary/20"
                    autoFocus
                  />
                </div>
                <div>
                  <label className="mb-2 block text-xs font-semibold text-foreground">角色描述</label>
                  <Textarea
                    value={newCharDesc}
                    onChange={(e) => setNewCharDesc(e.target.value)}
                    placeholder="描述角色的外貌、服装、性格等特征..."
                    className="min-h-[100px] resize-none rounded-xl border-border/60 bg-background/50 text-sm focus:border-primary/50 focus:ring-2 focus:ring-primary/20"
                  />
                </div>
              </div>
              <div className="mt-6 flex gap-3">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1 h-10 rounded-xl"
                  onClick={() => setShowAddDialog(false)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  className="flex-1 h-10 rounded-xl bg-gradient-to-r from-primary to-primary/80 shadow-md shadow-primary/20"
                  onClick={handleAddChar}
                >
                  <Plus className="mr-1.5 h-4 w-4" />
                  添加角色
                </Button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* 删除确认弹窗 */}
      <AnimatePresence>
        {pendingDelete && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
              onClick={() => setPendingDelete(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="fixed left-1/2 top-1/2 z-50 w-full max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border/60 bg-card p-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-destructive/10">
                  <Trash2 className="h-5 w-5 text-destructive" />
                </div>
                <h3 className="text-lg font-bold text-foreground">确认删除</h3>
              </div>
              <p className="mb-6 text-sm text-muted-foreground">
                确定要删除角色「{chars.find((c) => c.id === pendingDelete)?.name}」吗？此操作不可撤销，相关的生成结果和版本历史也会被删除。
              </p>
              <div className="flex gap-3">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1 h-10 rounded-xl"
                  onClick={() => setPendingDelete(null)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  className="flex-1 h-10 rounded-xl bg-destructive hover:bg-destructive/90 text-destructive-foreground"
                  onClick={() => handleDelete(pendingDelete)}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  确认删除
                </Button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* 项目级角色库弹窗 */}
      <AnimatePresence>
        {showCharacterLibrary && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/50 backdrop-blur-sm"
              onClick={() => setShowCharacterLibrary(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="fixed left-1/2 top-1/2 z-50 flex max-h-[80vh] w-full max-w-3xl -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border/60 bg-card shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-border/60 px-6 py-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 shadow-lg shadow-amber-500/20">
                    <BookOpen className="h-5 w-5 text-white" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-foreground">项目角色设定集</h3>
                    <p className="text-2xs text-muted-foreground">全剧通用角色设定 · 引用后单集可覆盖状态</p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 rounded-lg"
                  onClick={() => setShowCharacterLibrary(false)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="flex-1 overflow-y-auto p-6">
                {projectCharacters.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-muted/50">
                      <Users className="h-8 w-8 text-muted-foreground" />
                    </div>
                    <h4 className="text-sm font-medium text-foreground">项目角色库为空</h4>
                    <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                      前往项目详情页的「角色库」Tab 建立项目级角色设定，或后续从剧本批量提取
                    </p>
                    <Link to={`/comic/projects/${episode.projectId}`} target="_blank">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-4 rounded-xl"
                      >
                        前往项目角色库
                        <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Button>
                    </Link>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {projectCharacters.map((pc) => {
                      const isLinked = chars.some((c) => c.name === pc.name);
                      return (
                        <div
                          key={pc.id}
                          className="rounded-xl border border-border/60 bg-muted/20 p-4 transition-all hover:border-amber-500/40 hover:bg-amber-500/5"
                        >
                          <div className="flex items-start justify-between">
                            <div className="flex items-center gap-2">
                              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/20">
                                <User className="h-4 w-4 text-amber-500" />
                              </div>
                              <div>
                                <h4 className="text-sm font-semibold text-foreground">{pc.name}</h4>
                                <p className="text-2xs text-muted-foreground">{pc.identity || '未设置身份'}</p>
                              </div>
                            </div>
                            {isLinked ? (
                              <Badge variant="outline" className="border-success/30 bg-success/10 text-success text-2xs">
                                已引用
                              </Badge>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 rounded-lg text-2xs"
                                onClick={() => {
                                  // 引用项目级角色到单集
                                  const stableId = `${episode.id}-char-${pc.name.replace(/\s+/g, '-')}`;
                                  const built = buildCharacterPrompt(pc.name, pc);
                                  const prompt = built.prompt;
                                  upsertAssets([{
                                    id: stableId,
                                    projectId: episode.projectId,
                                    episodeId: episode.id,
                                    kind: 'character' as const,
                                    name: pc.name,
                                    description: `引用自项目角色库：${pc.identity || ''}`,
                                    scope: 'episode' as const,
                                    sourceScene: '项目角色库引用',
                                    status: 'DRAFT' as const,
                                    imageUrl: pc.imageUrl || undefined,
                                    currentVersion: 1,
                                    versions: [{
                                      version: 1,
                                      prompt,
                                      negativePrompt: built.negativePrompt,
                                      sha256: '',
                                      status: 'DRAFT' as const,
                                      createdAt: Date.now(),
                                    }],
                                    prompt,
                                    negativePrompt: built.negativePrompt,
                                    model: '',
                                    stale: false,
                                    createdAt: Date.now(),
                                  }]);
                                  toast.success(`已引用角色「${pc.name}」到本集`);
                                }}
                              >
                                <Link2 className="mr-1 h-3 w-3" />
                                引用
                              </Button>
                            )}
                          </div>
                          <div className="mt-3 space-y-1 text-2xs text-muted-foreground">
                            <div className="flex gap-1">
                              <span className="shrink-0 text-muted-foreground/60">外貌：</span>
                              <span className="truncate">
                                {[pc.hairColor, pc.hairstyle, pc.eyeColor && `${pc.eyeColor}眼睛`].filter(Boolean).join('，') || '未设置'}
                              </span>
                            </div>
                            <div className="flex gap-1">
                              <span className="shrink-0 text-muted-foreground/60">服装：</span>
                              <span className="truncate">
                                {[pc.top, pc.bottom, pc.clothingStyle].filter(Boolean).join('，') || '未设置'}
                              </span>
                            </div>
                            <div className="flex gap-1">
                              <span className="shrink-0 text-muted-foreground/60">性格：</span>
                              <span className="truncate">{pc.personality || '未设置'}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-border/60 px-6 py-3">
                <p className="text-2xs text-muted-foreground">
                  项目级设定为全剧通用，单集引用后可在详情中覆盖本集状态（情绪/受伤/换装等）
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-xl"
                  onClick={() => setShowCharacterLibrary(false)}
                >
                  关闭
                </Button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-3 py-1.5">
      <span className="w-16 shrink-0 text-2xs text-muted-foreground">{label}</span>
      <span className="flex-1 text-2xs text-foreground">{value || '—'}</span>
    </div>
  );
}
