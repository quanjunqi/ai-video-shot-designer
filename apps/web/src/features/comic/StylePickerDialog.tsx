// EXPORTS: default StylePickerDialog
import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useStyleStore } from '@/stores/useStyleStore';
import ProjectLookDialog from './ProjectLookDialog';

interface StylePickerDialogProps { projectId?: string; value?: string; onChange?: (id: string) => void; open: boolean; onOpenChange: (open: boolean) => void }
export default function StylePickerDialog({ projectId, value, onChange, open, onOpenChange }: StylePickerDialogProps) {
  const styles = useStyleStore(s => s.styles);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(value ?? '');
  if (projectId) return <ProjectLookDialog projectId={projectId} open={open} onOpenChange={onOpenChange} />;
  const filtered = styles.filter(s => s.enabled && s.name.includes(query.trim()));
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl"><DialogHeader><DialogTitle>选择项目初始画风</DialogTitle><DialogDescription>创建项目后可在资产准备中设置独立画风方案，模板内容保持不变。</DialogDescription></DialogHeader>
    <Input aria-label="搜索画风" placeholder="搜索画风" value={query} onChange={e => setQuery(e.target.value)} />
    {!filtered.length && <p className="py-8 text-center text-sm text-muted-foreground">没有匹配的画风。</p>}
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">{filtered.map(s => <Button key={s.id} variant={selected === s.id ? 'secondary' : 'outline'} className="h-auto min-w-0 flex-col items-start whitespace-normal p-4 text-left" aria-pressed={selected === s.id} onClick={() => setSelected(s.id)}><span>{s.name}</span><span className="mt-2 text-xs font-normal text-muted-foreground">{s.description}</span></Button>)}</div>
    <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button><Button disabled={!selected} onClick={() => { onChange?.(selected); onOpenChange(false); }}>确认使用</Button></DialogFooter>
  </DialogContent></Dialog>;
}
