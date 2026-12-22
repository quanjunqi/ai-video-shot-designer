import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ProductionFrameDialog } from './ProductionFrameDialog';
import { frameCastContext } from '@/lib/frame-cast';
import { videoCard } from '@/lib/__fixtures__/video';

it('两人同图只填一组视觉对应，分别确认图文与静态，保存携带当前依据', () => {
  const context = frameCastContext([videoCard()], '/first', '/first', 'refs'), onConfirm = vi.fn();
  render(<ProductionFrameDialog continuation={false} context={context} firstUrl="/first" staticEligible busy={false} onClose={vi.fn()} onConfirm={onConfirm} />);
  const button = screen.getByRole('button', { name: '确认选用' }); expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText('林小满 · 首尾图'), { target: { value: '左前方黑发女人背影' } });
  fireEvent.change(screen.getByLabelText('焦叔 · 首尾图'), { target: { value: '右侧短发蓝衬衣男人' } });
  fireEvent.click(screen.getAllByRole('checkbox')[0]); expect(button).toBeDisabled();
  fireEvent.click(screen.getAllByRole('checkbox')[1]); fireEvent.click(button);
  expect(onConfirm).toHaveBeenCalledOnce(); expect(onConfirm.mock.calls[0][0].basis).toBe(context.basis);
  expect(onConfirm.mock.calls[0][0].actors.every(a => a.opening === a.ending)).toBe(true);
});
it('核对期间换图或保存未知不得继续；旧描述不等于已确认', () => {
  const context = frameCastContext([videoCard()], '/first', '/end', 'refs'), onConfirm = vi.fn();
  const props = { continuation: false, context, firstUrl: '/first', staticEligible: false, busy: false, onClose: vi.fn(), onConfirm };
  const { rerender } = render(<ProductionFrameDialog {...props} />);
  rerender(<ProductionFrameDialog {...props} context={{ ...context, basis: 'new-frame' }} busy />);
  expect(screen.getByRole('alert')).toHaveTextContent('依据已变化');
  expect(screen.getByRole('button', { name: '保存并核对…' })).toBeDisabled(); expect(onConfirm).not.toHaveBeenCalled();
});

it('前段未通过且无可用首尾图时仍展示原因，禁止确认而不崩溃', () => {
  const onConfirm = vi.fn();
  render(<ProductionFrameDialog continuation staticEligible={false} error="前段视频尚未核对通过，不能选用真实尾帧" busy={false} onClose={vi.fn()} onConfirm={onConfirm} />);
  expect(screen.getByRole('heading', { name: '选用前段真实尾帧' })).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('前段视频尚未核对通过');
  expect(screen.getByRole('button', { name: '确认选用' })).toBeDisabled();
  expect(onConfirm).not.toHaveBeenCalled();
});
it('普通参考模式没有人物核对上下文时继续沿用原选帧入口', () => {
  const onConfirm = vi.fn();
  render(<ProductionFrameDialog continuation={false} firstUrl="/first" staticEligible={false} busy={false} onClose={vi.fn()} onConfirm={onConfirm} />);
  fireEvent.click(screen.getByRole('button', { name: '确认选用' }));
  expect(onConfirm).toHaveBeenCalledWith(undefined, false);
});
