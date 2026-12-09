/**
 * Mirror · 衣序 — 原站无侵入模式切换入口
 * 独立挂载于 document.body（Shadow DOM 样式隔离），不修改原站 React #root 树及任何业务逻辑。
 */
(function mountMirrorSwitchEntry() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (document.getElementById('mirror-portrait-switch-host')) return;

  if (window.parent !== window && new URLSearchParams(location.search).has('mirrorWorkspace')) return;

  function createEntry() {
    if (document.getElementById('mirror-portrait-switch-host')) return;

    const host = document.createElement('div');
    host.id = 'mirror-portrait-switch-host';
    host.setAttribute('data-mirror-entry', '2160x3840');
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        position: fixed;
        left: 24px;
        bottom: 24px;
        z-index: 45;
        font-family: "Instrument Sans Variable", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      .switch-pill {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        height: 44px;
        padding: 0 18px 0 13px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.92);
        -webkit-backdrop-filter: saturate(1.4) blur(14px);
        backdrop-filter: saturate(1.4) blur(14px);
        border: 1px solid #d9d9e3;
        box-shadow: 0 10px 28px -12px rgba(46, 46, 56, 0.24), 0 2px 6px rgba(46, 46, 56, 0.06);
        color: #2e2e38;
        text-decoration: none;
        font-size: 13.5px;
        font-weight: 500;
        letter-spacing: 0.01em;
        white-space: nowrap;
        transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.22s ease, background-color 0.22s ease, box-shadow 0.22s ease;
      }
      .switch-pill:hover {
        background: #2e2e38;
        border-color: #2e2e38;
        color: #f9f9fb;
        transform: translateY(-2px);
        box-shadow: 0 14px 32px -10px rgba(26, 33, 80, 0.34);
      }
      .switch-pill:active {
        transform: translateY(0) scale(0.985);
      }
      .switch-pill:focus-visible {
        outline: 2px solid #2e2e38;
        outline-offset: 3px;
      }
      .arch-icon {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        background: #efeff4;
        display: inline-grid;
        place-items: center;
        flex: none;
        transition: background-color 0.22s ease;
      }
      .switch-pill:hover .arch-icon {
        background: rgba(255, 255, 255, 0.14);
      }
      .spec-badge {
        font-size: 11.5px;
        font-variant-numeric: tabular-nums;
        padding: 2px 7px;
        border-radius: 999px;
        background: #efeff4;
        color: #5f5f75;
        transition: background-color 0.22s ease, color 0.22s ease;
      }
      .switch-pill:hover .spec-badge {
        background: rgba(246, 201, 30, 0.2);
        color: #f6c91e;
      }
      .arrow {
        opacity: 0.65;
        transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease;
      }
      .switch-pill:hover .arrow {
        opacity: 1;
        transform: translateX(2px);
      }
      @media (max-width: 760px) {
        :host {
          left: 14px;
          bottom: calc(72px + env(safe-area-inset-bottom, 0px));
        }
        .switch-pill {
          height: 40px;
          padding: 0 14px 0 10px;
          font-size: 12.5px;
        }
      }
      @media print {
        :host {
          display: none;
        }
      }
    `;

    const link = document.createElement('a');
    link.className = 'switch-pill';
    link.href = './mirror.html';
    link.id = 'mirror-portrait-switch-link';

    const labelSpan = document.createElement('span');
    labelSpan.className = 'label-text';

    function syncLang() {
      const lang = document.documentElement.dataset.lang || document.documentElement.lang || 'zh-CN';
      const isEn = lang === 'en';
      labelSpan.textContent = isEn ? 'Portrait Mirror' : '切换试衣镜竖屏版';
      link.setAttribute(
        'aria-label',
        isEn
          ? 'Switch to Portrait Fitting Mirror 2160×3840'
          : '切换试衣镜竖屏版 2160×3840'
      );
      link.title = isEn
        ? 'Open 2160×3840 4K Portrait Smart Mirror View'
        : '进入 2160×3840 竖屏智能试衣镜大屏二级页面';
    }

    link.innerHTML = `
      <span class="arch-icon" aria-hidden="true">
        <svg width="13" height="15" viewBox="0 0 16 18" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M3 16V7.5C3 4.73858 5.23858 2.5 8 2.5C10.7614 2.5 13 4.73858 13 7.5V16H3Z" fill="#1A2150"/>
          <rect x="3" y="13.8" width="10" height="2.4" fill="#F6C91E"/>
        </svg>
      </span>
    `;
    link.appendChild(labelSpan);

    const badge = document.createElement('span');
    badge.className = 'spec-badge';
    badge.textContent = '2160×3840';
    link.appendChild(badge);

    const arrowWrap = document.createElement('span');
    arrowWrap.className = 'arrow';
    arrowWrap.setAttribute('aria-hidden', 'true');
    arrowWrap.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 12h14"/>
        <path d="m13 6 6 6-6 6"/>
      </svg>
    `;
    link.appendChild(arrowWrap);

    syncLang();

    const observer = new MutationObserver(syncLang);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang', 'data-lang'],
    });

    shadow.appendChild(style);
    shadow.appendChild(link);
    document.body.appendChild(host);
  }

  if (document.body) {
    createEntry();
  } else {
    document.addEventListener('DOMContentLoaded', createEntry, { once: true });
  }
})();
