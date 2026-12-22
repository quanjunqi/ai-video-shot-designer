import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StoryboardFrameEditDialog } from './StoryboardFrameEditDialog';
import type { StoryboardRevision } from '@/types/storyboard-review';
import type { useStoryboardReview } from './useStoryboardReview';

beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,'); });
const revision: StoryboardRevision = { id:'base',createdAt:1,reason:'base',shotToken:'',start:{assetId:'ast_a',url:'/api/v1/assets/ast_a/content',sha256:'a'.repeat(64),name:'a'} };
function editor() {
  return { busy:false,state:{status:'idle'},imageModel:{code:'gpt-image-2'},reviseFrame:vi.fn(),refresh:vi.fn() } as unknown as ReturnType<typeof useStoryboardReview>;
}
describe('画布局部修订界面', () => {
  it('原图加载后显示区域，键盘百分比可改，空要求不能提交', () => {
    const e=editor();render(<StoryboardFrameEditDialog revision={revision} pose="start" editor={e} onClose={vi.fn()} />);
    const button=screen.getByRole('button',{name:'生成修订候选（1张）'});expect(button).toBeDisabled();
    fireEvent.load(screen.getByAltText('局部修订基底'));
    expect(screen.getByRole('img',{name:/拖动框选/})).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('左 %'),{target:{value:'30'}});expect(screen.getByLabelText('左 %')).toHaveValue(30);
    fireEvent.change(screen.getByLabelText('修改要求'),{target:{value:'清除包残留'}});expect(button).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button',{name:'重置区域'}));expect(screen.getByLabelText('左 %')).toHaveValue(20);
    expect(e.reviseFrame).not.toHaveBeenCalled();
  });
  it('缺图或加载错误明确提示，不会提交模型；未知保存提供回读', () => {
    const e=editor();e.state={status:'unknown',message:'回读未确认'};e.busy=true;
    render(<StoryboardFrameEditDialog revision={revision} pose="end" editor={e} onClose={vi.fn()} />);
    expect(screen.getByText('当前时点没有图片，请先生成或上传。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'重新读取镜头'}));expect(e.refresh).toHaveBeenCalled();expect(e.reviseFrame).not.toHaveBeenCalled();
  });
});
