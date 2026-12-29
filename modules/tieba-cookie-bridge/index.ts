import { requireOptionalNativeModule } from 'expo-modules-core';

export interface ApkDownloadProgress {
  received: number;
  total: number;
  percent: number;
}

export interface ApkDownloadResult {
  filePath: string;
  size: number;
  sha256: string;
}

export interface ApkArchiveVerificationResult {
  valid: boolean;
  packageName: string;
  expectedPackageName: string;
  packageMatches: boolean;
  versionName: string;
  versionCode: number;
  signatureMatches: boolean;
  installedSignatures: string[];
  archiveSignatures: string[];
  reason?: string | null;
}

export interface ExportedApkResult {
  displayName: string;
  uri: string;
}

interface TiebaCookieBridgeNative {
  getSecureItemAsync?: (key: string) => Promise<string | null>;
  setSecureItemAsync?: (key: string, value: string) => Promise<boolean>;
  deleteSecureItemAsync?: (key: string) => Promise<boolean>;
  getCookieAsync(url: string): Promise<string>;
  setCookieAsync(url: string, cookie: string): Promise<boolean>;
  clearAllCookiesAsync(): Promise<boolean>;
  copyToClipboardAsync(text: string): Promise<boolean>;
  getClipboardTextAsync?: () => Promise<string>;
  consumeIncomingShareAsync?: () => Promise<string>;
  clearPendingIncomingShareAsync?: () => Promise<boolean>;
  resolveRedirectUrlAsync?: (shortUrl: string) => Promise<string>;
  downloadApkAsync(url: string, fileName: string): Promise<ApkDownloadResult>;
  cancelApkDownloadAsync(): Promise<boolean>;
  deleteCachedApkAsync?: (filePath: string) => Promise<boolean>;
  verifyApkArchiveAsync?: (filePath: string) => Promise<ApkArchiveVerificationResult>;
  exportApkToPublicDownloadsAsync?: (
    filePath: string,
    fileName: string
  ) => Promise<ExportedApkResult>;
  canRequestPackageInstallsAsync(): Promise<boolean>;
  openUnknownSourcesSettingsAsync(): Promise<boolean>;
  installApkAsync(filePath: string): Promise<boolean>;
  saveImageToGalleryAsync(source: string): Promise<string>;
  downloadImageToLocalAsync(
    source: string,
    destDirName: string,
    fileBaseName: string
  ): Promise<{ localUri: string; width: number; height: number; mimeType: string }>;
  addListener?: (
    eventName: 'onDownloadProgress' | 'onIncomingShare',
    listener: (event: any) => void
  ) => { remove: () => void };
}

const nativeModule = requireOptionalNativeModule<TiebaCookieBridgeNative>('TiebaCookieBridge');

export const isSecureStorageAvailable = Boolean(
  nativeModule?.getSecureItemAsync &&
    nativeModule?.setSecureItemAsync &&
    nativeModule?.deleteSecureItemAsync
);

export async function getSecureItemNative(key: string): Promise<string | null> {
  if (!nativeModule?.getSecureItemAsync) return null;
  try {
    const val = await nativeModule.getSecureItemAsync(key);
    return typeof val === 'string' ? val : null;
  } catch {
    return null;
  }
}

export async function setSecureItemNative(key: string, value: string): Promise<boolean> {
  if (!nativeModule?.setSecureItemAsync) return false;
  try {
    return Boolean(await nativeModule.setSecureItemAsync(key, value));
  } catch {
    return false;
  }
}

export async function deleteSecureItemNative(key: string): Promise<boolean> {
  if (!nativeModule?.deleteSecureItemAsync) return false;
  try {
    return Boolean(await nativeModule.deleteSecureItemAsync(key));
  } catch {
    return false;
  }
}

export async function getNativeCookies(url: string): Promise<string> {
  if (!nativeModule?.getCookieAsync) return '';
  try {
    return (await nativeModule.getCookieAsync(url)) || '';
  } catch {
    return '';
  }
}

export async function setNativeCookie(url: string, cookie: string): Promise<boolean> {
  if (!nativeModule?.setCookieAsync) return false;
  try {
    return await nativeModule.setCookieAsync(url, cookie);
  } catch {
    return false;
  }
}

export async function clearNativeCookies(): Promise<boolean> {
  if (!nativeModule?.clearAllCookiesAsync) return false;
  try {
    return await nativeModule.clearAllCookiesAsync();
  } catch {
    return false;
  }
}

let lastSelfCopiedText = '';

export function getLastSelfCopiedText(): string {
  return lastSelfCopiedText;
}

export async function copyTextNative(text: string): Promise<boolean> {
  if (!nativeModule?.copyToClipboardAsync) return false;
  try {
    const ok = Boolean(await nativeModule.copyToClipboardAsync(text));
    if (ok) {
      lastSelfCopiedText = text.trim();
    }
    return ok;
  } catch {
    return false;
  }
}

export async function getClipboardTextNative(): Promise<string> {
  if (!nativeModule?.getClipboardTextAsync) return '';
  try {
    return (await nativeModule.getClipboardTextAsync()) || '';
  } catch {
    return '';
  }
}

export async function consumeIncomingShareNative(): Promise<string> {
  if (!nativeModule?.consumeIncomingShareAsync) return '';
  try {
    return (await nativeModule.consumeIncomingShareAsync()) || '';
  } catch {
    return '';
  }
}

export async function clearPendingIncomingShareNative(): Promise<boolean> {
  if (!nativeModule?.clearPendingIncomingShareAsync) return false;
  try {
    return Boolean(await nativeModule.clearPendingIncomingShareAsync());
  } catch {
    return false;
  }
}

export async function resolveRedirectUrlNative(shortUrl: string): Promise<string> {
  if (!nativeModule?.resolveRedirectUrlAsync) return shortUrl;
  try {
    return (await nativeModule.resolveRedirectUrlAsync(shortUrl)) || shortUrl;
  } catch {
    return shortUrl;
  }
}

export function subscribeIncomingShare(
  listener: (payload: string) => void
): () => void {
  if (!nativeModule?.addListener) {
    return () => undefined;
  }
  const sub = nativeModule.addListener('onIncomingShare', (ev: { payload?: string }) => {
    if (ev?.payload) {
      listener(ev.payload);
    }
  });
  return () => {
    try {
      sub?.remove?.();
    } catch {
      // ignore
    }
  };
}

export const isNativeCookieBridgeAvailable = Boolean(nativeModule?.getCookieAsync);
export const isNativeUpdaterAvailable = Boolean(nativeModule?.downloadApkAsync);

export function subscribeApkDownloadProgress(
  listener: (progress: ApkDownloadProgress) => void
): () => void {
  if (!nativeModule?.addListener) {
    return () => undefined;
  }
  const sub = nativeModule.addListener('onDownloadProgress', listener);
  return () => {
    try {
      sub?.remove?.();
    } catch {
      // ignore
    }
  };
}

export async function downloadApkNative(
  url: string,
  fileName: string
): Promise<ApkDownloadResult> {
  if (!nativeModule?.downloadApkAsync) {
    throw new Error('当前环境不支持原生应用内下载');
  }
  return nativeModule.downloadApkAsync(url, fileName);
}

export async function cancelApkDownloadNative(): Promise<boolean> {
  if (!nativeModule?.cancelApkDownloadAsync) return false;
  try {
    return await nativeModule.cancelApkDownloadAsync();
  } catch {
    return false;
  }
}

export async function deleteCachedApkNative(filePath: string): Promise<boolean> {
  if (!nativeModule?.deleteCachedApkAsync) return false;
  try {
    return Boolean(await nativeModule.deleteCachedApkAsync(filePath));
  } catch {
    return false;
  }
}

export async function verifyApkArchiveNative(
  filePath: string
): Promise<ApkArchiveVerificationResult> {
  if (!nativeModule?.verifyApkArchiveAsync) {
    return {
      valid: false,
      packageName: '',
      expectedPackageName: '',
      packageMatches: false,
      versionName: '',
      versionCode: 0,
      signatureMatches: false,
      installedSignatures: [],
      archiveSignatures: [],
      reason: '当前环境不支持原生安装包签名校验',
    };
  }
  return nativeModule.verifyApkArchiveAsync(filePath);
}

export async function exportApkToPublicDownloadsNative(
  filePath: string,
  fileName = ''
): Promise<ExportedApkResult> {
  if (!nativeModule?.exportApkToPublicDownloadsAsync) {
    throw new Error('当前环境不支持保存到公共下载目录');
  }
  return nativeModule.exportApkToPublicDownloadsAsync(filePath, fileName);
}

export async function canRequestPackageInstalls(): Promise<boolean> {
  if (!nativeModule?.canRequestPackageInstallsAsync) return false;
  try {
    return Boolean(await nativeModule.canRequestPackageInstallsAsync());
  } catch {
    return false;
  }
}

export async function openUnknownSourcesSettings(): Promise<boolean> {
  if (!nativeModule?.openUnknownSourcesSettingsAsync) return false;
  try {
    return await nativeModule.openUnknownSourcesSettingsAsync();
  } catch {
    return false;
  }
}

export async function installApkNative(filePath: string): Promise<boolean> {
  if (!nativeModule?.installApkAsync) return false;
  try {
    return await nativeModule.installApkAsync(filePath);
  } catch {
    return false;
  }
}

export async function saveImageToGalleryNative(source: string): Promise<string> {
  if (!nativeModule?.saveImageToGalleryAsync) {
    throw new Error('当前环境不支持原生保存相册');
  }
  return nativeModule.saveImageToGalleryAsync(source);
}

export async function downloadImageToLocalNative(
  source: string,
  destDirName: string,
  fileBaseName: string
): Promise<{ localUri: string; width: number; height: number; mimeType: string }> {
  if (!nativeModule?.downloadImageToLocalAsync) {
    throw new Error('当前环境不支持原生保存表情');
  }
  return nativeModule.downloadImageToLocalAsync(source, destDirName, fileBaseName);
}
