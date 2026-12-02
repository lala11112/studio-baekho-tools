'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { projectRoot, contained } = require('./project-client.cjs');
const { atomicJson } = require('./store.cjs');

// Retired preview modules must not survive an update by copy. Keep this list
// explicit so unrelated files in an existing installation remain untouched.
const retiredPackageFiles = [
  ...['AutoHitTimerEffectScene', 'AutoHitTimerEffects', 'AutoHitTimerPreviewRendering', 'AutoHitTimerViewport', 'AutoHitTimerViewportPipe']
    .flatMap(name => [`Editor/${name}.cs`, `Editor/${name}.cs.meta`]),
  'Editor/URP.meta', 'Editor/URP/AutoHitTimerUrpPreviewRendering.cs', 'Editor/URP/AutoHitTimerUrpPreviewRendering.cs.meta',
  'Editor/URP/StudioBaekho.AutoHitTimer.Editor.URP.asmdef', 'Editor/URP/StudioBaekho.AutoHitTimer.Editor.URP.asmdef.meta',
  'Tests/Editor/AutoHitTimerEffectTests.cs', 'Tests/Editor/AutoHitTimerEffectTests.cs.meta'
];
const retiredAdapterFiles = ['FourTigerSlashMapping.cs', 'FourTigerSlashMapping.cs.meta'];
function removeRetiredFiles(directory, files, project) {
  for (const relative of files) {
    const target = path.resolve(directory, relative);
    if (!contained(project, target)) throw new Error('정리 경로가 프로젝트 밖입니다.');
    let current = target;
    while (current !== project && contained(project, current)) {
      try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error('연결된 경로의 파일은 정리할 수 없습니다.'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      current = path.dirname(current);
    }
    try { fs.unlinkSync(target); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function copyTree(source, destination, project) {
  if (!contained(project, destination)) throw new Error('설치 경로가 프로젝트 밖입니다.');
  let current = destination;
  while (contained(project, current) && current !== project) {
    if (fs.existsSync(current) && !contained(project, fs.realpathSync(current))) throw new Error('프로젝트 밖으로 연결된 설치 경로입니다.');
    current = path.dirname(current);
  }
  fs.cpSync(source, destination, { recursive: true, filter: filename => !filename.split(path.sep).some(part => part === 'Tests~' || part === 'Tests') });
}
/**
 * Keeps every installed adapter file that is about to be replaced or removed, outside Assets so Unity does not
 * compile it. The game team edits these files when the game changes, so an update must never lose their copy.
 */
function backupChangedFiles(directory, sourceDirectory, retired, project, backupRoot) {
  if (!fs.existsSync(directory)) return [];
  const names = [...fs.readdirSync(sourceDirectory).filter(name => fs.statSync(path.join(sourceDirectory, name)).isFile()), ...retired];
  const kept = [];
  for (const name of new Set(names)) {
    const current = path.join(directory, name);
    if (!fs.existsSync(current) || !fs.statSync(current).isFile()) continue;
    const incoming = path.join(sourceDirectory, name);
    if (fs.existsSync(incoming) && fs.readFileSync(incoming).equals(fs.readFileSync(current))) continue;
    const target = path.join(backupRoot, name);
    if (!contained(project, target)) throw new Error('백업 경로가 프로젝트 밖입니다.');
    fs.mkdirSync(backupRoot, { recursive: true });
    fs.copyFileSync(current, target);
    kept.push(name);
  }
  return kept;
}

function installIntegration(projectPath, kitRoot) {
  const project = projectRoot(projectPath);
  const definitions = fs.readdirSync(path.join(project, 'Assets'), { recursive: true });
  if (!definitions.some(filename => path.basename(filename) === 'WeaponActionDataSO.cs'))
    throw new Error('사인검 WeaponActionDataSO 소스가 있는 프로젝트가 필요합니다. 다른 게임에는 전용 어댑터를 작성해야 합니다.');
  const packageSource = path.join(kitRoot, 'Packages', 'com.studiobaekho.auto-hit-timer');
  const adapterSource = path.join(kitRoot, 'Integrations', 'FourTigerSword', 'AutoHitTimer', 'Editor');
  const installerSource = path.join(kitRoot, 'Installer', 'Editor');
  for (const folder of [packageSource, adapterSource, installerSource]) if (!fs.existsSync(folder)) throw new Error('Unity 연결 키트가 없습니다: ' + folder);
  const staging = path.join(project, 'AutoHitTimerIntegration');
  copyTree(packageSource, path.join(staging, 'Package'), project);
  copyTree(adapterSource, path.join(staging, 'Adapter'), project);
  copyTree(installerSource, path.join(project, 'Assets', 'StudioBaekho', 'AutoHitTimerBootstrap', 'Editor'), project);
  const installedAdapter = path.join(project, 'Assets', 'StudioBaekho', 'AutoHitTimer', 'Editor');
  // Update the already-installed adapter together with the package. Otherwise
  // its retired interface references could prevent the bootstrap compiling.
  let backedUp = [], backupFolder = '';
  // Any installed adapter is brought up to date. Its previous files are kept first.
  if (fs.existsSync(installedAdapter) && fs.readdirSync(installedAdapter).some(name => /^FourTiger.*\.cs$/.test(name))) {
    backupFolder = path.join(staging, 'Backups', new Date().toISOString().replace(/[:.]/g, '-'), 'Adapter');
    backedUp = backupChangedFiles(installedAdapter, adapterSource, retiredAdapterFiles, project, backupFolder);
    copyTree(adapterSource, installedAdapter, project);
    removeRetiredFiles(installedAdapter, retiredAdapterFiles, project);
  }
  removeRetiredFiles(path.join(staging, 'Adapter'), retiredAdapterFiles, project);
  removeRetiredFiles(path.join(staging, 'Package'), retiredPackageFiles, project);
  const library = path.join(project, 'Library');
  if (fs.existsSync(library) && !contained(project, fs.realpathSync(library))) throw new Error('프로젝트 밖으로 연결된 Library는 사용할 수 없습니다.');
  atomicJson(path.join(library, 'AutoHitTimerInstall.json'), { schemaVersion: 1, requestedUtc: new Date().toISOString(), adapter: 'four-tiger-sword' });
  const kept = backedUp.length ? ` 바뀌기 전 연결 파일 ${backedUp.length}개를 ${path.relative(project, backupFolder).split(path.sep).join('/')}에 보관했습니다.` : '';
  return { message: `연결 모듈 설치 요청을 준비했습니다. Unity 창을 클릭하면 파일을 새로고침해 설치하고, 컴파일이 끝나면 ‘새로고침’을 누르세요.${kept}`, backedUp };
}
module.exports = { installIntegration };
if (require.main === module) {
  try { console.log(installIntegration(process.argv[2], process.argv[3] || path.resolve(__dirname, '../../..')).message); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
