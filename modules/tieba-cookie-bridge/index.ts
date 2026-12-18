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

interface TiebaCookieBridgeNative {
  getCookieAsync(url: string): Promise<string>;
  setCookieAsync(url: string, cookie: string): Promise<boolean>;
  clearAllCookiesAsync(): Promise<boolean>;
  copyToClipboardAsync(text: string): Promise<boolean>;
  getClipboardTextAsync?: () => Promise<string>;
  consumeIncomingShareAsync?: () => Promise<string>;
  resolveRedirectUrlAsync?: (shortUrl: string) => Promise<string>;
  downloadApkAsync(url: string, fileName: string): Promise<ApkDownloadResult>;
  cancelApkDownloadAsync(): Promise<boolean>;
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
  lastSelfCopiedText = text.trim();
  if (!nativeModule?.copyToClipboardAsync) return false;
  try {
    return await nativeModule.copyToClipboardAsync(text);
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

export async function canRequestPackageInstalls(): Promise<boolean> {
  if (!nativeModule?.canRequestPackageInstallsAsync) return true;
  try {
    return await nativeModule.canRequestPackageInstallsAsync();
  } catch {
    return true;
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
