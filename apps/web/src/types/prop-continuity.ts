export interface PropIdentity {
  id: string;
  name: string;
  aliases: string[];
  appearance: string;
  appearanceFacts: string[];
  evidence: string[];
  /** 旧身份表未分类时保守要求独立参考；重新识别后明确归属。 */
  assetRole?: 'prop' | 'scene' | 'wardrobe';
  usageRoles?: ('prop' | 'scene' | 'wardrobe')[]; // 同一实体在剧情中的用途，不复制身份
  usageEvidence?: { role: 'prop' | 'scene' | 'wardrobe'; sourceQuote: string }[];
  evidenceLineIds?: string[];
}

export interface PropRegistry {
  sourceHash: string;
  schemaVersion?: 2;
  props: PropIdentity[];
}

export interface PropState {
  propId: string;
  holder: string;
  hand: 'left' | 'right' | 'both' | 'none';
  placement: 'hand' | 'worn' | 'surface' | 'container';
  position: string;
  activity: 'on' | 'off' | 'blocked' | 'na';
  enclosure: 'open' | 'closed' | 'na';
  integrity: 'intact' | 'torn' | 'broken';
  detail: string;
}

export interface PropChange {
  propId: string;
  sourceQuote: string;
  after: PropState;
}

export interface PropContinuity {
  registry: PropRegistry;
  carried: PropState[];
  priorSceneId?: string;
  priorEndScene?: string;
  inheritedStart?: string[];
  /** 换场原文明确重建的开拍状态，仍须独立原文复核其语义。 */
  openingEvidence?: { propId: string; sourceQuote: string }[];
  before: PropState[];
  changes: PropChange[];
  /** 包含未在当前镜头展示的已知道具，避免离镜后状态丢失。 */
  after: PropState[];
}
