/**
 * Mirror · 衣序 — 2160 × 3840 竖屏试衣镜主应用控制器
 */

import {
  DEFAULT_API_BASE,
  STORAGE_KEYS,
  GARMENT_CATEGORIES,
  PERSON_PRESETS,
  GARMENT_QUICK_TEMPLATES,
} from './presets.js';
import {
  loadImageElement,
  fileToNormalizedDataUrl,
  imageUrlToNormalizedDataUrl,
  buildLocalEditArtifacts,
  triggerImageDownload,
} from './image-utils.js';
import {
  MirrorApiClient,
  DEFAULT_EDIT_IMAGE_HOSTS,
  validateLocalEditImageUrl,
} from './api-client.js';
import { CameraController } from './camera-controller.js';
import { PolygonAnnotationCanvas } from './polygon-canvas.js';

const STAGE_WIDTH = 2160;
const STAGE_HEIGHT = 3840;
const POLL_INTERVAL_MS = 2500;
const POLL_TIMEOUT_MS = 90000;

class MirrorPortraitApp {
  constructor() {
    this.api = new MirrorApiClient();

    // 视图与工作台状态
    this.viewMode = this.readInitialViewMode(); // 'fit' | 'native'
    this.activeTab = 'person'; // 'person' | 'wardrobe' | 'edit'
    this.wardrobeFilter = '全部';
    this.serviceState = 'offline'; // 'offline' | 'authenticated' | 'online'

    // 资产列表
    this.persons = PERSON_PRESETS.map((p) => ({
      ...p,
      displaySrc: p.localSrc,
    }));
    this.garments = [];
    this.stockGeneration = 0;
    this.stockStatus = '登录后查看线上库存，或上传自己的单品。';
    this.selectedPersonId = this.persons[0].id;
    this.selectedGarmentId = null;

    // 舞台当前展示与前后对比状态
    this.stageImageGeneration = 0;
    this.stageDisplay = {
      mode: 'single', // 'single' | 'after' | 'compare' | 'before'
      currentSrc: this.persons[0].displaySrc,
      beforeSrc: '',
      afterSrc: '',
      beforeLabel: '原照片',
      afterLabel: 'AI 试穿',
      title: `${this.persons[0].name} · 1280 × 1707`,
      naturalWidth: 1280,
      naturalHeight: 1707,
    };

    // 局部精修基底图
    this.editBase = {
      src: this.persons[0].displaySrc,
      title: this.persons[0].name,
      width: 1280,
      height: 1707,
    };

    // 会话历史胶片栏
    this.historyItems = [
      {
        id: 'init-camera-test',
        kind: 'base',
        badge: '初始基底',
        title: '实景摄像头视角（测试）',
        meta: '1280 × 1707 · 默认全身基底',
        imageSrc: this.persons[0].displaySrc,
        beforeSrc: '',
      },
    ];
    this.activeHistoryId = 'init-camera-test';

    // 异步业务任务轮询状态（单调递增 sessionId 防止并发轮询竞态）
    this.activeJob = null; // { sessionId, id, kind, beforeSrc, startedAt, timerId, timedOut }
    this.pollGeneration = 0;
    this.pollAbortController = null;
    this.toastTimer = null;

    this.cacheDom();
    this.initSubControllers();
    this.populateStaticOptions();
    this.bindEvents();
    this.restoreSessionPassive();
    if (location.origin === 'https://biftai.fashion' && this.api.getApiBase() === DEFAULT_API_BASE && !this.api.getSession()) {
      this.startPublicSession();
    }
    this.restoreLastJobPassive();

    this.applyViewportScale();
    this.renderAll();
    this.switchTab('');
    this.syncStageImageMetrics(this.stageDisplay.currentSrc);
  }

  readInitialViewMode() {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('view');
    if (q === 'native' || q === 'fit') return q;
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.VIEW_MODE);
      if (saved === 'native' || saved === 'fit') return saved;
    } catch {
      // ignore
    }
    return 'fit';
  }

  cacheDom() {
    this.els = {
      viewportHost: document.getElementById('viewport-host'),
      stageShell: document.getElementById('stage-shell'),
      mirrorStage: document.getElementById('mirror-stage'),
      dockScaleReadout: document.getElementById('dock-scale-readout'),
      viewModeBtns: document.querySelectorAll('[data-view-mode]'),

      statusBadgeBtn: document.getElementById('btn-status-badge'),
      statusBadgeText: document.getElementById('status-badge-text'),
      openSettingsBtn: document.getElementById('btn-open-settings'),

      hudModeTag: document.getElementById('hud-mode-tag'),
      hudImageTitle: document.getElementById('hud-image-title'),
      compareToggleGroup: document.getElementById('compare-toggle-group'),
      displayModeBtns: document.querySelectorAll('[data-display-mode]'),
      quickEditBtn: document.getElementById('btn-quick-edit-mode'),
      quickEditLabel: document.getElementById('quick-edit-btn-label'),

      ambientBg: document.getElementById('mirror-ambient-bg'),
      imageFitBox: document.getElementById('image-fit-box'),
      stageMainImage: document.getElementById('stage-main-image'),
      compareLayer: document.getElementById('compare-layer'),
      compareAfterImg: document.getElementById('compare-after-img'),
      compareBeforeImg: document.getElementById('compare-before-img'),
      compareLeftLabel: document.getElementById('compare-left-label'),
      compareRightLabel: document.getElementById('compare-right-label'),
      compareSlider: document.getElementById('compare-slider'),
      annotationCanvas: document.getElementById('annotation-canvas'),

      cameraLiveLayer: document.getElementById('camera-live-layer'),
      cameraVideo: document.getElementById('camera-video'),
      cameraCountdownBadge: document.getElementById('camera-countdown-badge'),
      camMirrorBtn: document.getElementById('btn-cam-mirror'),
      camCountdownBtn: document.getElementById('btn-cam-countdown'),
      camSnapBtn: document.getElementById('btn-cam-snap'),
      camCloseBtn: document.getElementById('btn-cam-close'),

      cameraFallbackModal: document.getElementById('camera-fallback-modal'),
      cameraFallbackReason: document.getElementById('camera-fallback-reason'),
      fallbackTestPersonBtn: document.getElementById('btn-fallback-test-person'),
      closeFallbackBtn: document.getElementById('btn-close-fallback'),

      jobOverlay: document.getElementById('job-progress-overlay'),
      jobSpinner: document.getElementById('job-spinner'),
      jobPhaseKicker: document.getElementById('job-phase-kicker'),
      jobHeadline: document.getElementById('job-status-headline'),
      jobIdReadout: document.getElementById('job-id-readout'),
      jobElapsedReadout: document.getElementById('job-elapsed-readout'),
      jobHintText: document.getElementById('job-hint-text'),
      resumePollBtn: document.getElementById('btn-resume-poll'),
      hideJobOverlayBtn: document.getElementById('btn-hide-job-overlay'),

      summaryPersonImg: document.getElementById('summary-person-img'),
      summaryPersonName: document.getElementById('summary-person-name'),
      summaryGarmentImg: document.getElementById('summary-garment-img'),
      summaryGarmentName: document.getElementById('summary-garment-name'),
      recentJobBar: document.getElementById('recent-job-bar'),
      recentJobCode: document.getElementById('recent-job-code'),
      recentJobCheckBtn: document.getElementById('btn-recent-job-check'),
      filmstripCount: document.getElementById('filmstrip-count'),
      filmstripList: document.getElementById('filmstrip-list'),

      tabBtns: document.querySelectorAll('[data-tab]'),
      panelPerson: document.getElementById('panel-person'),
      panelWardrobe: document.getElementById('panel-wardrobe'),
      panelEdit: document.getElementById('panel-edit'),

      personGrid: document.getElementById('person-grid'),
      startCameraBtn: document.getElementById('btn-start-camera'),
      resetDefaultPersonBtn: document.getElementById('btn-reset-default-person'),
      personUploadInput: document.getElementById('input-person-upload'),
      personUploadHint: document.getElementById('person-upload-hint'),

      categoryChips: document.getElementById('wardrobe-category-chips'),
      syncCloudWardrobeBtn: document.getElementById('btn-sync-cloud-wardrobe'),
      garmentUploadInput: document.getElementById('input-garment-upload'),
      garmentCardsGrid: document.getElementById('garment-cards-grid'),
      garmentQuickTemplates: document.getElementById('garment-quick-templates'),
      garmentGenForm: document.getElementById('form-garment-generate'),
      genGarmentName: document.getElementById('gen-garment-name'),
      genGarmentCategory: document.getElementById('gen-garment-category'),
      genGarmentColor: document.getElementById('gen-garment-color'),
      genGarmentDesc: document.getElementById('gen-garment-desc'),

      drawToolBtns: document.querySelectorAll('[data-draw-tool]'),
      polyCloseBtn: document.getElementById('btn-poly-close'),
      polyUndoBtn: document.getElementById('btn-poly-undo'),
      polySampleBtn: document.getElementById('btn-poly-sample'),
      polyClearBtn: document.getElementById('btn-poly-clear'),
      maskPreviewCanvas: document.getElementById('mask-preview-canvas'),
      maskDimensionReadout: document.getElementById('mask-dimension-readout'),
      downloadAlignedBaseBtn: document.getElementById('btn-download-aligned-base'),
      downloadMaskBtn: document.getElementById('btn-download-mask'),
      overrideBaseUrlInput: document.getElementById('input-override-base-url'),
      overrideMaskUrlInput: document.getElementById('input-override-mask-url'),
      regionCounterBadge: document.getElementById('region-counter-badge'),
      regionsScrollList: document.getElementById('regions-scroll-list'),

      actionBarTryon: document.getElementById('action-bar-tryon'),
      actionBarEdit: document.getElementById('action-bar-edit'),
      tryonPromptInput: document.getElementById('input-tryon-prompt'),
      masterTryonBtn: document.getElementById('btn-master-tryon'),
      editReadyHeadline: document.getElementById('edit-ready-headline'),
      editUrlStatusLine: document.getElementById('edit-url-status-line'),
      masterLocalEditBtn: document.getElementById('btn-master-local-edit'),

      drawerBackdrop: document.getElementById('settings-drawer-backdrop'),
      closeSettingsBtn: document.getElementById('btn-close-settings'),
      apiBaseInput: document.getElementById('input-api-base'),
      saveApiBaseBtn: document.getElementById('btn-save-api-base'),
      resetApiBaseBtn: document.getElementById('btn-reset-api-base'),
      inviteLoginForm: document.getElementById('form-invite-login'),
      inviteCodeInput: document.getElementById('input-invite-code'),
      checkHealthBtn: document.getElementById('btn-check-health'),
      logoutSessionBtn: document.getElementById('btn-logout-session'),
      manualTokenInput: document.getElementById('input-manual-token'),
      saveManualTokenBtn: document.getElementById('btn-save-manual-token'),
      sessionDiagnostic: document.getElementById('session-diagnostic'),
      recoverJobInput: document.getElementById('input-recover-job-id'),
      recoverJobBtn: document.getElementById('btn-recover-job'),

      stageToast: document.getElementById('stage-toast'),
    };
  }

  initSubControllers() {
    this.camera = new CameraController({
      videoEl: this.els.cameraVideo,
      onStateChange: (camState) => this.handleCameraStateChange(camState),
      onCaptured: (capture) => this.handleCameraCaptured(capture),
    });

    this.annotator = new PolygonAnnotationCanvas({
      canvas: this.els.annotationCanvas,
      maskPreviewCanvas: this.els.maskPreviewCanvas,
      onChange: (annoState) => this.handleAnnotationChange(annoState),
    });
  }

  populateStaticOptions() {
    // 填充服装生成下拉品类
    this.els.genGarmentCategory.innerHTML = GARMENT_CATEGORIES.map(
      (cat) => `<option value="${cat}">${cat}</option>`
    ).join('');

    // 填充快捷灵感模板
    this.els.garmentQuickTemplates.innerHTML = GARMENT_QUICK_TEMPLATES.map(
      (tpl, idx) =>
        `<button type="button" class="tpl-chip" data-tpl-idx="${idx}">+ ${tpl.label}</button>`
    ).join('');

    this.els.apiBaseInput.value = this.api.getApiBase();
  }

  bindEvents() {
    window.addEventListener('resize', () => this.applyViewportScale());

    // 视图缩放模式切换
    this.els.viewModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-view-mode');
        if (mode === 'fit' || mode === 'native') {
          this.viewMode = mode;
          try {
            localStorage.setItem(STORAGE_KEYS.VIEW_MODE, mode);
          } catch {
            // ignore
          }
          this.applyViewportScale();
        }
      });
    });

    // 顶部设置抽屉开关
    const openDrawer = () => {
      this.els.apiBaseInput.value = this.api.getApiBase();
      this.refreshSessionDiagnosticText();
      this.els.drawerBackdrop.hidden = false;
    };
    this.els.openSettingsBtn.addEventListener('click', openDrawer);
    this.els.statusBadgeBtn.addEventListener('click', openDrawer);
    this.els.closeSettingsBtn.addEventListener('click', () => {
      this.els.drawerBackdrop.hidden = true;
    });
    this.els.drawerBackdrop.addEventListener('click', (e) => {
      if (e.target === this.els.drawerBackdrop) {
        this.els.drawerBackdrop.hidden = true;
      }
    });

    const wardrobe = document.getElementById('wardrobe-overlay');
    const closeWardrobe = () => this.switchTab('');
    document.getElementById('wardrobe-close').addEventListener('click', closeWardrobe);
    wardrobe.addEventListener('click', event => {
      if (event.target === wardrobe) closeWardrobe();
    });
    wardrobe.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeWardrobe();
    });
    const workspace = document.getElementById('site-workspace');
    const frame = document.getElementById('site-frame');
    for (const link of document.querySelectorAll('[data-site-route]')) {
      link.addEventListener('click', event => {
        event.preventDefault();
        document.getElementById('site-menu').open = false;
        workspace.hidden = false;
        frame.src = link.href;
        document.getElementById('close-workspace').focus();
      });
    }
    document.getElementById('close-workspace').addEventListener('click', () => {
      workspace.hidden = true;
      frame.removeAttribute('src');
      document.querySelector('#site-menu summary').focus();
      if (this.api.getSession()) this.syncReadonlyCloudWardrobe();
    });
    const historyButton = document.getElementById('btn-show-history');
    historyButton.addEventListener('click', () => this.switchTab(document.body.dataset.tool === 'history' ? '' : 'history'));
    document.getElementById('btn-collapse-tools').addEventListener('click', () => this.switchTab(''));
    // 工作台 Tab 切换
    this.els.tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        this.switchTab(document.body.dataset.tool === tab ? '' : tab);
      });
    });

    // 镜面快捷开启局部精修标注
    this.els.quickEditBtn.addEventListener('click', () => {
      if (this.activeTab === 'edit') {
        this.switchTab('');
      } else {
        this.switchTab('edit');
      }
    });

    // 镜面对比模式切换与滑杆
    this.els.displayModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const dm = btn.getAttribute('data-display-mode');
        this.setStageDisplayMode(dm);
      });
    });
    this.els.compareSlider.addEventListener('input', (e) => {
      this.els.compareLayer.style.setProperty('--split', `${e.target.value}%`);
    });

    // 摄像头取景控制
    this.els.startCameraBtn.addEventListener('click', () => this.camera.start());
    this.els.camMirrorBtn.addEventListener('click', () => this.camera.toggleMirror());
    this.els.camCountdownBtn.addEventListener('click', () =>
      this.camera.startCountdownCapture(3)
    );
    this.els.camSnapBtn.addEventListener('click', () => this.camera.captureFrame());
    this.els.camCloseBtn.addEventListener('click', () => this.camera.stop());

    this.els.resetDefaultPersonBtn.addEventListener('click', () =>
      this.fallbackToCameraTestPerson()
    );
    this.els.fallbackTestPersonBtn.addEventListener('click', () => {
      this.els.cameraFallbackModal.hidden = true;
      this.fallbackToCameraTestPerson();
    });
    this.els.closeFallbackBtn.addEventListener('click', () => {
      this.els.cameraFallbackModal.hidden = true;
    });

    // 本地上传全身人物照
    this.els.personUploadInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const { dataUrl, width, height } = await fileToNormalizedDataUrl(file, {
          maxEdge: 1500,
        });
        const id = 'upload-person-' + Date.now().toString(36);
        const cleanTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 24) || '上传全身照';
        this.persons.splice(1, 0, {
          id,
          name: `本地人物 · ${cleanTitle}`,
          subtitle: `${width} × ${height} · 本地上传`,
          badge: '本地照片',
          localSrc: dataUrl,
          displaySrc: dataUrl,
          remotePath: null,
        });
        this.els.personUploadHint.textContent = `已载入：${file.name} (${width}×${height})`;
        this.selectPerson(id);
        this.showToast('全身人物照片已就绪');
      } catch (err) {
        this.showToast(err.message);
      }
    });

    // 本地上传服装图
    this.els.garmentUploadInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const { dataUrl } = await fileToNormalizedDataUrl(file, {
          maxEdge: 1400,
        });
        const id = 'upload-garment-' + Date.now().toString(36);
        const rawName = file.name.replace(/\.[^.]+$/, '').slice(0, 22) || '本地上传服装';
        const chosenCat =
          this.wardrobeFilter !== '全部' ? this.wardrobeFilter : '上衣';
        this.garments.unshift({
          id,
          name: rawName,
          category: chosenCat,
          color: '本地实拍',
          description: '本地上传单品图',
          localSrc: dataUrl,
          displaySrc: dataUrl,
          remotePath: null,
          origin: 'upload',
        });
        this.selectedGarmentId = id;
        this.renderWardrobe();
        this.renderSummarySlots();
        this.showToast(`服装「${rawName}」已加入候选并选中`);
      } catch (err) {
        this.showToast(err.message);
      }
    });

    // 只读同步云端衣橱
    this.els.syncCloudWardrobeBtn.addEventListener('click', () =>
      this.syncReadonlyCloudWardrobe()
    );

    // 快捷填充 AI 单品生成模板
    this.els.garmentQuickTemplates.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-tpl-idx]');
      if (!chip) return;
      const tpl = GARMENT_QUICK_TEMPLATES[Number(chip.dataset.tplIdx)];
      if (!tpl) return;
      this.els.genGarmentName.value = tpl.name;
      this.els.genGarmentCategory.value = tpl.category;
      this.els.genGarmentColor.value = tpl.color;
      this.els.genGarmentDesc.value = tpl.description;
    });

    // 提交 AI 单品生成 (POST /api/garments/generate)
    this.els.garmentGenForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleSubmitGarmentGenerate();
    });

    // 局部编辑画布控制
    this.els.drawToolBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tool = btn.getAttribute('data-draw-tool');
        this.annotator.setTool(tool);
        this.els.drawToolBtns.forEach((b) =>
          b.setAttribute('aria-pressed', String(b === btn))
        );
      });
    });
    this.els.polyCloseBtn.addEventListener('click', () => {
      if (!this.annotator.commitDraftPolygon()) {
        this.showToast('请至少在镜面图像上点选 3 个顶点后再闭合多边形');
      }
    });
    this.els.polyUndoBtn.addEventListener('click', () =>
      this.annotator.undoLastVertexOrRegion()
    );
    this.els.polySampleBtn.addEventListener('click', () => {
      this.annotator.loadSampleDualRegions();
      this.showToast('已载入双区域局部精修示例（上衣 + 下装归一化选区）');
    });
    this.els.polyClearBtn.addEventListener('click', () =>
      this.annotator.clearAll()
    );
    this.els.downloadAlignedBaseBtn.addEventListener('click', () =>
      this.handleExportAlignedBasePng()
    );
    this.els.downloadMaskBtn.addEventListener('click', () =>
      this.handleExportMaskPng()
    );
    this.els.overrideBaseUrlInput.addEventListener('input', () =>
      this.refreshEditUrlStatusHint()
    );
    this.els.overrideMaskUrlInput.addEventListener('input', () =>
      this.refreshEditUrlStatusHint()
    );

    // 主行动按钮：全身试穿 & 多区域局部精修
    this.els.masterTryonBtn.addEventListener('click', () =>
      this.handleSubmitTryOn()
    );
    this.els.masterLocalEditBtn.addEventListener('click', () =>
      this.handleSubmitLocalEdit()
    );

    // 任务浮层控制
    this.els.hideJobOverlayBtn.addEventListener('click', () => {
      this.els.jobOverlay.hidden = true;
    });
    this.els.resumePollBtn.addEventListener('click', () => {
      if (this.activeJob?.id) {
        this.startJobPolling(this.activeJob.id, this.activeJob.kind, this.activeJob.beforeSrc);
      }
    });
    this.els.recentJobCheckBtn.addEventListener('click', () => {
      const code = this.els.recentJobCode.textContent?.trim();
      if (code && code !== '--') {
        this.manualRecoverJob(code);
      }
    });

    // 设置抽屉：API BASE 与邀请码登录
    this.els.saveApiBaseBtn.addEventListener('click', () => {
      const next = this.api.setApiBase(this.els.apiBaseInput.value);
      this.els.apiBaseInput.value = next;
      this.restoreSessionPassive();
      this.refreshSessionDiagnosticText(`已保存 API BASE：${next}`);
      this.showToast('后端 API BASE 地址已更新');
    });
    this.els.resetApiBaseBtn.addEventListener('click', () => {
      const def = this.api.resetApiBase();
      this.els.apiBaseInput.value = def;
      this.restoreSessionPassive();
      this.refreshSessionDiagnosticText(`已恢复默认公网地址：${def}`);
      this.showToast('已恢复默认公网 API BASE');
    });

    this.els.inviteLoginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      await this.handleInviteLogin();
    });
    this.els.checkHealthBtn.addEventListener('click', async () => {
      await this.handleHealthCheck(true);
    });
    this.els.logoutSessionBtn.addEventListener('click', () => {
      this.api.clearSession();
      this.resetCloudWardrobe();
      this.serviceState = 'offline';
      this.updateServiceBadge();
      this.refreshSessionDiagnosticText('已清除当前浏览器会话 Token，回到离线预览态。');
      this.showToast('已退出登录会话');
    });
    this.els.saveManualTokenBtn.addEventListener('click', () => {
      const raw = this.els.manualTokenInput.value.trim();
      if (!raw) {
        this.showToast('请先粘贴有效的 Bearer Token');
        return;
      }
      this.api.saveSession({ token: raw, mediaToken: '' });
      this.els.manualTokenInput.value = '';
      this.syncReadonlyCloudWardrobe();
      this.serviceState = 'authenticated';
      this.updateServiceBadge();
      this.refreshSessionDiagnosticText('已手动写入 Bearer Token，可点击「健康检查」验证连通性。');
      this.showToast('Bearer Token 已保存至当前会话');
    });
    this.els.recoverJobBtn.addEventListener('click', () => {
      const jobId = this.els.recoverJobInput.value.trim();
      if (!jobId) {
        this.showToast('请输入业务任务 ID（UUID）');
        return;
      }
      this.els.drawerBackdrop.hidden = true;
      this.manualRecoverJob(jobId);
    });
  }

  /* ======================== 视口缩放适配引擎 (2160×3840) ======================== */
  applyViewportScale() {
    const vw = Math.max(320, window.innerWidth || STAGE_WIDTH);
    const vh = Math.max(320, window.innerHeight || STAGE_HEIGHT);
    const aspect = vw / vh;
    // 9:16 = 0.5625，兼容竖屏显示器与系统 100%/150%/200% DPI 缩放
    const isPortraitTight = aspect >= 0.5 && aspect <= 0.62;

    document.body.dataset.portraitTight = String(isPortraitTight);
    document.body.dataset.viewMode = this.viewMode;

    let scale = 1;
    if (this.viewMode === 'fit') {
      if (isPortraitTight) {
        scale = Math.min(vw / STAGE_WIDTH, vh / STAGE_HEIGHT);
      } else {
        const margin = 32;
        scale = Math.min(
          Math.max(240, vw - margin) / STAGE_WIDTH,
          Math.max(320, vh - margin) / STAGE_HEIGHT
        );
      }
    }

    const scaledW = Math.round(STAGE_WIDTH * scale);
    const scaledH = Math.round(STAGE_HEIGHT * scale);

    this.els.stageShell.style.width = `${scaledW}px`;
    this.els.stageShell.style.height = `${scaledH}px`;
    this.els.mirrorStage.style.transform = `scale(${scale})`;

    const pct = Math.round(scale * 100);
    this.els.dockScaleReadout.textContent =
      this.viewMode === 'native'
        ? '1:1 原生 2160×3840'
        : `缩放 ${pct}% · ${vw}×${vh}`;

    this.els.viewModeBtns.forEach((btn) => {
      const m = btn.getAttribute('data-view-mode');
      btn.setAttribute('aria-pressed', String(m === this.viewMode));
    });
  }

  /* ======================== 会话与连接状态（被动恢复，不乱刷接口） ======================== */
  restoreSessionPassive() {
    this.resetCloudWardrobe();
    const session = this.api.getSession();
    if (session?.token) {
      this.serviceState = 'authenticated';
      this.hydrateAuthenticatedPresets();
      this.syncReadonlyCloudWardrobe();
    } else {
      this.serviceState = 'offline';
    }
    this.updateServiceBadge();
  }

  restoreLastJobPassive() {
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(STORAGE_KEYS.LAST_ACTIVE_JOB) || 'null'
      );
      if (saved?.id) {
        this.els.recentJobBar.hidden = false;
        this.els.recentJobCode.textContent = saved.id;
        this.els.recoverJobInput.value = saved.id;
      }
    } catch {
      // ignore
    }
  }

  saveLastJobRecord(jobMeta) {
    try {
      sessionStorage.setItem(STORAGE_KEYS.LAST_ACTIVE_JOB, JSON.stringify(jobMeta));
    } catch {
      // ignore
    }
    if (jobMeta?.id) {
      this.els.recentJobBar.hidden = false;
      this.els.recentJobCode.textContent = jobMeta.id;
      this.els.recoverJobInput.value = jobMeta.id;
    }
  }

  updateServiceBadge() {
    this.els.statusBadgeBtn.dataset.state = this.serviceState;
    if (this.serviceState === 'online') {
      this.els.statusBadgeText.textContent = '已就绪 · H3 引擎在线';
    } else if (this.serviceState === 'authenticated') {
      this.els.statusBadgeText.textContent = '已持有会话 · 点击校验服务';
    } else {
      this.els.statusBadgeText.textContent = '未登录 · 离线预览';
    }
  }

  refreshSessionDiagnosticText(extraMessage = '') {
    const session = this.api.getSession();
    const base = this.api.getApiBase();
    if (!session) {
      this.els.sessionDiagnostic.textContent =
        extraMessage ||
        `当前未登录（API BASE: ${base}）。本地预览模式下不会向生产后端自动发送任何请求。`;
      return;
    }
    const exp = new Date(session.expiresAt).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    this.els.sessionDiagnostic.textContent =
      extraMessage ||
      `已登录共享会话（有效至 ${exp}，mediaToken: ${
        session.mediaToken ? '已签发' : '使用 Bearer Blob 模式'
      }）。`;
  }

  async handleInviteLogin() {
    this.api.setApiBase(this.els.apiBaseInput.value);
    this.els.apiBaseInput.value = this.api.getApiBase();
    const code = this.els.inviteCodeInput.value;

    try {
      this.refreshSessionDiagnosticText('正在请求 POST /api/team/session 验证邀请码…');
      await this.api.loginWithInviteCode(code);
      this.els.inviteCodeInput.value = '';
      this.serviceState = 'authenticated';
      this.updateServiceBadge();
      await this.handleHealthCheck(false);
      await this.hydrateAuthenticatedPresets();
      await this.syncReadonlyCloudWardrobe();
      this.showToast('登录成功，已与原站共享会话凭证');
    } catch (err) {
      this.serviceState = this.api.getSession() ? 'authenticated' : 'offline';
      this.updateServiceBadge();
      this.refreshSessionDiagnosticText(`登录未完成：${err.message}`);
      this.showToast(err.message);
    }
  }

  async handleHealthCheck(notify = true) {
    try {
      const res = await this.api.checkHealth();
      const imageOk = res?.image?.ok !== false;
      this.serviceState = imageOk ? 'online' : 'authenticated';
      this.updateServiceBadge();
      const msg = imageOk
        ? 'GET /api/health 校验通过：MiniMax H3 图像服务在线就绪。'
        : `API 鉴权通过，但图像推理节点报告：${res?.image?.error || '待就绪'}`;
      this.refreshSessionDiagnosticText(msg);
      if (notify) this.showToast(msg);
    } catch (err) {
      this.serviceState = this.api.getSession() ? 'authenticated' : 'offline';
      this.updateServiceBadge();
      this.refreshSessionDiagnosticText(`健康检查异常：${err.message}`);
      if (notify) this.showToast(err.message);
    }
  }

  async hydrateAuthenticatedPresets() {
    if (!this.api.getSession()) return;
    // 在持有有效会话时，异步加载原站云端预置模特缩略图
    for (const p of this.persons) {
      if (p.remotePath) {
        this.api
          .resolveAuthenticatedImageUrl(p.remotePath)
          .then((resolved) => {
            if (resolved) {
              p.displaySrc = resolved;
              this.renderPersonGrid();
            }
          })
          .catch(() => {});
      }
    }
  }

  async startPublicSession() {
    try {
      await this.api.loginWithInviteCode('');
      this.restoreSessionPassive();
    } catch {
      this.stockStatus = '库存连接失败，请在设置中登录后重试。';
      this.renderWardrobe();
    }
  }

  resetCloudWardrobe() {
    this.stockGeneration++;
    this.garments = this.garments.filter(g => g.origin === 'upload');
    this.selectedGarmentId = this.garments[0]?.id || null;
    this.wardrobeFilter = '全部';
    this.stockStatus = '登录后查看线上库存，或上传自己的单品。';
    this.renderWardrobe();
    this.renderSummarySlots();
  }

  async syncReadonlyCloudWardrobe() {
    if (!this.ensureLoggedInOrOpenDrawer('同步库存')) return;
    const generation = ++this.stockGeneration;
    this.stockStatus = this.garments.length ? '' : '正在读取线上库存…';
    this.renderWardrobe();
    try {
      const records = await this.api.fetchReadonlyWardrobe();
      if (generation !== this.stockGeneration) return;
      const stock = records.map(g => ({
        id: g.id, name: g.name || '未命名单品', category: g.category || '未分类',
        color: g.color || '', description: g.description || '', status: g.status,
        displaySrc: this.api.buildMediaQueryUrl(g.image), remotePath: g.image, origin: 'cloud'
      }));
      // 常规会话的库存图按需加载；手工 Bearer 会话没有媒体查询令牌。
      if (!this.api.getSession()?.mediaToken) {
        for (const garment of stock) {
          if (generation !== this.stockGeneration) return;
          if (garment.remotePath) garment.displaySrc = await this.api.resolveAuthenticatedImageUrl(garment.remotePath);
        }
      }
      if (generation !== this.stockGeneration) return;
      const ids = new Set(stock.map(g => g.id));
      this.garments = [...stock, ...this.garments.filter(g => g.origin !== 'cloud' && !ids.has(g.id))];
      const selectable = this.garments.filter(g => g.displaySrc && (!g.status || g.status === '可穿'));
      if (!selectable.some(g => g.id === this.selectedGarmentId)) this.selectedGarmentId = selectable[0]?.id || null;
      this.stockStatus = stock.length ? '' : '线上衣橱暂无单品。';
      this.renderSummarySlots();
    } catch (err) {
      if (generation !== this.stockGeneration) return;
      this.stockStatus = '库存同步失败：' + err.message;
    }
    this.renderWardrobe();
  }

  /* ======================== 工作台分区与主舞台图像联动 ======================== */
  switchTab(tabName) {
    if (!['', 'person', 'wardrobe', 'edit', 'history'].includes(tabName)) return;
    document.body.dataset.tool = tabName;
    document.getElementById('panel-history').hidden = tabName !== 'history';
    document.getElementById('btn-show-history').setAttribute('aria-expanded', String(tabName === 'history'));
    document.getElementById('tool-heading-title').textContent =
      { person: '人物', wardrobe: '衣橱', edit: '局部精修', history: '试衣记录' }[tabName] || '';
    this.activeTab = tabName;

    this.els.tabBtns.forEach((btn) => {
      const active = btn.getAttribute('data-tab') === tabName;
      btn.setAttribute('aria-expanded', String(active));
    });

    this.els.panelPerson.hidden = tabName !== 'person';
    const wardrobeOpen = tabName === 'wardrobe';
    const overlay = document.getElementById('wardrobe-overlay');
    const wasOpen = !overlay.inert;
    overlay.inert = !wardrobeOpen;
    for (const element of document.querySelectorAll('.hero-mirror-zone, .top-bar, .workbench-zone, .desktop-preview-dock')) {
      element.inert = wardrobeOpen;
    }
    if (wardrobeOpen && !wasOpen) {
      if (this.api.getSession()) this.syncReadonlyCloudWardrobe();
      this.els.panelWardrobe.scrollTop = 0;
      this.els.panelWardrobe.querySelectorAll('details').forEach(detail => { detail.open = false; });
      document.getElementById('wardrobe-close').focus({ preventScroll: true });
    } else if (wasOpen && !wardrobeOpen) {
      document.getElementById('tab-btn-wardrobe').focus({ preventScroll: true });
    }
    this.els.panelEdit.hidden = tabName !== 'edit';

    const isEdit = tabName === 'edit';
    this.els.actionBarTryon.hidden = isEdit;
    this.els.actionBarEdit.hidden = !isEdit;
    this.annotator.setEnabled(isEdit);

    this.els.quickEditBtn.setAttribute('aria-pressed', String(isEdit));
    this.els.quickEditLabel.textContent = isEdit
      ? '退出局部标注返回试穿'
      : '开启局部精修标注';
    this.els.hudModeTag.dataset.mode = isEdit ? 'edit' : 'mirror';
    this.els.hudModeTag.textContent = isEdit ? '多区域局部精修' : '全身镜面';


    if (isEdit) {
      // 局部精修态下展示精修基底单图以确保多边形坐标与原图像素 1:1 对齐
      this.setStageSingleImage(
        this.editBase.src,
        `精修基底 · ${this.editBase.title}`
      );
    }
  }

  async syncStageImageMetrics(src) {
    const generation = ++this.stageImageGeneration;
    try {
      const img = await loadImageElement(src);
      if (generation !== this.stageImageGeneration) return;
      const w = img.naturalWidth || 1280;
      const h = img.naturalHeight || 1707;
      this.stageDisplay.naturalWidth = w;
      this.stageDisplay.naturalHeight = h;
      this.els.imageFitBox.style.setProperty('--img-aspect', `${w} / ${h}`);
      this.annotator.setImageDimensions(w, h);
      if (this.activeTab === 'edit') {
        this.editBase.width = w;
        this.editBase.height = h;
      }
      this.updateMaskDimensionText();
    } catch {
      // keep previous aspect
    }
  }

  setStageSingleImage(src, title) {
    this.stageDisplay.mode = 'single';
    this.stageDisplay.currentSrc = src;
    this.stageDisplay.title = title;

    this.els.stageMainImage.src = src;
    this.els.ambientBg.src = src;
    this.els.hudImageTitle.textContent = title;
    this.els.compareLayer.hidden = true;
    this.els.compareToggleGroup.hidden = !this.stageDisplay.afterSrc || this.activeTab === 'edit';

    this.syncStageImageMetrics(src);
  }

  setStageResultComparison({ beforeSrc, afterSrc, beforeLabel, afterLabel, title }) {
    this.stageDisplay.beforeSrc = beforeSrc;
    this.stageDisplay.afterSrc = afterSrc;
    this.stageDisplay.beforeLabel = beforeLabel || '原照片';
    this.stageDisplay.afterLabel = afterLabel || 'AI 试穿';
    this.stageDisplay.title = title;

    // 最新生成结果自动成为默认局部精修候选基底，清空旧底图关联的白名单 URL 防止错配
    if (this.editBase.src !== afterSrc) {
      this.clearStaleLocalEditUrls();
    }
    this.editBase.src = afterSrc;
    this.editBase.title = title;

    this.els.compareBeforeImg.src = beforeSrc;
    this.els.compareAfterImg.src = afterSrc;
    this.els.compareLeftLabel.textContent = this.stageDisplay.beforeLabel;
    this.els.compareRightLabel.textContent = this.stageDisplay.afterLabel;
    this.els.compareToggleGroup.hidden = false;

    this.setStageDisplayMode('compare');

  }

  setStageDisplayMode(mode) {
    if (!['after', 'compare', 'before'].includes(mode)) return;
    this.stageDisplay.mode = mode;

    this.els.displayModeBtns.forEach((btn) => {
      btn.setAttribute(
        'aria-pressed',
        String(btn.getAttribute('data-display-mode') === mode)
      );
    });

    if (mode === 'compare' && this.stageDisplay.beforeSrc && this.stageDisplay.afterSrc) {
      this.els.stageMainImage.src = this.stageDisplay.afterSrc;
      this.els.ambientBg.src = this.stageDisplay.afterSrc;
      this.els.compareLayer.hidden = false;
    } else if (mode === 'before' && this.stageDisplay.beforeSrc) {
      this.els.stageMainImage.src = this.stageDisplay.beforeSrc;
      this.els.ambientBg.src = this.stageDisplay.beforeSrc;
      this.els.compareLayer.hidden = true;
    } else if (this.stageDisplay.afterSrc) {
      this.els.stageMainImage.src = this.stageDisplay.afterSrc;
      this.els.ambientBg.src = this.stageDisplay.afterSrc;
      this.els.compareLayer.hidden = true;
    }
    this.syncStageImageMetrics(this.els.stageMainImage.src);
    this.els.hudImageTitle.textContent = this.stageDisplay.title;
  }

  /* ======================== 人物选择与实时摄像头回调 ======================== */
  async selectPerson(personId) {
    const person = this.persons.find((p) => p.id === personId);
    if (!person) return;

    if (person.remotePath && this.api.getSession()) {
      try {
        const resolved = await this.api.resolveAuthenticatedImageUrl(person.remotePath);
        if (resolved) person.displaySrc = resolved;
      } catch {
        // fallback to placeholder
      }
    } else if (person.remotePath && !this.api.getSession()) {
      this.showToast('原站云端模特需登录后拉取高清原图，当前为您展示离线示意卡');
    }

    this.selectedPersonId = person.id;
    this.stageDisplay.afterSrc = '';
    if (this.editBase.src !== person.displaySrc) {
      this.clearStaleLocalEditUrls();
    }
    this.editBase.src = person.displaySrc;
    this.editBase.title = person.name;

    this.setStageSingleImage(
      person.displaySrc,
      `${person.name} · ${person.subtitle.split('·')[0].trim()}`
    );
    this.renderPersonGrid();
    this.renderSummarySlots();
  }

  fallbackToCameraTestPerson() {
    this.camera.stop();
    this.selectPerson('camera-test-person');
    this.showToast('已切换至置顶「实景摄像头视角（测试）」全身人物图');
  }

  handleCameraStateChange({ active, starting, mirrored, countdown, errorMessage }) {
    this.els.cameraLiveLayer.hidden = !active;
    this.els.cameraVideo.classList.toggle('mirrored', mirrored);
    this.els.camMirrorBtn.textContent = `镜面翻转：${mirrored ? '开' : '关'}`;
    if (this.els.startCameraBtn) {
      this.els.startCameraBtn.disabled = Boolean(starting || active);
      this.els.startCameraBtn.textContent = starting
        ? '正在连接摄像头…'
        : active
        ? '摄像头实时取景中'
        : '开启实时摄像头取景';
    }

    if (countdown > 0) {
      this.els.cameraCountdownBadge.hidden = false;
      this.els.cameraCountdownBadge.textContent = String(countdown);
    } else {
      this.els.cameraCountdownBadge.hidden = true;
    }

    if (errorMessage) {
      this.els.cameraFallbackReason.textContent = errorMessage;
      this.els.cameraFallbackModal.hidden = false;
    }
  }

  handleCameraCaptured({ dataUrl, width, height }) {
    const id = 'cam-snap-' + Date.now().toString(36);
    const timeStr = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const record = {
      id,
      name: `实时镜面抓拍 (${timeStr})`,
      subtitle: `${width} × ${height} · 摄像头定格`,
      badge: '实景抓拍',
      localSrc: dataUrl,
      displaySrc: dataUrl,
      remotePath: null,
    };
    this.persons.splice(1, 0, record);
    this.pushHistoryItem({
      id,
      kind: 'capture',
      badge: '镜头抓拍',
      title: record.name,
      meta: `${width} × ${height}`,
      imageSrc: dataUrl,
      beforeSrc: '',
    });
    this.selectPerson(id);
    this.showToast('已定格抓拍当前镜面画面并设为试穿人物');
  }

  /* ======================== 业务接口提交与任务轮询恢复 ======================== */
  ensureLoggedInOrOpenDrawer(actionLabel) {
    if (this.api.getSession()?.token) return true;
    if (this.activeTab === 'wardrobe') this.switchTab('');
    this.els.drawerBackdrop.hidden = false;
    this.refreshSessionDiagnosticText(
      `准备执行「${actionLabel}」：请先输入课题组邀请码登录（或配置可用后端 BASE 地址）。`
    );
    this.showToast(`请先完成邀请码登录后再提交${actionLabel}`);
    return false;
  }

  async handleSubmitTryOn() {
    const person = this.persons.find((p) => p.id === this.selectedPersonId);
    const garment = this.garments.find((g) => g.id === this.selectedGarmentId);
    if (!garment) {
      this.switchTab('wardrobe');
      return;
    }
    if (!person) {
      this.showToast('请先选择一位试穿人物和一件目标服装');
      return;
    }
    if (person.remotePath && person.displaySrc.startsWith('data:image/svg+xml')) {
      this.showToast('当前选中的是离线云端模特占位卡，请切换至「实景摄像头视角（测试）」或先登录');
      return;
    }

    if (!this.ensureLoggedInOrOpenDrawer('全身试穿')) return;

    this.els.masterTryonBtn.disabled = true;
    try {
      const [personEncoded, garmentEncoded] = await Promise.all([
        imageUrlToNormalizedDataUrl(person.displaySrc, { maxEdge: 1500 }),
        imageUrlToNormalizedDataUrl(garment.displaySrc, { maxEdge: 1400 }),
      ]);

      const prompt = this.els.tryonPromptInput.value.trim();
      const job = await this.api.submitTryOn({
        personImage: personEncoded.dataUrl,
        garmentImage: garmentEncoded.dataUrl,
        garmentCategory: garment.category,
        prompt,
      });

      this.startJobPolling(job.id, 'tryon', personEncoded.dataUrl, {
        title: `试穿 · ${garment.name}`,
      });
    } catch (err) {
      this.showToast(err.message);
    } finally {
      this.els.masterTryonBtn.disabled = false;
    }
  }

  async handleSubmitGarmentGenerate() {
    const name = this.els.genGarmentName.value.trim();
    const category = this.els.genGarmentCategory.value.trim();
    const color = this.els.genGarmentColor.value.trim();
    const description = this.els.genGarmentDesc.value.trim();

    if (!name || !category) {
      this.showToast('请填写必填的单品名称（name）和服装品类（category）');
      return;
    }

    if (!this.ensureLoggedInOrOpenDrawer('AI 衣橱单品生成')) return;

    try {
      const job = await this.api.submitGarmentGenerate({
        name,
        category,
        color,
        description,
      });
      if (this.activeTab === 'wardrobe') this.switchTab('');
      this.startJobPolling(job.id, 'garment', '', {
        title: name,
        category,
        color,
        description,
      });
    } catch (err) {
      this.showToast(err.message);
    }
  }

  clearStaleLocalEditUrls() {
    if (this.els.overrideBaseUrlInput) this.els.overrideBaseUrlInput.value = '';
    if (this.els.overrideMaskUrlInput) this.els.overrideMaskUrlInput.value = '';
    this.refreshEditUrlStatusHint();
  }

  refreshEditUrlStatusHint() {
    if (!this.els.editUrlStatusLine) return;
    const rawBase = this.els.overrideBaseUrlInput?.value.trim() || '';
    const rawMask = this.els.overrideMaskUrlInput?.value.trim() || '';
    if (!rawBase && !rawMask) {
      this.els.editUrlStatusLine.textContent = `必填：请先导出上方同尺寸底图与黑白蒙版并上传至白名单主机（${DEFAULT_EDIT_IMAGE_HOSTS.join(
        ', '
      )}），填入双 HTTPS 443 地址后提交`;
      return;
    }
    try {
      validateLocalEditImageUrl(rawBase, '对齐底图地址（base_image_url）');
      validateLocalEditImageUrl(rawMask, '合成黑白蒙版地址（mask_image_url）');
      this.els.editUrlStatusLine.textContent =
        '白名单双 HTTPS 地址格式校验通过，请确认两张图片与当前底图及多边形标注同尺寸对应';
    } catch (err) {
      this.els.editUrlStatusLine.textContent = `地址待修正：${err.message}`;
    }
  }

  async handleExportAlignedBasePng() {
    try {
      const { basePngDataUrl, width, height } = await buildLocalEditArtifacts({
        baseSrc: this.editBase.src,
        regions: this.annotator.getState().regions,
        requirePrompts: false,
        allowEmptyRegions: true,
      });
      triggerImageDownload(basePngDataUrl, `mirror-base-${width}x${height}.png`);
      this.showToast(`已导出 ${width}×${height} 对齐底图 PNG（与合成蒙版严格同尺寸）`);
    } catch (err) {
      this.showToast(err.message);
    }
  }

  async handleExportMaskPng() {
    const { regions } = this.annotator.getState();
    if (!regions.length) {
      this.showToast('请先在镜面画布上框选至少 1 个区域');
      return;
    }
    try {
      const { maskPngDataUrl, width, height } = await buildLocalEditArtifacts({
        baseSrc: this.editBase.src,
        regions,
        requirePrompts: false,
      });
      triggerImageDownload(maskPngDataUrl, `mirror-mask-${width}x${height}.png`);
      this.showToast(`已导出 ${width}×${height} 合成黑白蒙版 PNG（与对齐底图严格同尺寸）`);
    } catch (err) {
      this.showToast(err.message);
    }
  }

  async handleSubmitLocalEdit() {
    if (!this.editBase.src || this.stageDisplay.naturalWidth < 1 || this.stageDisplay.naturalHeight < 1) {
      this.showToast('当前精修底图尚未就绪，请先选择有效的全身基底图');
      return;
    }

    const { regions, draftCount } = this.annotator.getState();
    if (draftCount >= 3 && regions.length === 0) {
      this.annotator.commitDraftPolygon();
    }
    const latestRegions = this.annotator.getState().regions;

    // 1. 严格校验基于当前底图尺寸的 1~8 区多边形顶点与非空描述
    let artifacts;
    try {
      artifacts = await buildLocalEditArtifacts({
        baseSrc: this.editBase.src,
        regions: latestRegions,
        requirePrompts: true,
      });
    } catch (err) {
      this.showToast(err.message);
      return;
    }

    // 2. 严格校验必填白名单双 HTTPS URL（严禁回退使用本地 Data URL，不合规绝不发起网络请求）
    const rawBaseUrl = this.els.overrideBaseUrlInput.value.trim();
    const rawMaskUrl = this.els.overrideMaskUrlInput.value.trim();
    let validBaseUrl;
    let validMaskUrl;
    try {
      validBaseUrl = validateLocalEditImageUrl(
        rawBaseUrl,
        '对齐底图地址（base_image_url）'
      );
      validMaskUrl = validateLocalEditImageUrl(
        rawMaskUrl,
        '合成黑白蒙版地址（mask_image_url）'
      );
    } catch (err) {
      this.refreshEditUrlStatusHint();
      this.showToast(err.message);
      return;
    }

    // 3. 校验登录态后发起 POST /api/local-edit
    if (!this.ensureLoggedInOrOpenDrawer('多区域局部精修')) return;

    this.els.masterLocalEditBtn.disabled = true;
    try {
      const job = await this.api.submitLocalEdit({
        baseImageUrl: validBaseUrl,
        maskImageUrl: validMaskUrl,
        annotations: artifacts.annotations,
      });
      this.startJobPolling(job.id, 'edit', artifacts.basePngDataUrl, {
        title: `局部精修（${artifacts.annotations.length} 区域）`,
      });
    } catch (err) {
      this.showToast(err.message);
    } finally {
      this.els.masterLocalEditBtn.disabled = false;
    }
  }

  isPollSessionActive(sessionId) {
    return (
      this.pollGeneration === sessionId &&
      Boolean(this.activeJob) &&
      this.activeJob.sessionId === sessionId
    );
  }

  startJobPolling(jobId, kind = 'tryon', beforeSrc = '', meta = {}) {
    this.clearJobTimer();

    const sessionId = ++this.pollGeneration;
    const abortCtrl = new AbortController();
    this.pollAbortController = abortCtrl;

    this.activeJob = {
      sessionId,
      id: jobId,
      kind,
      beforeSrc,
      meta,
      startedAt: Date.now(),
      timerId: null,
      timedOut: false,
    };

    this.saveLastJobRecord({ id: jobId, kind, title: meta.title || kind });

    this.els.jobOverlay.hidden = false;
    this.els.jobSpinner.classList.remove('paused');
    this.els.resumePollBtn.hidden = true;
    this.els.jobPhaseKicker.textContent =
      kind === 'garment'
        ? 'AI 衣橱单品生成 · /api/garments/generate'
        : kind === 'edit'
        ? '多区域局部精修 · /api/local-edit'
        : '人物全身试穿 · /api/generate';
    this.els.jobHeadline.textContent = '已提交任务，正在查询 GPU 队列状态…';
    this.els.jobIdReadout.textContent = jobId;
    this.els.jobElapsedReadout.textContent = '0s';
    this.els.jobHintText.textContent =
      '正在通过业务 id 轮询 GET /api/jobs/{id}；若推理耗时较长可随时恢复查询，切勿盲目重复提交。';

    const tick = async () => {
      if (!this.isPollSessionActive(sessionId)) return;
      const elapsedSec = Math.round((Date.now() - this.activeJob.startedAt) / 1000);
      this.els.jobElapsedReadout.textContent = `${elapsedSec}s`;

      if (Date.now() - this.activeJob.startedAt > POLL_TIMEOUT_MS) {
        if (!this.isPollSessionActive(sessionId)) return;
        if (this.activeJob.timerId) {
          window.clearTimeout(this.activeJob.timerId);
          this.activeJob.timerId = null;
        }
        this.activeJob.timedOut = true;
        this.els.jobSpinner.classList.add('paused');
        this.els.jobHeadline.textContent = '本轮轮询已达 90 秒保护上限';
        this.els.jobHintText.textContent =
          '任务仍在后端队列处理中。点击下方「继续查询该任务」即可使用原业务 ID 继续跟进，无需重发请求。';
        this.els.resumePollBtn.hidden = false;
        return;
      }

      try {
        const job = await this.api.getJob(jobId, { signal: abortCtrl.signal });
        if (!this.isPollSessionActive(sessionId)) return;

        if (job.status === 'succeeded' && job.image) {
          if (this.activeJob.timerId) {
            window.clearTimeout(this.activeJob.timerId);
            this.activeJob.timerId = null;
          }
          await this.handleJobSucceeded(
            job,
            kind,
            beforeSrc,
            meta,
            sessionId,
            abortCtrl.signal
          );
          return;
        }
        if (job.status === 'failed') {
          if (!this.isPollSessionActive(sessionId)) return;
          if (this.activeJob.timerId) {
            window.clearTimeout(this.activeJob.timerId);
            this.activeJob.timerId = null;
          }
          this.els.jobSpinner.classList.add('paused');
          this.els.jobHeadline.textContent = '本次推理未能完成';
          this.els.jobHintText.textContent =
            job.error || '后端模型返回失败状态，请检查输入图片或稍后再试。';
          return;
        }

        this.els.jobHeadline.textContent =
          job.status === 'queued'
            ? '任务排队中，等待共享 GPU 分配算力…'
            : 'MiniMax H3 正在生成高清结果…';
        if (job.connection_error) {
          this.els.jobHintText.textContent = `连接提示：${job.connection_error}`;
        }
      } catch (err) {
        if (!this.isPollSessionActive(sessionId) || err?.name === 'AbortError') {
          return;
        }
        if (this.activeJob.timerId) {
          window.clearTimeout(this.activeJob.timerId);
          this.activeJob.timerId = null;
        }
        this.els.jobSpinner.classList.add('paused');
        this.els.jobHeadline.textContent = '任务状态查询中断';
        this.els.jobHintText.textContent = err.message;
        this.els.resumePollBtn.hidden = false;
        return;
      }

      if (!this.isPollSessionActive(sessionId)) return;
      this.activeJob.timerId = window.setTimeout(tick, POLL_INTERVAL_MS);
    };

    tick();
  }

  async manualRecoverJob(jobId) {
    if (!this.ensureLoggedInOrOpenDrawer('恢复查询业务任务')) return;
    this.startJobPolling(jobId, 'recover', this.stageDisplay.currentSrc, {
      title: `恢复任务 · ${jobId.slice(0, 8)}`,
    });
  }

  clearJobTimer() {
    this.pollGeneration += 1;
    if (this.pollAbortController) {
      try {
        this.pollAbortController.abort();
      } catch {
        // ignore
      }
      this.pollAbortController = null;
    }
    if (this.activeJob?.timerId) {
      window.clearTimeout(this.activeJob.timerId);
      this.activeJob.timerId = null;
    }
  }

  async handleJobSucceeded(job, kind, beforeSrc, meta, sessionId, signal) {
    if (!this.isPollSessionActive(sessionId)) return;
    const resolvedImg = await this.api.resolveAuthenticatedImageUrl(job.image, {
      signal,
    });
    if (!this.isPollSessionActive(sessionId)) return;
    if (!resolvedImg) {
      this.els.jobSpinner.classList.add('paused');
      this.els.jobHeadline.textContent = '结果图地址校验未通过';
      this.els.jobHintText.textContent = '返回的结果图路径无效，请重试。';
      return;
    }

    this.els.jobOverlay.hidden = true;
    const secs = job.seconds ? `${Number(job.seconds).toFixed(1)}s` : '已完成';
    const dim =
      job.size && job.height ? `${job.size}×${job.height} · ${secs}` : secs;

    const effectiveMode = job.mode || kind;

    if (effectiveMode === 'image' || kind === 'garment') {
      const gName = job.product?.name || meta.title || job.label || 'AI 生成单品';
      const gCat = job.product?.category || meta.category || '上衣';
      const gColor = job.product?.color || meta.color || 'AI 制衣';

      if (!this.garments.some((g) => g.id === job.id)) {
        this.garments.unshift({
          id: job.id,
          name: gName,
          category: GARMENT_CATEGORIES.includes(gCat) ? gCat : '上衣',
          color: gColor,
          description: meta.description || 'AI 生成白底商品图',
          localSrc: resolvedImg,
          displaySrc: resolvedImg,
          remotePath: job.image,
          origin: 'generated',
        });
      }
      this.selectedGarmentId = job.id;
      this.pushHistoryItem({
        id: job.id,
        kind: 'garment',
        badge: 'AI 单品',
        title: gName,
        meta: dim,
        imageSrc: resolvedImg,
        beforeSrc: '',
      });
      this.renderWardrobe();
      this.renderSummarySlots();
      this.showToast(`单品「${gName}」已生成并选中，可一键发起全身试穿`);
      return;
    }

    // 试穿或局部精修完成
    let resolvedBefore = beforeSrc;
    if (!resolvedBefore && job.person_image) {
      resolvedBefore = await this.api
        .resolveAuthenticatedImageUrl(job.person_image, { signal })
        .catch(() => '');
      if (!this.isPollSessionActive(sessionId)) return;
    }

    const isEdit = effectiveMode === 'edit' || kind === 'edit';
    const title = meta.title || (isEdit ? '多区域局部精修结果' : 'AI 全身试穿结果');

    this.pushHistoryItem({
      id: job.id,
      kind: isEdit ? 'edit' : 'tryon',
      badge: isEdit ? '局部精修' : 'AI 试穿',
      title,
      meta: dim,
      imageSrc: resolvedImg,
      beforeSrc: resolvedBefore || '',
    });

    if (this.activeTab === 'edit') {
      this.annotator.clearAll();
      this.switchTab('');
    }

    if (resolvedBefore) {
      this.setStageResultComparison({
        beforeSrc: resolvedBefore,
        afterSrc: resolvedImg,
        beforeLabel: isEdit ? '精修前' : '原照片',
        afterLabel: isEdit ? '局部精修' : 'AI 试穿',
        title: `${title} · ${dim}`,
      });
    } else {
      this.clearStaleLocalEditUrls();
      this.editBase.src = resolvedImg;
      this.editBase.title = title;
      this.setStageSingleImage(resolvedImg, `${title} · ${dim}`);
    }

    this.showToast(`${title}生成完成`);
  }

  /* ======================== 渲染各模块视图 ======================== */
  pushHistoryItem(item) {
    this.historyItems = [
      item,
      ...this.historyItems.filter((x) => x.id !== item.id),
    ];
    this.activeHistoryId = item.id;
    this.renderFilmstrip();
  }

  renderAll() {
    this.renderPersonGrid();
    this.renderWardrobe();
    this.renderSummarySlots();
    this.renderFilmstrip();
    this.refreshEditUrlStatusHint();
    this.handleAnnotationChange(this.annotator.getState());
  }

  renderPersonGrid() {
    this.els.personGrid.innerHTML = this.persons
      .map((p) => {
        const selected = p.id === this.selectedPersonId;
        return `
          <button
            type="button"
            class="person-card ${p.isDefault ? 'is-default' : ''}"
            data-person-id="${p.id}"
            aria-pressed="${selected}"
          >
            <div class="person-card-photo">
              <img src="${p.displaySrc}" alt="${p.name}" loading="lazy" />
              <span class="person-badge">${p.badge}</span>
              ${selected ? '<span class="person-selected-check" aria-hidden="true">✓</span>' : ''}
            </div>
            <div class="person-card-info">
              <strong>${this.escapeHtml(p.name)}</strong>
              <small>${this.escapeHtml(p.subtitle)}</small>
            </div>
          </button>
        `;
      })
      .join('');

    this.els.personGrid.querySelectorAll('[data-person-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectPerson(btn.getAttribute('data-person-id'));
      });
    });
  }

  renderWardrobe() {
    const present = new Set(this.garments.map(g => g.category));
    const categories = ['全部', ...new Set([...GARMENT_CATEGORIES.filter(c => present.has(c)), ...present])];
    if (!categories.includes(this.wardrobeFilter)) this.wardrobeFilter = '全部';
    document.getElementById('stock-status').textContent = this.stockStatus;

    this.els.categoryChips.innerHTML = categories
      .map(
        (cat) => `
        <button
          type="button"
          data-cat="${this.escapeHtml(cat)}"
          aria-pressed="${this.wardrobeFilter === cat}"
        >${this.escapeHtml(cat)} ${cat === '全部' ? this.garments.length : this.garments.filter(g => g.category === cat).length}</button>
      `
      )
      .join('');

    this.els.categoryChips.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.wardrobeFilter = btn.getAttribute('data-cat');
        this.renderWardrobe();
      });
    });

    const filtered =
      this.wardrobeFilter === '全部'
        ? this.garments
        : this.garments.filter((g) => g.category === this.wardrobeFilter);

    this.els.garmentCardsGrid.innerHTML = filtered
      .map((g) => {
        const selected = g.id === this.selectedGarmentId;
        return `
          <button
            type="button"
            class="garment-card"
            data-garment-id="${this.escapeHtml(g.id)}"
            ${!g.displaySrc || (g.status && g.status !== '可穿') ? 'disabled' : ''}
            aria-pressed="${selected}"
          >
            <span class="garment-cat-pill">${this.escapeHtml(g.category)}</span>
            ${selected ? '<span class="person-selected-check" aria-hidden="true">✓</span>' : ''}
            <div class="garment-card-thumb">
              ${g.displaySrc ? `<img src="${this.escapeHtml(g.displaySrc)}" alt="${this.escapeHtml(g.name)}" loading="lazy" />` : '暂无照片'}
            </div>
            <div class="garment-card-meta">
              <strong>${this.escapeHtml(g.name)}</strong>
              <small>${this.escapeHtml([g.color, g.status, g.description].filter(Boolean).join(' · '))}</small>
            </div>
          </button>
        `;
      })
      .join('');

    this.els.garmentCardsGrid
      .querySelectorAll('[data-garment-id]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          this.selectedGarmentId = btn.getAttribute('data-garment-id');
          this.renderWardrobe();
          this.renderSummarySlots();
          this.switchTab('');
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
            this.els.summaryGarmentImg.animate(
              [{ transform: 'scale(.92)' }, { transform: 'scale(1.04)', offset: .55 }, { transform: 'scale(1)' }],
              { duration: 340, easing: 'ease-out' }
            );
          }
        });
      });
  }

  renderSummarySlots() {
    const person =
      this.persons.find((p) => p.id === this.selectedPersonId) || this.persons[0];
    const garment =
      this.garments.find((g) => g.id === this.selectedGarmentId);

    if (person) {
      this.els.summaryPersonImg.src = person.displaySrc;
      this.els.summaryPersonName.textContent = person.name;
    }
    this.els.summaryGarmentImg.hidden = !garment;
    if (!garment) this.els.summaryGarmentImg.removeAttribute('src');
    if (garment) {
      this.els.summaryGarmentImg.src = garment.displaySrc;
      this.els.summaryGarmentName.textContent = garment.name;
    }
  }

  renderFilmstrip() {
    this.els.filmstripCount.textContent = `${this.historyItems.length} 张`;
    this.els.filmstripList.innerHTML = this.historyItems
      .map((item) => {
        const active = item.id === this.activeHistoryId;
        return `
          <article class="film-item ${active ? 'active' : ''}" role="listitem" data-film-id="${item.id}">
            <button type="button" class="film-main-click" data-film-view="${item.id}">
              <div class="film-thumb">
                <img src="${item.imageSrc}" alt="${this.escapeHtml(item.title)}" />
              </div>
              <div class="film-meta">
                <span class="film-badge">${this.escapeHtml(item.badge)}</span>
                <strong>${this.escapeHtml(item.title)}</strong>
                <small>${this.escapeHtml(item.meta)}</small>
              </div>
            </button>
            <div class="film-actions">
              <button type="button" class="film-btn" data-film-edit="${item.id}">设为精修基底</button>
              <button type="button" class="film-btn" data-film-save="${item.id}">下载保存</button>
            </div>
          </article>
        `;
      })
      .join('');

    this.els.filmstripList.querySelectorAll('[data-film-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = this.historyItems.find(
          (x) => x.id === btn.getAttribute('data-film-view')
        );
        if (!item) return;
        this.activeHistoryId = item.id;
        this.renderFilmstrip();
        if (item.beforeSrc && this.activeTab !== 'edit') {
          this.setStageResultComparison({
            beforeSrc: item.beforeSrc,
            afterSrc: item.imageSrc,
            beforeLabel: item.kind === 'edit' ? '精修前' : '原照片',
            afterLabel: item.badge,
            title: `${item.title} · ${item.meta}`,
          });
        } else {
          this.setStageSingleImage(item.imageSrc, `${item.title} · ${item.meta}`);
        }
      });
    });

    this.els.filmstripList.querySelectorAll('[data-film-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = this.historyItems.find(
          (x) => x.id === btn.getAttribute('data-film-edit')
        );
        if (!item) return;
        this.activeHistoryId = item.id;
        if (this.editBase.src !== item.imageSrc) {
          this.clearStaleLocalEditUrls();
        }
        this.editBase.src = item.imageSrc;
        this.editBase.title = item.title;
        this.annotator.clearAll();
        this.switchTab('edit');
        this.renderFilmstrip();
        this.showToast(`已将「${item.title}」设为局部精修基底图`);
      });
    });

    this.els.filmstripList.querySelectorAll('[data-film-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = this.historyItems.find(
          (x) => x.id === btn.getAttribute('data-film-save')
        );
        if (!item) return;
        triggerImageDownload(item.imageSrc, `mirror-${item.id}.png`);
      });
    });
  }

  updateMaskDimensionText() {
    const count = this.annotator?.regions?.length || 0;
    this.els.maskDimensionReadout.textContent = `基底尺寸：${this.stageDisplay.naturalWidth} × ${this.stageDisplay.naturalHeight} · 已选 ${count} / 8 区域`;
  }

  handleAnnotationChange(state) {
    if (state.notice) {
      this.showToast(state.notice);
    }

    const regions = state.regions || [];
    const geometry = JSON.stringify(regions.map(region => region.points));
    if (this.annotationGeometry !== geometry && this.els.overrideMaskUrlInput.value) {
      this.els.overrideMaskUrlInput.value = '';
      this.refreshEditUrlStatusHint();
      this.showToast('选区几何已变更，请重新导出并填入最新蒙版 URL');
    }
    this.annotationGeometry = geometry;
    this.els.regionCounterBadge.textContent = `${regions.length} / 8 区域`;
    this.updateMaskDimensionText();

    if (regions.length === 0) {
      const draftTip =
        state.draftCount > 0
          ? `正在绘制多边形：已点选 ${state.draftCount} 个顶点（至少 3 点后点击起点或「闭合当前多边形」）`
          : '尚未添加区域。请在上方全身镜面画布上点选多边形、拖拽矩形框选，或点击左侧「载入双区域示例」。';
      this.els.editReadyHeadline.textContent = draftTip;
      this.els.regionsScrollList.innerHTML = `<div class="region-empty-state">${this.escapeHtml(
        draftTip
      )}</div>`;
      return;
    }

    const filledCount = regions.filter((r) => String(r.prompt || '').trim()).length;
    this.els.editReadyHeadline.textContent = `已框选 ${regions.length} 个归一化区域（已填写 ${filledCount}/${regions.length} 条精修指令）`;

    // 保留输入框焦点体验：仅当区域数量或顺序变化时全量重绘 DOM
    const existingCards = this.els.regionsScrollList.querySelectorAll('[data-region-card]');
    const sameIds =
      existingCards.length === regions.length &&
      Array.from(existingCards).every(
        (el, i) => el.getAttribute('data-region-card') === regions[i].id
      );

    if (sameIds) {
      existingCards.forEach((card, i) => {
        card.classList.toggle('active', regions[i].id === state.activeRegionId);
      });
      return;
    }

    this.els.regionsScrollList.innerHTML = regions
      .map((reg) => {
        const xs = reg.points.map((p) => p[0]);
        const ys = reg.points.map((p) => p[1]);
        const boxText = `${reg.points.length} 顶点 · 归一化 X[${Math.min(...xs).toFixed(
          2
        )}–${Math.max(...xs).toFixed(2)}] Y[${Math.min(...ys).toFixed(2)}–${Math.max(
          ...ys
        ).toFixed(2)}]`;
        const isActive = reg.id === state.activeRegionId;

        return `
          <div class="region-item-card ${isActive ? 'active' : ''}" data-region-card="${reg.id}">
            <div class="region-item-head">
              <span class="region-seq-tag" style="background:${reg.color.badge}">区域 #${reg.seq}</span>
              <span class="region-coords-meta">${boxText}</span>
              <button type="button" class="mini-pill-btn danger-text" data-remove-region="${reg.id}">
                删除
              </button>
            </div>
            <input
              type="text"
              class="region-prompt-input"
              data-prompt-region="${reg.id}"
              maxlength="3000"
              value="${this.escapeHtml(reg.prompt || '')}"
              placeholder="输入区域 #${reg.seq} 的服装修改描述（如：改为珍珠母贝排扣、缩短下摆、换成格纹面料）"
            />
          </div>
        `;
      })
      .join('');

    this.els.regionsScrollList
      .querySelectorAll('[data-prompt-region]')
      .forEach((input) => {
        input.addEventListener('focus', () => {
          this.annotator.selectRegion(input.getAttribute('data-prompt-region'));
        });
        input.addEventListener('input', () => {
          this.annotator.updateRegionPrompt(
            input.getAttribute('data-prompt-region'),
            input.value
          );
        });
      });

    this.els.regionsScrollList
      .querySelectorAll('[data-remove-region]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          this.annotator.removeRegion(btn.getAttribute('data-remove-region'));
        });
      });
  }

  showToast(message) {
    if (!message) return;
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.els.stageToast.textContent = message;
    this.els.stageToast.hidden = false;
    this.toastTimer = window.setTimeout(() => {
      this.els.stageToast.hidden = true;
    }, 4200);
  }

  escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__MIRROR_PORTRAIT_APP__ = new MirrorPortraitApp();
});
