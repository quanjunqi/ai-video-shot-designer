import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StoryboardApprovalDialog } from './StoryboardApprovalDialog';
import { ShotEditDialog } from './ShotEditDialog';
import { videoCard } from '@/lib/__fixtures__/video';
import { shotReviewToken } from '@/lib/storyboard-review';
function setup() {
  const card = videoCard(); const frame = { assetId: 'a', url: '/a', sha256: 'a', name: '图' };
  card.storyboardReview = { revisions: [{ id: 'r', shotToken: shotReviewToken(card, '原文'), createdAt: 0, reason: '测试', start: frame, end: frame }] };
  const editor = { state: { status: 'idle' as const }, busy: false, saveShot: vi.fn().mockResolvedValue(true), refresh: vi.fn() };
  return { card, editor, onClose: vi.fn(), source: '原文', isCurrent: () => true };
}
describe('统一审核与调度编辑', () => {
  it('场尾仍须分别勾选剧情和画面，通过后保留版本并保存独立凭据', async () => {
    const props = setup(); render(<StoryboardApprovalDialog {...props} mode="approve" />);
    const checks = screen.getAllByRole('checkbox');
    fireEvent.click(checks[0]); expect(screen.getByRole('button', { name: '确认通过' })).toBeDisabled();
    fireEvent.click(checks[1]); fireEvent.click(screen.getByRole('button', { name: '确认通过' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    const saved = props.editor.saveShot.mock.calls[0][0];
    expect(saved.storyboardReview.revisions).toEqual(props.card.storyboardReview!.revisions);
    expect(saved.storyboardReview.facts.token).not.toBe(saved.storyboardReview.composition.token);
    expect(saved.status).toBe('USER_APPROVED');
  });
  it('弹窗打开后原文变化，原勾选不能批准新依据', () => {
    const props = setup(); const { rerender } = render(<StoryboardApprovalDialog {...props} mode="approve" />);
    fireEvent.click(screen.getAllByRole('checkbox')[0]); fireEvent.click(screen.getAllByRole('checkbox')[1]);
    rerender(<StoryboardApprovalDialog {...props} source="已变化" mode="approve" />);
    expect(screen.getByRole('button', { name: '确认通过' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('核对期间依据已变化');
    expect(props.editor.saveShot).not.toHaveBeenCalled();
  });
  it('回读未知时不能再次保存，弹窗内可重新读取', () => {
    const props = setup(); render(<StoryboardApprovalDialog {...props} mode="reject" editor={{ ...props.editor, busy: true, state: { status: 'unknown', message: '回读未确认' } }} />);
    expect(screen.getByRole('button', { name: '保存问题' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '重新读取镜头' })); expect(props.editor.refresh).toHaveBeenCalledOnce();
  });
  it('同值编辑不写入；实际改动保存草稿并保留图像与对白', async () => {
    const props = setup(); const { unmount } = render(<ShotEditDialog {...props} />);
    fireEvent.click(screen.getByRole('button', { name: '保存本镜' })); expect(props.editor.saveShot).not.toHaveBeenCalled(); expect(props.onClose).toHaveBeenCalledOnce();
    unmount(); props.onClose.mockClear(); render(<ShotEditDialog {...props} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: '时长（秒）' }), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: '保存本镜' }));
    await waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
    expect(props.editor.saveShot.mock.calls[0][0]).toMatchObject({ base: { estSeconds: 9 }, status: 'AWAITING_USER', storyboardReview: props.card.storyboardReview, acting: { dialog: props.card.acting.dialog } });
  });
});
