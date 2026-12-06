import { requireOptionalNativeModule } from 'expo-modules-core';

interface TiebaCookieBridgeNative {
  getCookieAsync(url: string): Promise<string>;
  setCookieAsync(url: string, cookie: string): Promise<boolean>;
  clearAllCookiesAsync(): Promise<boolean>;
  copyToClipboardAsync(text: string): Promise<boolean>;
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

export async function copyTextNative(text: string): Promise<boolean> {
  if (!nativeModule?.copyToClipboardAsync) return false;
  try {
    return await nativeModule.copyToClipboardAsync(text);
  } catch {
    return false;
  }
}

export const isNativeCookieBridgeAvailable = Boolean(nativeModule?.getCookieAsync);
