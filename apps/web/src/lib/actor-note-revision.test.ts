import { describe, expect, it } from 'vitest';
import type { ShotPlan } from '@/types/shot-planning';
import { actorNoteScope, compileActorNote } from './actor-note-revision';
import { strategyNoteScope } from './strategy-note-revision';

function fixture() {
  return { spatialProposal: { blocking: { groups: [{ groupIndex: 1, actors: [
    { name: '周远', note: '旧说明', openingSiteId: 'A1', endingSiteId: 'A1', sourceIds: ['s1'] },
    { name: '林夏', note: '走向街道', openingSiteId: 'A2', endingSiteId: 'A3', sourceIds: ['s2'] },
  ] }] }, framing: { groups: [] } } } as unknown as ShotPlan;
}
const scope = { groupIndex: 1, actorName: '周远' };
const patch = { version: 'actor-note-patch-v1', ...scope, note: '留在门内，右手保持持相片。' };

describe('人物说明定向修订', () => {
  it('只替换唯一指定人物说明，保留其他字段和原对象', () => {
    const previous = fixture(), before = JSON.stringify(previous);
    const next = compileActorNote(JSON.stringify(patch), previous, scope);
    expect(next.groups[0].actors[0]).toEqual({ ...previous.spatialProposal!.blocking.groups[0].actors[0], note: patch.note });
    expect(next.groups[0].actors[1]).toBe(previous.spatialProposal!.blocking.groups[0].actors[1]);
    expect(JSON.stringify(previous)).toBe(before);
  });
  it('只接受明确唯一范围，不与策略说明冲突', () => {
    const feedback = '仅修订第1镜的人物说明【周远】。移除其他人的动作';
    expect(actorNoteScope(fixture(), feedback)).toEqual(scope);
    expect(strategyNoteScope(fixture(), feedback)).toBeUndefined();
    expect(actorNoteScope(fixture(), '调整人物说明')).toBeUndefined();
    for (const feedback of ['仅修订第2镜的人物说明【周远】', '仅修订第1镜的人物说明【路人】', '仅修订第1镜的人物说明']) {
      expect(() => actorNoteScope(fixture(), feedback)).toThrow();
    }
  });
  it('拒绝越权字段、错误人物及重复人物', () => {
    for (const value of [{ ...patch, openingSiteId: 'A2' }, { ...patch, actorName: '林夏' }, { ...patch, groupIndex: 2 }, { ...patch, note: ' ' }]) {
      expect(() => compileActorNote(JSON.stringify(value), fixture(), scope)).toThrow();
    }
    const p = fixture();
    p.spatialProposal!.blocking.groups[0].actors.push(p.spatialProposal!.blocking.groups[0].actors[0]);
    expect(() => compileActorNote(JSON.stringify(patch), p, scope)).toThrow();
  });
});
