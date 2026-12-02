// 全站图片大图查看器（ImageLightbox）：点击缩略图打开、缩放、翻页、Esc 关闭。
// 这些行为以前分散在两个各写一套的 Dialog 里，卡片区域干脆没有；这里锁住统一后的契约。
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ImageLightboxProvider, ZoomImage, type LightboxItem } from './image-lightbox';

const items: LightboxItem[] = [
  { src: 'http://localhost:8090/api/v1/assets/ast_a/content', label: '东三环·零点电台楼下' },
  { src: 'http://localhost:8090/api/v1/assets/ast_b/content', label: '零点电台·直播间' },
];

function Demo({ group = true }: { group?: boolean }) {
  return (
    <ImageLightboxProvider>
      <ZoomImage
        src={items[0].src}
        alt="scene"
        hint={false}
        {...(group ? { group: items, groupIndex: 0 } : { label: items[0].label })}
      />
    </ImageLightboxProvider>
  );
}

describe('ImageLightbox', () => {
  it('点缩略图打开大图，默认 100%、单张不显示翻页', () => {
    render(<Demo group={false} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByAltText('scene'));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(screen.getAllByText('100%').length).toBeGreaterThan(0);
    expect(screen.queryByTitle('下一张（→）')).not.toBeInTheDocument();
  });

  it('按钮缩放按 25% 步进，适应按钮回到 100%', async () => {
    const user = userEvent.setup();
    render(<Demo />);
    fireEvent.click(screen.getByAltText('scene'));

    await user.click(screen.getByTitle('放大（+）'));
    expect(screen.getAllByText('125%').length).toBeGreaterThan(0);

    await user.click(screen.getByTitle('缩小（-）'));
    await user.click(screen.getByTitle('缩小（-）'));
    // 到 100% 就不再往下，offset 也归零
    expect(screen.getAllByText('100%').length).toBeGreaterThan(0);
    expect(screen.getByTitle('缩小（-）')).toBeDisabled();
  });

  it('同组图片可左右翻页，序号与说明跟着变', async () => {
    const user = userEvent.setup();
    render(<Demo />);
    fireEvent.click(screen.getByAltText('scene'));

    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.getByText('东三环·零点电台楼下')).toBeInTheDocument();

    await user.click(screen.getByTitle('下一张（→）'));
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(screen.getByText('零点电台·直播间')).toBeInTheDocument();

    await user.click(screen.getByTitle('上一张（←）'));
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
  });

  it('Esc 关闭，关闭后图片不可见', () => {
    render(<Demo />);
    fireEvent.click(screen.getByAltText('scene'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
