/** 画面取景计划不改变剧情世界状态；空名单表示明确的无人空镜。 */
export interface StoryboardEndPlan {
  visibleCharacters: string[];
  framing: string;
}

/** 分镜图为人工选择的画面依据；不替代生产静帧、视频或镜头事实源。 */
export interface StoryboardFrame {
  assetId: string;
  url: string;
  sha256: string;
  name: string;
}

/** 用户选择的单时点参考；绑定事实/摄影，不代表画面或物理可拍性已审核。 */
export interface StoryboardFrameReferenceSet {
  shotToken: string;
  sceneName: string;
  layout: StoryboardFrame;
  material?: StoryboardFrame;
  /** 缺省为旧版构图/材质成对替换；新模式保留场景和项目风格参考。 */
  mode?: 'composition';
  confirmed?: boolean;
  instruction?: string;
}

export interface StoryboardFrameReferencePlan {
  start?: StoryboardFrameReferenceSet;
  end?: StoryboardFrameReferenceSet;
}

export interface StoryboardRevision {
  id: string;
  createdAt: number;
  reason: string;
  shotToken: string;
  start: StoryboardFrame;
  end?: StoryboardFrame;
  /** 单帧修订的来源；修改开拍图时不复制旧结束图。 */
  edit?: { intentId: string; baseRevisionId: string; pose: 'start' | 'end' };
  generated?: { modelCode: string; taskIds: string[]; missingReferences: string[]; context?: Pick<StoryboardGeneration, 'style' | 'aspectRatio' | 'references' | 'sceneLook' | 'sceneAnchor' | 'endPlan' | 'frameReferences'> };
}

export interface StoryboardRegion { x: number; y: number; width: number; height: number }

export interface StoryboardEditIntent {
  id: string;
  createdAt: number;
  baseRevisionId: string;
  shotToken: string;
  basisToken: string;
  pose: 'start' | 'end';
  original: StoryboardFrame;
  annotated: StoryboardFrame;
  region: StoryboardRegion;
  instruction: string;
  preserve: string;
  modelCode: string;
  aspectRatio: string;
  context?: NonNullable<StoryboardRevision['generated']>['context'];
  missingReferences?: string[];
  frame: StoryboardGenerationFrame;
  candidateRevisionId?: string;
}

export interface StoryboardGenerationFrame {
  requestId: string;
  prompt: string;
  status: 'ready' | 'submitting' | 'running' | 'succeeded' | 'failed' | 'unknown';
  taskId?: string;
  frame?: StoryboardFrame;
  error?: string;
}

export interface StoryboardGeneration {
  id: string;
  createdAt: number;
  shotToken: string;
  modelCode: string;
  aspectRatio: string;
  style: string;
  sceneLook?: import('./index').SceneLookBinding;
  sceneAnchor?: { shotId: string; revisionId: string };
  endPlan?: StoryboardEndPlan;
  frameReferences?: StoryboardFrameReferencePlan;
  reason: string;
  references: { url: string; kind: string; name: string; assetId?: string; version?: number; revision?: string }[];
  missingReferences: string[];
  start: StoryboardGenerationFrame;
  end: StoryboardGenerationFrame;
  published?: boolean;
}

export interface StoryboardDecision {
  token: string;
  approvedAt: number;
  status?: 'rejected';
  reason?: string;
}

export interface StoryboardReview {
  revisions: StoryboardRevision[];
  /** 缺省兼容旧版最后版本；显式ID无效时不回退另一幅图。 */
  selectedRevisionId?: string;
  editIntent?: StoryboardEditIntent;
  editHistory?: StoryboardEditIntent[];
  endPlan?: StoryboardEndPlan;
  frameReferences?: StoryboardFrameReferencePlan;
  designDraft?: { registry: import('./prop-continuity').PropRegistry };
  generation?: StoryboardGeneration;
  generationHistory?: StoryboardGeneration[];
  facts?: StoryboardDecision;
  composition?: StoryboardDecision;
  outgoingCut?: StoryboardDecision;
}
