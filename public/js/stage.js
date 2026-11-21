/**
 * Rimostage Canvas Stage Compositor
 *
 * Composites Host Camera, Screen Share, Overlays (Lower Thirds, Banners)
 * and Pushed Course Notes/Resources into a single 1280x720 canvas stream.
 */

export const LayoutModes = {
  SPEAKER_FULL: 'speaker_full',
  SCREEN_PIP: 'screen_pip',
  SIDE_BY_SIDE: 'side_by_side',
  SCREEN_FULL: 'screen_full'
};

export class StageCompositor {
  constructor(canvasElement) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext('2d', { alpha: false });
    this.width = 1280;
    this.height = 720;
    this.canvas.width = this.width;
    this.canvas.height = this.height;

    // Media video elements
    this.cameraVideo = document.createElement('video');
    this.cameraVideo.autoplay = true;
    this.cameraVideo.muted = true;
    this.cameraVideo.playsInline = true;

    this.screenVideo = document.createElement('video');
    this.screenVideo.autoplay = true;
    this.screenVideo.muted = true;
    this.screenVideo.playsInline = true;

    this.hasCamera = false;
    this.hasScreen = false;

    // Active Layout Mode
    this.layoutMode = LayoutModes.SPEAKER_FULL;

    // Overlays state
    this.overlays = {
      lowerThird: {
        visible: false,
        name: 'Instructor',
        title: 'Rimostage Live Class'
      },
      banner: {
        visible: false,
        text: ''
      },
      pushedItem: null // { type: 'note'|'resource', title: '', content: '', url: '' }
    };

    // Render loop state
    this.isRunning = false;
    this.lastFrameTime = 0;
    this.targetFps = 25; // 25 fps is optimal for bandwidth and smoothness
    this.frameInterval = 1000 / this.targetFps;
  }

  /**
   * Attach camera media stream
   */
  setCameraStream(stream) {
    if (stream) {
      this.cameraVideo.srcObject = stream;
      this.cameraVideo.play().catch(e => console.warn('Camera play error:', e));
      this.hasCamera = true;
    } else {
      this.cameraVideo.srcObject = null;
      this.hasCamera = false;
    }
  }

  /**
   * Attach screen share media stream
   */
  setScreenStream(stream) {
    if (stream) {
      this.screenVideo.srcObject = stream;
      this.screenVideo.play().catch(e => console.warn('Screen play error:', e));
      this.hasScreen = true;
      // Auto-switch to SCREEN_PIP if currently in SPEAKER_FULL
      if (this.layoutMode === LayoutModes.SPEAKER_FULL) {
        this.setLayoutMode(LayoutModes.SCREEN_PIP);
      }
    } else {
      this.screenVideo.srcObject = null;
      this.hasScreen = false;
      if (this.layoutMode === LayoutModes.SCREEN_PIP || this.layoutMode === LayoutModes.SCREEN_FULL) {
        this.setLayoutMode(LayoutModes.SPEAKER_FULL);
      }
    }
  }

  setLayoutMode(mode) {
    if (Object.values(LayoutModes).includes(mode)) {
      this.layoutMode = mode;
      console.log('Stage layout switched to:', mode);
    }
  }

  // --- Overlays API ---

  setLowerThird({ visible, name, title }) {
    if (visible !== undefined) this.overlays.lowerThird.visible = visible;
    if (name !== undefined) this.overlays.lowerThird.name = name;
    if (title !== undefined) this.overlays.lowerThird.title = title;
  }

  setBanner({ visible, text }) {
    if (visible !== undefined) this.overlays.banner.visible = visible;
    if (text !== undefined) this.overlays.banner.text = text;
  }

  pushToStage(item) {
    // item: { type: 'note'|'resource', title: string, content?: string, url?: string }
    this.overlays.pushedItem = item;
    console.log('Pushed to stage canvas:', item);
  }

  clearPushedItem() {
    this.overlays.pushedItem = null;
  }

  // --- Rendering Pipeline ---

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastFrameTime = performance.now();
    this.renderLoop();
  }

  stop() {
    this.isRunning = false;
  }

  getCaptureStream() {
    // 25 fps stream
    return this.canvas.captureStream(this.targetFps);
  }

  renderLoop = (now = performance.now()) => {
    if (!this.isRunning) return;

    requestAnimationFrame(this.renderLoop);

    const elapsed = now - this.lastFrameTime;
    if (elapsed < this.frameInterval) return;

    this.lastFrameTime = now - (elapsed % this.frameInterval);
    this.drawFrame();
  };

  drawFrame() {
    const { ctx, width, height } = this;

    // 1. Clear background
    ctx.fillStyle = '#0b0f19';
    ctx.fillRect(0, 0, width, height);

    // 2. Composite Video Tracks based on Layout Mode
    switch (this.layoutMode) {
      case LayoutModes.SPEAKER_FULL:
        this.drawSpeakerFull();
        break;
      case LayoutModes.SCREEN_PIP:
        this.drawScreenPip();
        break;
      case LayoutModes.SIDE_BY_SIDE:
        this.drawSideBySide();
        break;
      case LayoutModes.SCREEN_FULL:
        this.drawScreenFull();
        break;
      default:
        this.drawSpeakerFull();
    }

    // 3. Render Overlays
    this.drawOverlays();
  }

  drawSpeakerFull() {
    const { ctx, width, height, hasCamera, cameraVideo } = this;
    if (hasCamera && cameraVideo.readyState >= 2) {
      this.drawVideoCover(cameraVideo, 0, 0, width, height);
    } else {
      this.drawPlaceholder(0, 0, width, height, 'Camera Off / Preparing Stage...');
    }
  }

  drawScreenPip() {
    const { ctx, width, height, hasScreen, screenVideo, hasCamera, cameraVideo } = this;

    // Background: Screen Share
    if (hasScreen && screenVideo.readyState >= 2) {
      this.drawVideoContain(screenVideo, 0, 0, width, height);
    } else {
      this.drawPlaceholder(0, 0, width, height, 'Screen share active (waiting for display)...');
    }

    // PiP Camera Window (bottom-right)
    if (hasCamera && cameraVideo.readyState >= 2) {
      const pipWidth = 280;
      const pipHeight = 158;
      const margin = 24;
      const pipX = width - pipWidth - margin;
      const pipY = height - pipHeight - margin;

      ctx.save();
      // Drop shadow & border
      ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
      ctx.shadowBlur = 12;
      ctx.strokeStyle = '#4f46e5';
      ctx.lineWidth = 3;

      // Rounded rectangle clip
      this.roundRect(ctx, pipX, pipY, pipWidth, pipHeight, 10);
      ctx.stroke();
      ctx.clip();

      this.drawVideoCover(cameraVideo, pipX, pipY, pipWidth, pipHeight);
      ctx.restore();
    }
  }

  drawSideBySide() {
    const { ctx, width, height, hasScreen, screenVideo, hasCamera, cameraVideo } = this;
    const halfWidth = width / 2;

    // Left: Screen
    if (hasScreen && screenVideo.readyState >= 2) {
      this.drawVideoContain(screenVideo, 0, 0, halfWidth, height);
    } else {
      this.drawPlaceholder(0, 0, halfWidth, height, 'Screen Share');
    }

    // Right: Camera
    if (hasCamera && cameraVideo.readyState >= 2) {
      this.drawVideoCover(cameraVideo, halfWidth, 0, halfWidth, height);
    } else {
      this.drawPlaceholder(halfWidth, 0, halfWidth, height, 'Instructor Camera');
    }

    // Divider line
    ctx.strokeStyle = '#2e384d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(halfWidth, 0);
    ctx.lineTo(halfWidth, height);
    ctx.stroke();
  }

  drawScreenFull() {
    const { width, height, hasScreen, screenVideo } = this;
    if (hasScreen && screenVideo.readyState >= 2) {
      this.drawVideoContain(screenVideo, 0, 0, width, height);
    } else {
      this.drawPlaceholder(0, 0, width, height, 'Screen Share');
    }
  }

  // --- Overlay Renderers ---

  drawOverlays() {
    const { ctx, width, height, overlays } = this;

    // 1. Lower Third
    if (overlays.lowerThird.visible) {
      const x = 32;
      const y = height - 100;
      const boxWidth = 380;
      const boxHeight = 68;

      ctx.save();
      // Gradient background
      const grad = ctx.createLinearGradient(x, y, x + boxWidth, y);
      grad.addColorStop(0, 'rgba(15, 23, 42, 0.92)');
      grad.addColorStop(1, 'rgba(30, 41, 59, 0.85)');

      ctx.fillStyle = grad;
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 2;
      this.roundRect(ctx, x, y, boxWidth, boxHeight, 8);
      ctx.fill();
      ctx.stroke();

      // Accent pill on the left
      ctx.fillStyle = '#4f46e5';
      ctx.fillRect(x + 2, y + 2, 6, boxHeight - 4);

      // Name
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 20px -apple-system, sans-serif';
      ctx.fillText(overlays.lowerThird.name, x + 20, y + 30);

      // Subtitle
      ctx.fillStyle = '#94a3b8';
      ctx.font = '14px -apple-system, sans-serif';
      ctx.fillText(overlays.lowerThird.title, x + 20, y + 52);
      ctx.restore();
    }

    // 2. Banner / Announcement (Top)
    if (overlays.banner.visible && overlays.banner.text) {
      const bannerHeight = 44;
      ctx.save();
      ctx.fillStyle = 'rgba(79, 70, 229, 0.9)';
      ctx.fillRect(0, 0, width, bannerHeight);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 16px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(overlays.banner.text, width / 2, bannerHeight / 2);
      ctx.restore();
    }

    // 3. Pushed Note / Resource Card (Left/Center Overlay)
    if (overlays.pushedItem) {
      this.drawPushedItemCard(overlays.pushedItem);
    }
  }

  drawPushedItemCard(item) {
    const { ctx, width, height } = this;
    const cardWidth = 440;
    const cardHeight = 220;
    const x = 36;
    const y = 60;

    ctx.save();
    // Card background
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = 'rgba(17, 24, 39, 0.95)';
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;

    this.roundRect(ctx, x, y, cardWidth, cardHeight, 12);
    ctx.fill();
    ctx.stroke();

    // Badge
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 11px -apple-system, sans-serif';
    ctx.fillText(`STAGE NOTE • ${item.type.toUpperCase()}`, x + 20, y + 28);

    // Title
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px -apple-system, sans-serif';
    ctx.fillText(this.truncateText(item.title, 36), x + 20, y + 56);

    // Content or Link URL
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '14px -apple-system, sans-serif';

    if (item.content) {
      this.wrapText(ctx, item.content, x + 20, y + 84, cardWidth - 40, 20, 5);
    } else if (item.url) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(this.truncateText(item.url, 45), x + 20, y + 90);
    }

    ctx.restore();
  }

  // --- Helper Drawing Methods ---

  drawVideoCover(video, x, y, w, h) {
    const { ctx } = this;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;

    const hRatio = w / vw;
    const vRatio = h / vh;
    const ratio = Math.max(hRatio, vRatio);

    const centerShiftX = (w - vw * ratio) / 2;
    const centerShiftY = (h - vh * ratio) / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.drawImage(video, 0, 0, vw, vh, x + centerShiftX, y + centerShiftY, vw * ratio, vh * ratio);
    ctx.restore();
  }

  drawVideoContain(video, x, y, w, h) {
    const { ctx } = this;
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;

    const ratio = Math.min(w / vw, h / vh);
    const centerShiftX = (w - vw * ratio) / 2;
    const centerShiftY = (h - vh * ratio) / 2;

    ctx.drawImage(video, 0, 0, vw, vh, x + centerShiftX, y + centerShiftY, vw * ratio, vh * ratio);
  }

  drawPlaceholder(x, y, w, h, text) {
    const { ctx } = this;
    ctx.fillStyle = '#111827';
    ctx.fillRect(x, y, w, h);

    ctx.fillStyle = '#64748b';
    ctx.font = '16px -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2);
  }

  roundRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    const words = text.split(/\s+/);
    let line = '';
    let lineCount = 0;

    for (let n = 0; n < words.length; n++) {
      const testLine = line + words[n] + ' ';
      const metrics = ctx.measureText(testLine);
      if (metrics.width > maxWidth && n > 0) {
        ctx.fillText(line, x, y);
        line = words[n] + ' ';
        y += lineHeight;
        lineCount++;
        if (lineCount >= maxLines - 1) {
          ctx.fillText(line + '...', x, y);
          return;
        }
      } else {
        line = testLine;
      }
    }
    ctx.fillText(line, x, y);
  }

  truncateText(str, maxLength) {
    if (!str) return '';
    return str.length > maxLength ? str.slice(0, maxLength) + '...' : str;
  }
}
