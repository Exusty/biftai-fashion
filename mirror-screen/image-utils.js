/**
 * Mirror · 衣序 — 图像编码、归一化多边形与等尺寸黑白掩码生成工具
 * 严格遵循 server.mjs storePhoto() (<7MB data:image/(jpeg|png|webp);base64)
 * 以及 annotation-adapter.mjs / annotation-mask.py 规范。
 */

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const round6 = (v) => Math.round(clamp01(v) * 1e6) / 1e6;

/**
 * 加载图像元素并返回解码后的 HTMLImageElement
 * @param {string} src URL / ObjectURL / DataURL
 * @returns {Promise<HTMLImageElement>}
 */
export function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    if (!src) {
      reject(new Error('图片地址为空'));
      return;
    }
    const img = new Image();
    if (/^https?:/i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败，请检查图片源或网络连接'));
    img.src = src;
  });
}

/**
 * 将本地 File 转为合规的 DataURL (data:image/jpeg;base64,... 最长边 <= 1500，小于 5MB)
 * @param {File} file
 * @param {{ maxEdge?: number, preferPng?: boolean }} options
 */
export async function fileToNormalizedDataUrl(file, options = {}) {
  if (!file) throw new Error('未选择图片文件');
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('照片不能超过 15MB，请选择更清晰轻量的图片');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await imageUrlToNormalizedDataUrl(objectUrl, options);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * 将任意可访问图片源（本地静态路径、Blob URL、DataURL 或允许 CORS 的远程图）
 * 规范化为后端 storePhoto 接受的 DataURL (< 6.5MB characters)
 * @param {string} src
 * @param {{ maxEdge?: number, preferPng?: boolean, whiteBg?: boolean }} options
 * @returns {Promise<{ dataUrl: string, width: number, height: number }>}
 */
export async function imageUrlToNormalizedDataUrl(src, options = {}) {
  const maxEdge = options.maxEdge || 1500;
  const preferPng = Boolean(options.preferPng);
  const whiteBg = options.whiteBg !== false;

  const img = await loadImageElement(src);
  const rawW = img.naturalWidth || img.width || 1024;
  const rawH = img.naturalHeight || img.height || 1024;
  const ratio = Math.min(1, maxEdge / Math.max(rawW, rawH));
  const width = Math.max(1, Math.round(rawW * ratio));
  const height = Math.max(1, Math.round(rawH * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (whiteBg) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(img, 0, 0, width, height);

  if (preferPng) {
    const pngUrl = canvas.toDataURL('image/png');
    if (pngUrl.length <= 6800000) {
      return { dataUrl: pngUrl, width, height };
    }
  }

  let quality = 0.9;
  let jpegUrl = canvas.toDataURL('image/jpeg', quality);
  while (jpegUrl.length > 6800000 && quality > 0.5) {
    quality -= 0.12;
    jpegUrl = canvas.toDataURL('image/jpeg', quality);
  }
  if (jpegUrl.length > 7000000) {
    throw new Error('编码后图片仍超过 5MB 限制，请裁剪或更换较小分辨率图片');
  }
  return { dataUrl: jpegUrl, width, height };
}

/**
 * 为局部精修准备严格同尺寸的基底图 PNG DataURL 与黑白合并掩码 PNG DataURL，
 * 并构造符合 annotation-adapter.mjs 规范的归一化 annotations 列表。
 *
 * @param {{
 *   baseSrc: string,
 *   regions: Array<{ id: string, points: Array<[number, number]>, prompt: string }>
 * }} params
 */
export async function buildLocalEditArtifacts({
  baseSrc,
  regions = [],
  requirePrompts = true,
  allowEmptyRegions = false,
}) {
  if (
    !allowEmptyRegions &&
    (!Array.isArray(regions) || regions.length < 1 || regions.length > 8)
  ) {
    throw new Error('局部精修需要框选 1 至 8 个多边形区域');
  }
  if (Array.isArray(regions) && regions.length > 8) {
    throw new Error('局部精修最多支持 8 个多边形区域');
  }

  const img = await loadImageElement(baseSrc);
  const rawW = img.naturalWidth || img.width || 1024;
  const rawH = img.naturalHeight || img.height || 1024;

  // 控制像素与 PNG 体积在 5MB / 24MP 安全线以内，保证基底图与掩码图宽高严格一致
  let maxEdge = 1440;
  let width = rawW;
  let height = rawH;
  let basePngDataUrl = '';

  for (const edge of [maxEdge, 1152, 960]) {
    const ratio = Math.min(1, edge / Math.max(rawW, rawH));
    width = Math.max(64, Math.round(rawW * ratio));
    height = Math.max(64, Math.round(rawH * ratio));

    const baseCanvas = document.createElement('canvas');
    baseCanvas.width = width;
    baseCanvas.height = height;
    const bctx = baseCanvas.getContext('2d');
    bctx.fillStyle = '#FFFFFF';
    bctx.fillRect(0, 0, width, height);
    bctx.drawImage(img, 0, 0, width, height);
    basePngDataUrl = baseCanvas.toDataURL('image/png');
    if (basePngDataUrl.length <= 6600000 && width * height <= 20000000) {
      break;
    }
  }

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = width;
  maskCanvas.height = height;
  const mctx = maskCanvas.getContext('2d');
  mctx.fillStyle = '#000000';
  mctx.fillRect(0, 0, width, height);
  mctx.fillStyle = '#FFFFFF';

  const annotations = regions.map((region, idx) => {
    const prompt = String(region.prompt || '').trim();
    if (requirePrompts && !prompt) {
      throw new Error(`请为区域 #${idx + 1} 填写局部精修描述`);
    }
    if (prompt.length > 3000) {
      throw new Error(`区域 #${idx + 1} 描述不能超过 3000 字`);
    }
    if (!Array.isArray(region.points) || region.points.length < 3 || region.points.length > 256) {
      throw new Error(`区域 #${idx + 1} 需要包含 3 至 256 个多边形顶点`);
    }

    const polygon = region.points.map(([nx, ny]) => [round6(nx), round6(ny)]);

    // 在同尺寸黑底掩码上填充纯白多边形 (R=255, G=255, B=255)
    mctx.beginPath();
    polygon.forEach(([nx, ny], pIdx) => {
      const px = nx * width;
      const py = ny * height;
      if (pIdx === 0) mctx.moveTo(px, py);
      else mctx.lineTo(px, py);
    });
    mctx.closePath();
    mctx.fill();

    return {
      seq: idx + 1,
      polygon,
      prompt,
    };
  });

  const maskPngDataUrl = maskCanvas.toDataURL('image/png');

  return {
    width,
    height,
    basePngDataUrl,
    maskPngDataUrl,
    annotations,
  };
}

/**
 * 触发浏览器下载 DataURL 或 Blob URL
 */
export function triggerImageDownload(href, filename = 'mirror-result.png') {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
