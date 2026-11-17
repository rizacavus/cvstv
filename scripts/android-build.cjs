const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const rootDir = path.resolve(__dirname, '..');
const androidDir = path.join(rootDir, 'android');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

function findJavaHome() {
  const userProfile = process.env.USERPROFILE;
  if (userProfile) {
    const temurinDir = path.join(userProfile, '.jdks', 'temurin17');
    if (fs.existsSync(temurinDir)) {
      const subdirs = fs
        .readdirSync(temurinDir)
        .map((d) => path.join(temurinDir, d))
        .filter((p) => fs.existsSync(path.join(p, 'bin', 'java.exe')));
      if (subdirs.length > 0) return subdirs[0];
    }
  }
  if (process.env.JAVA_HOME && fs.existsSync(process.env.JAVA_HOME)) {
    return process.env.JAVA_HOME;
  }
  const jbr = 'C:\\Program Files\\Android\\Android Studio\\jbr';
  if (fs.existsSync(jbr)) return jbr;
  return undefined;
}

function findAndroidHome() {
  if (process.env.ANDROID_HOME && fs.existsSync(process.env.ANDROID_HOME)) {
    return process.env.ANDROID_HOME;
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const sdk = path.join(localAppData, 'Android', 'Sdk');
    if (fs.existsSync(sdk)) return sdk;
  }
  return undefined;
}

const env = { ...process.env };
const javaHome = findJavaHome();
const androidHome = findAndroidHome();
if (javaHome) env.JAVA_HOME = javaHome;
if (androidHome) {
  env.ANDROID_HOME = androidHome;
  env.ANDROID_SDK_ROOT = androidHome;
}

const gradleCmd = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
console.log('[android] Imzali Release APK derleniyor...');
execFileSync(path.join(androidDir, gradleCmd), ['assembleRelease'], {
  cwd: androidDir,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

const builtApk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const unsignedApk = path.join(
  androidDir,
  'app',
  'build',
  'outputs',
  'apk',
  'release',
  'app-release-unsigned.apk'
);
const sourceApk = fs.existsSync(builtApk) ? builtApk : unsignedApk;
if (!fs.existsSync(sourceApk)) {
  throw new Error('APK ciktisi bulunamadi.');
}

const outApk = path.join(rootDir, 'dist', `CVS-TV-v${pkg.version}.apk`);
fs.copyFileSync(sourceApk, outApk);
console.log(`[android] APK hazir: ${outApk}`);
