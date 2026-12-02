// Publishes dist/RuknOffice-Setup-<version>.exe to the "rukn-office-updates" repository.
// Usage: node build/publish-update.js <path-to-rukn-office-updates-checkout> ["release notes in Arabic"]
// The updates repository keeps only the latest version (single commit, force-pushed),
// so it never grows. Installed apps read latest.json from it (see src/updater.js).
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PART = 45 * 1024 * 1024; // GitHub refuses files over 100 MB
const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const repo = path.resolve(process.argv[2] || path.join(root, '..', 'rukn-office-updates'));
const notes = process.argv[3] || '';
const exeName = `RuknOffice-Setup-${version}.exe`;
const exe = path.join(root, 'dist', exeName);

if (!fs.existsSync(exe)) throw new Error('build first: npm run dist:win');
if (!fs.existsSync(path.join(repo, '.git'))) throw new Error('not a git checkout: ' + repo);

const git = (...a) => execFileSync('git', ['-C', repo, ...a], { stdio: 'inherit' });

for (const f of fs.readdirSync(repo)) if (f !== '.git') fs.rmSync(path.join(repo, f), { recursive: true, force: true });

const data = fs.readFileSync(exe);
const parts = [];
for (let i = 0, off = 0; off < data.length; i++, off += PART) {
  const name = `${exeName}.${i}`;
  fs.writeFileSync(path.join(repo, name), data.subarray(off, off + PART));
  parts.push(name);
}
const info = {
  version,
  sha256: crypto.createHash('sha256').update(data).digest('hex'),
  size: data.length,
  parts,
  notes,
  date: new Date().toISOString().slice(0, 10),
};
fs.writeFileSync(path.join(repo, 'latest.json'), JSON.stringify(info, null, 2) + '\n');
fs.writeFileSync(path.join(repo, 'README.md'),
  `# تحديثات برنامج ركن السيارات لخدمات التخليص\n\nهذا المستودع يستخدمه البرنامج لتحديث نفسه تلقائياً. لا تعدّل عليه يدوياً.\n\nآخر نسخة: **${version}** (${info.date})\n`);

git('checkout', '-q', '--orphan', 'publish-tmp');
git('add', '-A');
git('-c', 'user.name=Rukn Office Release', '-c', 'user.email=releases@rukn-office.invalid',
  'commit', '-q', '-m', `Release ${version}`);
git('branch', '-M', 'main');
git('push', '-f', '-u', 'origin', 'main');
console.log(`published ${version}: ${parts.length} parts, sha256 ${info.sha256}`);
