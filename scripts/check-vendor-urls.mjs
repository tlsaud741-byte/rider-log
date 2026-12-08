import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILES = ['index.html', 'sw.js', '.github/workflows/apk.yml'];
const CDN = /https:\/\/cdnjs\.cloudflare\.com\/[^'"\s#]+/g;

export function cdnUrls(text) {
  return [...new Set(text.match(CDN) || [])].sort();
}

export function checkVendorTexts(parts) {
  const present = parts.filter(part => part.text != null);
  if (present.length < 2) return { ok: true, message: 'nothing to compare' };
  const sets = present.map(part => ({ file: part.file, urls: cdnUrls(part.text) }));
  const first = sets[0].urls.join('\n');
  const drifted = sets.filter(part => part.urls.join('\n') !== first);
  if (!drifted.length) return { ok: true, message: `${sets[0].urls.length} urls` };
  const shown = sets.map(part => `${part.file}: ${part.urls.join(' ') || '(없음)'}`).join('\n');
  return {
    ok: false,
    message: [
      `cdnjs 주소가 파일마다 다릅니다 (${sets.map(part => part.file).join(', ')}).`,
      'index.html, sw.js 의 CDN 배열, .github/workflows/apk.yml 의 curl·sed 가 같은 Leaflet/JSZip 주소를 써야 합니다.',
      '하나라도 다르면 브라우저, 오프라인 캐시, 앱 안 웹뷰가 서로 다른 라이브러리를 받습니다.',
      shown
    ].join('\n')
  };
}

export function checkVendor(root) {
  return checkVendorTexts(FILES.map(file => {
    const abs = path.join(root, file);
    return { file, text: existsSync(abs) ? readFileSync(abs, 'utf8') : null };
  }));
}

function gitText(ref, file) {
  try {
    return execFileSync('git', ['show', `${ref}:${file}`], { encoding: 'utf8', maxBuffer: 5_000_000, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

export function checkVendorRef(ref) {
  return checkVendorTexts(FILES.map(file => ({ file, text: gitText(ref, file) })));
}

function main() {
  const root = process.argv[2] || '.';
  const result = checkVendor(root);
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  console.log(`vendor urls ok (${result.message})`);
}

const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) main();
