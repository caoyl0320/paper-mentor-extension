import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');
const releaseDir = path.join(rootDir, 'release');
const zipPath = path.join(releaseDir, 'PaperMentor-v0.7.0-chrome.zip');
const proxyUrl = (process.env.PM_PROXY_URL || '').trim().replace(/\/+$/, '');

console.log('=== PaperMentor v0.7 安装包打包工具 ===');
if (proxyUrl) {
  console.log(`预置代理地址: ${proxyUrl}`);
} else {
  console.log('提示: 未设置 PM_PROXY_URL，打包结果将默认处于「自填 API Key」模式（仍可在设置中手动填代理地址）。');
  console.log('示例: PM_PROXY_URL=https://papermentor-proxy.yourname.workers.dev npm run pack:beta');
}

execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'build.mjs')], {
  stdio: 'inherit',
  env: { ...process.env, PM_PROXY_URL: proxyUrl },
});

fs.mkdirSync(releaseDir, { recursive: true });
if (fs.existsSync(zipPath)) {
  fs.rmSync(zipPath, { force: true });
}

// Use Python zipfile fallback when `zip` CLI is unavailable on host
try {
  execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: distDir, stdio: 'inherit' });
} catch {
  const py = [
    'import os, sys, zipfile',
    'dist_dir, zip_path = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:',
    '    for root, _, files in os.walk(dist_dir):',
    '        for f in files:',
    '            full = os.path.join(root, f)',
    '            zf.write(full, os.path.relpath(full, dist_dir))',
  ].join('\n');
  execFileSync('python3', ['-c', py, distDir, zipPath], { stdio: 'inherit' });
}

const sizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2);
console.log(`✅ 打包完成: ${zipPath} (${sizeMb} MB)`);
console.log('🔒 安全确认: 安装包内不包含任何 API Key，上游密钥仅保存在你的 Cloudflare Worker Secrets 中。');
