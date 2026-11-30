// EXPORTS: default TasksPage
// 任务中心：读取执行服务的任务清单，浏览器只展示 + 发起控制命令。
// UI 规范 v1 §08⑤ / §09：任务中心是**表格**（行高 32、状态语义化、每行一个主动作），
// 不再用卡片流 —— 40 行要能一屏扫完状态。表格实现见 features/tasks/JobsTable.tsx。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2, RefreshCw } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import EmptyState from '@/components/common/EmptyState';
import JobsTable from '@/features/tasks/JobsTable';
import TaskDetailSheet from '@/features/tasks/TaskDetailSheet';
import { api, type ServerTask } from '@/lib/api/client';
import { cn } from '@/lib/utils';

export default function TasksPage() {
  // ?tab=ledger 是旧深链（账目页签已并入别处）；统一落到漫剧项目列表，不留死链
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [tasks, setTasks] = useState<ServerTask[]>([]);
  const [status, setStatus] = useState('all');
  const [kind, setKind] = useState('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>();
  const [busyId, setBusyId] = useState<string>();
  // 耗时列需要一个「现在」：只在数据刷新时更新，不在渲染期取 Date.now()（保持渲染纯函数）
  const [now, setNow] = useState(0);
  // 详情抽屉只记 taskId（不存对象）：详情必须来自 api.getTask 的实时单任务结果，
  // 存列表快照会在 2s 轮询期间显示过期状态。
  const [detailTaskId, setDetailTaskId] = useState<string>();

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true);
    else setLoading(true);
    try {
      const result = await api.listTasks();
      setTasks(result.items);
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '任务服务暂时不可用');
    } finally {
      setNow(Date.now());
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const boot = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(true), 2000);
    return () => {
      window.clearTimeout(boot);
      window.clearInterval(timer);
    };
  }, [load]);

  const runAction = async (id: string, action: 'cancel' | 'retry') => {
    setBusyId(id);
    try {
      const updated = action === 'cancel' ? await api.cancelTask(id) : await api.retryTask(id);
      setTasks((current) => current.map((task) => (task.id === id ? updated : task)));
      setError(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败');
    } finally {
      setBusyId(undefined);
    }
  };

  const filtered = useMemo(
    () => tasks.filter((task) => (status === 'all' || task.status === status) && (kind === 'all' || task.kind === kind)),
    [kind, status, tasks],
  );

  if (searchParams.get('tab') === 'ledger') return <LedgerRedirect />;

  return (
    <div className="mx-auto w-full max-w-[1100px] px-6 py-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-semibold">任务中心</h1>
        <Badge variant="muted" className="font-mono">{tasks.length}</Badge>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="h-8 w-32"><SelectValue placeholder="全部状态" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="running">运行中</SelectItem>
              <SelectItem value="queued">排队中</SelectItem>
              <SelectItem value="succeeded">成功</SelectItem>
              <SelectItem value="failed">失败</SelectItem>
              <SelectItem value="cancelled">已取消</SelectItem>
            </SelectContent>
          </Select>
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger className="h-8 w-36"><SelectValue placeholder="全部类型" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部类型</SelectItem>
              <SelectItem value="split">拆集</SelectItem>
              <SelectItem value="interpret">导演解读</SelectItem>
              <SelectItem value="image">图片生成</SelectItem>
              <SelectItem value="video">视频拍摄</SelectItem>
              <SelectItem value="audio">音频</SelectItem>
              <SelectItem value="canvas_export">画布导出</SelectItem>
              <SelectItem value="text">文本生成</SelectItem>
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" size="sm" onClick={() => void load(true)} disabled={refreshing}>
            <RefreshCw className={cn(refreshing && 'animate-spin')} />
            刷新
          </Button>
        </div>
      </div>

      {error && (
        <div className="mb-3 flex items-center justify-between rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span>{error}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => void load()}>重新加载</Button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-lg border border-border bg-card py-14 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载任务
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={tasks.length === 0 ? '还没有任务' : '没有符合筛选的任务'}
          description={
            tasks.length === 0
              ? '新建项目、进入单集工坊或发起生成后，任务会出现在这里。'
              : '换个状态或类型再看；筛选没命中不代表任务不存在。'
          }
          actionLabel={tasks.length === 0 ? '去新建项目' : '清除筛选'}
          onAction={
            tasks.length === 0
              ? () => navigate('/comic/projects')
              : () => { setStatus('all'); setKind('all'); }
          }
        />
      ) : (
        <JobsTable
          tasks={filtered}
          busyId={busyId}
          onOpenDetail={setDetailTaskId}
          onAction={(id, action) => void runAction(id, action)}
          now={now}
        />
      )}

      <TaskDetailSheet
        taskId={detailTaskId}
        open={detailTaskId !== undefined}
        onOpenChange={(open) => { if (!open) setDetailTaskId(undefined); }}
      />
    </div>
  );
}

/** 旧深链兜底：把 /tasks?tab=ledger 换成漫剧项目列表（不 404，也不再指向已删除的模型中心）。 */
function LedgerRedirect() {
  const navigate = useNavigate();
  useEffect(() => {
    navigate('/comic/projects', { replace: true });
  }, [navigate]);
  return null;
}

