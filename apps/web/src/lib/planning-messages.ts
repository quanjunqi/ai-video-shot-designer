/** The published text contract allows 32 ordered messages, with at most
 * 32,000 characters each. Keep headroom and preserve every prompt character;
 * message boundaries are transport boundaries, never new review stages. */
export function planningMessages(prompt: string): { role: 'user'; content: string }[] {
  const limit = 30000, maxMessages = 32;
  const messages: { role: 'user'; content: string }[] = [];
  let rest = prompt;
  while (rest.length > limit) {
    const newline = rest.lastIndexOf('\n', limit - 1);
    let end = newline >= limit / 2 ? newline + 1 : limit;
    // Do not split a UTF-16 surrogate pair when no nearby line break exists.
    if (/[\uD800-\uDBFF]/.test(rest[end - 1]) && /[\uDC00-\uDFFF]/.test(rest[end])) end--;
    messages.push({ role: 'user', content: rest.slice(0, end) });
    rest = rest.slice(end);
    if (messages.length >= maxMessages) throw new Error('规划审阅输入超过消息数量契约，请缩小本次规划范围；未截断证据');
  }
  messages.push({ role: 'user', content: rest });
  return messages;
}
