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
    this.starting = false;
    this.startToken = 0;
    this.countdown = 0;
    this.countdownTimer = null;
    this.errorMessage = '';
  }

  stopRawStream(stream) {
    if (!stream || typeof stream.getTracks !== 'function') return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore
      }
    }
  }

  emit() {
    this.onStateChange({
      active: this.active,
      starting: this.starting,
      mirrored: this.mirrored,
      countdown: this.countdown,
      errorMessage: this.errorMessage,
    });
  }

  async start() {
    const myToken = ++this.startToken;
    this.clearCountdown();
    this.errorMessage = '';

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.starting = false;
      this.active = false;
      this.errorMessage =
        '当前环境未检测到可用摄像头接口（mediaDevices.getUserMedia），您可一键回退使用实景摄像头测试人物图。';
      this.emit();
      return false;
    }

    this.stopStreamOnly();
    this.active = false;
    this.starting = true;
    this.emit();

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
      if (myToken !== this.startToken) {
        return false;
      }
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: true,
        });
      } catch (err) {
        if (myToken !== this.startToken) {
          return false;
        }
        this.starting = false;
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

    // 若等待授权期间已有新启动请求或已调用 stop()，立即回收过期流 tracks
    if (myToken !== this.startToken) {
      this.stopRawStream(mediaStream);
      return false;
    }

    try {
      this.videoEl.srcObject = mediaStream;
      this.videoEl.muted = true;
      this.videoEl.playsInline = true;
      await this.videoEl.play();
    } catch {
      this.stopRawStream(mediaStream);
      try {
        if (this.videoEl.srcObject === mediaStream) {
          this.videoEl.srcObject = null;
        }
      } catch {
        // ignore
      }
      if (myToken !== this.startToken) {
        return false;
      }
      this.stream = null;
      this.starting = false;
      this.active = false;
      this.errorMessage =
        '摄像头视频流播放失败（可能受浏览器播放策略限制或设备被占用）。请点击下方按钮回退到「实景摄像头视角（测试）」人物图。';
      this.emit();
      return false;
    }

    // play() 异步返回后再次核对代际令牌
    if (myToken !== this.startToken) {
      this.stopRawStream(mediaStream);
      if (this.videoEl.srcObject === mediaStream) {
        this.videoEl.srcObject = null;
      }
      return false;
    }

    this.stream = mediaStream;
    this.starting = false;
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
      this.stopRawStream(this.stream);
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }

  stop() {
    this.startToken += 1;
    this.starting = false;
    this.clearCountdown();
    this.stopStreamOnly();
    this.active = false;
    this.errorMessage = '';
    this.emit();
  }
}
