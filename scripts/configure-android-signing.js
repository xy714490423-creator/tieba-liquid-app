const fs = require('fs');
const path = require('path');

const gradlePath = path.join(process.cwd(), 'android', 'app', 'build.gradle');
let content = fs.readFileSync(gradlePath, 'utf8');

const releaseSigningBlock = [
  '',
  '        release {',
  '            storeFile file("release.keystore")',
  '            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")',
  '            keyAlias System.getenv("ANDROID_KEY_ALIAS")',
  '            keyPassword System.getenv("ANDROID_KEY_PASSWORD")',
  '        }',
].join('\n');

if (!content.includes('storeFile file("release.keystore")')) {
  if (!/signingConfigs\s*\{/.test(content)) {
    throw new Error('Could not find signingConfigs block in android/app/build.gradle');
  }
  content = content.replace(/signingConfigs\s*\{/, `signingConfigs {${releaseSigningBlock}`);
}

content = content.replace(
  /(release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
  '$1signingConfig signingConfigs.release'
);

if (!content.includes('signingConfig signingConfigs.release')) {
  throw new Error('Failed to switch release buildType to signingConfigs.release');
}

fs.writeFileSync(gradlePath, content, 'utf8');
console.log('Successfully configured release signing in android/app/build.gradle');

// Allow local/LAN HTTP OpenAI-compatible ports (e.g. http://192.168.x.x:11434/v1) on Android 9+
const manifestPath = path.join(process.cwd(), 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  if (!manifest.includes('android:usesCleartextTraffic=')) {
    manifest = manifest.replace('<application ', '<application android:usesCleartextTraffic="true" ');
    fs.writeFileSync(manifestPath, manifest, 'utf8');
    console.log('Enabled android:usesCleartextTraffic="true" in AndroidManifest.xml');
  }
}
