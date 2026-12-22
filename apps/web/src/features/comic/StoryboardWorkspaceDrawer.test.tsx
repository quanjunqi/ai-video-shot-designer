import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { videoCard } from '@/lib/__fixtures__/video';
import { shotReviewToken } from '@/lib/storyboard-review';
import type { useStoryboardReview } from './useStoryboardReview';
import { StoryboardWorkspaceDrawer } from './StoryboardWorkspaceDrawer';

function setup() {
  const card = videoCard();
  card.storyboardReview = { revisions: [], frameReferences: { start: {
    shotToken: shotReviewToken(card, '原文'), sceneName: card.refs.scene!,
    layout: { assetId: 'ast_layout', url: '/api/v1/assets/ast_layout/content', sha256: 'a'.repeat(64), name: '构图.png' },
    mode: 'composition', confirmed: true,
  } } };
  const saveFrameReferences = vi.fn().mockResolvedValue(true);
  const editor = { busy: false, state: { status: 'idle' }, preview: { status: 'error', message: '缺少结束状态，不能编译' }, saveFrameReferences } as unknown as ReturnType<typeof useStoryboardReview>;
  return { panel: 'references' as const, card, source: '原文', editor, onClose: vi.fn(), saveFrameReferences };
}

describe('参考与提示词面板', () => {
  it('保存须重新确认，补充说明或文件变化撤销确认', async () => {
    const props = setup();
    render(<StoryboardWorkspaceDrawer {...props} />);
    const save = screen.getByRole('button', { name: '保存起始参考方案' });
    expect(save).toBeDisabled();
    const confirm = screen.getByRole('checkbox', { name: /我已核对起始构图/ });
    fireEvent.click(confirm);
    expect(save).toBeEnabled();
    fireEvent.change(screen.getByLabelText('补充说明（可选）'), { target: { value: '保留远侧肩带' } });
    expect(save).toBeDisabled();
    fireEvent.click(confirm);
    fireEvent.change(screen.getAllByLabelText('构图参考图')[0], { target: { files: [new File(['a'], 'layout.png', { type: 'image/png' })] } });
    expect(save).toBeDisabled();
    fireEvent.click(confirm);
    fireEvent.click(save);
    await waitFor(() => expect(props.saveFrameReferences).toHaveBeenCalledOnce());
    expect(props.saveFrameReferences.mock.calls[0][2]).toEqual({ confirmed: true, instruction: '保留远侧肩带' });
  });
  it('原文变化后旧确认失效，基础模式显式保存才清除已存构图', async () => {
    const props = setup();
    const view = render(<StoryboardWorkspaceDrawer {...props} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /我已核对起始构图/ }));
    view.rerender(<StoryboardWorkspaceDrawer {...props} source="变化的原文" />);
    expect(screen.getByRole('button', { name: '保存起始参考方案' })).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: '基础参考' })[0]);
    expect(props.saveFrameReferences).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存为基础参考' }));
    await waitFor(() => expect(props.saveFrameReferences).toHaveBeenCalledWith('start'));
  });
  it('未知任务锁定参考，预览编译错误可见而不显示伪造请求', () => {
    const props = setup();
    props.card.storyboardReview!.generation = { start: { status: 'unknown' }, end: { status: 'ready' } } as unknown as NonNullable<typeof props.card.storyboardReview>['generation'];
    render(<StoryboardWorkspaceDrawer {...props} />);
    expect(screen.getAllByRole('button', { name: '补充构图参考' })[0]).toBeDisabled();
    expect(screen.getByText('原图片任务进行中或提交未知，请先查询原任务。')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('缺少结束状态，不能编译');
  });
});
