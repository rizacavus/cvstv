const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { TVWebApp, TizenCertManager, ProfileManager } = require('@tizentv/webide-common-tizentv');
const tools = require('@tizentv/tools');

const APP_ID = 'cvstv00001';
const APP_NAME = 'CvsTv';
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const CERT_DIR = path.resolve(__dirname, '..', '.tizen-temp');
const LOCAL_PROFILE_PATH = path.join(CERT_DIR, 'profiles.xml');
const tvArg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const TV_IP = tvArg || process.env.TIZEN_TV_IP || '192.168.34.3:26101';
const PACKAGE_ONLY = process.argv.includes('--package-only');

function runSdb(sdbExec, args) {
  return new Promise((resolve, reject) => {
    execFile(sdbExec, args, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`${err.message}\n${stderr || stdout}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

async function ensureProfile() {
  if (process.env.TIZEN_PROFILE_PATH && fs.existsSync(process.env.TIZEN_PROFILE_PATH)) {
    return process.env.TIZEN_PROFILE_PATH;
  }
  if (fs.existsSync(LOCAL_PROFILE_PATH)) {
    return LOCAL_PROFILE_PATH;
  }

  console.log('[tizen] Yerel Tizen gelistirici sertifikasi olusturuluyor...');
  fs.mkdirSync(CERT_DIR, { recursive: true });
  const certMgr = new TizenCertManager(CERT_DIR);
  await certMgr.init();
  certMgr.createCert({
    keyFileName: 'cvstv_author',
    authorName: 'CvsTvDev',
    authorPassword: 'cvstv1234',
    countryInfo: 'TR',
    stateInfo: 'Istanbul',
    cityInfo: 'Istanbul',
    organizationInfo: 'CvsTv',
    departmentInfo: 'Dev',
    emailInfo: 'dev@cvstv.local',
  });

  const dist = certMgr.getTizenDistributorProfile('public');
  const pm = new ProfileManager(CERT_DIR);
  await pm.registerProfile(
    'TizenTest',
    {
      authorCA: certMgr.getTizenDeveloperCA(),
      authorCertPath: path.join(CERT_DIR, 'Author', 'cvstv_author.p12'),
      authorPassword: 'cvstv1234',
    },
    {
      distributorCA: dist.distributorCA,
      distributorCertPath: dist.distributorCertPath,
      distributorPassword: dist.distributorPassword,
    }
  );
  pm.setActivateProfile('TizenTest');
  return LOCAL_PROFILE_PATH;
}

async function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error('dist/ klasoru bulunamadi. Once "npm run build" calistirin.');
  }

  const profilePath = await ensureProfile();
  console.log('[tizen] .wgt paketleniyor ve imzalaniyor...');
  const app = new TVWebApp(APP_NAME, DIST_DIR, APP_ID);
  await app.buildWidget(profilePath, '');

  const wgtPath = path.resolve(DIST_DIR, `${APP_NAME}.wgt`);
  if (!fs.existsSync(wgtPath)) {
    throw new Error(`WGT olusturulamadi: ${wgtPath}`);
  }
  console.log(`[tizen] Paket hazir: ${wgtPath}`);

  if (PACKAGE_ONLY) {
    return;
  }

  const sdbExec = await tools.getSdbPath();
  const deviceTarget = TV_IP.includes(':') ? TV_IP : `${TV_IP}:26101`;
  console.log(`[tizen] TV'ye baglaniliyor (${deviceTarget})...`);
  await runSdb(sdbExec, ['connect', deviceTarget]);

  console.log("[tizen] .wgt TV'ye gonderiliyor...");
  await runSdb(sdbExec, [
    '-s',
    deviceTarget,
    'push',
    wgtPath,
    '/home/owner/share/tmp/sdk_tools/tmp/',
  ]);

  if (process.argv.includes('--clean')) {
    console.log('[tizen] Eski surum kaldiriliyor (--clean)...');
    try {
      await runSdb(sdbExec, ['-s', deviceTarget, 'shell', '0', 'vd_appuninstall', `${APP_ID}.${APP_NAME}`]);
    } catch {
      // Ilk yuklemede eski surum olmayabilir
    }
  } else {
    console.log('[tizen] Gecmis ve ayarlar korunarak guncelleme kuruluyor...');
  }

  console.log("[tizen] Uygulama TV'ye kuruluyor...");
  const installOut = await runSdb(sdbExec, [
    '-s',
    deviceTarget,
    'shell',
    '0',
    'vd_appinstall',
    `${APP_ID}.${APP_NAME}`,
    `/home/owner/share/tmp/sdk_tools/tmp/${APP_NAME}.wgt`,
  ]);
  console.log(installOut.trim());
  if (!installOut.includes('install completed')) {
    throw new Error('TV kurulumu basarisiz oldu.');
  }

  console.log("[tizen] Uygulama TV'de baslatiliyor...");
  const execOut = await runSdb(sdbExec, ['-s', deviceTarget, 'shell', '0', 'execute', `${APP_ID}.${APP_NAME}`]);
  console.log(execOut.trim());
  console.log('[tizen] Basariyla yuklendi ve baslatildi!');
}

main().catch((err) => {
  console.error('[tizen] Hata:', err.message || err);
  process.exit(1);
});
