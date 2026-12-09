/**
 * Mirror · 衣序 — 多区域局部精修交互画布（1~8 区域 · 支持多边形点选 / 矩形框选 / 自由涂抹圈选）
 * 所有选区统一存储为 [0, 1] 归一化多边形顶点数组（3~256 点），严格对齐 annotation-adapter.mjs。
 */

import { REGION_COLORS } from './presets.js';

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export class PolygonAnnotationCanvas {
  /**
   * @param {{
   *   canvas: HTMLCanvasElement,
   *   maskPreviewCanvas?: HTMLCanvasElement,
   *   onChange?: (state: object) => void,
   * }} options
   */
  constructor({ canvas, maskPreviewCanvas, onChange }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.maskPreviewCanvas = maskPreviewCanvas || null;
    this.onChange = onChange || (() => {});

    this.enabled = false;
    this.tool = 'polygon'; // 'polygon' | 'rect' | 'lasso'
    this.maxRegions = 8;
    this.regions = []; // [{ id, points: [[nx,ny],...], prompt }]
    this.activeRegionId = null;

    // 正在绘制中的草稿状态
    this.draftPoints = [];
    this.hoverPoint = null;
    this.pointerDownStart = null;
    this.isDragging = false;

    this.naturalWidth = 1280;
    this.naturalHeight = 1707;

    this.bindEvents();
  }

  setImageDimensions(width, height) {
    this.naturalWidth = Math.max(64, Number(width) || 1280);
    this.naturalHeight = Math.max(64, Number(height) || 1707);
    this.syncCanvasResolution();
    this.render();
  }

  syncCanvasResolution() {
    // 保持清晰高分绘制缓冲区（匹配图片比例，最长边 1440）
    const ratio = Math.min(1, 1440 / Math.max(this.naturalWidth, this.naturalHeight));
    const w = Math.max(320, Math.round(this.naturalWidth * ratio));
    const h = Math.max(320, Math.round(this.naturalHeight * ratio));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.render();
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    this.canvas.style.pointerEvents = this.enabled ? 'auto' : 'none';
    if (!this.enabled) {
      this.cancelDraft();
    }
    this.render();
  }

  setTool(toolName) {
    if (['polygon', 'rect', 'lasso'].includes(toolName)) {
      this.tool = toolName;
      this.cancelDraft();
      this.emitChange();
      this.render();
    }
  }

  getNormalizedPoint(evt) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return [0.5, 0.5];
    const nx = clamp01((evt.clientX - rect.left) / rect.width);
    const ny = clamp01((evt.clientY - rect.top) / rect.height);
    return [nx, ny];
  }

  bindEvents() {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault();

      if (this.regions.length >= this.maxRegions && this.draftPoints.length === 0) {
        this.emitChange('最多支持 8 个局部精修区域，请先删除或编辑已有区域');
        return;
      }

      const pt = this.getNormalizedPoint(e);

      if (this.tool === 'polygon') {
        // 若已有 >=3 点且点击靠近起点，则直接闭合多边形
        if (this.draftPoints.length >= 3) {
          const [sx, sy] = this.draftPoints[0];
          const dx = (pt[0] - sx) * this.canvas.width;
          const dy = (pt[1] - sy) * this.canvas.height;
          if (Math.hypot(dx, dy) <= 28) {
            this.commitDraftPolygon();
            return;
          }
        }
        if (this.draftPoints.length < 256) {
          this.draftPoints.push(pt);
          this.hoverPoint = pt;
          this.emitChange();
          this.render();
        }
        return;
      }

      if (this.tool === 'rect') {
        this.canvas.setPointerCapture?.(e.pointerId);
        this.pointerDownStart = pt;
        this.isDragging = true;
        this.draftPoints = [pt, pt, pt, pt];
        this.render();
        return;
      }

      if (this.tool === 'lasso') {
        this.canvas.setPointerCapture?.(e.pointerId);
        this.isDragging = true;
        this.draftPoints = [pt];
        this.render();
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.enabled) return;
      const pt = this.getNormalizedPoint(e);

      if (this.tool === 'polygon') {
        if (this.draftPoints.length > 0) {
          this.hoverPoint = pt;
          this.render();
        }
        return;
      }

      if (!this.isDragging) return;

      if (this.tool === 'rect' && this.pointerDownStart) {
        const [x0, y0] = this.pointerDownStart;
        const [x1, y1] = pt;
        const minX = Math.min(x0, x1);
        const maxX = Math.max(x0, x1);
        const minY = Math.min(y0, y1);
        const maxY = Math.max(y0, y1);
        this.draftPoints = [
          [minX, minY],
          [maxX, minY],
          [maxX, maxY],
          [minX, maxY],
        ];
        this.render();
        return;
      }

      if (this.tool === 'lasso') {
        const last = this.draftPoints[this.draftPoints.length - 1];
        const dist = Math.hypot(
          (pt[0] - last[0]) * this.canvas.width,
          (pt[1] - last[1]) * this.canvas.height
        );
        if (dist >= 14 && this.draftPoints.length < 180) {
          this.draftPoints.push(pt);
          this.render();
        }
      }
    });

    const finishDrag = (e) => {
      if (!this.enabled || !this.isDragging) return;
      this.isDragging = false;
      this.canvas.releasePointerCapture?.(e.pointerId);

      if (this.tool === 'rect' && this.draftPoints.length === 4) {
        const xs = this.draftPoints.map((p) => p[0]);
        const ys = this.draftPoints.map((p) => p[1]);
        const bw = (Math.max(...xs) - Math.min(...xs)) * this.canvas.width;
        const bh = (Math.max(...ys) - Math.min(...ys)) * this.canvas.height;
        if (bw >= 18 && bh >= 18) {
          this.commitDraftPolygon();
        } else {
          this.cancelDraft();
        }
        this.pointerDownStart = null;
        return;
      }

      if (this.tool === 'lasso') {
        if (this.draftPoints.length >= 3) {
          // 适度抽稀控制在 <= 64 顶点
          if (this.draftPoints.length > 64) {
            const step = this.draftPoints.length / 64;
            const simplified = [];
            for (let i = 0; i < 64; i += 1) {
              simplified.push(this.draftPoints[Math.floor(i * step)]);
            }
            this.draftPoints = simplified;
          }
          this.commitDraftPolygon();
        } else {
          this.cancelDraft();
        }
      }
    };

    this.canvas.addEventListener('pointerup', finishDrag);
    this.canvas.addEventListener('pointercancel', finishDrag);

    this.canvas.addEventListener('dblclick', (e) => {
      if (!this.enabled) return;
      if (this.tool === 'polygon' && this.draftPoints.length >= 3) {
        e.preventDefault();
        this.commitDraftPolygon();
      }
    });
  }

  commitDraftPolygon(initialPrompt = '') {
    if (this.draftPoints.length < 3) return false;
    if (this.regions.length >= this.maxRegions) {
      this.cancelDraft();
      return false;
    }

    const id = 'reg-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    const points = this.draftPoints.slice(0, 256).map(([x, y]) => [clamp01(x), clamp01(y)]);
    this.regions.push({
      id,
      points,
      prompt: initialPrompt,
    });
    this.activeRegionId = id;
    this.draftPoints = [];
    this.hoverPoint = null;
    this.pointerDownStart = null;
    this.isDragging = false;
    this.render();
    this.emitChange();
    return true;
  }

  undoLastVertexOrRegion() {
    if (this.draftPoints.length > 0) {
      this.draftPoints.pop();
      if (this.draftPoints.length === 0) this.hoverPoint = null;
      this.render();
      this.emitChange();
      return;
    }
    if (this.regions.length > 0) {
      const removed = this.regions.pop();
      if (this.activeRegionId === removed.id) {
        this.activeRegionId = this.regions[this.regions.length - 1]?.id || null;
      }
      this.render();
      this.emitChange();
    }
  }

  cancelDraft() {
    this.draftPoints = [];
    this.hoverPoint = null;
    this.pointerDownStart = null;
    this.isDragging = false;
    this.render();
    this.emitChange();
  }

  clearAll() {
    this.regions = [];
    this.activeRegionId = null;
    this.cancelDraft();
  }

  removeRegion(regionId) {
    this.regions = this.regions.filter((r) => r.id !== regionId);
    if (this.activeRegionId === regionId) {
      this.activeRegionId = this.regions[0]?.id || null;
    }
    this.render();
    this.emitChange();
  }

  selectRegion(regionId) {
    this.activeRegionId = regionId;
    this.render();
    this.emitChange();
  }

  updateRegionPrompt(regionId, prompt) {
    const target = this.regions.find((r) => r.id === regionId);
    if (target) {
      target.prompt = prompt;
      this.emitChange();
    }
  }

  loadSampleDualRegions() {
    this.draftPoints = [];
    this.hoverPoint = null;
    this.regions = [
      {
        id: 'reg-sample-1',
        points: [
          [0.34, 0.24],
          [0.66, 0.24],
          [0.68, 0.48],
          [0.32, 0.48],
        ],
        prompt: '将上衣更换为米白色法式翻领亚麻衬衫，保留自然褶皱与纽扣细节',
      },
      {
        id: 'reg-sample-2',
        points: [
          [0.31, 0.51],
          [0.69, 0.51],
          [0.72, 0.84],
          [0.28, 0.84],
        ],
        prompt: '将下装修改为炭灰色高腰垂感阔腿西裤，裤线挺括利落',
      },
    ];
    this.activeRegionId = 'reg-sample-1';
    this.render();
    this.emitChange();
  }

  getState() {
    return {
      enabled: this.enabled,
      tool: this.tool,
      regions: this.regions.map((r, idx) => ({
        ...r,
        seq: idx + 1,
        color: REGION_COLORS[idx % REGION_COLORS.length],
      })),
      activeRegionId: this.activeRegionId,
      draftCount: this.draftPoints.length,
    };
  }

  emitChange(notice = '') {
    this.onChange({
      ...this.getState(),
      notice,
    });
  }

  render() {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (this.enabled) {
      // 极轻微暗角提示画布处于可交互标注态
      ctx.save();
      ctx.strokeStyle = 'rgba(246, 201, 30, 0.72)';
      ctx.lineWidth = 4;
      ctx.setLineDash([14, 10]);
      ctx.strokeRect(4, 4, w - 8, h - 8);
      ctx.restore();
    }

    // 绘制已闭合的 1~8 个多边形区域
    this.regions.forEach((region, idx) => {
      const palette = REGION_COLORS[idx % REGION_COLORS.length];
      const isSelected = region.id === this.activeRegionId;
      const pts = region.points.map(([nx, ny]) => [nx * w, ny * h]);
      if (pts.length < 3) return;

      ctx.save();
      ctx.beginPath();
      pts.forEach(([px, py], i) => {
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = palette.fill;
      ctx.fill();

      ctx.lineWidth = isSelected ? 5 : 3.5;
      ctx.strokeStyle = palette.stroke;
      ctx.stroke();

      // 绘制顶点
      pts.forEach(([px, py]) => {
        ctx.beginPath();
        ctx.arc(px, py, isSelected ? 7 : 5, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = palette.badge;
        ctx.stroke();
      });

      // 绘制区域编号徽章 (#1 ~ #8)
      const [bx, by] = pts[0];
      const label = `#${idx + 1}`;
      ctx.font = '600 22px "Instrument Sans Variable", "PingFang SC", sans-serif';
      const badgeW = 48;
      const badgeH = 34;
      const rx = Math.min(w - badgeW - 8, Math.max(8, bx - 6));
      const ry = Math.min(h - badgeH - 8, Math.max(8, by - badgeH - 6));

      ctx.fillStyle = palette.badge;
      ctx.beginPath();
      ctx.roundRect(rx, ry, badgeW, badgeH, 10);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = palette.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, rx + badgeW / 2, ry + badgeH / 2 + 1);
      ctx.restore();
    });

    // 绘制正在点选/拖拽中的草稿选区
    if (this.draftPoints.length > 0) {
      const pts = this.draftPoints.map(([nx, ny]) => [nx * w, ny * h]);
      ctx.save();
      ctx.beginPath();
      pts.forEach(([px, py], i) => {
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      if (this.tool === 'polygon' && this.hoverPoint) {
        ctx.lineTo(this.hoverPoint[0] * w, this.hoverPoint[1] * h);
      } else if (pts.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(246, 201, 30, 0.20)';
        ctx.fill();
      }

      ctx.strokeStyle = '#F6C91E';
      ctx.lineWidth = 4;
      ctx.setLineDash([10, 6]);
      ctx.stroke();

      pts.forEach(([px, py], i) => {
        ctx.beginPath();
        ctx.arc(px, py, i === 0 ? 11 : 7, 0, Math.PI * 2);
        ctx.fillStyle = i === 0 ? '#F6C91E' : '#FFFFFF';
        ctx.fill();
        ctx.setLineDash([]);
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#1A2150';
        ctx.stroke();
      });
      ctx.restore();
    }

    this.renderMaskPreview();
  }

  renderMaskPreview() {
    const preview = this.maskPreviewCanvas;
    if (!preview) return;
    const ratio = this.naturalWidth / this.naturalHeight;
    const pw = 240;
    const ph = Math.max(120, Math.round(pw / ratio));
    if (preview.width !== pw || preview.height !== ph) {
      preview.width = pw;
      preview.height = ph;
    }
    const pctx = preview.getContext('2d');
    pctx.fillStyle = '#000000';
    pctx.fillRect(0, 0, pw, ph);
    pctx.fillStyle = '#FFFFFF';

    this.regions.forEach((region) => {
      if (region.points.length < 3) return;
      pctx.beginPath();
      region.points.forEach(([nx, ny], idx) => {
        const x = nx * pw;
        const y = ny * ph;
        if (idx === 0) pctx.moveTo(x, y);
        else pctx.lineTo(x, y);
      });
      pctx.closePath();
      pctx.fill();
    });
  }
}
