const fs = require('fs');

const appJson = require('../app.json');
const version = (process.env.MANIFEST_VERSION || appJson.expo.version || '').trim();
const versionCode = Number(process.env.MANIFEST_VERSION_CODE || appJson.expo.android.versionCode);
const apkName = (process.env.MANIFEST_APK_NAME || `tieba-liquid-app-v${version}.apk`).trim();
const apkSize = Number(process.env.MANIFEST_APK_SIZE);
const sha256 = (process.env.MANIFEST_SHA256 || '').trim().toUpperCase();
const repo = (process.env.MANIFEST_REPO || 'xy714490423-creator/tieba-liquid-app').trim();
const rawTag = (process.env.MANIFEST_TAG || '').trim();
const tag = rawTag || `v${version}`;

if (!version) {
  throw new Error('Invalid MANIFEST_VERSION: must be a non-empty version string');
}
if (!Number.isInteger(versionCode) || versionCode <= 0) {
  throw new Error(`Invalid MANIFEST_VERSION_CODE: expected positive integer, got "${process.env.MANIFEST_VERSION_CODE}"`);
}
if (!tag || !/^[0-9A-Za-z._-]+$/.test(tag)) {
  throw new Error(`Invalid MANIFEST_TAG: "${tag}"`);
}
if (!apkName || /[\\/]|\.\./.test(apkName) || !apkName.toLowerCase().endsWith('.apk')) {
  throw new Error(`Invalid MANIFEST_APK_NAME: "${apkName}"`);
}
if (!Number.isFinite(apkSize) || apkSize <= 0) {
  throw new Error(`Invalid MANIFEST_APK_SIZE: expected positive byte count, got "${process.env.MANIFEST_APK_SIZE}"`);
}
if (!/^[0-9A-F]{64}$/.test(sha256)) {
  throw new Error(`Invalid MANIFEST_SHA256: expected 64 hex characters, got "${sha256}"`);
}

let releaseNotes = '';
try {
  const notesMap = JSON.parse(fs.readFileSync('release-notes.json', 'utf8'));
  if (notesMap && typeof notesMap[version] === 'string' && notesMap[version].trim()) {
    releaseNotes = notesMap[version].trim();
  }
} catch {
  // ignore missing release-notes.json
}

let existingNotes = '';
try {
  const prev = JSON.parse(fs.readFileSync('release-manifest.json', 'utf8'));
  if (prev && prev.version === version && typeof prev.notes === 'string') {
    existingNotes = prev.notes;
  }
} catch {
  // ignore missing or malformed previous manifest
}

const manifest = {
  version,
  versionCode,
  tag,
  apkName,
  apkSize: Math.trunc(apkSize),
  sha256,
  githubUrl: `https://github.com/${repo}/releases/download/${tag}/${apkName}`,
  publishedAt: new Date().toISOString(),
  notes: releaseNotes || existingNotes || `百度贴吧纯净版 ${tag}（arm64-v8a，原位覆盖升级）`,
};

fs.writeFileSync('release-manifest.json', JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('Updated release-manifest.json:', manifest.tag, manifest.apkSize, manifest.sha256);
