import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const rootDir = process.cwd();
const distDir = path.join(rootDir, 'dist');

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

// Generate crisp PNG icons programmatically (emerald/teal scientific DNA/book theme)
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generateIconPng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const center = (size - 1) / 2;
  const radius = size * 0.44;
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const nx = (x - center) / (size / 2);
      const ny = (y - center) / (size / 2);
      // Rounded squircle distance
      const squircle = Math.pow(Math.abs(nx), 3.6) + Math.pow(Math.abs(ny), 3.6);
      if (squircle <= 0.82) {
        // Rich deep teal to emerald gradient
        const t = (x + y) / (2 * size);
        let r = Math.round(13 + t * 16);
        let g = Math.round(118 + t * 62);
        let b = Math.round(110 + t * 48);

        // Draw a stylized white 'P' / magnifying page glyph in center
        const gx = x / size;
        const gy = y / size;
        const inStem = gx >= 0.30 && gx <= 0.42 && gy >= 0.24 && gy <= 0.76;
        const inTopBar = gx >= 0.30 && gx <= 0.64 && gy >= 0.24 && gy <= 0.35;
        const inMidBar = gx >= 0.30 && gx <= 0.64 && gy >= 0.46 && gy <= 0.56;
        const inRightArc = gx >= 0.56 && gx <= 0.70 && gy >= 0.27 && gy <= 0.53;
        const inSpark =
          Math.hypot(gx - 0.68, gy - 0.69) <= 0.085;

        if (inStem || inTopBar || inMidBar || inRightArc) {
          r = 255;
          g = 255;
          b = 255;
        } else if (inSpark) {
          // Warm amber insight dot
          r = 251;
          g = 191;
          b = 36;
        }

        raw[idx] = r;
        raw[idx + 1] = g;
        raw[idx + 2] = b;
        raw[idx + 3] = 255;
      } else {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function build() {
  const defaultProxyUrl = (process.env.PM_PROXY_URL || '').trim().replace(/\/+$/, '');
  const esbuildDefine = {
    __PM_DEFAULT_PROXY_URL__: JSON.stringify(defaultProxyUrl),
  };

  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  copyRecursive(path.join(rootDir, 'public'), distDir);

  const iconsDir = path.join(distDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), generateIconPng(size));
  }

  // Build A: IIFE scripts for background service worker, injected content script, and mic popup
  await esbuild.build({
    entryPoints: {
      background: 'src/background/index.ts',
      content: 'src/content/index.ts',
      'mic-permission': 'src/mic-permission/index.ts',
    },
    bundle: true,
    outdir: distDir,
    format: 'iife',
    target: ['chrome116'],
    sourcemap: false,
    minify: false,
    charset: 'utf8',
    define: esbuildDefine,
  });

  // Build B: ESM bundle for Side Panel & Built-in PDF Viewer (supports pdfjs-dist@4 + xlsx + pptxgenjs)
  await esbuild.build({
    entryPoints: {
      sidepanel: 'src/sidepanel/index.ts',
      pdfviewer: 'src/pdfviewer/index.ts',
    },
    bundle: true,
    outdir: distDir,
    format: 'esm',
    platform: 'browser',
    target: ['chrome116'],
    sourcemap: false,
    minify: false,
    charset: 'utf8',
    define: esbuildDefine,
  });

  // Copy PDF.js worker for offline/MV3 CSP-safe PDF parsing
  const pdfWorkerSrc = path.join(rootDir, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs');
  if (fs.existsSync(pdfWorkerSrc)) {
    fs.copyFileSync(pdfWorkerSrc, path.join(distDir, 'pdf.worker.mjs'));
  }

  if (defaultProxyUrl) {
    console.log(`Build succeeded -> dist/ (hosted proxy baked in: ${defaultProxyUrl}, zero API keys)`);
  } else {
    console.log('Build succeeded -> dist/ (default BYOK mode; set PM_PROXY_URL to pre-configure hosted trial)');
  }
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
