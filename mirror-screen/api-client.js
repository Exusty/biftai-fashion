/**
 * Mirror · 衣序 — 后端业务 API 客户端与鉴权媒体加载器
 *
 * 严格对齐 /root/mirror-team/app/server.mjs 及 team-access.mjs 真实契约：
 * - BASE 默认包含 /mirror，相对路径不重复加 /mirror
 * - 会话共享：sessionStorage['mirror.team-api.' + base]
 * - 只读与生成路由：严禁接入任何删除/清空生产数据的接口
 */

import { DEFAULT_API_BASE, STORAGE_KEYS } from './presets.js';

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
    if (/^(https?:|data:|blob:)/i.test(rel)) return rel;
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
   * 邀请码登录：POST /api/team/session
   * @param {string} code 邀请码（当服务端开启 MIRROR_PUBLIC_TEST=1 时支持空字符串）
   */
  async loginWithInviteCode(code) {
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

    return this.saveSession(data);
  }

  /**
   * 通用鉴权 JSON 请求（绝不自动循环重试，保护生产服务）
   */
  async request(relativePath, { method = 'GET', body, timeoutMs = 25000 } = {}) {
    const session = this.getSession();
    if (!session?.token) {
      throw new Error('当前未登录，请先在右上角「接口与邀请码」中完成登录认证');
    }

    const headers = new Headers();
    headers.set('Authorization', `Bearer ${session.token}`);
    if (body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }

    let res;
    try {
      res = await fetch(this.buildUrl(relativePath), {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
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
    const garments = Array.isArray(state?.garments)
      ? state.garments.filter(
          (g) => g && !g.archived && g.status === '可穿' && g.image
        )
      : [];
    return garments;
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
  async submitLocalEdit({ baseImageUrl, maskImageUrl, annotations }) {
    if (!baseImageUrl || !maskImageUrl) {
      throw new Error('缺少基底图（base_image_url）或掩码图（mask_image_url）');
    }
    if (!Array.isArray(annotations) || annotations.length < 1 || annotations.length > 8) {
      throw new Error('annotations 必须包含 1 至 8 个编辑区域');
    }

    const payload = {
      mode: 'edit',
      operation: 'select',
      base_image_url: baseImageUrl,
      mask_image_url: maskImageUrl,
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
  async getJob(jobId) {
    const cleanId = String(jobId || '').trim();
    if (!cleanId) throw new Error('任务业务 ID 不能为空');
    return this.request(`/api/jobs/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      timeoutMs: 20000,
    });
  }

  /**
   * 构建带 mediaToken 查询参数的图片地址（兼容原站 team-access.mjs mediaPath 机制）
   */
  buildMediaQueryUrl(imagePath, download = false) {
    if (!imagePath) return '';
    if (/^(data:|blob:|https?:)/i.test(imagePath)) return imagePath;
    const session = this.getSession();
    const full = this.buildUrl(imagePath);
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
   * 1. 优先通过 fetch 携带 Authorization: Bearer <token> 读取二进制并转为 Blob ObjectURL（解决 <img> 无法带 Bearer 头及 Canvas 跨域污染）；
   * 2. 若跨域受限但存在 mediaToken，则回退至 ?access=<mediaToken> URL。
   */
  async resolveAuthenticatedImageUrl(imagePath) {
    if (!imagePath) return '';
    if (/^(data:|blob:)/i.test(imagePath) || imagePath.startsWith('./') || imagePath.startsWith('../')) {
      return imagePath;
    }

    const cacheKey = `${this.getApiBase()}::${imagePath}`;
    if (this.blobUrlCache.has(cacheKey)) {
      return this.blobUrlCache.get(cacheKey);
    }

    const session = this.getSession();
    const targetUrl = this.buildUrl(imagePath);

    if (session?.token) {
      try {
        const res = await fetch(targetUrl, {
          method: 'GET',
          headers: { Authorization: `Bearer ${session.token}` },
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) {
          const blob = await res.blob();
          const objectUrl = URL.createObjectURL(blob);
          this.blobUrlCache.set(cacheKey, objectUrl);
          return objectUrl;
        }
      } catch {
        // fallback to mediaToken query URL below
      }
    }

    if (session?.mediaToken) {
      return this.buildMediaQueryUrl(imagePath, false);
    }

    return targetUrl;
  }
}
