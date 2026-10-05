import type { ProblemMetadata, ProblemResource } from './acm-schema.ts';

type ProblemIdentity = Pick<ProblemMetadata, 'platform' | 'contest' | 'problem'>;

export type ResourceLocation =
  | { kind: 'external'; url: string }
  | { kind: 'internal'; url: string; pathname: string }
  | { kind: 'asset'; pathname: string; suffix: string };

const controls = /[\u0000-\u001f\u007f]/;
const filesystemRoot = /^\/(?:home|users|root|tmp|etc|var|usr|opt|mnt|media|private|windows|program files)(?:\/|$)/i;

export function isHttpUrl(value: string): boolean {
  if (value !== value.trim() || controls.test(value) || value.includes('\\')) return false;
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** Parse without a browser or filesystem. Decoding is for checks, never URL traversal. */
export function parseResourcePath(value: string): ResourceLocation {
  if (!value || value !== value.trim() || controls.test(value) || value.includes('\\')) {
    throw new Error('Resource path must be nonempty, without surrounding whitespace, controls or backslashes.');
  }
  if (/^https?:\/\//i.test(value)) {
    if (!isHttpUrl(value)) throw new Error('Invalid HTTP/HTTPS resource URL.');
    return { kind: 'external', url: value };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    throw new Error('Only http:// and https:// external URLs are allowed; filesystem paths are forbidden.');
  }
  if (value.startsWith('//')) throw new Error('Protocol-relative URLs are not allowed.');

  const boundary = value.search(/[?#]/);
  const pathname = boundary === -1 ? value : value.slice(0, boundary);
  const suffix = boundary === -1 ? '' : value.slice(boundary);
  if (!pathname) throw new Error('Resource path must name a file or a site route.');
  if (/%(?:2f|5c)/i.test(pathname)) throw new Error('Encoded path separators are not allowed.');

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new Error('Resource path contains invalid percent encoding.');
  }
  if (/%[a-f0-9]{2}/i.test(decoded)) throw new Error('Nested percent encoding is not allowed.');
  if (controls.test(decoded) || decoded.includes('\\')) throw new Error('Unsafe encoded resource path.');
  if (/^[a-z][a-z0-9+.-]*:/i.test(decoded) || decoded.startsWith('//')) {
    throw new Error('Encoded URL schemes and filesystem paths are not allowed.');
  }
  const segments = decoded.split('/');
  if (segments.includes('..')) throw new Error('Resource path must not contain parent-directory traversal (..).');

  if (value.startsWith('/')) {
    if (filesystemRoot.test(decoded)) throw new Error('Local absolute filesystem paths are not allowed.');
    if (segments.includes('.') || /\s/.test(pathname)) throw new Error('Site URLs must use a canonical, URL-encoded pathname.');
    return { kind: 'internal', url: value, pathname: decoded };
  }
  const assetPath = segments.filter((segment) => segment !== '.').join('/');
  if (!assetPath || assetPath.startsWith('/') || assetPath.endsWith('/')) {
    throw new Error('Relative resource path must name a file.');
  }
  return { kind: 'asset', pathname: assetPath, suffix };
}

export function getProblemAssetBase(problem: ProblemIdentity): string {
  return `/acm-assets/${problem.platform}/${problem.contest.id}/${problem.problem.id}/`;
}

export function resolveProblemResourceUrl(
  problem: ProblemIdentity,
  resource: Pick<ProblemResource, 'path'>
): string {
  const location = parseResourcePath(resource.path);
  const base = getProblemAssetBase(problem);
  if (location.kind === 'external') return location.url;
  if (location.kind === 'internal') {
    if (
      (location.pathname === '/acm-assets' || location.pathname.startsWith('/acm-assets/')) &&
      !location.pathname.startsWith(base)
    ) {
      throw new Error('An ACM asset URL must stay inside this problem\'s asset directory.');
    }
    return location.url;
  }
  const encodedPath = location.pathname.split('/').map(encodeURIComponent).join('/');
  return `${base}${encodedPath}${location.suffix}`;
}
