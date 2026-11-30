// EXPORTS: default SideNav
// 左侧导航：只保留漫剧导演工坊（ADR-011：通用创作与模型中心已收敛删除）
import { NavLink, useLocation } from 'react-router-dom';
import {
  Home,
  Clapperboard,
  Camera,
  FolderOpen,
  ListTodo,
  Settings,
  Palette,
  BookOpenCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface NavItem {
  key: string;
  label: string;
  path: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { key: 'home', label: '首页', path: '/', icon: Home },
  {
    key: 'comic',
    label: '漫剧导演工坊',
    path: '/comic/projects',
    icon: Clapperboard,
  },
  { key: 'shot', label: '镜头语言库', path: '/shot-language', icon: Camera },
  { key: 'styles', label: '风格库', path: '/comic/styles', icon: Palette },
  { key: 'rules', label: '规则中心', path: '/comic/rules', icon: BookOpenCheck },
  { key: 'assets', label: '资产库', path: '/assets', icon: FolderOpen },
];

const SECONDARY: NavItem[] = [
  { key: 'tasks', label: '任务中心', path: '/tasks', icon: ListTodo },
  // path 用 /settings 本身：默认入口会 replace 到「模型」，且在任一设置子页上该项都保持高亮（ADR-005 D2）
  { key: 'settings', label: '设置', path: '/settings', icon: Settings },
];

function NavLinkItem({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const { pathname } = useLocation();
  // 项目详情/剧集工作台都挂在 /comic/projects/:id 之下：保持「漫剧导演工坊」高亮。
  const inComicProject = item.key === 'comic' && pathname.startsWith('/comic/projects/');
  return (
    <NavLink
      to={item.path}
      end={item.path === '/'}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors',
          collapsed && 'justify-center px-2',
          isActive || inComicProject
            ? 'bg-accent font-medium text-accent-foreground'
            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
        )
      }
    >
      <item.icon className={cn('shrink-0', collapsed ? 'h-5 w-5' : 'h-4 w-4')} />
      {!collapsed && <span>{item.label}</span>}
    </NavLink>
  );
}

export default function SideNav({ collapsed }: { collapsed: boolean }) {
  return (
    <aside
      className={cn(
        'flex h-full shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-200',
        collapsed ? 'w-16' : 'w-60',
      )}
    >
      {/* 品牌区 */}
      <div className={cn('flex h-14 items-center gap-2.5 border-b border-border px-4', collapsed && 'justify-center px-2')}>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary font-mono text-sm font-bold text-primary-foreground">
          镜
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold leading-tight">镜序 Studio</div>
            <div className="font-mono text-2xs uppercase tracking-widest text-muted-foreground">JINGXU STUDIO</div>
          </div>
        )}
      </div>

      {/* 主入口 */}
      <nav className={cn('flex-1 space-y-1 overflow-y-auto px-3 py-3', collapsed && 'px-2')}>
        {NAV.map((item) => (
          <NavLinkItem key={item.key} item={item} collapsed={collapsed} />
        ))}
      </nav>

      {/* 次级区 */}
      <div className={cn('border-t border-border px-3 py-3', collapsed && 'px-2')}>
        <div className="space-y-1">
          {SECONDARY.map((item) => (
            <NavLinkItem key={item.key} item={item} collapsed={collapsed} />
          ))}
        </div>
        <div className={cn('mt-3 px-1 font-mono text-2xs text-muted-foreground', collapsed && 'text-center')}>
          V0.2
        </div>
      </div>
    </aside>
  );
}
