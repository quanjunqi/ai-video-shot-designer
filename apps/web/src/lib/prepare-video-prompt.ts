import { api } from '@/lib/api/client';
import { resolvePromptContract } from '@/lib/prompt-contract';
import { compileH3EnglishPrompt } from '@/lib/h3-english-prompt';
import { assertH3PayloadContract } from './h3-mode-contract';
import type { buildProductionVideoRequest } from '@/lib/production-video';

/** Explicit preflight via BFF/execution; a failed rewrite never falls back to the source draft. */
export async function prepareVideoPrompt(payload: ReturnType<typeof buildProductionVideoRequest>, textModelCode: string, readText?: (instruction: string) => Promise<string>) {
  if (resolvePromptContract(payload.modelId).id !== 'minimax-h3') return payload;
  assertH3PayloadContract(payload.input);
  const prompt = await compileH3EnglishPrompt(payload.input.prompt, async instruction => {
    if (readText) return readText(instruction);
    if (!textModelCode) throw new Error('没有可用文本模型整理英文拍摄指令，视频尚未提交');
    const response = await api.runModelTest(textModelCode, { messages: [{ role: 'user', content: instruction }] });
    if (!response.ok) throw new Error('英文拍摄指令调用未成功，请核对调用记录；视频尚未提交');
    const content = response.run?.extracted?.['choices.0.message.content'];
    if (typeof content !== 'string' || !content.trim()) throw new Error('文本模型没有返回英文拍摄指令，视频尚未提交');
    return content;
  });
  const compiled = { ...payload, input: { ...payload.input, prompt } };
  assertH3PayloadContract(compiled.input);
  return compiled;
}
