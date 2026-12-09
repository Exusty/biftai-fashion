/**
 * Mirror · 衣序 — 后端业务 API 客户端与鉴权媒体加载器
 *
 * 严格对齐 /root/mirror-team/app/server.mjs 及 team-access.mjs 真实契约：
 * - BASE 默认包含 /mirror，相对路径不重复加 /mirror
 * - 会话共享：sessionStorage['mirror.team-api.' + base]
 * - 只读与生成路由：严禁接入任何删除/清空生产数据的接口
 */

import { DEFAULT_API_BASE, STORAGE_KEYS } from './presets.js';

export const DEFAULT_EDIT_IMAGE_HOSTS = [
  'fashion-design.oss-cn-beijing.aliyuncs.com',
];

const PROTECTED_MEDIA_SUBPATH_RE =
  /^\/images\/[\w.-]+$|^\/api\/patterns\/[\w-]+\/files\/[^/]+$/;

/**
 * 严格对齐生产后端 annotation-adapter.mjs:4-8 的白名单 HTTPS 443 图片地址校验：
 * 禁止为空、禁止 data: URL、禁止非 https:、禁止非 443 端口、禁止 userinfo、禁止非白名单域名。
 */
export function validateLocalEditImageUrl(
  rawUrl,
  fieldLabel = '图片 URL',
  allowedHosts = DEFAULT_EDIT_IMAGE_HOSTS
) {
  const value = String(rawUrl || '').trim();
  if (!value) {
    throw new Error(
      `请填写必填的白名单 HTTPS ${fieldLabel}（base_image_url 与 mask_image_url 缺一不可）`
    );
  }
  if (/^data:/i.test(value)) {
    throw new Error(
      `${fieldLabel} 不接受本地 Data URL；生产接口仅允许白名单主机（${allowedHosts.join(
        ', '
      )}）上的 HTTPS 443 图片地址`
    );
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${fieldLabel} 格式无效，请输入完整的 https:// 地址`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${fieldLabel} 必须使用 https: 协议`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${fieldLabel} 不允许包含用户名或密码信息`);
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error(`${fieldLabel} 必须使用标准 HTTPS 443 端口`);
  }
  const normalizedAllowed = new Set(
    (Array.isArray(allowedHosts) ? allowedHosts : DEFAULT_EDIT_IMAGE_HOSTS)
      .map((h) => String(h || '').trim().toLowerCase())
      .filter(Boolean)
  );
  if (!normalizedAllowed.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `${fieldLabel} 域名（${parsed.hostname}）不在后端允许白名单（${[
        ...normalizedAllowed,
      ].join(', ')}）内`
    );
  }
  return parsed.toString();
}

export function normalizeApiBase(rawBase) {
  const trimmed = String(rawBase || '').trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_API_BASE;
}

export class MirrorApiClient {
  constructor() {
    this.blobUrlCache = new Map();
  }

  getApiBase() {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CUSTOM_API_BASE);
      if (saved && saved.trim()) {
        return normalizeApiBase(saved);
      }
    } catch {
      // ignore storage access issues
    }
    return DEFAULT_API_BASE;
  }

  setApiBase(nextBase) {
    const normalized = normalizeApiBase(nextBase);
    try {
      if (normalized === DEFAULT_API_BASE) {
        localStorage.removeItem(STORAGE_KEYS.CUSTOM_API_BASE);
      } else {
        localStorage.setItem(STORAGE_KEYS.CUSTOM_API_BASE, normalized);
      }
    } catch {
      // ignore
    }
    return normalized;
  }

  resetApiBase() {
    try {
      localStorage.removeItem(STORAGE_KEYS.CUSTOM_API_BASE);
    } catch {
      // ignore
    }
    return DEFAULT_API_BASE;
  }

  getSessionKey(base = this.getApiBase()) {
    return STORAGE_KEYS.TEAM_SESSION_PREFIX + normalizeApiBase(base);
  }

  getSession() {
    const key = this.getSessionKey();
    try {
      const parsed = JSON.parse(sessionStorage.getItem(key) || 'null');
      if (!parsed || !parsed.token) return null;
      if (parsed.expiresAt && Number(parsed.expiresAt) <= Date.now()) {
        sessionStorage.removeItem(key);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  saveSession(sessionObj) {
    const key = this.getSessionKey();
    const record = {
      token: String(sessionObj.token || '').trim(),
      mediaToken: String(sessionObj.mediaToken || '').trim(),
      expiresAt:
        Number(sessionObj.expiresAt) || Date.now() + 8 * 60 * 60 * 1000,
    };
    if (!record.token) {
      throw new Error('未获取到有效 Bearer Token');
    }
    try {
      sessionStorage.setItem(key, JSON.stringify(record));
    } catch {
      // ignore
    }
    return record;
  }

  clearSession() {
    try {
      sessionStorage.removeItem(this.getSessionKey());
    } catch {
      // ignore
    }
    this.disposeBlobCache();
  }

  disposeBlobCache() {
    for (const objectUrl of this.blobUrlCache.values()) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    }
    this.blobUrlCache.clear();
  }

  buildUrl(relativePath) {
    const base = this.getApiBase();
    let rel = String(relativePath || '').trim();
    if (!rel || /^[a-zA-Z][a-zA-Z\d+.-]*:/i.test(rel) || rel.startsWith('//')) {
      throw new Error('安全拦截：业务 API 请求仅允许相对当前 API BASE 的受信任路径');
    }
    // 防止误传重复的 /mirror 前缀
    if (base.endsWith('/mirror') && rel.startsWith('/mirror/')) {
      rel = rel.slice('/mirror'.length);
    }
    if (!rel.startsWith('/')) {
      rel = '/' + rel;
    }
    return base + rel;
  }

  /**
   * 严格解析并验证媒体 URL 是否与当前配置的 apiBase 完全同源且属于受保护媒体路径。
   * 只有返回 kind === 'trusted-media' 时，才允许发送 Authorization: Bearer 或附加 ?access=<mediaToken>。
   */
  parseTrustedMediaUrl(imagePath) {
    const raw = String(imagePath || '').trim();
    if (!raw) return { kind: 'empty', url: '' };
    if (
      /^(data:|blob:)/i.test(raw) ||
      raw.startsWith('./') ||
      raw.startsWith('../')
    ) {
      return { kind: 'local', url: raw };
    }

    let baseUrl;
    try {
      baseUrl = new URL(this.getApiBase(), window.location?.origin || 'http://localhost');
    } catch {
      return { kind: 'untrusted', url: '' };
    }
    const basePath = baseUrl.pathname.replace(/\/+$/, '');

    let candidate;
    if (/^[a-zA-Z][a-zA-Z\d+.-]*:/i.test(raw) || raw.startsWith('//')) {
      try {
        candidate = new URL(raw, baseUrl.origin);
      } catch {
        return { kind: 'untrusted', url: '' };
      }
      if (!/^https?:$/i.test(candidate.protocol)) {
        return { kind: 'untrusted', url: '' };
      }
    } else {
      let rel = raw;
      if (basePath && rel.startsWith(basePath + '/')) {
        rel = rel.slice(basePath.length);
      }
      if (!rel.startsWith('/')) {
        rel = '/' + rel;
      }
      try {
        candidate = new URL(basePath + rel, baseUrl.origin);
      } catch {
        return { kind: 'untrusted', url: '' };
      }
    }

    // 外域或含认证信息的 URL 严禁附带任何生产凭据
    if (
      candidate.origin !== baseUrl.origin ||
      candidate.username ||
      candidate.password
    ) {
      candidate.searchParams.delete('access');
      return { kind: 'external', url: candidate.toString() };
    }

    const subPath = basePath
      ? candidate.pathname.startsWith(basePath + '/')
        ? candidate.pathname.slice(basePath.length)
        : ''
      : candidate.pathname;

    if (!PROTECTED_MEDIA_SUBPATH_RE.test(subPath)) {
      candidate.searchParams.delete('access');
      return { kind: 'external', url: candidate.toString() };
    }

    const cleanTrusted = new URL(candidate.pathname, baseUrl.origin);
    return { kind: 'trusted-media', url: cleanTrusted.toString() };
  }

  /**
   * 邀请码登录：POST /api/team/session
   * @param {string} code 邀请码（当服务端开启 MIRROR_PUBLIC_TEST=1 时支持空字符串）
   */
  async loginWithInviteCode(code) {
    const base = this.getApiBase();
    const url = this.buildUrl('/api/team/session');
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: String(code ?? '').trim() }),
        signal: AbortSignal.timeout(12000),
      });
    } catch {
      throw new Error(
        '无法连接到后端接口（可能是本地调试触发 CORS 跨域拦截或云实例地址已变更）'
      );
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.token) {
      if (res.status === 403 && data?.error) {
        throw new Error(
          `${data.error}（生产后端 ALLOWED_ORIGINS 当前仅放行 https://biftai.fashion）`
        );
      }
      throw new Error(data?.error || `登录失败（HTTP ${res.status}）`);
    }

    if (base !== this.getApiBase()) throw new Error('服务地址已切换，请重新登录');
    return this.saveSession(data);
  }

  /**
   * 通用鉴权 JSON 请求（绝不自动循环重试，保护生产服务）
   */
  async request(
    relativePath,
    { method = 'GET', body, timeoutMs = 25000, signal } = {}
  ) {
    const session = this.getSession();
    if (!session?.token) {
      throw new Error('当前未登录，请先在右上角「接口与邀请码」中完成登录认证');
    }

    const headers = new Headers();
    headers.set('Authorization', `Bearer ${session.token}`);
    if (body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const mergedSignal =
      signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([signal, timeoutSignal])
        : signal || timeoutSignal;

    let res;
    try {
      res = await fetch(this.buildUrl(relativePath), {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: mergedSignal,
      });
    } catch (err) {
      if (err?.name === 'AbortError' && signal?.aborted) {
        throw err;
      }
      throw new Error('网络请求失败或超时，请检查 API BASE 地址与 CORS 源限制');
    }

    const payload = await res.json().catch(() => ({}));
    if (res.status === 401) {
      this.clearSession();
      throw new Error(payload?.error || '登录凭证已失效，请重新输入邀请码');
    }
    if (!res.ok) {
      throw new Error(payload?.error || `接口请求失败（HTTP ${res.status}）`);
    }
    return payload;
  }

  /**
   * 健康检查：GET /api/health
   */
  async checkHealth() {
    return this.request('/api/health', { method: 'GET', timeoutMs: 10000 });
  }

  /**
   * 只读拉取云端衣橱状态：GET /api/state
   */
  async fetchReadonlyWardrobe() {
    const state = await this.request('/api/state', {
      method: 'GET',
      timeoutMs: 12000,
    });
    if (!Array.isArray(state?.garments)) throw new Error('库存数据暂时无法读取');
    return state.garments.filter(g => g?.id && !g.archived);
  }

  /**
   * 人物全身试穿：POST /api/generate
   * 严格 mode: "tryon"，同一次请求同时传 person_image 与 garment_image DataURL，
   * 不传 garment_ids / outfit_id，不依赖服务端共享“最新人物图”状态。
   */
  async submitTryOn({ personImage, garmentImage, garmentCategory, prompt }) {
    if (!personImage || !/^data:image\/(jpeg|png|webp);base64,/.test(personImage)) {
      throw new Error('人物图片需为小于 5MB 的 JPEG/PNG/WebP Base64 DataURL');
    }
    if (!garmentImage || !/^data:image\/(jpeg|png|webp);base64,/.test(garmentImage)) {
      throw new Error('服装图片需为小于 5MB 的 JPEG/PNG/WebP Base64 DataURL');
    }

    const payload = {
      mode: 'tryon',
      person_image: personImage,
      garment_image: garmentImage,
      garment_category: String(garmentCategory || '上衣').trim(),
    };
    const trimmedPrompt = String(prompt || '').trim();
    if (trimmedPrompt) {
      payload.prompt = trimmedPrompt;
    }

    return this.request('/api/generate', {
      method: 'POST',
      body: payload,
      timeoutMs: 35000,
    });
  }

  /**
   * AI 衣橱单品生成：POST /api/garments/generate
   * 必填 name, category；可选 color, description
   */
  async submitGarmentGenerate({ name, category, color, description }) {
    const cleanName = String(name || '').trim();
    const cleanCategory = String(category || '').trim();
    if (!cleanName || !cleanCategory) {
      throw new Error('请填写单品名称（name）和品类（category）');
    }

    const payload = {
      name: cleanName,
      category: cleanCategory,
    };
    if (String(color || '').trim()) {
      payload.color = String(color).trim();
    }
    if (String(description || '').trim()) {
      payload.description = String(description).trim();
    }

    return this.request('/api/garments/generate', {
      method: 'POST',
      body: payload,
      timeoutMs: 30000,
    });
  }

  /**
   * 多区域局部编辑：POST /api/local-edit
   * 严格发送 mode: "edit", operation: "select", base_image_url, mask_image_url, annotations (1~8项)
   * 首次直接编辑绝不传 source_job_id、profile_id、parent_history_id
   */
  async submitLocalEdit({ baseImageUrl, maskImageUrl, annotations, allowedHosts }) {
    const validBaseUrl = validateLocalEditImageUrl(
      baseImageUrl,
      '对齐底图地址（base_image_url）',
      allowedHosts
    );
    const validMaskUrl = validateLocalEditImageUrl(
      maskImageUrl,
      '合成黑白蒙版地址（mask_image_url）',
      allowedHosts
    );
    if (!Array.isArray(annotations) || annotations.length < 1 || annotations.length > 8) {
      throw new Error('annotations 必须包含 1 至 8 个编辑区域');
    }

    const payload = {
      mode: 'edit',
      operation: 'select',
      base_image_url: validBaseUrl,
      mask_image_url: validMaskUrl,
      annotations: annotations.map((item, index) => ({
        seq: Number(item.seq) || index + 1,
        polygon: item.polygon,
        prompt: String(item.prompt || '').trim(),
      })),
    };

    return this.request('/api/local-edit', {
      method: 'POST',
      body: payload,
      timeoutMs: 45000,
    });
  }

  /**
   * 查询业务任务状态：GET /api/jobs/{id}
   * 必须使用业务 job.id，严禁使用 ComfyUI remote_id
   */
  async getJob(jobId, { signal } = {}) {
    const cleanId = String(jobId || '').trim();
    if (!cleanId) throw new Error('任务业务 ID 不能为空');
    return this.request(`/api/jobs/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      timeoutMs: 20000,
      signal,
    });
  }

  /**
   * 构建带 mediaToken 查询参数的图片地址（仅限与当前 apiBase 同源且属于受保护媒体路径的目标）
   */
  buildMediaQueryUrl(imagePath, download = false) {
    const parsed = this.parseTrustedMediaUrl(imagePath);
    if (parsed.kind === 'empty' || parsed.kind === 'untrusted') return '';
    if (parsed.kind === 'local' || parsed.kind === 'external') {
      // 本地静态资源或外域地址严禁附加 mediaToken
      return parsed.url;
    }

    const session = this.getSession();
    const full = parsed.url;
    const params = [];
    if (download) params.push('download=1');
    if (session?.mediaToken) {
      params.push('access=' + encodeURIComponent(session.mediaToken));
    }
    if (!params.length) return full;
    return full + (full.includes('?') ? '&' : '?') + params.join('&');
  }

  /**
   * 鉴权读取服务端图片并转为本地可安全渲染与 Canvas 读取的 ObjectURL：
   * - 严格校验目标 URL 必须与当前 apiBase 完全同源且属于受保护媒体路径，外域地址绝不发送 Authorization 或 mediaToken；
   * - 同源受保护媒体优先通过 fetch 携带 Authorization: Bearer <token> 转 Blob ObjectURL，回退同源 ?access=<mediaToken>。
   */
  async resolveAuthenticatedImageUrl(imagePath, { signal } = {}) {
    const parsed = this.parseTrustedMediaUrl(imagePath);
    if (parsed.kind === 'empty' || parsed.kind === 'untrusted') return '';
    if (parsed.kind === 'local') return parsed.url;
    if (parsed.kind === 'external') {
      // 外域或非本服务受保护媒体路径：拒绝走带凭据下载，不附加任何 Authorization 头或 access 参数
      return parsed.url;
    }

    const targetUrl = parsed.url;
    const cacheKey = `${this.getApiBase()}::${targetUrl}`;
    if (this.blobUrlCache.has(cacheKey)) {
      return this.blobUrlCache.get(cacheKey);
    }

    const session = this.getSession();
    if (session?.token) {
      const timeoutSignal = AbortSignal.timeout(20000);
      const mergedSignal =
        signal && typeof AbortSignal.any === 'function'
          ? AbortSignal.any([signal, timeoutSignal])
          : signal || timeoutSignal;
      try {
        const res = await fetch(targetUrl, {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.token}` },
          redirect: 'error',
          signal: mergedSignal,
        });
        if (res.ok) {
          const blob = await res.blob();
          const objectUrl = URL.createObjectURL(blob);
          this.blobUrlCache.set(cacheKey, objectUrl);
          return objectUrl;
        }
      } catch (err) {
        if (err?.name === 'AbortError' && signal?.aborted) {
          throw err;
        }
        // fallback to same-origin mediaToken query URL below
      }
    }

    if (session?.mediaToken) {
      return this.buildMediaQueryUrl(targetUrl, false);
    }

    return targetUrl;
  }
}
