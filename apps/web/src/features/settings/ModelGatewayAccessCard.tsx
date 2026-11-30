// 设置 > 工作区与成员 >「模型中心接入」卡（ADR-011）。
// 只做三件事：看接入状态（是否已配、末 4 位、版本、时间）、填写/轮换 Key、移除。
// 明文永不下发浏览器：后端只返回末 4 位提示；这里也不做本地持久化。
// 模型本身不在这里选 —— 工作台不感知模型，模型选择在项目参数与阶段里。
import { useEffect, useState } from 'react';
import { Cable, KeyRound, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, api, type ModelGatewayAccessStatus } from '@/lib/api/client';

function formatTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(
    d.getHours(),
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// 失败原因要能直接指导操作：这几种状态都不是「重试一下就好」。
function describeError(cause: unknown): string {
  if (cause instanceof ApiError) {
    if (cause.status === 403) return '当前角色没有接入配置权限（需 Admin 及以上）';
    if (cause.code === 'GATEWAY_ACCESS_UNAVAILABLE') return '服务端未注入 WORKSPACE_CRED_KEY，无法加密保存 Key';
    if (cause.status === 503) return 'workspace 服务不可用，请稍后重试';
    return cause.message;
  }
  return cause instanceof Error ? cause.message : '请求失败';
}

export function ModelGatewayAccessCard() {
  const [status, setStatus] = useState<ModelGatewayAccessStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [saving, setSaving] = useState(false);

  // 与设置页其它卡片同款：effect 只发请求，setState 在 then/catch 回调里（不在 effect 体内同步）。
  useEffect(() => {
    let alive = true;
    api
      .getModelGatewayAccess()
      .then((next) => {
        if (!alive) return;
        setStatus(next);
        setLoadError(null);
      })
      .catch((cause) => {
        if (!alive) return;
        setLoadError(describeError(cause));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const retry = () => {
    setLoading(true);
    api
      .getModelGatewayAccess()
      .then((next) => {
        setStatus(next);
        setLoadError(null);
      })
      .catch((cause) => setLoadError(describeError(cause)))
      .finally(() => setLoading(false));
  };

  const configured = status?.configured ?? false;

  const save = async () => {
    const key = keyInput.trim();
    if (!key || saving) return;
    setSaving(true);
    try {
      const next = await api.putModelGatewayAccess(key);
      setStatus(next);
      setKeyInput('');
      toast.success(`已保存模型中心访问 Key（${next.keyHint}），版本 ${next.keyVersion}`);
    } catch (cause) {
      toast.error(`保存失败：${describeError(cause)}`);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await api.deleteModelGatewayAccess();
      setStatus({ configured: false, keyVersion: 0 });
      toast.success('已移除模型中心访问 Key；再次生成会提示「未接入」');
    } catch (cause) {
      toast.error(`移除失败：${describeError(cause)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center gap-2">
        <Cable className="h-4 w-4 text-primary" />
        <p className="text-sm font-medium text-foreground">模型中心接入</p>
        {loading ? (
          <Badge variant="outline" className="text-2xs">检查中…</Badge>
        ) : configured ? (
          <Badge className="text-2xs">已接入</Badge>
        ) : (
          <Badge variant="outline" className="text-2xs">未接入</Badge>
        )}
        <Badge variant="outline" className="ml-auto font-mono text-2xs">仅 Admin+ 可配</Badge>
      </div>

      <p className="text-2xs text-muted-foreground">
        本工作台不自建模型服务：生成能力全部来自模型中心。这里只保存「应用访问模型中心」的 Key，
        模型在哪个项目/阶段用哪一个，在项目参数与阶段里选。
      </p>

      {loading && <p className="text-xs text-muted-foreground">读取接入状态…</p>}

      {!loading && loadError && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {loadError}
          <Button variant="ghost" size="sm" className="ml-2 h-auto p-0 text-xs text-primary hover:bg-transparent" onClick={retry}>
            重试
          </Button>
        </div>
      )}

      {!loading && !loadError && configured && status && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <KeyRound className="h-3.5 w-3.5" />
            Key <span className="font-mono text-foreground">{status.keyHint || '****'}</span>
          </span>
          <span className="text-muted-foreground">
            版本 <span className="font-mono text-foreground">{status.keyVersion}</span>
          </span>
          <span className="text-muted-foreground">
            更新于 <span className="text-foreground">{formatTime(status.updatedAt)}</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-7 px-2 text-xs text-destructive hover:text-destructive"
            disabled={saving}
            onClick={() => void remove()}
          >
            移除
          </Button>
        </div>
      )}

      {!loading && !loadError && (
        <div className="space-y-2">
          <Label htmlFor="gateway-access-key" className="text-xs text-muted-foreground">
            {configured ? '轮换为新的访问 Key' : '填写模型中心访问 Key'}
          </Label>
          <div className="flex items-center gap-2">
            <Input
              id="gateway-access-key"
              type="password"
              autoComplete="off"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void save();
              }}
              placeholder="粘贴模型中心发给你的 Key（保存后只显示末 4 位）"
              className="h-9 text-xs"
            />
            <Button size="sm" className="h-9 shrink-0" disabled={!keyInput.trim() || saving} onClick={() => void save()}>
              {saving ? '保存中…' : configured ? '轮换' : '保存'}
            </Button>
          </div>
          <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
            <ShieldCheck className="h-3 w-3" />
            服务端加密入库，任何页面与接口都不会回显完整 Key。
            {!configured && '未接入时生成会返回 409 GATEWAY_KEY_MISSING。'}
          </p>
        </div>
      )}
    </div>
  );
}
