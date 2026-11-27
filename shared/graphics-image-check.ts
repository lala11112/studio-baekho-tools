/**
 * Cheap local pre-check of the image adopted as image→model input. Pure (pixels in, findings out): no file
 * access, no service call. Findings are warnings; only an undecodable/empty image is "unusable".
 */
export type ImagePixels = { width: number; height: number; data: ArrayLike<number> /* RGBA, row-major */ };
export type ImageCheckIssue = { code: 'unusable' | 'low-resolution' | 'busy-background' | 'cropped' | 'tiny-subject' | 'no-subject'; message: string };
export type ImageCheckResult = { level: 'ok' | 'warn' | 'unusable'; background?: 'transparent' | 'solid' | 'busy'; issues: ImageCheckIssue[] };

export const MODEL_INPUT_MIN_SIDE = 512;
export const MODEL_INPUT_RECOMMENDED_SIDE = 1024;
const SAMPLE = 256;

export function checkModelInputImage(image: ImagePixels): ImageCheckResult {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 || data.length < width * height * 4)
    return { level: 'unusable', issues: [{ code: 'unusable', message: '이미지를 읽을 수 없어요. 다른 파일을 채택하세요.' }] };
  const issues: ImageCheckIssue[] = [];
  const short = Math.min(width, height);
  if (short < MODEL_INPUT_MIN_SIDE) issues.push({ code: 'low-resolution', message: `해상도가 낮아요 (${width}×${height}) · ${MODEL_INPUT_RECOMMENDED_SIDE}px 이상 권장` });
  // Sample on a bounded grid so a 4K image costs the same as a 256px one.
  const sx = Math.max(1, Math.floor(width / SAMPLE)), sy = Math.max(1, Math.floor(height / SAMPLE));
  const cols = Math.floor((width - 1) / sx) + 1, rows = Math.floor((height - 1) / sy) + 1;
  const at = (c: number, r: number) => { const i = ((r * sy) * width + c * sx) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]]; };
  const border: number[][] = [];
  for (let c = 0; c < cols; c++) border.push(at(c, 0), at(c, rows - 1));
  for (let r = 1; r < rows - 1; r++) border.push(at(0, r), at(cols - 1, r));
  // A subject cropped at one edge still leaves most of the border as background, hence the 0.6 share.
  const transparent = border.filter(p => p[3] < 16).length / border.length > 0.6;
  let foreground: (p: number[]) => boolean, background: ImageCheckResult['background'];
  if (transparent) { background = 'transparent'; foreground = p => p[3] >= 32; }
  else {
    // Per-channel median of the border: robust to a subject touching part of the edge.
    const opaque = border.filter(p => p[3] >= 16), reference = [0, 1, 2].map(k => { const v = opaque.map(p => p[k]).sort((x, y) => x - y); return v[Math.floor(v.length / 2)] ?? 0; });
    const distance = (p: number[]) => Math.hypot(p[0] - reference[0], p[1] - reference[1], p[2] - reference[2]);
    const near = opaque.filter(p => distance(p) < 36).length / Math.max(1, opaque.length);
    background = near > 0.6 ? 'solid' : 'busy';
    foreground = p => p[3] >= 32 && distance(p) >= 48;
    if (background === 'busy') issues.push({ code: 'busy-background', message: '배경이 복잡해요 · 단색이나 투명 배경이 모델 품질에 유리해요' });
  }
  // Edge contact per side (only meaningful when the background is clean).
  if (background !== 'busy') {
    const side = (points: number[][]) => points.filter(foreground).length / points.length;
    const top = side(Array.from({ length: cols }, (_, c) => at(c, 0))), bottom = side(Array.from({ length: cols }, (_, c) => at(c, rows - 1)));
    const left = side(Array.from({ length: rows }, (_, r) => at(0, r))), right = side(Array.from({ length: rows }, (_, r) => at(cols - 1, r)));
    const cut = ([[top, '위'], [bottom, '아래'], [left, '왼쪽'], [right, '오른쪽']] as const).filter(([share]) => share > 0.02).map(([, name]) => name);
    if (cut.length) issues.push({ code: 'cropped', message: `대상이 ${cut.join('·')} 가장자리에서 잘렸어요 · 여백 있는 이미지 권장` });
    let count = 0, minC = cols, maxC = -1, minR = rows, maxR = -1;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (foreground(at(c, r))) {
      count++; if (c < minC) minC = c; if (c > maxC) maxC = c; if (r < minR) minR = r; if (r > maxR) maxR = r;
    }
    if (!count) issues.push({ code: 'no-subject', message: '대상을 찾지 못했어요 · 빈 이미지인지 확인하세요' });
    else if (((maxC - minC + 1) * (maxR - minR + 1)) / (cols * rows) < 0.08) issues.push({ code: 'tiny-subject', message: '대상이 너무 작아요 · 화면을 채우도록 다시 만들거나 잘라 주세요' });
  }
  return { level: issues.length ? 'warn' : 'ok', background, issues };
}
