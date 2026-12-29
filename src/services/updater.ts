export const GITHUB_OWNER = 'xy714490423-creator';
export const GITHUB_REPO = 'tieba-liquid-app';

const TRUSTED_RELEASE_PREFIX = `/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/`;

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
    hint: '填写任意 HTTPS 加速前缀',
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

export interface ManifestCandidate {
  manifest: ReleaseManifest;
  sourceLabel: string;
  isOfficial?: boolean;
}

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  currentVersionCode: number;
  latest: ReleaseManifest;
  sourceLabel: string;
}

export function isValidSha256Hex(sha?: string): sha is string {
  return typeof sha === 'string' && /^[0-9A-Fa-f]{64}$/.test(sha.trim());
}

export function isTrustedGithubDownloadUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001F\u007F\s]/.test(trimmed)) return false;
  if (trimmed.includes('?') || trimmed.includes('#')) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname.toLowerCase() !== 'github.com') return false;
    if (parsed.port !== '') return false;
    if (parsed.username !== '' || parsed.password !== '') return false;
    if (parsed.search || parsed.hash) return false;

    const schemeEnd = trimmed.indexOf('://');
    const rawPathStart = schemeEnd >= 0 ? trimmed.indexOf('/', schemeEnd + 3) : -1;
    const rawPath = rawPathStart >= 0 ? trimmed.slice(rawPathStart) : '';
    if (/(?:^|\/)\.{1,2}(?:\/|$)|%2e|%2f|%5c|\\/i.test(rawPath)) {
      return false;
    }

    const pathname = parsed.pathname;
    if (/%2e|%2f|%5c|\\/i.test(pathname)) {
      return false;
    }
    if (!pathname.toLowerCase().startsWith(TRUSTED_RELEASE_PREFIX.toLowerCase())) {
      return false;
    }
    const rest = pathname.slice(TRUSTED_RELEASE_PREFIX.length);
    const segments = rest.split('/');
    if (segments.length !== 2) return false;

    const decodedSegments: string[] = [];
    for (const seg of segments) {
      if (!seg || seg === '.' || seg === '..' || seg.includes('\\') || /%2e|%2f|%5c/i.test(seg)) {
        return false;
      }
      let decoded = seg;
      for (let i = 0; i < 2; i++) {
        let next: string;
        try {
          next = decodeURIComponent(decoded);
        } catch {
          return false;
        }
        if (next === decoded) break;
        decoded = next;
      }
      if (
        !decoded ||
        decoded === '.' ||
        decoded === '..' ||
        decoded.includes('..') ||
        decoded.includes('/') ||
        decoded.includes('\\') ||
        /%2e|%2f|%5c/i.test(decoded) ||
        /[\u0000-\u001F\u007F]/.test(decoded)
      ) {
        return false;
      }
      decodedSegments.push(decoded);
    }

    const fileName = decodedSegments[1].toLowerCase();
    return fileName.endsWith('.apk') && fileName.length > 4;
  } catch {
    return false;
  }
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (
    h.includes(':') &&
    (h === '::1' ||
      h === '::' ||
      h.startsWith('fc') ||
      h.startsWith('fd') ||
      h.startsWith('fe8') ||
      h.startsWith('fe9') ||
      h.startsWith('fea') ||
      h.startsWith('feb') ||
      h.startsWith('::ffff:'))
  ) {
    return true;
  }
  const ipv4Match = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [b0, b1] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      b0 === 0 ||
      b0 === 10 ||
      b0 === 127 ||
      (b0 === 100 && b1 >= 64 && b1 <= 127) ||
      (b0 === 169 && b1 === 254) ||
      (b0 === 172 && b1 >= 16 && b1 <= 31) ||
      (b0 === 192 && b1 === 168) ||
      b0 >= 224
    ) {
      return true;
    }
  }
  return false;
}

function parseSemverParts(raw: string): { core: number[]; prerelease: string[] } {
  const cleaned = raw.trim().replace(/^v/i, '').split('+')[0];
  const dashIdx = cleaned.indexOf('-');
  const coreStr = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
  const preStr = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : '';
  const core = coreStr
    .split('.')
    .map((part) => Number(part.replace(/\D/g, '')) || 0);
  const prerelease = preStr
    ? preStr
        .split('.')
        .map((id) => id.trim())
        .filter(Boolean)
    : [];
  return { core, prerelease };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  const len = Math.max(pa.core.length, pb.core.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa.core[i] ?? 0;
    const vb = pb.core[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  // Release version has higher precedence than pre-release version (e.g. 1.3.0 > 1.3.0-rc.1)
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const preLen = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < preLen; i++) {
    const ia = aPre[i];
    const ib = bPre[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;

    const aNum = /^\d+$/.test(ia);
    const bNum = /^\d+$/.test(ib);
    if (aNum && bNum) {
      const na = Number(ia);
      const nb = Number(ib);
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (aNum !== bNum) {
      // SemVer 2.0: numeric identifiers always have lower precedence than non-numeric identifiers
      return aNum ? -1 : 1;
    } else {
      return ia > ib ? 1 : -1;
    }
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
  if (!trimmed || /[\u0000-\u001F\u007F\s]/.test(trimmed)) return '';
  if (/^http:\/\//i.test(trimmed)) {
    return '';
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https:\/\//i.test(trimmed)) {
    return '';
  }
  const candidate = /^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return '';
    if (!parsed.hostname || isPrivateOrLocalHostname(parsed.hostname)) return '';
    if (parsed.username || parsed.password) return '';
    if (parsed.search || parsed.hash) return '';
    const pathname = parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`;
    return `${parsed.origin}${pathname}`;
  } catch {
    return '';
  }
}

export function buildAcceleratedUrl(
  githubUrl: string,
  routeId: UpdateRouteId,
  customPrefix = ''
): string {
  const cleanUrl = githubUrl.trim();
  if (!isTrustedGithubDownloadUrl(cleanUrl)) return '';
  if (routeId === 'github_direct') return cleanUrl;
  if (routeId === 'custom') {
    const prefix = normalizeMirrorPrefix(customPrefix);
    return prefix ? `${prefix}${cleanUrl}` : '';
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

function sanitizeApkName(raw: unknown, fallback: string): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name || /[\\/]|\.\.|[\u0000-\u001F\u007F]/.test(name)) {
    return fallback;
  }
  return name.toLowerCase().endsWith('.apk') ? name : fallback;
}

export function parseManifestPayload(raw: unknown): ReleaseManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const version = String(rec.version || '').trim().replace(/^v/i, '');
  const githubUrl = String(rec.githubUrl || '').trim();
  if (!version || !isTrustedGithubDownloadUrl(githubUrl)) return null;

  const rawSha = typeof rec.sha256 === 'string' ? rec.sha256.trim().toUpperCase() : '';
  if (!isValidSha256Hex(rawSha)) return null;

  const versionCode = Number(rec.versionCode || 0) || 0;
  const tag = String(rec.tag || `v${version}`).trim();
  const fallbackName = `tieba-liquid-app-v${version}.apk`;
  const apkName = sanitizeApkName(rec.apkName, fallbackName);
  const rawSize = Number(rec.apkSize || 0);
  const apkSize = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : undefined;
  const notes = typeof rec.notes === 'string' ? rec.notes.trim() : undefined;
  const publishedAt = typeof rec.publishedAt === 'string' ? rec.publishedAt : undefined;

  return {
    version,
    versionCode,
    tag,
    apkName,
    apkSize,
    sha256: rawSha,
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
  if (!version || !isTrustedGithubDownloadUrl(githubUrl)) return null;

  const body = typeof rec.body === 'string' ? rec.body.trim() : '';
  const shaMatch = body.match(/SHA-?256[:：\s`]*([0-9a-fA-F]{64})/i);
  const sha256 = shaMatch?.[1]?.toUpperCase();
  if (!isValidSha256Hex(sha256)) return null;

  const fallbackName = `tieba-liquid-app-v${version}.apk`;
  const rawSize = Number(apkAsset?.size || 0);

  return {
    version,
    versionCode: 0,
    tag: tag || `v${version}`,
    apkName: sanitizeApkName(apkAsset?.name, fallbackName),
    apkSize: Number.isFinite(rawSize) && rawSize > 0 ? rawSize : undefined,
    sha256,
    githubUrl,
    notes: body || undefined,
    publishedAt: typeof rec.published_at === 'string' ? rec.published_at : undefined,
  };
}

function isOfficialCandidate(item: ManifestCandidate): boolean {
  if (item.isOfficial === true) return true;
  if (item.isOfficial === false) return false;
  return /GitHub\s*官方/i.test(item.sourceLabel);
}

function manifestMetadataRichness(manifest: ReleaseManifest): number {
  return (
    (manifest.versionCode > 0 ? 2 : 0) +
    (isValidSha256Hex(manifest.sha256) ? 2 : manifest.sha256 ? 1 : 0)
  );
}

function selectHighestVersionCandidate(items: ManifestCandidate[]): ManifestCandidate {
  let best = items[0];
  for (let i = 1; i < items.length; i++) {
    const cur = items[i];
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
      const curRich = manifestMetadataRichness(cur.manifest);
      const bestRich = manifestMetadataRichness(best.manifest);
      if (
        curRich > bestRich ||
        (curRich === bestRich && isOfficialCandidate(cur) && !isOfficialCandidate(best))
      ) {
        best = cur;
      }
    }
  }
  return best;
}

export function pickNewestManifestCandidate(
  results: Array<ManifestCandidate>
): ManifestCandidate | null {
  if (!results.length) return null;

  // 1. Official GitHub sources always take authority when present:
  //    a third-party proxy can NEVER spoof a higher version or conflicting hash/URL.
  const officials = results.filter(isOfficialCandidate);
  if (officials.length > 0) {
    const officialBest = selectHighestVersionCandidate(officials);
    const officialSha = officialBest.manifest.sha256?.toUpperCase() || '';

    // Allow a same-release mirror only to supply missing metadata (e.g. versionCode when
    // GitHub Releases API returns versionCode=0) while strictly matching version, URL, and SHA.
    const consistentSameRelease = results.filter((cur) => {
      if (compareSemver(cur.manifest.version, officialBest.manifest.version) !== 0) {
        return false;
      }
      if (
        officialBest.manifest.versionCode > 0 &&
        cur.manifest.versionCode > 0 &&
        cur.manifest.versionCode !== officialBest.manifest.versionCode
      ) {
        return false;
      }
      if (cur.manifest.githubUrl !== officialBest.manifest.githubUrl) {
        return false;
      }
      const curSha = cur.manifest.sha256?.toUpperCase() || '';
      if (officialSha && curSha && curSha !== officialSha) {
        return false;
      }
      return true;
    });

    if (
      officialBest.manifest.versionCode > 0 &&
      isValidSha256Hex(officialBest.manifest.sha256)
    ) {
      return officialBest;
    }

    let chosen = officialBest;
    for (const cur of consistentSameRelease) {
      const curRich = manifestMetadataRichness(cur.manifest);
      const chosenRich = manifestMetadataRichness(chosen.manifest);
      if (curRich > chosenRich) {
        chosen = cur;
      }
    }
    return chosen;
  }

  // 2. When no official source is reachable, prevent a single rogue proxy from spoofing a fake
  //    high version by preferring versions corroborated by >= 2 independent sources when available.
  const groups = new Map<string, ManifestCandidate[]>();
  for (const item of results) {
    const key = [
      item.manifest.version.trim().toLowerCase(),
      String(item.manifest.versionCode || 0),
      (item.manifest.sha256 || '').trim().toUpperCase(),
      item.manifest.githubUrl.trim(),
    ].join('|');
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      groups.set(key, [item]);
    }
  }

  const corroborated: ManifestCandidate[] = [];
  for (const bucket of groups.values()) {
    const distinctSources = new Set(bucket.map((b) => b.sourceLabel));
    if (distinctSources.size >= 2) {
      corroborated.push(...bucket);
    }
  }

  if (corroborated.length > 0) {
    return selectHighestVersionCandidate(corroborated);
  }

  return selectHighestVersionCandidate(results);
}

export async function checkForAppUpdate(params: {
  currentVersion: string;
  currentVersionCode: number;
  customMirror?: string;
}): Promise<UpdateCheckResult> {
  const bust = Date.now();
  const rawManifestUrl = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/main/release-manifest.json`;

  const candidates: Array<{
    label: string;
    url: string;
    kind: 'manifest' | 'github_api';
    isOfficial: boolean;
  }> = [];

  const cleanCustom = normalizeMirrorPrefix(params.customMirror || '');
  if (cleanCustom) {
    candidates.push({
      label: '自定义镜像',
      url: `${cleanCustom}${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
      isOfficial: false,
    });
  }

  candidates.push(
    {
      label: 'GitHub 官方 Raw',
      url: `${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
      isOfficial: true,
    },
    {
      label: 'GitHub 官方 API',
      url: `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`,
      kind: 'github_api',
      isOfficial: true,
    },
    {
      label: 'gh-proxy 实时节点',
      url: `https://gh-proxy.org/${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
      isOfficial: false,
    },
    {
      label: '香港实时加速节点',
      url: `https://hk.gh-proxy.org/${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
      isOfficial: false,
    },
    {
      label: 'ghfast 实时节点',
      url: `https://ghfast.top/${rawManifestUrl}?t=${bust}`,
      kind: 'manifest',
      isOfficial: false,
    },
    {
      label: 'jsDelivr GCore CDN',
      url: `https://gcore.jsdelivr.net/gh/${GITHUB_OWNER}/${GITHUB_REPO}@main/release-manifest.json?t=${bust}`,
      kind: 'manifest',
      isOfficial: false,
    },
    {
      label: 'jsDelivr 国内 CDN',
      url: `https://cdn.jsdelivr.net/gh/${GITHUB_OWNER}/${GITHUB_REPO}@main/release-manifest.json?t=${bust}`,
      kind: 'manifest',
      isOfficial: false,
    }
  );

  // Query all sources concurrently, prioritizing official GitHub authority and consensus.
  const settled = await Promise.allSettled(
    candidates.map(async (source) => {
      const json = await fetchJsonWithTimeout<unknown>(source.url, 4800);
      const latest =
        source.kind === 'manifest'
          ? parseManifestPayload(json)
          : parseGitHubReleasePayload(json);
      if (!latest) {
        throw new Error('返回数据格式或校验字段无效');
      }
      return {
        manifest: latest,
        sourceLabel: source.label,
        isOfficial: source.isOfficial,
      };
    })
  );

  const validResults: ManifestCandidate[] = [];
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
