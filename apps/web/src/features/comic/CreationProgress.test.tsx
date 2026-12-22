import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it } from 'vitest';
import { videoEpisode } from '@/lib/__fixtures__/video';
import { useEpisodeStore } from '@/stores/useEpisodeStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { useAssetStore } from '@/stores/useAssetStore';
import type { Project } from '@/types';
import EpisodeCard from './EpisodeCard';
import ProjectProgress from './ProjectProgress';

beforeEach(() => {
  const project: Project = { id:'p',title:'流程测试',styleId:'',styleVersion:'',aspectRatio:'16:9',defaultTextModel:'',defaultImageModel:'',defaultVideoModel:'',currentSourceVersion:1,sourceVersions:[{version:1,text:'',hash:'',uploadedAt:0}],status:'in_production',split:null,episodeIds:['e'],progress:{doneEpisodes:0,totalEpisodes:0,pendingReview:0,blocked:0},createdAt:0,updatedAt:0 };
  useProjectStore.setState({projects:[project]});
  useEpisodeStore.setState({episodes:[{...videoEpisode(),interpretationConfirmed:true}]});
  useAssetStore.setState({assets:[]});
});

it('草案和空片段不显示为已审或已采纳', () => {
  const { container } = render(<MemoryRouter><EpisodeCard episode={useEpisodeStore.getState().episodes[0]} projectId="p"/></MemoryRouter>);
  expect(screen.getByText('0/3 已审')).toBeInTheDocument();
  expect(screen.getByText('0/3 已采纳')).toBeInTheDocument();
  expect(container.querySelectorAll('.bg-success')).toHaveLength(1);
});

it('总览集数使用已读取的剧集，不能显示旧缓存0/0', () => {
  render(<ProjectProgress projectId="p"/>);
  expect(screen.getByText('0/1 集已完成')).toBeInTheDocument();
});
