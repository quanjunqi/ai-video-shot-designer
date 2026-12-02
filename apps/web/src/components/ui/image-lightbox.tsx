/* eslint-disable */
'use client';

// 全站图片大图查看器（lightbox）。
//
// 为什么需要它：立绘、场景母版、候选图在列表里都是缩略图（object-cover 还会裁切），
// 审核时要判断「脸对不对、构图对不对」，必须先看原图。之前只有角色抽屉和角色库详情
// 各自写了一个「点一下弹大图」的 Dialog，其余地方（角色卡、场景卡、道具卡、候选图、
// Take 预览）点上去完全没反应。
//
// 这里的实现要点：
// 1. 一个 Provider 挂在应用根部，任何地方用 useImageLightbox() 打开；
// 2. 传 items 数组即可获得左右翻页（同屏同一类的图放一组，审核时能连着看）；
// 3. 支持滚轮 / 按钮缩放、拖拽平移、双击 1x↔2x、键盘（Esc / ←→ / +- / 0）；
// 4. 顶部可「新窗口打开 / 下载」，底部显示当前序号与缩放比例。

import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Maximize2,
  Minus,
  Plus,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export interface LightboxItem {
  src: string;
  alt?: string;
  /** 图上方的说明文字，比如「林小满 v7」「S03 · 东三环·零点电台楼下」 */
  label?: string;
  /** 下载时的文件名（不带扩展名也行，按 URL 后缀补） */
  downloadName?: string;
}

type OpenLightbox = (items: LightboxItem[], index?: number) => void;

const LightboxContext = React.createContext<OpenLightbox | null>(null);

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const SCALE_STEP = 0.25;

function fileNameOf(item: LightboxItem, index: number) {
  if (item.downloadName) return item.downloadName;
  const guess = item.src.split('?')[0].split('/').pop();
  if (guess && /\.[a-z0-9]{2,5}$/i.test(guess)) return guess;
  return `image-${index + 1}.png`;
}

export function ImageLightboxProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<{ items: LightboxItem[]; index: number } | null>(null);
  const [scale, setScale] = React.useState(1);
  const [offset, setOffset] = React.useState({ x: 0, y: 0 });
  const [dragging, setDragging] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const dragRef = React.useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const stageRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => setMounted(true), []);

  const open = React.useCallback<OpenLightbox>((items, index = 0) => {
    const valid = items.filter((it) => Boolean(it.src));
    if (valid.length === 0) return;
    const safeIndex = Math.min(Math.max(index, 0), valid.length - 1);
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setState({ items: valid, index: safeIndex });
  }, []);

  const close = React.useCallback(() => setState(null), []);

  const current = state?.items[state.index];
  const total = state?.items.length ?? 0;

  const reset = React.useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const zoomBy = React.useCallback((delta: number) => {
    setScale((prev) => {
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((prev + delta).toFixed(2))));
      if (next === 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const go = React.useCallback(
    (dir: 1 | -1) => {
      setState((prev) => {
        if (!prev || prev.items.length < 2) return prev;
        const next = (prev.index + dir + prev.items.length) % prev.items.length;
        return { ...prev, index: next };
      });
      reset();
    },
    [reset],
  );

  // 键盘：Esc 关闭、←→ 翻页、+- 缩放、0 复位
  React.useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        go(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        go(1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomBy(SCALE_STEP);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomBy(-SCALE_STEP);
      } else if (e.key === '0') {
        e.preventDefault();
        reset();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, close, go, reset, zoomBy]);

  // 打开时锁滚动，避免背景页面跟着动
  React.useEffect(() => {
    if (!state) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [state]);

  // 滚轮缩放：必须用非 passive 的原生监听，React 的 onWheel 拿不到 preventDefault
  React.useEffect(() => {
    const el = stageRef.current;
    if (!state || !el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomBy(e.deltaY > 0 ? -SCALE_STEP : SCALE_STEP);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [state, zoomBy]);

  const onPointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    if (scale <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setOffset({ x: d.ox + (e.clientX - d.x), y: d.oy + (e.clientY - d.y) });
  };

  const onPointerUp = () => {
    dragRef.current = null;
    setDragging(false);
  };

  const host =
    mounted && state && current
      ? createPortal(
          <div
            className="fixed inset-0 z-[200] flex flex-col bg-black/90 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            onClick={close}
          >
            {/* 顶部工具栏 */}
            <div
              className="flex items-center gap-3 px-4 py-3 text-white/80"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="min-w-0 flex-1">
                {current.label && <div className="truncate text-sm text-white/90">{current.label}</div>}
                <div className="mt-0.5 font-mono text-2xs text-white/45">
                  {total > 1 ? `${(state.index + 1).toString()} / ${total}` : '1 / 1'}
                  <span className="ml-2">{Math.round(scale * 100)}%</span>
                </div>
              </div>
              <a
                href={current.src}
                target="_blank"
                rel="noreferrer"
                className="flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-2xs text-white transition-colors hover:bg-white/20"
                title="在新窗口打开原图"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                原图
              </a>
              <a
                href={current.src}
                download={fileNameOf(current, state.index)}
                className="flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-2xs text-white transition-colors hover:bg-white/20"
                title="下载原图"
              >
                <Download className="h-3.5 w-3.5" />
                下载
              </a>
              <button
                type="button"
                onClick={close}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
                title="关闭（Esc）"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 图片舞台 */}
            <div ref={stageRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
              <img
                src={current.src}
                alt={current.alt ?? ''}
                draggable={false}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (scale > 1) reset();
                  else setScale(2);
                }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                style={{
                  transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
                  transition: dragging ? 'none' : 'transform 160ms ease-out',
                  cursor: scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
                }}
                className="max-h-[84vh] max-w-[92vw] select-none rounded-lg bg-white/5 object-contain shadow-2xl"
              />

              {total > 1 && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      go(-1);
                    }}
                    className="absolute left-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/25"
                    title="上一张（←）"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      go(1);
                    }}
                    className="absolute right-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/25"
                    title="下一张（→）"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              )}
            </div>

            {/* 底部缩放条 */}
            <div className="flex items-center justify-center gap-1.5 pb-5 pt-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => zoomBy(-SCALE_STEP)}
                disabled={scale <= MIN_SCALE}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 disabled:opacity-30"
                title="缩小（-）"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-14 text-center font-mono text-2xs text-white/60">{Math.round(scale * 100)}%</span>
              <button
                type="button"
                onClick={() => zoomBy(SCALE_STEP)}
                disabled={scale >= MAX_SCALE}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 disabled:opacity-30"
                title="放大（+）"
              >
                <Plus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={reset}
                className="ml-1 flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-2xs text-white transition-colors hover:bg-white/20"
                title="适应屏幕（0）"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                适应
              </button>
              <span className="ml-3 hidden text-2xs text-white/35 sm:inline">
                滚轮缩放 · 放大后拖动 · 双击切换 1x / 2x
              </span>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <LightboxContext.Provider value={open}>
      {children}
      {host}
    </LightboxContext.Provider>
  );
}

/** 拿到打开大图的函数；没有 Provider 时静默不做事，避免测试里炸掉 */
export function useImageLightbox(): OpenLightbox {
  const open = React.useContext(LightboxContext);
  return React.useMemo<OpenLightbox>(() => open ?? (() => {}), [open]);
}

interface ZoomImageProps extends Omit<React.ComponentPropsWithoutRef<'img'>, 'src'> {
  src: string;
  label?: string;
  downloadName?: string;
  /** 同组图片：传了就支持左右翻页；不传则只有自己一张 */
  group?: LightboxItem[];
  groupIndex?: number;
  /** 是否套一层 hover 提示角标 */
  hint?: boolean;
  wrapperClassName?: string;
}

/**
 * 可点击放大的图片。布局与原生 img 一致（宽高由 className 控制），
 * 只是多了一个 cursor-zoom-in 与点击打开大图。
 */
export function ZoomImage({
  src,
  alt,
  label,
  downloadName,
  group,
  groupIndex = 0,
  hint = true,
  className,
  wrapperClassName,
  ...rest
}: ZoomImageProps) {
  const open = useImageLightbox();

  const handleOpen = () => {
    if (group && group.length > 0) open(group, groupIndex);
    else open([{ src, alt, label, downloadName }], 0);
  };

  return (
    <div
      className={cn('group/zoom relative h-full w-full cursor-zoom-in', wrapperClassName)}
      onClick={handleOpen}
      title="点击放大查看"
    >
      <img src={src} alt={alt ?? ''} {...rest} className={cn('h-full w-full cursor-zoom-in', className)} />
      {hint && (
        <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-gradient-to-t from-black/60 to-transparent py-1.5 text-2xs text-white opacity-0 transition-opacity group-hover/zoom:opacity-100">
          <Maximize2 className="h-3 w-3" />
          点击放大
        </span>
      )}
    </div>
  );
}

export default ImageLightboxProvider;
