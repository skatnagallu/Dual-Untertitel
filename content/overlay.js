(() => {
  'use strict';

  const HOST_ID = 'dualsub-overlay-host';
  const STYLE_ID = 'dualsub-hide-native-style';
  const PLAYER_BTN_ID = 'dualsub-player-toggle-btn';

  class DualSubOverlay {
    constructor({ onToggleEnabled, onHoverPause, onActionClick, onWordClick }) {
      this.onToggleEnabled = onToggleEnabled;
      this.onHoverPause = onHoverPause;
      this.onActionClick = onActionClick;
      this.onWordClick = onWordClick;

      this.playerEl = null;
      this.hostEl = null;
      this.shadow = null;
      this.containerEl = null;
      this.cardEl = null;
      this.primaryEl = null;
      this.secondaryEl = null;
      this.bannerEl = null;
      this.bannerTextEl = null;
      this.bannerBtnEl = null;
      this.toastEl = null;
      this.toastTimer = null;
      this.playerBtnEl = null;

      this.controlsObserver = null;
      this.rafId = null;
      this.pendingRender = null;
      this.lastRendered = { primary: '', secondary: '' };
      this.savedWords = new Set();
      this.settings = { ...globalThis.DualSubConfig.DEFAULT_SETTINGS };
      this.nativeHidden = false;
      this.isHovered = false;
    }

    ensureGlobalStyle() {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
        .html5-video-player.dualsub-hide-native .ytp-caption-window-container {
          opacity: 0 !important;
          pointer-events: none !important;
        }
        #${PLAYER_BTN_ID} {
          position: relative;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          vertical-align: top;
        }
        #${PLAYER_BTN_ID} svg {
          width: 24px;
          height: 24px;
          pointer-events: none;
        }
        #${PLAYER_BTN_ID}[aria-pressed="true"]::after {
          content: "";
          position: absolute;
          left: 50%;
          bottom: 7px;
          transform: translateX(-50%);
          width: 18px;
          height: 3px;
          border-radius: 2px;
          background: #ff0033;
        }
      `;
      (document.head || document.documentElement).appendChild(style);
    }

    mount(playerEl) {
      if (!playerEl) return false;
      this.ensureGlobalStyle();

      if (this.playerEl === playerEl && this.hostEl && playerEl.contains(this.hostEl)) {
        this.ensurePlayerButton(playerEl);
        return true;
      }

      this.unmount();
      this.playerEl = playerEl;

      const host = document.createElement('div');
      host.id = HOST_ID;
      host.style.cssText =
        'position:absolute;inset:0;pointer-events:none;z-index:35;overflow:hidden;';

      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          :host {
            --ds-font-size: 22px;
            --ds-secondary-scale: 0.85;
            --ds-secondary-color: #fde68a;
            --ds-bg-opacity: 0.72;
            --ds-bottom: 56px;
            font-family: "YouTube Noto", Roboto, Arial, Helvetica, sans-serif;
          }
          .ds-stage {
            position: absolute;
            left: 5%;
            right: 5%;
            bottom: var(--ds-bottom);
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 8px;
            transition: bottom 160ms ease;
            pointer-events: none;
          }
          .ds-stage[data-controls-visible="true"] {
            bottom: calc(var(--ds-bottom) + 34px);
          }
          .ds-card {
            display: none;
            flex-direction: column;
            align-items: center;
            gap: 4px;
            max-width: min(86%, 920px);
            padding: 8px 16px;
            border-radius: 10px;
            background: rgba(12, 12, 16, var(--ds-bg-opacity));
            backdrop-filter: blur(6px);
            -webkit-backdrop-filter: blur(6px);
            box-shadow: 0 4px 18px rgba(0, 0, 0, 0.45);
            text-align: center;
            pointer-events: auto;
            user-select: text;
            -webkit-user-select: text;
          }
          .ds-card.visible {
            display: flex;
          }
          .ds-card.swap {
            flex-direction: column-reverse;
          }
          .ds-line {
            margin: 0;
            white-space: pre-line;
            overflow-wrap: break-word;
            word-break: break-word;
            text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
          }
          .ds-primary {
            color: #ffffff;
            font-size: var(--ds-font-size);
            font-weight: 500;
            line-height: 1.32;
          }
          .ds-word {
            display: inline;
            padding: 0 2px;
            margin: 0 -1px;
            border-radius: 4px;
            cursor: pointer;
            transition: background 110ms ease, color 110ms ease;
          }
          .ds-word:hover {
            background: rgba(255, 255, 255, 0.2);
          }
          .ds-word.saved {
            text-decoration: underline dotted rgba(253, 230, 138, 0.85);
            text-underline-offset: 4px;
          }
          .ds-word.just-saved {
            background: rgba(245, 158, 11, 0.35);
          }
          .ds-toast {
            display: none;
            align-items: center;
            gap: 6px;
            max-width: min(86%, 760px);
            padding: 6px 13px;
            border-radius: 999px;
            background: rgba(17, 24, 39, 0.94);
            border: 1px solid rgba(253, 230, 138, 0.35);
            color: #f9fafb;
            font-size: 13px;
            line-height: 1.35;
            box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
            pointer-events: none;
          }
          .ds-toast.visible {
            display: inline-flex;
          }
          .ds-toast-check {
            color: #4ade80;
            font-weight: 700;
          }
          .ds-secondary {
            color: var(--ds-secondary-color);
            font-size: calc(var(--ds-font-size) * var(--ds-secondary-scale));
            font-weight: 400;
            line-height: 1.32;
            padding-top: 3px;
            border-top: 1px solid rgba(255, 255, 255, 0.14);
            transition: filter 140ms ease, opacity 140ms ease;
          }
          .ds-card.swap .ds-secondary {
            border-top: none;
            padding-top: 0;
            padding-bottom: 3px;
            border-bottom: 1px solid rgba(255, 255, 255, 0.14);
          }
          .ds-line:empty {
            display: none;
          }
          .ds-card.blur-secondary .ds-secondary {
            filter: blur(6px);
            opacity: 0.72;
          }
          .ds-card.blur-secondary:hover .ds-secondary {
            filter: none;
            opacity: 1;
          }
          .ds-banner {
            display: none;
            align-items: center;
            gap: 10px;
            padding: 6px 12px;
            border-radius: 999px;
            background: rgba(20, 20, 26, 0.9);
            border: 1px solid rgba(255, 255, 255, 0.18);
            color: #f3f4f6;
            font-size: 13px;
            pointer-events: auto;
            box-shadow: 0 2px 12px rgba(0, 0, 0, 0.4);
          }
          .ds-banner.visible {
            display: inline-flex;
          }
          .ds-banner-btn {
            border: none;
            border-radius: 999px;
            padding: 4px 11px;
            background: #f59e0b;
            color: #111827;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
          }
          .ds-banner-btn:hover {
            background: #fbbf24;
          }
          .ds-banner-btn[hidden] {
            display: none;
          }
        </style>
        <div class="ds-stage" part="stage">
          <div class="ds-toast" role="status" aria-live="polite">
            <span class="ds-toast-check" aria-hidden="true">✓</span>
            <span class="ds-toast-text"></span>
          </div>
          <div class="ds-banner" role="status" aria-live="polite">
            <span class="ds-banner-text"></span>
            <button type="button" class="ds-banner-btn" hidden></button>
          </div>
          <div class="ds-card" part="card">
            <p class="ds-line ds-primary"></p>
            <p class="ds-line ds-secondary"></p>
          </div>
        </div>
      `;

      this.hostEl = host;
      this.shadow = shadow;
      this.containerEl = shadow.querySelector('.ds-stage');
      this.cardEl = shadow.querySelector('.ds-card');
      this.primaryEl = shadow.querySelector('.ds-primary');
      this.secondaryEl = shadow.querySelector('.ds-secondary');
      this.bannerEl = shadow.querySelector('.ds-banner');
      this.bannerTextEl = shadow.querySelector('.ds-banner-text');
      this.bannerBtnEl = shadow.querySelector('.ds-banner-btn');
      this.toastEl = shadow.querySelector('.ds-toast');
      this.toastTextEl = shadow.querySelector('.ds-toast-text');

      this.primaryEl.addEventListener('click', (e) => {
        const wordEl = e.target.closest?.('.ds-word');
        if (!wordEl) return;
        e.stopPropagation();
        // Don't trigger click-to-save if user dragged to highlight text
        const selection = window.getSelection?.()?.toString().trim();
        if (selection && selection.length > 0 && selection !== wordEl.dataset.word) {
          return;
        }
        const clickedWord = wordEl.dataset.word || '';
        if (clickedWord && typeof this.onWordClick === 'function') {
          wordEl.classList.add('saved', 'just-saved');
          window.setTimeout(() => wordEl.classList.remove('just-saved'), 650);
          this.onWordClick(
            clickedWord,
            this.lastRendered.primary,
            this.lastRendered.secondary
          );
        }
      });

      this.cardEl.addEventListener('mouseenter', () => {
        this.isHovered = true;
        if (this.settings.pauseOnHover && typeof this.onHoverPause === 'function') {
          this.onHoverPause(true);
        }
      });

      this.cardEl.addEventListener('mouseleave', () => {
        this.isHovered = false;
        if (typeof this.onHoverPause === 'function') {
          this.onHoverPause(false);
        }
      });

      // Prevent clicks on subtitle card from toggling YouTube playback while selecting text
      this.cardEl.addEventListener('click', (e) => {
        e.stopPropagation();
      });

      this.bannerBtnEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof this.onActionClick === 'function') {
          this.onActionClick();
        }
      });

      playerEl.appendChild(host);

      // Watch player class changes to keep subtitles clear of the bottom control bar
      const syncControlsVisibility = () => {
        if (!this.playerEl || !this.containerEl) return;
        const controlsVisible = !this.playerEl.classList.contains('ytp-autohide');
        this.containerEl.setAttribute(
          'data-controls-visible',
          controlsVisible ? 'true' : 'false'
        );
      };
      syncControlsVisibility();

      this.controlsObserver = new MutationObserver(syncControlsVisibility);
      this.controlsObserver.observe(playerEl, {
        attributes: true,
        attributeFilter: ['class'],
      });

      this.applySettings(this.settings);
      this.ensurePlayerButton(playerEl);
      return true;
    }

    ensurePlayerButton(playerEl) {
      const rightControls = playerEl.querySelector('.ytp-right-controls');
      if (!rightControls) return;

      let btn = rightControls.querySelector(`#${PLAYER_BTN_ID}`);
      if (!btn) {
        btn = document.createElement('button');
        btn.id = PLAYER_BTN_ID;
        btn.type = 'button';
        btn.className = 'ytp-button';
        btn.setAttribute('aria-label', 'Toggle Dual Subtitles');
        btn.setAttribute('title', 'Dual Subtitles');
        btn.innerHTML = `
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" stroke="currentColor" stroke-width="1.8"/>
            <line x1="6" y1="10" x2="18" y2="10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            <line x1="6" y1="14.5" x2="15" y2="14.5" stroke="#fde68a" stroke-width="2" stroke-linecap="round"/>
          </svg>
        `;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (typeof this.onToggleEnabled === 'function') {
            this.onToggleEnabled();
          }
        });

        const ccBtn = rightControls.querySelector('.ytp-subtitles-button');
        if (ccBtn && ccBtn.parentNode === rightControls) {
          rightControls.insertBefore(btn, ccBtn);
        } else {
          rightControls.prepend(btn);
        }
      }

      this.playerBtnEl = btn;
      this.updateButtonState(this.settings.enabled);
    }

    updateButtonState(enabled) {
      if (!this.playerBtnEl) return;
      this.playerBtnEl.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      this.playerBtnEl.setAttribute(
        'title',
        enabled ? 'Dual Subtitles: On' : 'Dual Subtitles: Off'
      );
    }

    applySettings(newSettings) {
      this.settings = { ...this.settings, ...newSettings };
      this.updateButtonState(this.settings.enabled);

      if (!this.hostEl || !this.cardEl) return;

      // Scale font slightly in fullscreen / small players via clamp
      const baseSize = Number(this.settings.fontSize) || 22;
      this.hostEl.style.setProperty('--ds-font-size', `${baseSize}px`);
      this.hostEl.style.setProperty(
        '--ds-secondary-scale',
        String(Number(this.settings.secondaryScale) || 0.85)
      );
      this.hostEl.style.setProperty(
        '--ds-secondary-color',
        this.settings.secondaryColor || '#fde68a'
      );
      this.hostEl.style.setProperty(
        '--ds-bg-opacity',
        String(this.settings.bgOpacity ?? 0.72)
      );
      this.hostEl.style.setProperty(
        '--ds-bottom',
        `${Number(this.settings.bottomOffset) || 56}px`
      );

      this.cardEl.classList.toggle('swap', Boolean(this.settings.swapOrder));
      this.cardEl.classList.toggle(
        'blur-secondary',
        Boolean(this.settings.blurSecondary)
      );

      if (!this.settings.enabled) {
        this.setNativeCaptionsHidden(false);
        this.render('', '');
        this.setBanner('', '');
      }
    }

    setNativeCaptionsHidden(hide) {
      this.nativeHidden = Boolean(hide);
      if (this.playerEl) {
        this.playerEl.classList.toggle('dualsub-hide-native', this.nativeHidden);
      }
    }

    setBanner(message, buttonLabel = '') {
      if (!this.bannerEl || !this.bannerTextEl || !this.bannerBtnEl) return;
      const text = (message || '').trim();
      if (!text) {
        this.bannerEl.classList.remove('visible');
        this.bannerTextEl.textContent = '';
        this.bannerBtnEl.hidden = true;
        return;
      }

      this.bannerTextEl.textContent = text;
      if (buttonLabel) {
        this.bannerBtnEl.textContent = buttonLabel;
        this.bannerBtnEl.hidden = false;
      } else {
        this.bannerBtnEl.hidden = true;
      }
      this.bannerEl.classList.add('visible');
    }

    setSavedWords(wordSet) {
      this.savedWords = wordSet instanceof Set ? wordSet : new Set();
      if (!this.primaryEl) return;
      const spans = this.primaryEl.querySelectorAll('.ds-word');
      for (const span of spans) {
        const w = (span.dataset.word || '').toLowerCase();
        span.classList.toggle('saved', this.savedWords.has(w));
      }
    }

    showToast(message, durationMs = 3400) {
      if (!this.toastEl || !this.toastTextEl) return;
      if (this.toastTimer !== null) {
        window.clearTimeout(this.toastTimer);
        this.toastTimer = null;
      }

      const text = (message || '').trim();
      if (!text) {
        this.toastEl.classList.remove('visible');
        this.toastTextEl.textContent = '';
        return;
      }

      this.toastTextEl.textContent = text;
      this.toastEl.classList.add('visible');
      this.toastTimer = window.setTimeout(() => {
        this.toastTimer = null;
        if (this.toastEl) {
          this.toastEl.classList.remove('visible');
        }
      }, durationMs);
    }

    renderPrimaryTokens(text) {
      this.primaryEl.textContent = '';
      if (!text) return;

      const tokenRe = /([\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*)/gu;
      const frag = document.createDocumentFragment();
      let lastIndex = 0;
      let match;

      while ((match = tokenRe.exec(text)) !== null) {
        if (match.index > lastIndex) {
          frag.appendChild(
            document.createTextNode(text.slice(lastIndex, match.index))
          );
        }
        const word = match[0];
        const span = document.createElement('span');
        span.className = this.savedWords.has(word.toLowerCase())
          ? 'ds-word saved'
          : 'ds-word';
        span.dataset.word = word;
        span.title = 'Click to save to Vocabulary';
        span.textContent = word;
        frag.appendChild(span);
        lastIndex = tokenRe.lastIndex;
      }

      if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIndex)));
      }

      this.primaryEl.appendChild(frag);
    }

    render(primaryText, secondaryText) {
      const nextPrimary = (primaryText || '').trim();
      const nextSecondary = (secondaryText || '').trim();

      if (
        nextPrimary === this.lastRendered.primary &&
        nextSecondary === this.lastRendered.secondary
      ) {
        return;
      }

      this.pendingRender = { primary: nextPrimary, secondary: nextSecondary };
      if (this.rafId !== null) return;

      this.rafId = requestAnimationFrame(() => {
        this.rafId = null;
        if (!this.pendingRender || !this.cardEl) return;
        const { primary, secondary } = this.pendingRender;
        this.pendingRender = null;

        this.lastRendered = { primary, secondary };
        this.renderPrimaryTokens(primary);
        this.secondaryEl.textContent = secondary;
        this.cardEl.classList.toggle('visible', Boolean(primary || secondary));
      });
    }

    unmount() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.toastTimer !== null) {
        window.clearTimeout(this.toastTimer);
        this.toastTimer = null;
      }
      if (this.controlsObserver) {
        this.controlsObserver.disconnect();
        this.controlsObserver = null;
      }
      if (this.playerEl) {
        this.playerEl.classList.remove('dualsub-hide-native');
      }
      if (this.hostEl && this.hostEl.parentNode) {
        this.hostEl.parentNode.removeChild(this.hostEl);
      }
      this.hostEl = null;
      this.shadow = null;
      this.playerEl = null;
      this.lastRendered = { primary: '', secondary: '' };
    }
  }

  globalThis.DualSubOverlay = DualSubOverlay;
})();
