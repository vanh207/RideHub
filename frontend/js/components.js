/**
 * ==============================================================================
 * RIDEHUB — SHARED COMPONENT ENGINE (COMPONENTS.JS)
 * Thư viện Component JavaScript dùng chung: Modals, Forms, Tables, Toasts.
 * ==============================================================================
 */

(function (global) {
  'use strict';

  const RideHubUI = {
    // --------------------------------------------------------------------------
    // 1. MODAL ENGINE
    // --------------------------------------------------------------------------
    Modal: {
      open(modalId) {
        const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
        if (!modal) return;

        modal.classList.add('is-open');
        modal.classList.remove('is-hidden');
        if (modal.style.display === 'none') {
          modal.style.display = '';
        }
        document.body.style.overflow = 'hidden';

        // Dispatch custom event
        modal.dispatchEvent(new CustomEvent('modal:open', { bubbles: true }));
      },

      close(modalId) {
        const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
        if (!modal) return;

        modal.classList.remove('is-open');
        // Check if there are other open modals before restoring scroll
        const remainingOpen = document.querySelectorAll('.modal-backdrop.is-open, .app-modal-backdrop.is-open');
        if (remainingOpen.length <= 1) {
          document.body.style.overflow = '';
        }

        modal.dispatchEvent(new CustomEvent('modal:close', { bubbles: true }));
      },

      toggle(modalId) {
        const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
        if (!modal) return;
        if (modal.classList.contains('is-open')) {
          this.close(modal);
        } else {
          this.open(modal);
        }
      },

      init() {
        // Lắng nghe sự kiện click mở modal từ data attributes
        document.addEventListener('click', (e) => {
          const trigger = e.target.closest('[data-open-modal]');
          if (trigger) {
            e.preventDefault();
            const targetId = trigger.getAttribute('data-open-modal');
            RideHubUI.Modal.open(targetId);
            return;
          }

          // Lắng nghe nút đóng modal
          const closeBtn = e.target.closest('[data-close-modal], .modal-close-btn, .modal-close');
          if (closeBtn) {
            e.preventDefault();
            const parentModal = closeBtn.closest('.modal-backdrop, .app-modal-backdrop');
            if (parentModal) {
              RideHubUI.Modal.close(parentModal);
            }
            return;
          }

          // Bấm ra ngoài backdrop để đóng modal
          if (e.target.classList.contains('modal-backdrop') || e.target.classList.contains('app-modal-backdrop')) {
            RideHubUI.Modal.close(e.target);
          }
        });

        // Bấm phím ESC để đóng modal đang mở
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' || e.key === 'Esc') {
            const activeModal = document.querySelector('.modal-backdrop.is-open, .app-modal-backdrop.is-open');
            if (activeModal) {
              RideHubUI.Modal.close(activeModal);
            }
          }
        });
      }
    },

    // --------------------------------------------------------------------------
    // 2. TOAST ENGINE
    // --------------------------------------------------------------------------
    Toast: {
      getContainer() {
        let container = document.getElementById('toastContainer');
        if (!container) {
          container = document.createElement('div');
          container.id = 'toastContainer';
          container.className = 'toast-container';
          document.body.appendChild(container);
        }
        container.style.position = 'fixed';
        container.style.top = '24px';
        container.style.right = '24px';
        container.style.zIndex = '999999';
        container.style.display = 'flex';
        container.style.flexDirection = 'column';
        container.style.gap = '10px';
        container.style.pointerEvents = 'none';
        return container;
      },

      show(message, type = 'success', duration = 3500) {
        const container = this.getContainer();
        const toast = document.createElement('div');

        const normType = type === true ? 'error' : (type === false ? 'success' : (type || 'success'));
        toast.className = `toast toast-${normType}`;

        const bgColors = {
          success: '#16a34a',
          error: '#dc2626',
          danger: '#dc2626',
          warning: '#d97706',
          info: '#1e293b'
        };
        const bg = bgColors[normType] || bgColors.success;

        toast.setAttribute('style', `
          pointer-events: auto;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          background: ${bg};
          color: #ffffff;
          padding: 12px 18px;
          border-radius: 12px;
          box-shadow: 0 10px 25px -4px rgba(0, 0, 0, 0.25);
          font-size: 13.5px;
          font-weight: 600;
          line-height: 1.4;
          max-width: 420px;
          animation: toastIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards;
          transition: all 0.25s ease;
        `);

        // Bỏ hoàn toàn icon theo yêu cầu người dùng, căn ngang chuẩn chỉ
        toast.innerHTML = `
          <div style="flex: 1; color: #ffffff; word-break: break-word;">${message}</div>
          <button type="button" style="background:none;border:none;cursor:pointer;color:rgba(255,255,255,0.85);font-size:18px;line-height:1;padding:0 4px;font-weight:bold;margin-left:8px;" onmouseover="this.style.color='#fff'" onmouseout="this.style.color='rgba(255,255,255,0.85)'" onclick="this.parentElement.remove();">&times;</button>
        `;

        container.appendChild(toast);

        setTimeout(() => {
          toast.style.opacity = '0';
          toast.style.transform = 'translateY(-8px) scale(0.95)';
          setTimeout(() => toast.remove(), 250);
        }, duration);
      }
    },

    // --------------------------------------------------------------------------
    // 3. FORM UTILITIES
    // --------------------------------------------------------------------------
    Form: {
      serialize(formElement) {
        if (!formElement) return {};
        const formData = new FormData(formElement);
        const data = {};
        for (const [key, value] of formData.entries()) {
          data[key] = value;
        }
        return data;
      },

      setLoading(buttonElement, isLoading, loadingText = 'Đang xử lý...') {
        if (!buttonElement) return;
        if (isLoading) {
          buttonElement.dataset.originalHtml = buttonElement.innerHTML;
          buttonElement.classList.add('is-loading');
          buttonElement.disabled = true;
          if (loadingText) {
            buttonElement.innerHTML = `<span>${loadingText}</span>`;
          }
        } else {
          buttonElement.classList.remove('is-loading');
          buttonElement.disabled = false;
          if (buttonElement.dataset.originalHtml) {
            buttonElement.innerHTML = buttonElement.dataset.originalHtml;
          }
        }
      },

      showFieldError(inputElement, errorMessage) {
        if (!inputElement) return;
        inputElement.classList.add('is-invalid');
        const parent = inputElement.closest('.form-group, .float-field') || inputElement.parentElement;
        let errorSpan = parent.querySelector('.form-error, .input-error');
        if (!errorSpan) {
          errorSpan = document.createElement('div');
          errorSpan.className = 'form-error';
          parent.appendChild(errorSpan);
        }
        errorSpan.textContent = errorMessage;
      },

      clearFieldError(inputElement) {
        if (!inputElement) return;
        inputElement.classList.remove('is-invalid');
        const parent = inputElement.closest('.form-group, .float-field') || inputElement.parentElement;
        const errorSpan = parent.querySelector('.form-error, .input-error');
        if (errorSpan) errorSpan.remove();
      }
    },

    // --------------------------------------------------------------------------
    // 4. TABLE UTILITIES
    // --------------------------------------------------------------------------
    Table: {
      renderEmpty(tbodyElement, message = 'Chưa có dữ liệu hiển thị.', colSpan = 6) {
        if (!tbodyElement) return;
        tbodyElement.innerHTML = `
          <tr>
            <td colspan="${colSpan}" class="table-empty">
              <div style="font-weight: 600; font-size: 14px;">${message}</div>
            </td>
          </tr>
        `;
      }
    },

    // --------------------------------------------------------------------------
    // 5. GLOBAL PAGE & SECTION LOADING ENGINE
    // --------------------------------------------------------------------------
    Loader: {
      _el: null,
      _safetyTimer: null,

      _getLogoSrc() {
        return window.location.pathname.includes('/pages/')
          ? '../assets/logo-rh.png'
          : 'assets/logo-rh.png';
      },

      _ensureStyles() {
        if (document.getElementById('rhMotoLoaderStyle')) return;
        const style = document.createElement('style');
        style.id = 'rhMotoLoaderStyle';
        style.textContent = `
          .rh-moto-overlay {
            position: fixed;
            inset: 0;
            z-index: 9999;
            background: linear-gradient(160deg, #f0fdf4, #ffffff 55%, #ecfccb);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 20px;
            opacity: 1;
            transition: opacity 0.3s ease;
          }
          .rh-moto-overlay.is-hidden {
            display: none !important;
          }
          .rh-moto-track {
            position: relative;
            width: min(440px, 84vw);
            height: 64px;
            overflow: hidden;
            border-bottom: 3px solid #86efac;
          }
          .rh-moto-track::after {
            content: "";
            position: absolute;
            left: 0;
            right: 0;
            bottom: 4px;
            height: 2px;
            background: repeating-linear-gradient(90deg, #4ade80 0 18px, transparent 18px 34px);
            opacity: 0.55;
          }
          .rh-moto-runner {
            position: absolute;
            bottom: 6px;
            left: -80px;
            width: 72px;
            height: 46px;
            animation: rhMotoLoop 1.35s cubic-bezier(0.22, 1, 0.36, 1) infinite;
          }
          .rh-moto-runner .wheel-spin,
          .rh-inline-moto-icon .wheel-spin {
            transform-box: fill-box;
            transform-origin: center;
            animation: rhMotoWheel 0.45s linear infinite;
          }
          .rh-inline-moto-loader {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 10px;
            padding: 20px 12px;
            color: #475569;
            font-size: 13px;
            font-weight: 600;
          }
          .rh-inline-moto-track {
            position: relative;
            width: 180px;
            height: 36px;
            overflow: hidden;
            border-bottom: 2px solid #86efac;
          }
          .rh-inline-moto-track::after {
            content: "";
            position: absolute;
            left: 0;
            right: 0;
            bottom: 3px;
            height: 1.5px;
            background: repeating-linear-gradient(90deg, #4ade80 0 10px, transparent 10px 20px);
            opacity: 0.55;
          }
          .rh-inline-moto-icon {
            position: absolute;
            bottom: 4px;
            left: -52px;
            width: 46px;
            height: 29px;
            animation: rhInlineMotoLoop 1.25s cubic-bezier(0.22, 1, 0.36, 1) infinite;
          }
          @keyframes rhMotoLoop {
            0% { transform: translate3d(0, 0, 0) scale(0.95); }
            75% { transform: translate3d(calc(min(440px, 84vw) * 0.72), -1px, 0) scale(1); }
            100% { transform: translate3d(calc(min(440px, 84vw) + 120px), -2px, 0) scale(1.06); }
          }
          @keyframes rhInlineMotoLoop {
            0% { transform: translate3d(0, 0, 0); }
            100% { transform: translate3d(240px, 0, 0); }
          }
          @keyframes rhMotoWheel {
            to { transform: rotate(360deg); }
          }
        `;
        document.head.appendChild(style);
      },

      _motoSvg(w = 72, h = 46) {
        return `
          <svg viewBox="0 0 110 64" width="${w}" height="${h}" aria-hidden="true">
            <path d="M22 36 C28 22, 46 20, 60 25 L76 17 L85 20 L75 36 Z" fill="#22c55e" />
            <path d="M32 25 C40 20, 52 20, 58 25 L48 29 L30 29 Z" fill="#132a1c" />
            <g transform="translate(27,45)">
              <g class="wheel-spin">
                <circle r="11" fill="#132a1c" />
                <circle r="5" fill="#dcfce7" />
                <line x1="-5" y1="0" x2="5" y2="0" stroke="#22c55e" stroke-width="1.6" />
              </g>
            </g>
            <g transform="translate(81,45)">
              <g class="wheel-spin">
                <circle r="11" fill="#132a1c" />
                <circle r="5" fill="#dcfce7" />
                <line x1="-5" y1="0" x2="5" y2="0" stroke="#22c55e" stroke-width="1.6" />
              </g>
            </g>
          </svg>
        `;
      },

      _ensureElement() {
        this._ensureStyles();
        if (this._el && document.body.contains(this._el)) return this._el;
        let el = document.getElementById('rhPageLoader');
        if (!el) {
          el = document.createElement('div');
          el.id = 'rhPageLoader';
          el.className = 'rh-moto-overlay is-hidden';
          el.setAttribute('role', 'status');
          el.setAttribute('aria-live', 'polite');
          el.innerHTML = `
            <div style="display:flex;align-items:center;gap:12px;">
              <img src="${this._getLogoSrc()}" alt="RideHub" style="height:42px;width:auto;object-fit:contain;" />
              <span style="font-family:var(--font-display, Outfit, sans-serif);font-weight:800;font-size:1.5rem;color:#15803d;">RideHub</span>
            </div>
            <div class="rh-moto-track">
              <div class="rh-moto-runner">${this._motoSvg(72, 46)}</div>
            </div>
            <div class="rh-loader-text" id="rhPageLoaderText" style="font-size:13px;font-weight:600;color:#64748b;">Đang tải dữ liệu...</div>
          `;
          document.body.appendChild(el);
        }
        this._el = el;
        return el;
      },

      show(message = 'Đang xử lý yêu cầu...') {
        if (!document.body) return;
        const el = this._ensureElement();
        const textEl = el.querySelector('#rhPageLoaderText');
        if (textEl) textEl.textContent = message;
        el.classList.remove('is-hidden');

        clearTimeout(this._safetyTimer);
        this._safetyTimer = setTimeout(() => this.hide(), 4000);
      },

      hide() {
        clearTimeout(this._safetyTimer);
        const el = this._el || document.getElementById('rhPageLoader');
        if (el) el.classList.add('is-hidden');
      },

      showInline(container, message = 'Đang tải dữ liệu...') {
        if (!container) return;
        this._ensureStyles();
        const inlineHtml = `
          <div class="rh-inline-moto-loader">
            <div class="rh-inline-moto-track">
              <div class="rh-inline-moto-icon">${this._motoSvg(46, 29)}</div>
            </div>
            <span>${message}</span>
          </div>
        `;
        if (container.tagName === 'TBODY') {
          const cols = container.closest('table')?.querySelectorAll('thead th').length || 6;
          container.innerHTML = `<tr><td colspan="${cols}">${inlineHtml}</td></tr>`;
        } else {
          container.innerHTML = inlineHtml;
        }
      },

      init() {
        this._ensureElement();
        this.hide();
        window.addEventListener('pageshow', () => this.hide());
      }
    }
  };

  // Tự động khởi chạy Modal & Loader Engine khi DOM sẵn sàng
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      RideHubUI.Modal.init();
      RideHubUI.Loader.init();
    });
  } else {
    RideHubUI.Modal.init();
    RideHubUI.Loader.init();
  }

  // Tương thích ngược với showRideHubToast
  global.showRideHubToast = (msg, type = 'success') => {
    const normType = type === true ? 'error' : (type === false ? 'success' : (type || 'success'));
    return RideHubUI.Toast.show(msg, normType);
  };

  // --------------------------------------------------------------------------
  // 5. GLOBAL CONFIRM DIALOG ENGINE (PROMISE-BASED)
  // --------------------------------------------------------------------------
  global.showRideHubConfirm = function ({
    title = 'Xác nhận thao tác',
    message = 'Bạn có chắc chắn muốn thực hiện thao tác này?',
    confirmText = 'Xác nhận',
    cancelText = 'Quay lại',
    isDanger = true
  } = {}) {
    return new Promise((resolve) => {
      let modal = document.getElementById('rhConfirmModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'rhConfirmModal';
        modal.className = 'rh-confirm-overlay';
        modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.65);backdrop-filter:blur(6px);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;';
        modal.innerHTML = `
          <div class="rh-confirm-box" style="background:#ffffff;border-radius:20px;max-width:440px;width:100%;padding:24px;box-shadow:0 25px 50px -12px rgba(0,0,0,0.25);border:1px solid #e2e8f0;text-align:center;">
            <div id="rhConfirmIconBox" style="width:52px;height:52px;border-radius:50%;margin:0 auto 14px;display:grid;place-items:center;background:${isDanger ? '#fef2f2' : '#ecfdf5'};color:${isDanger ? '#dc2626' : '#15803d'};">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
              </svg>
            </div>
            <h3 id="rhConfirmTitle" style="font-size:1.2rem;font-weight:800;color:#0f172a;margin:0 0 8px;font-family:var(--font-display, sans-serif);">${title}</h3>
            <p id="rhConfirmMessage" style="font-size:13.5px;color:#64748b;line-height:1.6;margin:0 0 20px;">${message}</p>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;width:100%;">
              <button id="rhConfirmCancelBtn" type="button" class="btn btn-danger-red" style="width:100%;justify-content:center;padding:12px 16px;border-radius:12px;font-weight:700;font-size:14px;cursor:pointer;background:#dc2626 !important;color:#ffffff !important;border:1.5px solid #dc2626 !important;box-shadow:0 4px 14px rgba(220,38,38,0.3);">${cancelText}</button>
              <button id="rhConfirmOkBtn" type="button" class="btn btn-primary" style="width:100%;justify-content:center;padding:12px 16px;border-radius:12px;border:none;background:#15803d !important;color:#ffffff !important;font-weight:800;font-size:14px;cursor:pointer;box-shadow:0 4px 14px rgba(21,128,61,0.35);">${confirmText}</button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);
      } else {
        const titleEl = document.getElementById('rhConfirmTitle');
        const msgEl = document.getElementById('rhConfirmMessage');
        const okBtn = document.getElementById('rhConfirmOkBtn');
        const cancelBtn = document.getElementById('rhConfirmCancelBtn');
        const iconBox = document.getElementById('rhConfirmIconBox');

        if (titleEl) titleEl.textContent = title;
        if (msgEl) msgEl.textContent = message;
        if (okBtn) {
          okBtn.textContent = confirmText;
          okBtn.style.background = '#15803d';
          okBtn.style.color = '#ffffff';
        }
        if (cancelBtn) {
          cancelBtn.textContent = cancelText;
          cancelBtn.style.background = '#dc2626';
          cancelBtn.style.color = '#ffffff';
        }
        if (iconBox) {
          iconBox.style.background = isDanger ? '#fef2f2' : '#ecfdf5';
          iconBox.style.color = isDanger ? '#dc2626' : '#15803d';
        }
      }

      const okBtn = document.getElementById('rhConfirmOkBtn');
      const cancelBtn = document.getElementById('rhConfirmCancelBtn');

      modal.style.display = 'flex';

      function cleanup(res) {
        modal.style.display = 'none';
        if (okBtn) okBtn.removeEventListener('click', onOk);
        if (cancelBtn) cancelBtn.removeEventListener('click', onCancel);
        modal.removeEventListener('click', onOverlay);
        document.removeEventListener('keydown', onKey);
        resolve(res);
      }

      function onOk() { cleanup(true); }
      function onCancel() { cleanup(false); }
      function onOverlay(e) { if (e.target === modal) cleanup(false); }
      function onKey(e) { if (e.key === 'Escape') cleanup(false); }

      if (okBtn) okBtn.addEventListener('click', onOk);
      if (cancelBtn) cancelBtn.addEventListener('click', onCancel);
      modal.addEventListener('click', onOverlay);
      document.addEventListener('keydown', onKey);
    });
  };

  // --------------------------------------------------------------------------
  // 6. GLOBAL PROMPT DIALOG ENGINE (PROMISE-BASED, CUSTOM UI)
  // --------------------------------------------------------------------------
  global.showRideHubPrompt = function ({
    title = 'Nhập thông tin',
    message = '',
    placeholder = 'Nhập nội dung...',
    defaultValue = '',
    confirmText = 'Xác nhận',
    cancelText = 'Hủy',
    isDanger = false,
    multiline = false
  } = {}) {
    return new Promise((resolve) => {
      let modal = document.getElementById('rhPromptModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'rhPromptModal';
        modal.className = 'rh-prompt-overlay';
        modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.65);backdrop-filter:blur(6px);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
        modal.innerHTML = `
          <div class="rh-prompt-box" role="dialog" aria-modal="true" aria-labelledby="rhPromptTitle" style="background:#ffffff;border-radius:20px;max-width:460px;width:100%;padding:24px;box-shadow:0 25px 50px -12px rgba(0,0,0,0.28);border:1px solid #e2e8f0;">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">
              <div id="rhPromptIconBox" style="width:44px;height:44px;flex-shrink:0;border-radius:14px;display:grid;place-items:center;background:#fef2f2;color:#dc2626;">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>
                </svg>
              </div>
              <div style="min-width:0;flex:1;">
                <h3 id="rhPromptTitle" style="font-size:1.12rem;font-weight:800;color:#0f172a;margin:0;line-height:1.3;font-family:var(--font-display, sans-serif);"></h3>
                <p id="rhPromptMessage" style="font-size:13px;color:#64748b;line-height:1.5;margin:4px 0 0;"></p>
              </div>
            </div>
            <div style="margin:14px 0 18px;">
              <input id="rhPromptInput" type="text" style="width:100%;box-sizing:border-box;padding:11px 14px;border-radius:12px;border:1.5px solid #cbd5e1;font-size:13.5px;color:#0f172a;background:#f8fafc;outline:none;font-family:inherit;transition:border-color 0.2s,box-shadow 0.2s;" />
              <textarea id="rhPromptTextarea" rows="3" style="width:100%;box-sizing:border-box;padding:11px 14px;border-radius:12px;border:1.5px solid #cbd5e1;font-size:13.5px;color:#0f172a;background:#f8fafc;outline:none;font-family:inherit;resize:vertical;line-height:1.5;transition:border-color 0.2s,box-shadow 0.2s;display:none;"></textarea>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;width:100%;">
              <button id="rhPromptCancelBtn" type="button" style="width:100%;padding:11px 14px;border-radius:12px;font-weight:700;font-size:13.5px;cursor:pointer;background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;">${cancelText}</button>
              <button id="rhPromptOkBtn" type="button" style="width:100%;padding:11px 14px;border-radius:12px;font-weight:800;font-size:13.5px;cursor:pointer;border:none;color:#ffffff;">${confirmText}</button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);
      }

      const titleEl = document.getElementById('rhPromptTitle');
      const msgEl = document.getElementById('rhPromptMessage');
      const iconBox = document.getElementById('rhPromptIconBox');
      const inputEl = document.getElementById('rhPromptInput');
      const textareaEl = document.getElementById('rhPromptTextarea');
      const okBtn = document.getElementById('rhPromptOkBtn');
      const cancelBtn = document.getElementById('rhPromptCancelBtn');
      const activeField = multiline ? textareaEl : inputEl;

      if (titleEl) titleEl.textContent = title;
      if (msgEl) {
        msgEl.textContent = message;
        msgEl.style.display = message ? 'block' : 'none';
      }
      if (iconBox) {
        iconBox.style.background = isDanger ? '#fef2f2' : '#ecfdf5';
        iconBox.style.color = isDanger ? '#dc2626' : '#15803d';
      }
      if (inputEl && textareaEl) {
        inputEl.style.display = multiline ? 'none' : 'block';
        textareaEl.style.display = multiline ? 'block' : 'none';
      }
      if (activeField) {
        activeField.placeholder = placeholder;
        activeField.value = defaultValue || '';
        activeField.style.borderColor = isDanger ? '#fca5a5' : '#86efac';
      }
      if (okBtn) {
        okBtn.textContent = confirmText;
        okBtn.style.background = isDanger ? '#dc2626' : '#15803d';
        okBtn.style.boxShadow = isDanger ? '0 4px 14px rgba(220,38,38,0.28)' : '0 4px 14px rgba(21,128,61,0.3)';
      }
      if (cancelBtn) {
        cancelBtn.textContent = cancelText;
      }

      modal.style.display = 'flex';
      setTimeout(() => {
        if (activeField) {
          activeField.focus();
          if (typeof activeField.select === 'function') activeField.select();
        }
      }, 20);

      function cleanup(res) {
        modal.style.display = 'none';
        if (okBtn) okBtn.removeEventListener('click', onOk);
        if (cancelBtn) cancelBtn.removeEventListener('click', onCancel);
        if (activeField) activeField.removeEventListener('keydown', onFieldKey);
        modal.removeEventListener('click', onOverlay);
        document.removeEventListener('keydown', onKey, true);
        resolve(res);
      }

      function onOk() { cleanup(activeField ? activeField.value : ''); }
      function onCancel() { cleanup(null); }
      function onOverlay(e) { if (e.target === modal) cleanup(null); }
      function onKey(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopImmediatePropagation();
          cleanup(null);
        }
      }
      function onFieldKey(e) {
        if (!multiline && e.key === 'Enter') {
          e.preventDefault();
          onOk();
        } else if (multiline && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          onOk();
        }
      }

      if (okBtn) okBtn.addEventListener('click', onOk);
      if (cancelBtn) cancelBtn.addEventListener('click', onCancel);
      if (activeField) activeField.addEventListener('keydown', onFieldKey);
      modal.addEventListener('click', onOverlay);
      document.addEventListener('keydown', onKey, true);
    });
  };

  // Xuất ra global scope
  global.RideHubUI = RideHubUI;

})(typeof window !== 'undefined' ? window : this);
