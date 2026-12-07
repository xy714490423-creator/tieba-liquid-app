const fs = require('fs');

const version = process.env.MANIFEST_VERSION || require('../app.json').expo.version;
const versionCode = Number(process.env.MANIFEST_VERSION_CODE || require('../app.json').expo.android.versionCode) || 0;
const apkName = process.env.MANIFEST_APK_NAME || `tieba-liquid-app-v${version}.apk`;
const apkSize = Number(process.env.MANIFEST_APK_SIZE || 0) || 0;
const sha256 = (process.env.MANIFEST_SHA256 || '').trim().toUpperCase();
const repo = process.env.MANIFEST_REPO || 'xy714490423-creator/tieba-liquid-app';
const tag = `v${version}`;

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
  apkSize,
  sha256,
  githubUrl: `https://github.com/${repo}/releases/download/${tag}/${apkName}`,
  publishedAt: new Date().toISOString(),
  notes: releaseNotes || existingNotes || `百度贴吧纯净版 ${tag}（arm64-v8a，原位覆盖升级）`,
};

fs.writeFileSync('release-manifest.json', JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('Updated release-manifest.json:', manifest.tag, manifest.apkSize, manifest.sha256);
