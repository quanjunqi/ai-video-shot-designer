import type { ShotCard, UnitItem } from './index';
import type { SceneSpatialLayout, ShotSpatialRoute, SharedSpatialBinding, SpatialReference } from '@/lib/scene-spatial';
import type { ActionCheck } from '@/lib/shot-action-evidence';
import type { ShotRevisionComparison } from '@/lib/shot-revision';
import type { ShotSpatialProposal } from '@/lib/shot-spatial-proposal';
import type { ShotTimingPlan } from '@/lib/shot-timing';
import type { StrategyCameraIntent } from '@/lib/strategy-camera-intent';
import type { PrevisConditions } from '@/lib/conditional-previs';

export interface ShootingStrategy {
  cameraContract?: 'camera-intent-v1';
  spatialLayout?: SceneSpatialLayout;
  scenes: { sceneId: string; viewpoint: string; informationOrder: string; performanceRhythm: string; coverage: string; cutPolicy: string }[];
  coveragePlan?: { sourceIds: string[]; observationRefs?: string[]; cutInReason: string; cameraStart: string; cameraEnd: string; route: string; occlusion: string; cameraIntent?: StrategyCameraIntent }[];
}

export interface ShotPlanReview {
  actionChecks?: ActionCheck[];
  inputKey: string;
  shotChecks: { shotIndex: number; sourceQuote: string; openingSpace: string; endingSpace: string; expectedOpeningSceneId: string; expectedEndSceneId: string;
    cameraFeasible: boolean; stateConsistent: boolean; cutJustified: boolean; firstAction: string; stateContinuity: string; cameraVisibility: string; cutNecessity: string }[];
  checks: { category: 'facts' | 'orientation' | 'props' | 'sound' | 'visibility' | 'strategy'; passed: boolean; evidence: string }[];
  issues: { shotIndex: number; category: string; description: string; sourceQuote: string }[];
}

export interface PlannedShot {
  timingPlan?: ShotTimingPlan;
  spatialRoute?: ShotSpatialRoute;
  spatialBinding?: SharedSpatialBinding;
  sourceIds: string[];
  observationRefs?: string[];
  sourceLocations?: { sourceId: string; sceneId: string }[];
  screenAction?: string;
  openingSceneId: string;
  endSceneId: string;
  narrativeBeat: string;
  purpose: string;
  audienceInfo: string;
  visualFocus: string;
  cutReason: string;
  durationSeconds: number;
  timingReason: string;
  camera: ShotCard['camera'];
}

export interface ShotPlan {
  previsConditions?: PrevisConditions;
  spatialProposal?: ShotSpatialProposal;
  spatialReferences?: SpatialReference[];
  spatialApproval?: string;
  id: string;
  createdAt: string;
  modelCode: string;
  basis: string;
  sourceExcerpts: { id: string; text: string; kind: string; speaker?: string; tone?: string }[];
  shots: PlannedShot[];
  strategy?: ShootingStrategy;
  review?: ShotPlanReview;
  revision?: { previousPlanId: string; feedback: string; comparison?: ShotRevisionComparison };
}

export interface ShotPlanningState {
  candidate?: ShotPlan;
  candidateHistory?: ShotPlan[];
  applied?: ShotPlan;
  history: { at: string; plan?: ShotPlan; cards: ShotCard[]; units?: UnitItem[] }[];
}
