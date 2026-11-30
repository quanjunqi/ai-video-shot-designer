// EXPORTS: VersionCompareButton
// 资产「版本对照」入口（规范 §08 结果对照推广到角色 / 场景阶段）：
// 卡片上只放一个入口，不把两栏图塞进 24px 的缩略卡；弹窗里才是并排对照。
// 没有上一版就不给按钮（不给一个永远点不开的空壳）。
import { useState } from 'react';
import { Columns2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ResultCompare from '@/features/comic/asset/ResultCompare';

interface VersionLike {
  version: number;
  imageUrl?: string;
  sha256: string;
}

interface VersionCompareButtonProps {
  /** 资产的全部版本（顺序不限） */
  versions: VersionLike[];
  /** 当前生效版本号 */
  currentVersion: number;
  /** 画框比例：角色 1:1、场景 4:3、镜头 16:9 */
  ratio?: '1:1' | '4:3' | '16:9';
  /** 资产名，用于弹窗标题 */
  title?: string;
}

export function VersionCompareButton({ versions, currentVersion, ratio = '1:1', title }: VersionCompareButtonProps) {
  const [open, setOpen] = useState(false);
  const cur = versions.find((v) => v.version === currentVersion);
  const prev = versions.find((v) => v.version === currentVersion - 1);
  if (!cur || !prev) return null;

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Columns2 className="h-3.5 w-3.5" />
        版本对照
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{title ? `${title} · 版本对照` : '版本对照'}</DialogTitle>
            <DialogDescription>
              左侧是上一版、右侧是当前版；两栏等宽等比，看的是构图与一致性的变化，不判断哪一版更好。
            </DialogDescription>
          </DialogHeader>
          <ResultCompare
            ratio={ratio}
            left={{ label: `上一版 v${prev.version}`, url: prev.imageUrl, meta: prev.sha256.slice(0, 8) }}
            right={{ label: `当前版 v${cur.version}`, url: cur.imageUrl, meta: cur.sha256.slice(0, 8) }}
            caption="缺图会写「本版未留存」——不拿占位图冒充生成结果。"
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

export default VersionCompareButton;
