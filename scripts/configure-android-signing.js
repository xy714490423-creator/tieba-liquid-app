const fs = require('fs');
const path = require('path');

/**
 * Find a Groovy/Gradle named block `<name> { ... }` using balanced brace scanning
 * while skipping single-line comments, block comments, and quoted strings.
 */
function findNamedBlock(source, blockName, fromIndex = 0, toIndex = source.length) {
  let i = fromIndex;
  const end = Math.min(toIndex, source.length);

  while (i < end) {
    const ch = source[i];
    const next = i + 1 < end ? source[i + 1] : '';

    // Skip single-line comments
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < end && source[i] !== '\n') i++;
      continue;
    }
    // Skip block comments
    if (ch === '/' && next === '*') {
      i += 2;
      while (i + 1 < end && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    // Skip single/double quoted strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < end) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Match identifier
    if (/[A-Za-z_]/.test(ch)) {
      const identStart = i;
      while (i < end && /[A-Za-z0-9_]/.test(source[i])) i++;
      const ident = source.slice(identStart, i);

      if (ident === blockName) {
        // Ensure not preceded by '.' (e.g. signingConfigs.release)
        let prevIdx = identStart - 1;
        while (prevIdx >= fromIndex && /\s/.test(source[prevIdx])) prevIdx--;
        if (prevIdx >= fromIndex && source[prevIdx] === '.') {
          continue;
        }

        // Skip whitespace before '{'
        let braceIdx = i;
        while (braceIdx < end && /\s/.test(source[braceIdx])) braceIdx++;
        if (braceIdx < end && source[braceIdx] === '{') {
          let depth = 1;
          let scan = braceIdx + 1;
          while (scan < end && depth > 0) {
            const c = source[scan];
            const n = scan + 1 < end ? source[scan + 1] : '';
            if (c === '/' && n === '/') {
              scan += 2;
              while (scan < end && source[scan] !== '\n') scan++;
              continue;
            }
            if (c === '/' && n === '*') {
              scan += 2;
              while (scan + 1 < end && !(source[scan] === '*' && source[scan + 1] === '/')) scan++;
              scan += 2;
              continue;
            }
            if (c === '"' || c === "'") {
              const q = c;
              scan++;
              while (scan < end) {
                if (source[scan] === '\\') {
                  scan += 2;
                  continue;
                }
                if (source[scan] === q) {
                  scan++;
                  break;
                }
                scan++;
              }
              continue;
            }
            if (c === '{') depth++;
            else if (c === '}') depth--;
            scan++;
          }
          if (depth !== 0) {
            throw new Error(`Unclosed brace while scanning block "${blockName}"`);
          }
          const closeBrace = scan - 1;
          return {
            start: identStart,
            openBrace: braceIdx,
            closeBrace,
            bodyStart: braceIdx + 1,
            bodyEnd: closeBrace,
            body: source.slice(braceIdx + 1, closeBrace),
          };
        }
      }
      continue;
    }

    i++;
  }

  return null;
}

function stripComments(snippet) {
  return snippet
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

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

// 1. Inject release signingConfig inside signingConfigs { ... }
const signingConfigsBlock = findNamedBlock(content, 'signingConfigs');
if (!signingConfigsBlock) {
  throw new Error('Could not find signingConfigs block in android/app/build.gradle');
}

const existingReleaseSigning = findNamedBlock(
  content,
  'release',
  signingConfigsBlock.bodyStart,
  signingConfigsBlock.bodyEnd
);
if (!existingReleaseSigning) {
  content =
    content.slice(0, signingConfigsBlock.openBrace + 1) +
    releaseSigningBlock +
    content.slice(signingConfigsBlock.openBrace + 1);
}

// 2. Locate buildTypes { ... } and update ONLY buildTypes.release { ... }
const buildTypesBlock = findNamedBlock(content, 'buildTypes');
if (!buildTypesBlock) {
  throw new Error('Could not find buildTypes block in android/app/build.gradle');
}

const releaseBuildType = findNamedBlock(
  content,
  'release',
  buildTypesBlock.bodyStart,
  buildTypesBlock.bodyEnd
);
if (!releaseBuildType) {
  throw new Error('Could not find buildTypes.release block in android/app/build.gradle');
}

let updatedReleaseBody = releaseBuildType.body;
if (/signingConfig\s+signingConfigs\.debug\b/.test(stripComments(updatedReleaseBody))) {
  updatedReleaseBody = updatedReleaseBody.replace(
    /^(\s*)signingConfig\s+signingConfigs\.debug\b/gm,
    '$1signingConfig signingConfigs.release'
  );
} else if (!/signingConfig\s+signingConfigs\.release\b/.test(stripComments(updatedReleaseBody))) {
  updatedReleaseBody = `\n            signingConfig signingConfigs.release${updatedReleaseBody}`;
}

content =
  content.slice(0, releaseBuildType.bodyStart) +
  updatedReleaseBody +
  content.slice(releaseBuildType.bodyEnd);

// 3. Strict post-write verification of both signingConfigs and buildTypes.{debug, release}
const verifiedSigningConfigs = findNamedBlock(content, 'signingConfigs');
const verifiedReleaseSigning =
  verifiedSigningConfigs &&
  findNamedBlock(
    content,
    'release',
    verifiedSigningConfigs.bodyStart,
    verifiedSigningConfigs.bodyEnd
  );
if (
  !verifiedReleaseSigning ||
  !verifiedReleaseSigning.body.includes('storeFile file("release.keystore")')
) {
  throw new Error('Verification failed: signingConfigs.release is missing release.keystore');
}

const verifiedBuildTypes = findNamedBlock(content, 'buildTypes');
if (!verifiedBuildTypes) {
  throw new Error('Verification failed: buildTypes block missing after edit');
}

const verifiedDebug = findNamedBlock(
  content,
  'debug',
  verifiedBuildTypes.bodyStart,
  verifiedBuildTypes.bodyEnd
);
const verifiedRelease = findNamedBlock(
  content,
  'release',
  verifiedBuildTypes.bodyStart,
  verifiedBuildTypes.bodyEnd
);

if (!verifiedDebug) {
  throw new Error('Verification failed: buildTypes.debug block missing');
}
const cleanDebugBody = stripComments(verifiedDebug.body);
if (
  !/signingConfig\s+signingConfigs\.debug\b/.test(cleanDebugBody) ||
  /signingConfig\s+signingConfigs\.release\b/.test(cleanDebugBody)
) {
  throw new Error(
    'Verification failed: buildTypes.debug must retain signingConfigs.debug and must not use signingConfigs.release'
  );
}

if (!verifiedRelease) {
  throw new Error('Verification failed: buildTypes.release block missing');
}
const cleanReleaseBody = stripComments(verifiedRelease.body);
if (
  !/signingConfig\s+signingConfigs\.release\b/.test(cleanReleaseBody) ||
  /signingConfig\s+signingConfigs\.debug\b/.test(cleanReleaseBody)
) {
  throw new Error(
    'Verification failed: buildTypes.release must use signingConfigs.release and must not retain signingConfigs.debug'
  );
}

fs.writeFileSync(gradlePath, content, 'utf8');
console.log('Successfully configured and verified release signing in android/app/build.gradle');

// 4. Write strict network_security_config.xml (HTTPS by default; cleartext only for local loopback/emulator)
const xmlDir = path.join(process.cwd(), 'android', 'app', 'src', 'main', 'res', 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
const networkSecurityConfigPath = path.join(xmlDir, 'network_security_config.xml');
const networkSecurityConfigXml = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<network-security-config>',
  '  <base-config cleartextTrafficPermitted="false">',
  '    <trust-anchors>',
  '      <certificates src="system" />',
  '    </trust-anchors>',
  '  </base-config>',
  '  <domain-config cleartextTrafficPermitted="true">',
  '    <domain includeSubdomains="false">localhost</domain>',
  '    <domain includeSubdomains="false">127.0.0.1</domain>',
  '    <domain includeSubdomains="false">::1</domain>',
  '    <domain includeSubdomains="false">10.0.2.2</domain>',
  '  </domain-config>',
  '</network-security-config>',
  '',
].join('\n');
fs.writeFileSync(networkSecurityConfigPath, networkSecurityConfigXml, 'utf8');
console.log('Wrote android/app/src/main/res/xml/network_security_config.xml');

// 5. Patch AndroidManifest.xml <application ...> tag safely (supports multi-line tags)
const manifestPath = path.join(
  process.cwd(),
  'android',
  'app',
  'src',
  'main',
  'AndroidManifest.xml'
);
if (fs.existsSync(manifestPath)) {
  const manifest = fs.readFileSync(manifestPath, 'utf8');
  const appTagMatch = manifest.match(/<application\b[\s\S]*?>/);
  if (!appTagMatch) {
    throw new Error('Could not find <application> tag in AndroidManifest.xml');
  }

  let appTag = appTagMatch[0];

  // Remove any global usesCleartextTraffic attribute
  appTag = appTag.replace(/\s+android:usesCleartextTraffic\s*=\s*"[^"]*"/g, '');

  // Ensure android:networkSecurityConfig="@xml/network_security_config"
  if (/\bandroid:networkSecurityConfig\s*=\s*"[^"]*"/.test(appTag)) {
    appTag = appTag.replace(
      /\bandroid:networkSecurityConfig\s*=\s*"[^"]*"/,
      'android:networkSecurityConfig="@xml/network_security_config"'
    );
  } else {
    appTag = appTag.replace(
      /^<application\b/,
      '<application android:networkSecurityConfig="@xml/network_security_config"'
    );
  }

  // Ensure android:allowBackup="false"
  if (/\bandroid:allowBackup\s*=\s*"[^"]*"/.test(appTag)) {
    appTag = appTag.replace(/\bandroid:allowBackup\s*=\s*"[^"]*"/, 'android:allowBackup="false"');
  } else {
    appTag = appTag.replace(/^<application\b/, '<application android:allowBackup="false"');
  }

  if (
    !appTag.includes('android:networkSecurityConfig="@xml/network_security_config"') ||
    !appTag.includes('android:allowBackup="false"') ||
    appTag.includes('android:usesCleartextTraffic=')
  ) {
    throw new Error('Verification failed while patching <application> in AndroidManifest.xml');
  }

  const updatedManifest =
    manifest.slice(0, appTagMatch.index) +
    appTag +
    manifest.slice(appTagMatch.index + appTagMatch[0].length);
  fs.writeFileSync(manifestPath, updatedManifest, 'utf8');
  console.log(
    'Configured android:networkSecurityConfig and android:allowBackup="false" in AndroidManifest.xml'
  );
}
