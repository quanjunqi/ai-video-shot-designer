/** 发声方式独立于视觉在场：OS角色可以入镜，但这句不能配现场口型。 */
export function dialogueSource(speaker: string, tone = ''): 'onscreen' | 'offscreen' | 'inner' {
  const note = `${speaker} ${tone}`;
  if (/内心|心声|(?:^|[^a-z])O\.?S\.?(?=$|[^a-z])/i.test(note)) return 'inner';
  if (/手机语音|电话声|电话音|电话中|录音|门内声|门外声|画外|场外|旁白|off[ -]?screen|voice[ -]?over|(?:^|[^a-z])V\.?O\.?(?=$|[^a-z])/i.test(note)) return 'offscreen';
  return 'onscreen';
}
