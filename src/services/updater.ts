export const GITHUB_OWNER = 'xy714490423-creator';
export const GITHUB_REPO = 'tieba-liquid-app';

export type UpdateRouteId =
  | 'ghproxy_org'
  | 'hk_ghproxy'
  | 'ghfast'
  | 'github_direct'
  | 'custom';

export interface UpdateDownloadRoute {
  id: UpdateRouteId;
  label: string;
  hint: string;
  prefix: string;
}

export const UPDATE_DOWNLOAD_ROUTES: UpdateDownloadRoute[] = [
  {
    id: 'ghproxy_org',
    label: '国内加速 1',
    hint: 'gh-proxy.org（免梯推荐）',
    prefix: 'https://gh-proxy.org/',
  },
  {
    id: 'hk_ghproxy',
    label: '国内加速 2',
    hint: 'hk.gh-proxy.org（香港线路）',
    prefix: 'https://hk.gh-proxy.org/',
  },
  {
    id: 'ghfast',
    label: '国内加速 3',
    hint: 'ghfast.top（备用加速）',
    prefix: 'https://ghfast.top/',
  },
  {
    id: 'github_direct',
    label: 'GitHub 直连',
    hint: '官方源（已开 VPN 推荐）',
    prefix: '',
  },
  {
    id: 'custom',
    label: '自定义镜像',
    hint: '填写任意加速前缀',
    prefix: '',
  },
];

export interface ReleaseManifest {
  version: string;
  versionCode: number;
  tag: string;
  apkName: string;
  apkSize?: number;
  sha256?: string;
  githubUrl: string;
  notes?: string;
  publishedAt?: string;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  currentVersionCode: number;
  latest: ReleaseManifest;
  sourceLabel: string;
}

export function compareSemver(a: string, b: string): number {
  const parse = (raw: string) =>
    raw
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => Number(part.replace(/\D/g, '')) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

export function isNewerRelease(
  remote: { version: string; versionCode?: number },
  local: { version: string; versionCode: number }
): boolean {
  if (
    typeof remote.versionCode === 'number' &&
    remote.versionCode > 0 &&
    local.versionCode > 0
  ) {
    if (remote.versionCode !== local.versionCode) {
      return remote.versionCode > local.versionCode;
    }
  }
  return compareSemver(remote.version, local.version) > 0;
}

export function normalizeMirrorPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withProto.endsWith('/') ? withProto : `${withProto}/`;
}

export function buildAcceleratedUrl(
  githubUrl: string,
  routeId: UpdateRouteId,
  customPrefix = ''
): string {
  const cleanUrl = githubUrl.trim();
  if (!cleanUrl) return '';
  if (routeId === 'github_direct') return cleanUrl;
  if (routeId === 'custom') {
    const prefix = normalizeMirrorPrefix(customPrefix);
    return prefix ? `${prefix}${cleanUrl}` : cleanUrl;
  }
  const route = UPDATE_DOWNLOAD_ROUTES.find((r) => r.id === routeId);
  if (!route || !route.prefix) return cleanUrl;
  return `${route.prefix}${cleanUrl}`;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '未知大小';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function parseManifestPayload(raw: unknown): ReleaseManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const version = String(rec.version || '').trim().replace(/^v/i, '');
  const githubUrl = String(rec.githubUrl || '').trim();
  if (!version || !githubUrl) return null;

  const versionCode = Number(rec.versionCode || 0) || 0;
  const tag = String(rec.tag || `v${version}`).trim();
  const apkName = String(rec.apkName || `tieba-liquid-app-v${version}.apk`).trim();
  const apkSize = Number(rec.apkSize || 0) || undefined;
  const sha256 =
    typeof rec.sha256 === 'string' && rec.sha256.trim()
      ? rec.sha256.trim().toUpperCase()
      : undefined;
  const notes = typeof rec.notes === 'string' ? rec.notes.trim() : undefined;
  const publishedAt = typeof rec.publishedAt === 'string' ? rec.publishedAt : undefined;

  return {
    version,
    versionCode,
    tag,
    apkName,
    apkSize,
    sha256,
    githubUrl,
    notes,
    publishedAt,
  };
}

export function parseGitHubReleasePayload(raw: unknown): ReleaseManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const tag = String(rec.tag_name || '').trim();
  const version = tag.replace(/^v/i, '');
  const assets = Array.isArray(rec.assets) ? (rec.assets as Record<string, unknown>[]) : [];
  const apkAsset = assets.find((a) =>
    String(a?.name || '').toLowerCase().endsWith('.apk')
  );
  const githubUrl = String(apkAsset?.browser_download_url || '').trim();
  if (!version || !githubUrl) return null;

  const body = typeof rec.body === 'string' ? rec.body.trim() : '';
  const shaMatch = body.match(/SHA-?256[:：\s`]*([0-9a-fA-F]{64})/i);

  return {
    version,
    versionCode: 0,
    tag: tag || `v${version}`,
    apkName: String(apkAsset?.name || `tieba-liquid-app-v${version}.apk`),
    apkSize: Number(apkAsset?.size || 0) || undefined,
    sha256: shaMatch?.[1]?.toUpperCase(),
    githubUrl,
    notes: body || undefined,
    publishedAt: typeof rec.published_at === 'string' ? rec.published_at : undefined,
  };
}

export function pickNewestManifestCandidate(
  results: Array<{ manifest: ReleaseManifest; sourceLabel: string }>
): { manifest: ReleaseManifest; sourceLabel: string } | null {
  if (!results.length) return null;
  let best = results[0];
  for (let i = 1; i < results.length; i++) {
    const cur = results[i];
    const curIsNewer = isNewerRelease(cur.manifest, {
      version: best.manifest.version,
      versionCode: best.manifest.versionCode,
    });
    if (curIsNewer) {
      best = cur;
      continue;
    }
    const bestIsNewer = isNewerRelease(best.manifest, {
      version: cur.manifest.version,
      versionCode: cur.manifest.versionCode,
    });
    if (!bestIsNewer) {
      // Same version: prefer manifest with versionCode + sha256 metadata
      const curRich = (cur.manifest.versionCode > 0 ? 2 : 0) + (cur.manifest.sha256 ? 1 : 0);
      const bestRich = (best.manifest.versionCode > 0 ? 2 : 0) + (best.manifest.sha256 ? 1 : 0);
      if (curRich > bestRich) {
        best = cur;
      }
    }
  }
  return best;
}

export async function checkForAppUpdate(params: {
  currentVersion: string;
  currentVersionCode: number;
  customMirror?: string;
}): Promise<UpdateCheckResult> {
  const bust = Date.now();
  const rawManifestUrl = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/main/release-manifest.json`;

  const candidates: Array<{ label: string; url: string; kind: 'manifest' | 'github_api' }> = [];

  const cleanCustom = normalizeMirrorPrefix(params.customMirror || '');
  if (cleanCustom) {
    candidates.push({
      label: '自定义镜像',
      url: `${cleanCustom}${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
    });
  }

  candidates.push(
    {
      label: 'gh-proxy 实时节点',
      url: `https://gh-proxy.org/${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
    },
    {
      label: '香港实时加速节点',
      url: `https://hk.gh-proxy.org/${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
    },
    {
      label: 'ghfast 实时节点',
      url: `https://ghfast.top/${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
    },
    {
      label: 'GitHub 官方 API',
      url: `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
      kind: 'github_api',
    },
    {
      label: 'jsDelivr GCore CDN',
      url: `https://gcore.jsdelivr.net/gh/${GITHUB_OWNER}/${GITHUB_REPO}@main/release-manifest.json?t=${bust}`,
      kind: 'manifest',
    },
    {
      label: 'jsDelivr 国内 CDN',
      url: `https://cdn.jsdelivr.net/gh/${GITHUB_OWNER}/${GITHUB_REPO}@main/release-manifest.json?t=${bust}`,
      kind: 'manifest',
    }
  );

  // Query all sources concurrently and select the highest versionCode/semver
  // so stale CDN branch caches never hide a newly published release.
  const settled = await Promise.allSettled(
    candidates.map(async (source) => {
      const json = await fetchJsonWithTimeout<unknown>(source.url, 4800);
      const latest =
        source.kind === 'manifest'
          ? parseManifestPayload(json)
          : parseGitHubReleasePayload(json);
      if (!latest) {
        throw new Error('返回数据格式无效');
      }
      return { manifest: latest, sourceLabel: source.label };
    })
  );

  const validResults: Array<{ manifest: ReleaseManifest; sourceLabel: string }> = [];
  const errors: string[] = [];
  settled.forEach((entry, idx) => {
    if (entry.status === 'fulfilled') {
      validResults.push(entry.value);
    } else {
      const msg = entry.reason instanceof Error ? entry.reason.message : '失败';
      errors.push(`${candidates[idx].label}: ${msg}`);
    }
  });

  const best = pickNewestManifestCandidate(validResults);
  if (best) {
    return {
      hasUpdate: isNewerRelease(best.manifest, {
        version: params.currentVersion,
        versionCode: params.currentVersionCode,
      }),
      currentVersion: params.currentVersion,
      currentVersionCode: params.currentVersionCode,
      latest: best.manifest,
      sourceLabel: best.sourceLabel,
    };
  }

  throw new Error(
    `全部更新线路均未响应，请检查网络或配置自定义加速镜像（${errors.slice(0, 2).join('；')}）`
  );
}
