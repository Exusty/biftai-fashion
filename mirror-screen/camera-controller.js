/**
 * Mirror · 衣序 — 竖屏试衣镜实时摄像头取景与定格抓拍控制器
 */

export class CameraController {
  /**
   * @param {{
   *   videoEl: HTMLVideoElement,
   *   onStateChange?: (state: object) => void,
   *   onCaptured?: (result: { dataUrl: string, width: number, height: number }) => void,
   * }} options
   */
  constructor({ videoEl, onStateChange, onCaptured }) {
    this.videoEl = videoEl;
    this.onStateChange = onStateChange || (() => {});
    this.onCaptured = onCaptured || (() => {});
    this.stream = null;
    this.mirrored = true;
    this.active = false;
    this.countdown = 0;
    this.countdownTimer = null;
    this.errorMessage = '';
  }

  emit() {
    this.onStateChange({
      active: this.active,
      mirrored: this.mirrored,
      countdown: this.countdown,
      errorMessage: this.errorMessage,
    });
  }

  async start() {
    this.clearCountdown();
    this.errorMessage = '';

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.active = false;
      this.errorMessage =
        '当前环境未检测到可用摄像头接口（mediaDevices.getUserMedia），您可一键回退使用实景摄像头测试人物图。';
      this.emit();
      return false;
    }

    this.stopStreamOnly();

    let mediaStream = null;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 1080 },
          height: { ideal: 1920 },
        },
      });
    } catch {
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: true,
        });
      } catch (err) {
        this.active = false;
        const reason =
          err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
            ? '未授予摄像头访问权限'
            : err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError'
            ? '未检测到连接的摄像头设备'
            : '摄像头暂时无法开启';
        this.errorMessage = `${reason}。试衣镜已保留离线取景兼容，请点击下方按钮回退到「实景摄像头视角（测试）」人物图。`;
        this.emit();
        return false;
      }
    }

    this.stream = mediaStream;
    this.videoEl.srcObject = mediaStream;
    this.videoEl.muted = true;
    this.videoEl.playsInline = true;

    try {
      await this.videoEl.play();
    } catch {
      // autoplay handled
    }

    this.active = true;
    this.errorMessage = '';
    this.emit();
    return true;
  }

  toggleMirror() {
    this.mirrored = !this.mirrored;
    this.emit();
  }

  startCountdownCapture(seconds = 3) {
    if (!this.active || !this.stream) return;
    this.clearCountdown();
    this.countdown = seconds;
    this.emit();

    this.countdownTimer = window.setInterval(() => {
      this.countdown -= 1;
      if (this.countdown <= 0) {
        this.clearCountdown();
        this.captureFrame();
      } else {
        this.emit();
      }
    }, 1000);
  }

  clearCountdown() {
    if (this.countdownTimer) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.countdown = 0;
  }

  captureFrame() {
    if (!this.active || !this.videoEl) return null;
    const vw = this.videoEl.videoWidth || 1080;
    const vh = this.videoEl.videoHeight || 1440;
    const scale = Math.min(1, 1500 / Math.max(vw, vh));
    const width = Math.max(1, Math.round(vw * scale));
    const height = Math.max(1, Math.round(vh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    if (this.mirrored) {
      ctx.save();
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(this.videoEl, 0, 0, width, height);
      ctx.restore();
    } else {
      ctx.drawImage(this.videoEl, 0, 0, width, height);
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    const result = { dataUrl, width, height };
    this.stop();
    this.onCaptured(result);
    return result;
  }

  stopStreamOnly() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }

  stop() {
    this.clearCountdown();
    this.stopStreamOnly();
    this.active = false;
    this.errorMessage = '';
    this.emit();
  }
}
