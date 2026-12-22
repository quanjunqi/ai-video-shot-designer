import type { ExecutionTarget, Shot, ShotCard, UnitItem } from './index';

export interface ExecutionPart {
  sourceIds: string[];
  durationSeconds: number;
  timingReason: string;
  timing: { sourceIds: string[]; seconds: number }[];
  endPose: string;
  endCharacters: { name: string; facing: string; headFacing: string; gaze: string; bodyState: string; emotion: string }[];
}

/** A generation boundary within one physical shot, never an editorial cut. */
export interface ExecutionSplitPlan {
  id: string;
  source: string;
  cardId: string;
  basis: string;
  capacity: number;
  parts: ExecutionPart[];
  reviewKey?: string;
  previousProduction?: Shot;
  previousUnit?: UnitItem;
}

export interface ExecutionSlice { plan: ExecutionSplitPlan; partIndex: number }

export interface SplitTextRequest {
  id: string;
  stage: 'planning' | 'review';
  prompt: string;
  status: 'submitting' | 'returned' | 'unknown';
  response?: string;
  gatewayRequestId?: string;
  error?: string;
}

export interface ContinuationSource {
  previousShotId: string;
  videoUrl: string;
  tailFrameUrl: string;
  sourcePrompt: string;
  referenceSource: string;
}

export interface VideoPromptPreparation {
  id: string;
  basis: string;
  prompt: string;
  status: 'submitting' | 'returned' | 'unknown';
  response?: string;
  error?: string;
  gatewayRequestId?: string;
}

export type SplitCharacter = ExecutionPart['endCharacters'][number];
export type ExecutionEpisode = { directing?: ShotCard[]; executableUnits?: UnitItem[]; executionTarget?: ExecutionTarget };
