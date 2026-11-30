// EXPORTS: default HomePage
// 首页（只保留漫剧导演工坊）：最近项目 / 新建项目
import { useState } from 'react';
import RecentProjects from '@/features/home/RecentProjects';
import NewProjectDialog from '@/features/comic/NewProjectDialog';

export default function HomePage() {
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-8 px-6 py-6">
      <RecentProjects onNew={() => setDialogOpen(true)} />
      <NewProjectDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}
