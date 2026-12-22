import type { DirectorInterpretation, PromptRuleTemplate } from '@/types';

export function directorRuleSnapshot(rule?: PromptRuleTemplate): DirectorInterpretation['ruleSnapshot'] {
  return rule && { id: rule.id, version: rule.version, name: rule.name, content: rule.content };
}

export function directorRuleCurrent(director: DirectorInterpretation | undefined, selected?: PromptRuleTemplate) {
  const before = director?.ruleSnapshot, after = directorRuleSnapshot(selected);
  return before?.id === after?.id && before?.version === after?.version && before?.name === after?.name && before?.content === after?.content;
}

export function assertDirectorRuleCurrent(director: DirectorInterpretation | undefined, selected?: PromptRuleTemplate) {
  if (!directorRuleCurrent(director, selected)) throw new Error('所选导演规则与本次解读不一致或旧解读未记录规则，请先按所选规则重新解读');
}
