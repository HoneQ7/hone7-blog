import type { ProblemMetadata, ProblemResource, ProblemRelation, ProblemDifficulty } from './acm-schema.ts';
import { parseRelationEndpoint } from './acm-schema.ts';
import { parseResourcePath } from './acm-paths.ts';
import {
  getProblemRoute, getContestRoute, getPlatformRoute, getProblemAssetBase,
  resolveProblemResourceUrl, groupProblemsByPlatform, groupProblemsByContest
} from './acm.ts';

export const STATUS_LABELS = {
  todo: '待补', 'in-progress': '补题中', solved: '已解决', reviewed: '已复盘'
} satisfies Record<ProblemMetadata['status'], string>;

export const RESOURCE_TYPE_LABELS = {
  visualization: '可视化', explanation: '题解', code: '代码', debug: 'Debug',
  note: '笔记', proof: '证明', article: '文章', other: '其他'
} satisfies Record<ProblemResource['type'], string>;

export const RESOURCE_FORMAT_LABELS = {
  html: 'HTML', source: '源代码', markdown: 'Markdown', pdf: 'PDF', link: '链接', other: '其他'
} satisfies Record<NonNullable<ProblemResource['format']>, string>;

export const RESOURCE_DISPLAY_LABELS = {
  link: '链接', iframe: '预览', download: '下载'
} satisfies Record<ProblemResource['display'], string>;

export const RELATION_LABELS = {
  explains: '解释', supports: '支持', implements: '实现', debugs: '调试',
  uses: '使用', related: '相关', prerequisite: '前置知识'
} satisfies Record<ProblemRelation['type'], string>;

// Display labels only; available platforms still come exclusively from metadata.
const PLATFORM_LABELS: Readonly<Record<string, string>> = {
  nowcoder: 'NowCoder', codeforces: 'Codeforces', atcoder: 'AtCoder',
  luogu: '洛谷', hdu: 'HDU', poj: 'POJ', spoj: 'SPOJ', leetcode: 'LeetCode'
};

export function getPlatformLabel(platform: string): string {
  return PLATFORM_LABELS[platform] ?? platform;
}

const naturalCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

export function sortProblemsById<T extends ProblemMetadata>(problems: Iterable<T>): T[] {
  return [...problems].sort((a, b) => naturalCompare(a.problem.id, b.problem.id) || naturalCompare(a.id, b.id));
}

export function sortProblems<T extends ProblemMetadata>(problems: Iterable<T>): T[] {
  return [...problems].sort((a, b) =>
    naturalCompare(a.platform, b.platform) || naturalCompare(a.contest.id, b.contest.id) ||
    naturalCompare(a.problem.id, b.problem.id) || naturalCompare(a.id, b.id)
  );
}

export function getProblemStats(problems: readonly ProblemMetadata[]) {
  const statuses: Record<ProblemMetadata['status'], number> = { todo: 0, 'in-progress': 0, solved: 0, reviewed: 0 };
  for (const problem of problems) statuses[problem.status]++;
  return {
    total: problems.length,
    platforms: new Set(problems.map((problem) => problem.platform)).size,
    contests: new Set(problems.map((problem) => `${problem.platform}/${problem.contest.id}`)).size,
    statuses, completed: statuses.solved + statuses.reviewed
  };
}
export type ProblemStats = ReturnType<typeof getProblemStats>;

export function aggregatePlatforms(problems: readonly ProblemMetadata[]) {
  return [...groupProblemsByPlatform(problems)].sort(([a], [b]) => naturalCompare(a, b)).map(([id, items]) => ({
    id, name: getPlatformLabel(id), href: getPlatformRoute(items[0]), stats: getProblemStats(items)
  }));
}
export type PlatformSummary = ReturnType<typeof aggregatePlatforms>[number];

export function aggregateContests(problems: readonly ProblemMetadata[]) {
  return [...groupProblemsByContest(problems)].sort(([a], [b]) => naturalCompare(a, b)).map(([key, items]) => ({
    key, id: items[0].contest.id, name: items[0].contest.name, platform: items[0].platform,
    href: getContestRoute(items[0]), stats: getProblemStats(items)
  }));
}
export type ContestSummary = ReturnType<typeof aggregateContests>[number];

export function getTagUrl(tag: string): string {
  return `/acm/?tag=${encodeURIComponent(tag)}`;
}

export function formatDifficulty(difficulty: ProblemDifficulty): string {
  if (!difficulty) return '难度未标注';
  const value = difficulty.value === undefined ? '' : ` · ${difficulty.value}`;
  return `${difficulty.system} · ${difficulty.label}${value}`;
}

export interface BreadcrumbItem { label: string; href?: string }
export function getProblemBreadcrumbs(problem: ProblemMetadata, level: 'platform' | 'contest' | 'problem'): BreadcrumbItem[] {
  const items: BreadcrumbItem[] = [
    { label: '算法竞赛', href: '/acm/' },
    { label: getPlatformLabel(problem.platform), href: getPlatformRoute(problem) }
  ];
  if (level !== 'platform') items.push({ label: problem.contest.name, href: getContestRoute(problem) });
  if (level === 'problem') items.push({ label: `题目 ${problem.problem.id}`, href: getProblemRoute(problem) });
  return items.map((item, index) => index === items.length - 1 ? { label: item.label } : item);
}

export function isHtmlPreview(resource: ProblemResource): boolean {
  return resource.format === 'html' && resource.display === 'iframe';
}

export function getResourceAction(problem: ProblemMetadata, resource: ProblemResource) {
  const url = resolveProblemResourceUrl(problem, resource);
  const external = parseResourcePath(resource.path).kind === 'external';
  const download = resource.display === 'download' && !external && url.startsWith(getProblemAssetBase(problem));
  const preview = isHtmlPreview(resource);
  return {
    href: preview ? `#preview-${resource.id}` : url,
    label: preview ? '查看预览' : resource.display === 'download' ? '下载资源' : '打开资源',
    download, opensNewTab: !preview && !download && (external || resource.format === 'html')
  };
}

export function getRelationEndpointView(problem: ProblemMetadata, endpoint: string, publicProblems: readonly ProblemMetadata[]) {
  const parsed = parseRelationEndpoint(endpoint);
  if (parsed.kind === 'resource') {
    const resource = problem.resources.find((item) => item.id === parsed.id);
    return { label: resource?.title ?? parsed.id, href: `#resource-${parsed.id}` };
  }
  if (parsed.kind === 'tag') return { label: parsed.id, href: getTagUrl(parsed.id) };
  const target = parsed.id === problem.id ? problem : publicProblems.find((item) => item.id === parsed.id);
  return target
    ? { label: `${target.problem.id} ${target.problem.title}`, href: getProblemRoute(target) }
    : { label: '未公开的关联题目', href: undefined };
}
