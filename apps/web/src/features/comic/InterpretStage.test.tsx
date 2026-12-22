import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { api, ApiError } from '@/lib/api/client';
import { buildEpisodesFromCandidates } from '@/mocks/episodes';
import { startInterpretation } from '@/hooks/useInterpretFlow';
import InterpretStage from './InterpretStage';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { buildInterpretation } from '@/mocks/assets';
import { useProjectStore } from '@/stores/useProjectStore';
import { INITIAL_PROJECTS } from '@/mocks/projects';

vi.mock('@/lib/api/client', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...original, api: { ...original.api, runModelTest: vi.fn() } };
});
vi.mock('@/hooks/useInterpretFlow', () => ({
  useInterpretFlow: () => ({ steps: [] }), INTERPRET_STEPS: ['解读'],
  stashRealDirectorNote: vi.fn(), stashRealDirectorInterpretation: vi.fn(), startInterpretation: vi.fn(),
}));
vi.mock('@/features/comic/useGatewayModels', () => ({ useStageModel: () => ({ code: 'kimi-k3' }) }));
vi.mock('@/features/comic/StageModelPicker', () => ({ default: () => null }));
vi.mock('@/features/comic/ScriptReview', () => ({ default: () => null }));

const initialProjects = useProjectStore.getState().projects;
beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.restoreAllMocks(); useProjectStore.setState({ projects: initialProjects }); });

function renderStage() {
  const episode = buildEpisodesFromCandidates('failure-test', [{ index: 1, title: '末班灯', summary: '', span: { start: 0, end: 50 } }])[0];
  return render(<MemoryRouter><InterpretStage projectId="failure-test" episode={{ ...episode, scriptChecked: true, scriptDraft: '许宁：里面还有人？' }} /></MemoryRouter>);
}

describe('导演解读失败反馈', () => {
  it('实际模型请求包含当前项目的美术设定', async () => {
    useProjectStore.setState({ projects: [{
      ...INITIAL_PROJECTS[0], id: 'failure-test',
      projectLook: { revision: 2, name: '自然暖灰', template_id: 'anime', template_version: '1',
        prompt: '室外中性偏冷散射光，室内柔和暖白灯。', requirements: '不将整幅染橙。' },
    }] });
    vi.mocked(api.runModelTest).mockResolvedValue({ ok: true, run: { status: 200, duration: '1ms', extracted: { 'choices.0.message.content': '' } } });
    renderStage();
    fireEvent.click(screen.getByRole('button', { name: '确认并生成解读' }));
    await waitFor(() => expect(api.runModelTest).toHaveBeenCalledTimes(1));
    const runtime = vi.mocked(api.runModelTest).mock.calls[0][1];
    expect(runtime.messages?.[0].content).toContain('【项目画风 v2】');
    expect(runtime.messages?.[0].content).toContain('室外中性偏冷散射光，室内柔和暖白灯。');
    expect(runtime.messages?.[0].content).toContain('不将整幅染橙。');
    await screen.findByRole('alert');
  });
  it('保留真实错误与计费核实提示，不自动重发或启动伪任务', async () => {
    vi.mocked(api.runModelTest).mockRejectedValue(new ApiError(502, { code: 'UPSTREAM_ERROR', message: '上游连接失败或响应中断。' }));
    renderStage();
    fireEvent.click(screen.getByRole('button', { name: '确认并生成解读' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('UPSTREAM_ERROR');
    expect(alert).toHaveTextContent('上游连接失败或响应中断');
    expect(alert).toHaveTextContent('请求可能已被受理');
    expect(screen.getByRole('button', { name: '重新生成解读（新增调用）' })).toBeEnabled();
    await waitFor(() => expect(api.runModelTest).toHaveBeenCalledTimes(1));
    expect(startInterpretation).not.toHaveBeenCalled();
  });

  it('空输出停在错误状态，不进入解读产物整理', async () => {
    vi.mocked(api.runModelTest).mockResolvedValue({ ok: true, run: { status: 200, duration: '1ms', extracted: { 'choices.0.message.content': '' } } });
    renderStage();
    fireEvent.click(screen.getByRole('button', { name: '确认并生成解读' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('内容为空或过短');
    expect(startInterpretation).not.toHaveBeenCalled();
    expect(api.runModelTest).toHaveBeenCalledTimes(1);
  });
});

describe('解读确认保存', () => {
  it('保存未完成时禁止重复确认，保存失败留在当前页并显示错误', async () => {
    const episode = buildEpisodesFromCandidates('confirmation-test', [{ index: 1, title: '末班灯', summary: '', span: { start: 0, end: 50 } }])[0];
    const ready = { ...episode, scriptDraft: '许宁：里面还有人？', interpretation: buildInterpretation(episode) };
    useEpisodeStore.setState({ episodes: [ready] });
    let rejectSave: (reason: Error) => void = () => {};
    const saved = new Promise<void>((_resolve, reject) => { rejectSave = reject; });
    const save = vi.spyOn(useEpisodeStore.getState(), 'saveToServer').mockReturnValue(saved);
    vi.spyOn(api, 'updateEpisode').mockRejectedValue(new Error('fixture unavailable'));
    render(<MemoryRouter><InterpretStage projectId="confirmation-test" episode={ready} /></MemoryRouter>);
    const confirm = screen.getByRole('button', { name: '确认解读' });
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    expect(save).toHaveBeenCalledTimes(1);
    rejectSave(new Error('保存连接中断'));
    expect(await screen.findByRole('alert')).toHaveTextContent('确认未保存：保存连接中断');
    expect(confirm).toBeEnabled();
    expect(useEpisodeStore.getState().getEpisode(ready.id)?.interpretationConfirmed).toBe(false);
  });

  it('已有旧事实标签时仍从原文展示真实对白和场次数量', () => {
    const episode = buildEpisodesFromCandidates('facts-test', [{ index: 1, title: '末班灯', summary: '', span: { start: 0, end: 50 } }])[0];
    const interp = buildInterpretation(episode);
    interp.rawFacts = [{ label: 'DLG 对白', text: '旧缓存' }];
    render(<MemoryRouter><InterpretStage projectId="facts-test" episode={{ ...episode, scriptDraft: '人物：许宁，28岁女性\n场次1：走廊，夜，室内。\n许宁：里面还有人？', interpretation: interp }} /></MemoryRouter>);
    fireEvent.mouseDown(screen.getByRole('tab', { name: '原文与事实' }), {button:0,ctrlKey:false});
    expect(screen.getByText('许宁：里面还有人？')).toBeInTheDocument();
    expect(screen.queryByText('旧缓存')).not.toBeInTheDocument();
    expect(screen.getByText('场次清单（1 场）')).toBeInTheDocument();
  });
});
