/* ==========================================================================
   RideHub Authentication & Role-Based Access Control (auth-rbac.js)
   3 Roles: customer (Khách thuê), store_owner (Chủ cửa hàng), admin (Quản trị hệ thống)
   ========================================================================== */

(function (global) {
  'use strict';

  // Bật kiểm tra phân quyền giao diện HTML/JS theo vai trò (customer / store_owner / admin)
  const DISABLE_FRONTEND_RBAC = false;

  const STORAGE_USER = 'ridehub_current_user';
  const STORAGE_ACCOUNTS = 'ridehub_accounts_db';
  const STORAGE_NOTIFS = 'ridehub_notifications_v1';
  const USER_KYC_IMAGE_FIELDS = [
    'cccdFrontPhotoUrl',
    'cccdBackPhotoUrl',
    'cccdFacePhotoUrl',
    'licensePhotoUrl',
    'licenseFrontPhotoUrl',
    'licenseBackPhotoUrl'
  ];
  const APPROVAL_KYC_IMAGE_FIELDS = [
    'cccdFront',
    'cccdBack',
    'selfie',
    'licenseFront',
    'licenseBack'
  ];
  const isEmbeddedKycImage = (value) =>
    typeof value === 'string' && /^(?:data:image\/|blob:)/i.test(value);
  const stripEmbeddedKycImages = (record, fields) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
    let changed = false;
    fields.forEach((field) => {
      if (isEmbeddedKycImage(record[field])) {
        record[field] = '';
        changed = true;
      }
    });
    return changed;
  };
  const sanitizeStoredKycApprovals = () => {
    const raw = localStorage.getItem('ridehub_admin_kyc_approvals');
    if (!raw) return;
    try {
      const entries = JSON.parse(raw);
      if (!Array.isArray(entries)) return;
      const changed = entries.reduce(
        (dirty, entry) => stripEmbeddedKycImages(entry, APPROVAL_KYC_IMAGE_FIELDS) || dirty,
        false
      );
      if (changed) {
        localStorage.setItem('ridehub_admin_kyc_approvals', JSON.stringify(entries));
      }
    } catch (error) {
      console.warn('Không thể làm sạch ảnh eKYC cũ trong hàng đợi trình duyệt.', error);
    }
  };
  if (typeof window === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) {
      module.exports = { stripEmbeddedKycImages, sanitizeStoredKycApprovals };
    }
    return;
  }
  const NOTIF_BC = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ridehub_notifications_bc_v1') : null;

  const DEFAULT_NOTIFS_BY_ROLE = {
    customer: [
      { id: 'c1', type: 'payment', title: 'Đơn thuê đã được cửa hàng duyệt', body: 'Cửa hàng GreenRide Q1 đã duyệt đơn #RH-8842 (Honda Vision 2024). Vui lòng hoàn tất cọc 30%.', time: '5 phút trước', link: 'booking.html', read: false },
      { id: 'c2', type: 'alert', title: 'Sắp đến giờ nhận xe', body: 'Chuyến đi #RH-8835 (VinFast VF5 Plus) còn 1 ngày 04 giờ nữa bắt đầu.', time: '1 giờ trước', link: 'trips.html', read: false },
      { id: 'c3', type: 'system', title: 'Xác thực GPLX hợp lệ', body: 'Hồ sơ Giấy phép lái xe của bạn đã được đồng bộ, sẵn sàng thuê xe không cần thế chấp.', time: 'Hôm qua', link: 'profile.html', read: true }
    ],
    store_owner: [
      { id: 'so1', type: 'booking', title: 'Đơn thuê mới chờ duyệt', body: 'Khách Nguyễn Văn An vừa gửi yêu cầu thuê Honda Vision 2024 (2 ngày) · Giao tận nơi.', time: '3 phút trước', link: 'store_revenue_dashboard.html', read: false },
      { id: 'so2', type: 'payment', title: 'Khách đã thanh toán cọc 30%', body: 'Đơn #RH-8842 đã ghi nhận cọc 108.000đ qua VietQR. Chuẩn bị bàn giao xe.', time: '28 phút trước', link: 'store_revenue_dashboard.html', read: false },
      { id: 'so3', type: 'system', title: 'Báo cáo doanh thu tuần', body: 'Doanh thu cửa hàng tuần này đạt 14.850.000đ (+18% so với tuần trước).', time: 'Hôm qua', link: 'store_revenue_dashboard.html', read: true }
    ],
    admin: [
      { id: 'ad1', type: 'system', title: 'Phê duyệt đối tác mới', body: 'Có 2 hồ sơ chủ cửa hàng đang chờ Admin phê duyệt kích hoạt trên hệ thống.', time: '8 phút trước', link: 'admin-ops.html', read: false },
      { id: 'ad2', type: 'payment', title: 'Đối soát giao dịch đặt cọc', body: 'Hệ thống ghi nhận 28 giao dịch VietQR thành công trong 24h qua.', time: '1 giờ trước', link: 'admin-ops.html', read: false },
      { id: 'ad3', type: 'alert', title: 'Nhật ký kiểm toán hệ thống', body: 'Đã hoàn tất kiểm tra đối soát giao dịch và giải quyết các khiếu nại phát sinh.', time: 'Hôm qua', link: 'admin-ops.html', read: true }
    ]
  };

  const ROLES = {
    guest: {
      label: 'Khách vãng lai',
      badgeClass: 'status-badge--available',
      home: 'index.html',
      menu: [
        { label: 'Trang chủ', href: 'index.html' },
        { label: 'Tìm & Thuê xe', href: 'vehicles.html' },
        { label: 'Hướng dẫn thuê xe', href: 'index.html#storySection' }
      ],
      allowedPages: [
        'index.html', 'vehicles.html', 'vehicle-detail.html', 'booking.html',
        'payment-qr.html', 'payment-result.html', 'auth.html', 'privacy-policy.html'
      ]
    },
    customer: {
      label: 'Khách thuê',
      badgeClass: 'status-badge--available',
      home: 'vehicles.html',
      menu: [
        { label: 'Trang chủ', href: 'index.html' },
        { label: 'Tìm & Thuê xe', href: 'vehicles.html' },
        { label: 'Chuyến đi', href: 'trips.html' },
        { label: 'Đơn đặt xe', href: 'booking.html' },
        { label: 'Tin nhắn', href: 'chat.html', hasChatBadge: true },
        { label: 'Hướng dẫn thuê xe', href: 'index.html#storySection' }
      ],
      allowedPages: [
        'index.html', 'vehicles.html', 'vehicle-detail.html', 'booking.html',
        'payment-qr.html', 'payment-result.html', 'trips.html',
        'profile.html', 'auth.html', 'chat.html', 'privacy-policy.html'
      ]
    },
    store_owner: {
      label: 'Chủ cửa hàng',
      badgeClass: 'status-badge--transit',
      home: 'pages/store-orders.html',
      menu: [
        { label: 'Quản trị cửa hàng', href: 'pages/store-orders.html' },
        { label: 'Tin nhắn & CSKH', href: 'chat.html', hasChatBadge: true }
      ],
      allowedPages: [
        'index.html', 'store-portal.html', 'store-orders.html',
        'vehicle_management.html', 'vehicle_schedule.html', 'handover.html',
        'store_revenue_dashboard.html',
        'profile.html', 'auth.html', 'chat.html', 'privacy-policy.html'
      ]
    },
    admin: {
      label: 'Quản trị hệ thống',
      badgeClass: 'status-badge--maintenance',
      home: 'pages/admin-approvals.html',
      menu: [
        { label: 'Trang chủ', href: 'index.html' },
        { label: 'Duyệt hồ sơ', href: 'pages/admin-approvals.html' },
        { label: 'Hàng chờ bất thường', href: 'pages/operations-anomalies.html' },
        { label: 'Chính sách & Audit', href: 'pages/admin-policies-audit.html' },
        { label: 'Quản lý FAQ', href: 'pages/admin-faq.html' },
        { label: 'Tin nhắn & Hỗ trợ', href: 'chat.html', hasChatBadge: true }
      ],
      allowedPages: [
        'index.html', 'admin-approvals.html', 'admin-ops.html', 'operations-anomalies.html',
        'admin-policies-audit.html', 'admin-faq.html', 'store-orders.html', 'vehicle_management.html',
        'vehicle_schedule.html', 'store_revenue_dashboard.html', 'handover.html', 'delivery.html',
        'profile.html', 'auth.html', 'chat.html', 'privacy-policy.html', 'booking.html', 'vehicles.html',
        'trips.html', 'payment-qr.html', 'payment-result.html', 'vehicle-detail.html'
      ]
    }
  };

  const DEFAULT_ACCOUNTS = [];

  const AuthRBAC = {
    getAccounts() {
      let list = [];
      try {
        const raw = localStorage.getItem(STORAGE_ACCOUNTS);
        if (raw) list = JSON.parse(raw);
      } catch (_) {}
      if (!Array.isArray(list)) return [];
      const changed = list.reduce(
        (dirty, account) => stripEmbeddedKycImages(account, USER_KYC_IMAGE_FIELDS) || dirty,
        false
      );
      if (changed) localStorage.setItem(STORAGE_ACCOUNTS, JSON.stringify(list));
      return list;
    },

    saveAccounts(list) {
      const sanitized = list.map((account) => {
        const copy = { ...account };
        stripEmbeddedKycImages(copy, USER_KYC_IMAGE_FIELDS);
        return copy;
      });
      localStorage.setItem(STORAGE_ACCOUNTS, JSON.stringify(sanitized));
    },

    setCurrentUser(user) {
      if (user) {
        const sanitized = { ...user };
        stripEmbeddedKycImages(sanitized, USER_KYC_IMAGE_FIELDS);
        localStorage.setItem(STORAGE_USER, JSON.stringify(sanitized));
      } else {
        localStorage.removeItem(STORAGE_USER);
      }
    },

    _matchesStoreIdentity(u, entry) {
      if (!u || !entry) return false;
      const normP = (p) => String(p || '').replace(/\D/g, '').replace(/^84/, '0');
      const normE = (e) => String(e || '').trim().toLowerCase();
      const normT = (s) => String(s || '').trim().toLowerCase();
      const up = normP(u.phone);
      const usp = normP(u.storePhone);
      const epList = [normP(entry.accountPhone), normP(entry.phone), normP(entry.storePhone)].filter(Boolean);
      if ((up && epList.includes(up)) || (usp && epList.includes(usp))) return true;
      const ue = normE(u.email);
      const eeList = [normE(entry.accountEmail), normE(entry.email)].filter(Boolean);
      if (ue && eeList.includes(ue)) return true;
      const us = normT(u.storeName);
      const es = normT(entry.storeName || entry.name);
      if (us && es && us === es) return true;
      return false;
    },

    getCurrentUser() {
      try {
        const raw = localStorage.getItem(STORAGE_USER);
        if (!raw) return null;
        let u = JSON.parse(raw);
        if (!u) return null;
        let dirty = false;
        const tok = this.getToken ? this.getToken() : '';
        const isBackendSession = (typeof u.id === 'number') || Boolean(tok && !String(tok).startsWith('demo_') && u.is_demo !== true);
        if (u.is_demo === true && (u.role === 'store_staff' || u.role === 'operator')) {
          u.role = u.role === 'store_staff' ? 'store_owner' : 'admin';
          u.name = u.role === 'store_owner' ? 'Chủ xe GreenRide Q1' : 'Admin Hệ thống';
          u.email = u.role === 'store_owner' ? 'greenride@ridehub.vn' : 'admin@ridehub.vn';
          dirty = true;
        }
        // Chỉ tự đồng bộ nâng cấp role cục bộ từ localStorage cho tài khoản offline/demo (không ghi đè role thật từ DB)
        if (!isBackendSession && u.role !== 'admin' && (u.storeSubmittedAt || u.storeName || u.storeApprovalStatus)) {
          const userSubTs = Number(u.storeSubmittedAt || 0);
          let best = null;
          const consider = (stRaw, reasonRaw, tsRaw, roleRaw, rank) => {
            const stNorm = String(stRaw || '').toLowerCase();
            const st = stNorm === 'approved' ? 'approved' : stNorm === 'rejected' ? 'rejected' : stNorm === 'pending' ? 'pending' : '';
            const ts = Number(tsRaw || 0);
            if (!st && roleRaw !== 'store_owner') return;
            const effSt = roleRaw === 'store_owner' ? 'approved' : st;
            if (!best || ts > best.ts || (ts === best.ts && rank > best.rank)) {
              best = { status: effSt, reason: reasonRaw || '', ts, role: roleRaw || '', rank };
            }
          };

          try {
            const rawDec = localStorage.getItem('ridehub_store_decisions_v1');
            const decList = rawDec ? JSON.parse(rawDec) : [];
            if (Array.isArray(decList)) {
              decList.filter((d) => this._matchesStoreIdentity(u, d)).forEach((d) => {
                consider(d.status, d.reason, d.updatedAt, d.status === 'approved' ? 'store_owner' : '', 3);
              });
            }
          } catch (_) {}

          try {
            const rawApps = localStorage.getItem('ridehub_admin_store_approvals');
            const appList = rawApps ? JSON.parse(rawApps) : [];
            if (Array.isArray(appList)) {
              appList.filter((s) => this._matchesStoreIdentity(u, s)).forEach((s) => {
                consider(s.status, s.rejectReason, s.updatedAt, '', 2);
              });
            }
          } catch (_) {}

          try {
            const accs = this.getAccounts();
            accs.filter((a) => this._matchesStoreIdentity(u, a)).forEach((a) => {
              if (a.role === 'store_owner' || a.storeApprovalStatus === 'approved' || a.storeApprovalStatus === 'rejected') {
                consider(a.storeApprovalStatus || (a.role === 'store_owner' ? 'approved' : ''), a.storeApprovalReason, a.storeStatusUpdatedAt || 0, a.role, 1);
              }
            });
          } catch (_) {}

          if (best && (best.ts >= userSubTs || userSubTs === 0)) {
            if (best.status === 'approved') {
              if (u.role !== 'store_owner' || u.storeApprovalStatus !== 'approved' || u.storeApprovalReason) {
                u.role = 'store_owner';
                u.storeApprovalStatus = 'approved';
                u.storeApprovalReason = '';
                u.storeStatusUpdatedAt = best.ts || Date.now();
                dirty = true;
              }
            } else if (best.status === 'rejected') {
              const rsn = best.reason || u.storeApprovalReason || 'Hồ sơ chưa đạt yêu cầu.';
              if (u.storeApprovalStatus !== 'rejected' || u.storeApprovalReason !== rsn) {
                u.storeApprovalStatus = 'rejected';
                u.storeApprovalReason = rsn;
                u.storeStatusUpdatedAt = best.ts || Date.now();
                dirty = true;
              }
            }
          }
        }
        if (dirty) {
          localStorage.setItem(STORAGE_USER, JSON.stringify(u));
          try {
            const accs = this.getAccounts();
            let accDirty = false;
            accs.forEach((a) => {
              if (this._matchesStoreIdentity(u, a)) {
                if (u.role === 'store_owner' && a.role !== 'store_owner') {
                  a.role = 'store_owner';
                  accDirty = true;
                }
                if (u.storeApprovalStatus && a.storeApprovalStatus !== u.storeApprovalStatus) {
                  a.storeApprovalStatus = u.storeApprovalStatus;
                  a.storeApprovalReason = u.storeApprovalReason || '';
                  accDirty = true;
                }
              }
            });
            if (accDirty) this.saveAccounts(accs);
          } catch (_) {}
        }
        return u;
      } catch (_) {
        return null;
      }
    },

    login(identifier, pass) {
      const key = identifier.trim().toLowerCase();
      const acc = this.getAccounts().find((a) =>
        ((a.email && a.email.toLowerCase() === key) || a.phone === key) && a.pass === pass
      );
      if (!acc) return { ok: false, message: 'Sai email hoặc mật khẩu!' };
      localStorage.setItem(STORAGE_USER, JSON.stringify(acc));
      return { ok: true, user: acc };
    },

    loginAsRole(role) {
      const acc = this.getAccounts().find((a) => a.role === role);
      if (!acc) return;
      localStorage.setItem(STORAGE_USER, JSON.stringify(acc));
      localStorage.setItem('ridehub_chat_active_role', role);
      this.applyUI();
      if (global.showRideHubToast) {
        global.showRideHubToast(`Đã chuyển sang vai trò: ${ROLES[role].label}`);
      }
    },

    register({ phone, email, name, pass, role, ...extra }) {
      const list = this.getAccounts();
      const mail = (email || '').trim().toLowerCase();
      if (mail && list.some((a) => a.email && a.email.toLowerCase() === mail)) {
        return { ok: false, message: 'Email này đã được đăng ký!' };
      }
      if (list.some((a) => a.phone === phone.trim())) {
        return { ok: false, message: 'Số điện thoại này đã được đăng ký!' };
      }
      const newUser = { phone: phone.trim(), email: mail, name: name.trim(), pass, role: role || 'customer', ...extra };
      stripEmbeddedKycImages(newUser, USER_KYC_IMAGE_FIELDS);
      list.push(newUser);
      this.saveAccounts(list);
      localStorage.setItem(STORAGE_USER, JSON.stringify(newUser));
      return { ok: true, user: newUser };
    },

    hasEmail(email) {
      const mail = (email || '').trim().toLowerCase();
      return this.getAccounts().some((a) => a.email && a.email.toLowerCase() === mail);
    },

    resetPasswordByEmail(email, newPass) {
      const list = this.getAccounts();
      const mail = (email || '').trim().toLowerCase();
      const idx = list.findIndex((a) => a.email && a.email.toLowerCase() === mail);
      if (idx === -1) return { ok: false, message: 'Email này chưa được đăng ký tài khoản!' };
      list[idx].pass = newPass;
      this.saveAccounts(list);
      return { ok: true };
    },

    updateProfile(patch) {
      const cur = this.getCurrentUser();
      if (!cur) return { ok: false, message: 'Bạn chưa đăng nhập.' };
      const list = this.getAccounts();
      const idx = list.findIndex((a) => a.phone === cur.phone && a.email === cur.email);
      const updated = { ...cur, ...patch };
      const stripHeavyDataUrls = (obj) => {
        if (!obj || typeof obj !== 'object') return obj;
        const copy = { ...obj };
        Object.keys(copy).forEach((k) => {
          const val = copy[k];
          if (typeof val === 'string' && val.startsWith('data:') && val.length > 48000) {
            delete copy[k];
          }
        });
        return copy;
      };
      if (idx !== -1) {
        list[idx] = updated;
        try {
          this.saveAccounts(list);
        } catch (_) {
          try {
            list[idx] = stripHeavyDataUrls(updated);
            this.saveAccounts(list);
          } catch (_) {}
        }
      }
      try {
        localStorage.setItem(STORAGE_USER, JSON.stringify(updated));
      } catch (_) {
        try {
          localStorage.setItem(STORAGE_USER, JSON.stringify(stripHeavyDataUrls(updated)));
        } catch (err) {
          return { ok: false, message: 'Bộ nhớ trình duyệt bị đầy, không thể lưu bản sao cục bộ.' };
        }
      }
      this.applyUI();
      return { ok: true, user: updated };
    },

    changePassword(oldPass, newPass) {
      const cur = this.getCurrentUser();
      if (!cur) return { ok: false, message: 'Bạn chưa đăng nhập.' };
      if (cur.pass !== oldPass) return { ok: false, message: 'Mật khẩu hiện tại chưa đúng!' };
      return this.updateProfile({ pass: newPass });
    },

    logout() {
      const delCookie = (name) => {
        document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax`;
      };
      delCookie('ridehub_token');
      delCookie('access_token');
      delCookie('token');
      delCookie('ridehub_auth_token');
      delCookie('ridehub_refresh_token');

      localStorage.removeItem(STORAGE_USER);
      localStorage.removeItem('ridehub_token');
      localStorage.removeItem('token');
      localStorage.removeItem('ridehub_auth_token');
      localStorage.removeItem('ridehub_refresh_token');
      this.applyUI();
      if (global.showRideHubToast) global.showRideHubToast('Đã đăng xuất tài khoản.');
    },

    confirmAction({
      title = 'Xác nhận thao tác',
      message = 'Bạn có chắc chắn muốn thực hiện thao tác này?',
      confirmText = 'Xác nhận',
      cancelText = 'Hủy',
      danger = false,
    } = {}) {
      return new Promise((resolve) => {
        document.getElementById('rhConfirmDialogModal')?.remove();
        const backdrop = document.createElement('div');
        backdrop.id = 'rhConfirmDialogModal';
        backdrop.style.cssText =
          'position:fixed;inset:0;z-index:9998;background:rgba(15,23,42,0.52);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';
        backdrop.innerHTML = `
          <div role="dialog" aria-modal="true" style="width:min(420px,100%);background:#ffffff;border-radius:18px;padding:22px 24px;box-shadow:0 20px 50px rgba(15,23,42,0.22);border:1px solid #e2e8f0;">
            <h3 style="margin:0 0 8px;font-family:var(--font-display,Outfit,sans-serif);font-size:1.15rem;color:#0f172a;">${title}</h3>
            <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#475569;">${message}</p>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;width:100%;margin-top:16px;">
              <button type="button" id="rhConfirmCancelBtn" class="btn btn-danger-red" style="width:100%;min-height:42px;justify-content:center;padding:10px 16px;font-size:13.5px;font-weight:700;border-radius:12px;background:#dc2626 !important;color:#ffffff !important;border:1.5px solid #dc2626 !important;cursor:pointer;">${cancelText}</button>
              <button type="button" id="rhConfirmOkBtn" class="btn btn-primary" style="width:100%;min-height:42px;justify-content:center;padding:10px 16px;font-size:13.5px;font-weight:700;border-radius:12px;background:#15803d !important;color:#ffffff !important;border:1.5px solid #15803d !important;cursor:pointer;">${confirmText}</button>
            </div>
          </div>
        `;
        const cleanup = (result) => {
          document.removeEventListener('keydown', onKey);
          backdrop.remove();
          resolve(result);
        };
        const onKey = (e) => {
          if (e.key === 'Escape') cleanup(false);
        };
        document.addEventListener('keydown', onKey);
        backdrop.addEventListener('click', (e) => {
          if (e.target === backdrop) cleanup(false);
        });
        backdrop.querySelector('#rhConfirmCancelBtn').addEventListener('click', () => cleanup(false));
        backdrop.querySelector('#rhConfirmOkBtn').addEventListener('click', () => cleanup(true));
        document.body.appendChild(backdrop);
        backdrop.querySelector('#rhConfirmOkBtn').focus();
      });
    },

    getToken() {
      try {
        const fromCookie = (document.cookie.match(/(^| )ridehub_token=([^;]+)/) || [])[2]
                        || (document.cookie.match(/(^| )access_token=([^;]+)/) || [])[2]
                        || (document.cookie.match(/(^| )token=([^;]+)/) || [])[2];
        if (fromCookie) return decodeURIComponent(fromCookie);
        return localStorage.getItem('ridehub_token') || localStorage.getItem('token') || '';
      } catch (_) {
        return '';
      }
    },

    isTokenExpired(token) {
      if (!token) return false;
      const parts = String(token).split('.');
      if (parts.length !== 3) return false;
      try {
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const json = decodeURIComponent(
          atob(base64)
            .split('')
            .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
            .join('')
        );
        const payload = JSON.parse(json);
        if (typeof payload.exp === 'number') {
          return payload.exp * 1000 <= Date.now();
        }
      } catch (_) {}
      return false;
    },

    handleSessionExpired(customMsg) {
      if (this._handlingExpiry) return;
      this._handlingExpiry = true;
      const msg = customMsg || 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
      this.logout();
      try {
        sessionStorage.setItem('ridehub_auth_notice', msg);
      } catch (_) {}
      if (typeof global.showRideHubToast === 'function') {
        global.showRideHubToast(msg, true);
      }
      const curPage = this.getCurrentPageName();
      const publicPages = ['index.html', 'vehicles.html', 'vehicle-detail.html', 'auth.html', 'privacy-policy.html'];
      if (!publicPages.includes(curPage) && !window.location.pathname.includes('auth.html')) {
        const authUrl = window.location.pathname.includes('/pages/') ? 'auth.html' : 'pages/auth.html';
        setTimeout(() => {
          window.location.href = authUrl;
        }, 400);
      }
      setTimeout(() => {
        this._handlingExpiry = false;
      }, 1500);
    },

    getCurrentPageName() {
      const path = window.location.pathname.split('/').pop();
      return path || 'index.html';
    },

    _loadNotifMap() {
      let map = {};
      try {
        const raw = localStorage.getItem(STORAGE_NOTIFS);
        if (raw) map = JSON.parse(raw) || {};
      } catch (_) {}
      let changed = false;
      Object.keys(DEFAULT_NOTIFS_BY_ROLE).forEach((r) => {
        if (!Array.isArray(map[r])) {
          map[r] = DEFAULT_NOTIFS_BY_ROLE[r].map((n) => ({ ...n }));
          changed = true;
        }
      });
      if (changed) localStorage.setItem(STORAGE_NOTIFS, JSON.stringify(map));
      return map;
    },

    _getApiBase() {
      if (global.CONFIG && global.CONFIG.API_BASE_URL) {
        return String(global.CONFIG.API_BASE_URL).replace(/\/+$/, '');
      }
      if (typeof window !== 'undefined' && window.location) {
        const { protocol, hostname, port, origin, pathname } = window.location;
        const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
        if (port === '8000' || (!isLocal && protocol.startsWith('http') && pathname.startsWith('/frontend/'))) {
          return `${origin}/api`;
        }
        if (!isLocal && protocol.startsWith('http')) {
          return 'https://ride-hub-pink.vercel.app/api';
        }
      }
      return 'http://127.0.0.1:8000/api';
    },

    _apiHeaders(hasBody = false) {
      const token = this.getToken();
      return {
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
    },

    getNotifications(role) {
      const map = this._loadNotifMap();
      const localList = Array.isArray(map[role]) ? map[role] : [];
      const apiList = (this._apiNotifCache && Array.isArray(this._apiNotifCache[role]))
        ? this._apiNotifCache[role]
        : [];
      if (!apiList.length) return localList;
      if (!localList.length) return apiList;

      // Gộp thông báo cục bộ và thông báo máy chủ (ưu tiên thông báo mới vừa đẩy không bị mất)
      const defaultIds = new Set(['c1', 'c2', 'c3', 'so1', 'so2', 'so3', 'ad1', 'ad2', 'ad3']);
      const realLocal = localList.filter((n) => !defaultIds.has(String(n.id)));
      const seenSig = new Set();
      const merged = [];

      realLocal.forEach((n) => {
        const sig = `${String(n.title || '').trim()}||${String(n.body || '').trim()}`;
        if (!seenSig.has(sig)) {
          seenSig.add(sig);
          merged.push(n);
        }
      });

      apiList.forEach((n) => {
        const sig = `${String(n.title || '').trim()}||${String(n.body || '').trim()}`;
        const localMatch = localList.find((ln) => `${String(ln.title || '').trim()}||${String(ln.body || '').trim()}` === sig);
        if (!seenSig.has(sig)) {
          seenSig.add(sig);
          merged.push(localMatch && localMatch.read ? { ...n, read: true } : n);
        }
      });

      return merged;
    },

    _showLiveNotificationBanner(notif) {
      if (!notif || !notif.title) return;
      const isAlert = notif.type === 'alert';
      let wrap = document.getElementById('rhLiveNotifToastContainer');
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = 'rhLiveNotifToastContainer';
        wrap.style.cssText = 'position:fixed;top:76px;right:20px;z-index:10060;display:flex;flex-direction:column;gap:10px;max-width:390px;width:calc(100vw - 32px);pointer-events:none;';
        document.body.appendChild(wrap);
      }
      const inPagesDir = window.location.pathname.includes('/pages/');
      const resolveHref = (href) => {
        if (!href) return '';
        if (href.startsWith('#') || href.startsWith('http')) return href;
        return inPagesDir ? (href.startsWith('pages/') ? href.slice(6) : `../${href}`) : href;
      };
      const targetUrl = resolveHref(notif.link || '');

      const card = document.createElement('div');
      card.style.cssText = `pointer-events:auto;background:#ffffff;border:1.5px solid ${isAlert ? '#fca5a5' : '#86efac'};border-left:5px solid ${isAlert ? '#dc2626' : '#16a34a'};border-radius:14px;padding:12px 14px;box-shadow:0 16px 38px rgba(15,23,42,0.16);cursor:${targetUrl ? 'pointer' : 'default'};transition:all 0.25s ease;`;
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <strong style="font-size:13.5px;color:${isAlert ? '#991b1b' : '#14532d'};line-height:1.35;">${notif.title}</strong>
          <button type="button" aria-label="Đóng" style="border:none;background:transparent;color:#94a3b8;font-weight:800;cursor:pointer;padding:0 2px;font-size:14px;line-height:1;">✕</button>
        </div>
        <div style="font-size:12.5px;color:#334155;margin-top:4px;line-height:1.45;">${notif.body || ''}</div>
        ${targetUrl ? `<div style="margin-top:6px;font-size:12px;font-weight:700;color:${isAlert ? '#dc2626' : '#15803d'};">Nhấn để xem chi tiết đơn →</div>` : ''}
      `;
      card.querySelector('button')?.addEventListener('click', (e) => {
        e.stopPropagation();
        card.remove();
      });
      if (targetUrl) {
        card.addEventListener('click', () => {
          window.location.href = targetUrl;
        });
      }
      wrap.prepend(card);
      setTimeout(() => {
        card.style.opacity = '0';
        card.style.transform = 'translateX(20px)';
        setTimeout(() => card.remove(), 260);
      }, 7500);
    },

    _checkAndAnnounceNewNotifications(role) {
      if (!role || role === 'guest') return;
      const items = this.getNotifications(role);
      if (!this._seenNotifSigs) {
        this._seenNotifSigs = new Set(
          items.map((n) => `${String(n.title || '').trim()}||${String(n.body || '').trim()}`)
        );
        return;
      }
      const freshUnread = [];
      items.forEach((n) => {
        const sig = `${String(n.title || '').trim()}||${String(n.body || '').trim()}`;
        if (!this._seenNotifSigs.has(sig)) {
          this._seenNotifSigs.add(sig);
          if (!n.read) freshUnread.push(n);
        }
      });
      if (freshUnread.length > 0) {
        this._renderNotifListOnly(role, this._notifFilter || 'all');
        this._showLiveNotificationBanner(freshUnread[0]);
      }
    },

    async fetchNotificationsFromApi(role) {
      if (!role || role === 'guest') return;
      if (!this._apiNotifCache) this._apiNotifCache = {};
      if (this._notifFetchingRole === role) return;
      this._notifFetchingRole = role;
      try {
        let res = null;
        if (this.getToken()) {
          res = await fetch(`${this._getApiBase()}/notifications`, {
            headers: this._apiHeaders(false),
            credentials: 'include',
          }).catch(() => null);
        }
        if (!res || !res.ok) {
          res = await fetch(`${this._getApiBase()}/notifications/feed?role=${encodeURIComponent(role)}`, {
            headers: { Accept: 'application/json' },
          }).catch(() => null);
        }
        if (!res || !res.ok) return;
        const data = await res.json();
        if (data && Array.isArray(data.items)) {
          const hadInitialSnapshot = Boolean(this._seenNotifSigs);
          if (!hadInitialSnapshot) {
            const existing = this.getNotifications(role);
            this._seenNotifSigs = new Set([
              ...existing.map((n) => `${String(n.title || '').trim()}||${String(n.body || '').trim()}`),
              ...data.items.map((n) => `${String(n.title || '').trim()}||${String(n.body || '').trim()}`),
            ]);
          }
          this._apiNotifCache[role] = data.items;
          const cur = this.getCurrentUser();
          if (cur && cur.role === role) {
            this._renderNotifListOnly(role, this._notifFilter || 'all');
            if (hadInitialSnapshot) {
              this._checkAndAnnounceNewNotifications(role);
            }
          }
        }
      } catch (_) {
        // Fallback to localStorage cache when backend is unreachable
      } finally {
        this._notifFetchingRole = null;
      }
    },

    pushNotification({ role, roles, title, body, link = '', type = 'booking', userId = null }) {
      const targets = Array.isArray(roles) ? roles : [role || 'customer'];
      const map = this._loadNotifMap();
      const createdItems = [];
      targets.forEach((r) => {
        if (!Array.isArray(map[r])) map[r] = [];
        const newItem = {
          id: 'n_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          role: r,
          type,
          title,
          body,
          time: 'Vừa xong',
          link,
          read: false,
          createdAtMs: Date.now()
        };
        // Tránh nhân đôi cùng 1 thông báo trong vài giây
        const dup = map[r][0] && map[r][0].title === title && map[r][0].body === body && (Date.now() - (map[r][0].createdAtMs || 0) < 4000);
        if (!dup) {
          map[r].unshift(newItem);
          createdItems.push(newItem);
        }
      });
      localStorage.setItem(STORAGE_NOTIFS, JSON.stringify(map));

      // Phát tức thì qua BroadcastChannel cho các tab đang mở cùng trình duyệt
      if (NOTIF_BC && createdItems.length) {
        try {
          NOTIF_BC.postMessage({ type: 'NEW_NOTIFS', items: createdItems });
        } catch (_) {}
      }

      // Đồng bộ lên Backend API (/notifications/relay) để trình duyệt / cửa sổ ẩn danh khác của khách nhận được ngay
      targets.forEach((r) => {
        try {
          fetch(`${this._getApiBase()}/notifications/relay`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              role: r,
              user_id: userId || null,
              type: type || 'booking',
              title,
              body,
              link: link || 'booking.html',
            }),
          }).catch(() => {});
        } catch (_) {}
      });

      const cur = this.getCurrentUser();
      if (cur && targets.includes(cur.role)) {
        this._renderNotifListOnly(cur.role, this._notifFilter || 'all');
        this._checkAndAnnounceNewNotifications(cur.role);
      }
    },

    markNotificationRead(role, id) {
      if (this._apiNotifCache && Array.isArray(this._apiNotifCache[role])) {
        const cached = this._apiNotifCache[role].find((n) => String(n.id) === String(id));
        if (cached) cached.read = true;
      }
      const map = this._loadNotifMap();
      const list = map[role];
      if (Array.isArray(list)) {
        const item = list.find((n) => String(n.id) === String(id));
        if (item && !item.read) {
          item.read = true;
          localStorage.setItem(STORAGE_NOTIFS, JSON.stringify(map));
        }
      }
      if (/^\d+$/.test(String(id))) {
        fetch(`${this._getApiBase()}/notifications/${id}/read`, {
          method: 'PATCH',
          headers: this._apiHeaders(false),
          credentials: 'include',
        }).catch(() => {});
      }
    },

    markAllNotificationsRead(role) {
      if (this._apiNotifCache && Array.isArray(this._apiNotifCache[role])) {
        this._apiNotifCache[role].forEach((n) => { n.read = true; });
      }
      const map = this._loadNotifMap();
      const list = map[role];
      if (Array.isArray(list)) {
        list.forEach((n) => { n.read = true; });
        localStorage.setItem(STORAGE_NOTIFS, JSON.stringify(map));
      }
      fetch(`${this._getApiBase()}/notifications/read-all`, {
        method: 'PATCH',
        headers: this._apiHeaders(false),
        credentials: 'include',
      }).catch(() => {});
      this._renderNotifListOnly(role, this._notifFilter || 'all');
    },

    _getNotifIconSvg(type) {
      if (type === 'payment') {
        return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20"/></svg>';
      }
      if (type === 'alert') {
        return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>';
      }
      if (type === 'system') {
        return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 2l7 4v6c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-4z"/></svg>';
      }
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>';
    },

    _renderNotifPanel(role, filter = this._notifFilter || 'all') {
      this._renderNotifListOnly(role, filter);
      this.fetchNotificationsFromApi(role);
    },

    _renderNotifListOnly(role, filter = this._notifFilter || 'all') {
      this._notifFilter = filter;
      const listEl = document.getElementById('rbacNotifList');
      const badgeEl = document.getElementById('rbacNotifBadge');
      if (!listEl) return;

      const allItems = this.getNotifications(role);
      const unreadCount = allItems.filter((n) => !n.read).length;

      if (badgeEl) {
        if (unreadCount > 0) {
          badgeEl.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
          badgeEl.hidden = false;
        } else {
          badgeEl.hidden = true;
        }
      }

      document.querySelectorAll('.notif-tab[data-notif-filter]').forEach((tab) => {
        tab.classList.toggle('is-active', tab.dataset.notifFilter === filter);
      });

      const items = filter === 'unread' ? allItems.filter((n) => !n.read) : allItems;
      if (!items.length) {
        listEl.innerHTML = `<div class="notif-empty">${filter === 'unread' ? 'Không có thông báo chưa đọc.' : 'Chưa có thông báo nào.'}</div>`;
        return;
      }

      listEl.innerHTML = items.map((n) => `
        <button type="button" class="notif-item ${n.read ? '' : 'is-unread'}" data-notif-id="${n.id}" data-notif-link="${n.link || ''}">
          <span class="notif-icon notif-icon--${n.type || 'booking'}">${this._getNotifIconSvg(n.type)}</span>
          <span class="notif-content">
            <div class="notif-title">${n.title}</div>
            <div class="notif-body">${n.body}</div>
            <div class="notif-time">${n.time}</div>
          </span>
          ${n.read ? '' : '<span class="notif-dot" aria-label="Chưa đọc"></span>'}
        </button>
      `).join('');

      const inPagesDir = window.location.pathname.includes('/pages/');
      const resolveNotifLink = (href) => {
        if (!href || href.startsWith('#') || href.startsWith('http')) return href;
        if (inPagesDir) return href.startsWith('pages/') ? href.slice(6) : `../${href}`;
        return href;
      };

      listEl.querySelectorAll('.notif-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.notifId;
          const link = btn.dataset.notifLink;
          this.markNotificationRead(role, id);
          this._renderNotifListOnly(role, this._notifFilter);
          if (link && link !== this.getCurrentPageName()) {
            window.location.href = resolveNotifLink(link);
          } else {
            document.getElementById('rbacNotifDropdown')?.classList.remove('is-open');
            document.getElementById('rbacNotifBtn')?.setAttribute('aria-expanded', 'false');
          }
        });
      });
    },

    applyUI() {
      const currentPage = this.getCurrentPageName();
      const isAuthPage = currentPage === 'auth.html' || window.location.pathname.includes('auth.html');

      // Trên trang Đăng nhập / Đăng ký: Xóa bỏ và không hiển thị bất kỳ Avatar / Notif nào
      if (isAuthPage) {
        document.querySelectorAll('#rbacUserPill, #rhUserWrap, #rhNotifWrap, #rbacNotifWrap, .user-menu-wrap, .notif-wrap, .user-avatar-trigger').forEach(el => el.remove());
        return;
      }

      // Tự động đăng xuất ngay nếu token JWT đã hết hạn
      const curToken = this.getToken();
      if (curToken && this.isTokenExpired(curToken)) {
        this.handleSessionExpired();
        return;
      }

      const user = this.getCurrentUser();
      const roleInfo = user ? ROLES[user.role] : null;

      // 0. Đảm bảo thanh điều hướng (Navbar) luôn gọn trên 1 dòng duy nhất ở mọi trang
      if (!document.getElementById('rbacCompactNavbarStyle')) {
        const st = document.createElement('style');
        st.id = 'rbacCompactNavbarStyle';
        st.textContent = `
          .navbar .container { width: min(1280px, 96vw); }
          .navbar-inner { gap: 10px !important; flex-wrap: nowrap !important; }
          .brand-logo { white-space: nowrap !important; flex-shrink: 0 !important; gap: 8px !important; font-size: 1.18rem !important; }
          .nav-links { gap: 4px !important; flex-wrap: nowrap !important; min-width: 0; }
          .nav-link { white-space: nowrap !important; flex-shrink: 0 !important; padding: 6px 10px !important; font-size: 12.5px !important; line-height: 1.25 !important; }
          .nav-actions { flex-shrink: 0 !important; white-space: nowrap !important; gap: 8px !important; }
          .user-avatar-trigger { white-space: nowrap !important; flex-shrink: 0 !important; padding: 3px 10px 3px 4px !important; font-size: 12.5px !important; gap: 6px !important; }
          .user-avatar-trigger > span:not(.user-avatar-circle) { white-space: nowrap !important; max-width: 155px; overflow: hidden; text-overflow: ellipsis; display: inline-block; vertical-align: middle; }
          .user-avatar-circle { width: 30px !important; height: 30px !important; font-size: 12.5px !important; flex-shrink: 0 !important; }
        `;
        document.head.appendChild(st);
      }

      // 1. Update Navbar User Pill
      const navActions = document.querySelector('.nav-actions');
      if (navActions) {
        let userPill = document.getElementById('rbacUserPill');
        if (!userPill) {
          userPill = document.createElement('div');
          userPill.id = 'rbacUserPill';
          userPill.style.cssText = 'display:inline-flex;align-items:center;gap:8px;';
          navActions.prepend(userPill);
        }

        if (user && roleInfo) {
          const inPagesDir = window.location.pathname.includes('/pages/');
          const rootPfx = inPagesDir ? '../' : '';
          const initials = (user.name || 'U').trim().split(/\s+/).slice(-1)[0].slice(0, 1).toUpperCase();
          const avatarInner = user.avatarUrl
            ? `<img src="${user.avatarUrl}" alt="${user.name}" style="width:100%;height:100%;object-fit:cover;">`
            : initials;
          userPill.innerHTML = `
            <div class="notif-wrap" id="rbacNotifWrap">
              <button id="rbacNotifBtn" class="notif-bell-btn" type="button" aria-label="Thông báo" aria-expanded="false" aria-haspopup="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/>
                  <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                </svg>
                <span id="rbacNotifBadge" class="notif-badge" hidden>0</span>
              </button>
              <div id="rbacNotifDropdown" class="notif-dropdown" role="dialog" aria-label="Thông báo theo vai trò">
                <div class="notif-header">
                  <div class="notif-header-title">
                    <span>Thông báo</span>
                    <span class="notif-role-pill">${roleInfo.label}</span>
                  </div>
                  <button id="rbacNotifReadAll" class="notif-readall-btn" type="button">Đọc tất cả</button>
                </div>
                <div class="notif-tabs">
                  <button type="button" class="notif-tab is-active" data-notif-filter="all">Tất cả</button>
                  <button type="button" class="notif-tab" data-notif-filter="unread">Chưa đọc</button>
                </div>
                <div id="rbacNotifList" class="notif-list"></div>
              </div>
            </div>
            <div class="user-menu-wrap">
              <button id="rbacAvatarBtn" class="user-avatar-trigger" type="button" aria-expanded="false" aria-haspopup="true">
                <span class="user-avatar-circle">${avatarInner}</span>
                <span>${user.name}</span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
              </button>
              <div id="rbacAvatarDropdown" class="user-avatar-dropdown" role="menu">
                <div style="padding:8px 12px 10px;border-bottom:1px solid var(--green-100);margin-bottom:6px;">
                  <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 8px;">
                    <div style="font-size:13px;font-weight:800;color:var(--text-primary);line-height:1.35;min-width:0;word-break:break-word;">${user.name}</div>
                    ${(user.is_verified || user.verified || user.cccdStatus === 'approved' || user.role === 'admin')
                      ? '<span style="flex-shrink:0;padding:2px 8px;border-radius:999px;background:#dcfce7;color:#15803d;font-size:10.5px;font-weight:700;white-space:nowrap;">Đã xác thực</span>'
                      : '<span style="flex-shrink:0;padding:2px 8px;border-radius:999px;background:#fef3c7;color:#b45309;font-size:10.5px;font-weight:700;white-space:nowrap;">Chưa xác thực</span>'}
                  </div>
                  <div style="font-size:11px;color:var(--text-muted);margin-top:4px;overflow-wrap:anywhere;">${user.email || user.phone} · ${roleInfo.label}</div>
                </div>
                <a href="${rootPfx}profile.html" class="user-menu-item" role="menuitem">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-3.8 4.8-5.5 8-5.5s6.5 1.7 8 5.5"/></svg>
                  <span>Hồ sơ</span>
                </a>
                ${user.role === 'admin' ? `
                <a href="${rootPfx}pages/admin-approvals.html" class="user-menu-item" role="menuitem" style="color:var(--green-700);font-weight:700;">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M9 12l2 2 4-4"/><path d="M12 3 4 6v5c0 5 3.5 8 8 10 4.5-2 8-5 8-10V6l-8-3Z"/></svg>
                  <span>Duyệt hồ sơ vận hành</span>
                </a>` : ''}
                <a href="${rootPfx}chat.html?as_role=${user ? user.role : 'customer'}" class="user-menu-item" role="menuitem">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
                  <span>Tin nhắn &amp; Hỗ trợ</span>
                </a>
                ${user.role === 'customer' ? `
                <a href="${rootPfx}trips.html" class="user-menu-item" role="menuitem">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                  <span>Chuyến đi</span>
                </a>` : ''}
                <a href="${rootPfx}profile.html#change-password" class="user-menu-item" role="menuitem">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="3"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
                  <span>Đổi mật khẩu</span>
                </a>
                <div style="height:1px;background:var(--green-100);margin:6px 4px;"></div>
                <button id="rbacLogoutBtn" class="user-menu-item user-menu-item--danger" type="button" role="menuitem">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>
                  <span>Đăng xuất</span>
                </button>
              </div>
            </div>
          `;

          this._renderNotifPanel(user.role, 'all');

          const notifBtn = document.getElementById('rbacNotifBtn');
          const notifDropdown = document.getElementById('rbacNotifDropdown');
          const avatarBtn = document.getElementById('rbacAvatarBtn');
          const dropdown = document.getElementById('rbacAvatarDropdown');

          notifBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            dropdown?.classList.remove('is-open');
            avatarBtn?.setAttribute('aria-expanded', 'false');
            const open = notifDropdown.classList.toggle('is-open');
            notifBtn.setAttribute('aria-expanded', String(open));
          });

          document.getElementById('rbacNotifReadAll')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.markAllNotificationsRead(user.role);
          });

          notifDropdown?.querySelectorAll('.notif-tab[data-notif-filter]').forEach((tab) => {
            tab.addEventListener('click', (e) => {
              e.stopPropagation();
              this._renderNotifPanel(user.role, tab.dataset.notifFilter);
            });
          });

          avatarBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            notifDropdown?.classList.remove('is-open');
            notifBtn?.setAttribute('aria-expanded', 'false');
            const open = dropdown.classList.toggle('is-open');
            avatarBtn.setAttribute('aria-expanded', String(open));
          });

          if (!global.__rbacOutsideClickBound) {
            global.__rbacOutsideClickBound = true;
            document.addEventListener('click', (e) => {
              const avBtn = document.getElementById('rbacAvatarBtn');
              const avDrop = document.getElementById('rbacAvatarDropdown');
              const nBtn = document.getElementById('rbacNotifBtn');
              const nDrop = document.getElementById('rbacNotifDropdown');
              if (avDrop && avBtn && !avDrop.contains(e.target) && !avBtn.contains(e.target)) {
                avDrop.classList.remove('is-open');
                avBtn.setAttribute('aria-expanded', 'false');
              }
              if (nDrop && nBtn && !nDrop.contains(e.target) && !nBtn.contains(e.target)) {
                nDrop.classList.remove('is-open');
                nBtn.setAttribute('aria-expanded', 'false');
              }
            });
          }



          document.getElementById('rbacLogoutBtn')?.addEventListener('click', async () => {
            const ok = await this.confirmAction({
              title: 'Xác nhận đăng xuất',
              message: 'Bạn có chắc chắn muốn đăng xuất khỏi tài khoản hiện tại không?',
              confirmText: 'Đăng xuất',
              cancelText: 'Hủy',
              danger: true,
            });
            if (!ok) return;
            this.logout();
            const isPublicPage = currentPage === 'index.html' || currentPage === 'vehicles.html' || currentPage === 'vehicle-detail.html' || currentPage === 'auth.html' || currentPage === 'privacy-policy.html';
            if (!isPublicPage) {
              const authUrl = window.location.pathname.includes('/pages/') ? 'auth.html' : 'pages/auth.html';
              window.location.href = authUrl;
            }
          });
        } else {
          const authUrl = window.location.pathname.includes('/pages/') ? 'auth.html' : 'pages/auth.html';
          userPill.innerHTML = `<a href="${authUrl}" class="btn btn-primary" style="background:#15803d !important;color:#ffffff !important;border-color:#15803d !important;min-height:38px;padding:7px 18px;font-size:13.5px;font-weight:700;border-radius:12px;box-shadow:0 4px 12px rgba(21,128,61,0.3);">Đăng nhập</a>`;
        }
      }

      // 2. Render Header (.nav-links) & Mobile Drawer (.mobile-drawer) riêng cho từng role (4 roles: guest, customer, store_owner, admin)
      const activeRoleKey = user && ROLES[user.role] ? user.role : 'guest';
      const activeRoleCfg = ROLES[activeRoleKey];
      const inPagesDir = window.location.pathname.includes('/pages/');
      const rootPfx = inPagesDir ? '../' : '';
      const resolveRoleHref = (href) => {
        if (!href || href.startsWith('#') || href.startsWith('http')) return href;
        if (inPagesDir) {
          return href.startsWith('pages/') ? href.slice(6) : `../${href}`;
        }
        return href;
      };

      const alwaysPublicPages = ROLES.guest.allowedPages;
      const allowed = activeRoleCfg ? activeRoleCfg.allowedPages : alwaysPublicPages;

      if (!DISABLE_FRONTEND_RBAC && activeRoleCfg && Array.isArray(activeRoleCfg.menu)) {
        const navLinksContainer = document.querySelector('.nav-links');
        if (navLinksContainer) {
          navLinksContainer.innerHTML = activeRoleCfg.menu
            .map((item) => {
              const targetHref = resolveRoleHref(item.href);
              const pageName = item.href.split('#')[0].split('/').pop();
              const isActive = currentPage === pageName && !item.href.includes('#');
              const chatBadge = item.hasChatBadge ? `<span class="rh-chat-unread-badge" style="display:none;margin-left:5px;background:#ef4444;color:#ffffff;font-size:10.5px;font-weight:800;padding:1px 6px;border-radius:999px;line-height:1.3;">0</span>` : '';
              return `<a href="${targetHref}" class="nav-link${isActive ? ' is-active' : ''}" style="display:inline-flex;align-items:center;white-space:nowrap;">${item.label}${chatBadge}</a>`;
            })
            .join('');
        }
        const mobileDrawer = document.getElementById('mobileDrawer');
        if (mobileDrawer) {
          mobileDrawer.innerHTML = activeRoleCfg.menu
            .map((item, idx) => {
              const targetHref = resolveRoleHref(item.href);
              const pageName = item.href.split('#')[0].split('/').pop();
              const isActive = currentPage === pageName && !item.href.includes('#');
              return `<a href="${targetHref}" style="--drawer-i:${idx};${isActive ? 'background:var(--green-100);color:var(--green-800);font-weight:700;' : ''}">${item.label}</a>`;
            })
            .join('');
          mobileDrawer.querySelectorAll('a').forEach((a) => {
            a.addEventListener('click', () => {
              document.getElementById('hamburgerBtn')?.classList.remove('is-open');
              mobileDrawer.classList.remove('is-open');
            });
          });
        }
      }

      // 3. Enforce Page Guard (403 Forbidden if unauthorized) — Admin có toàn quyền truy cập tất cả trang
      const existingGuard = document.getElementById('rbacGuardOverlay');
      if (existingGuard) existingGuard.remove();

      const userRole = (user && user.role ? String(user.role).trim().toLowerCase() : '');
      const isAdmin = user && (userRole === 'admin' || userRole === 'operator');
      const isPublic = alwaysPublicPages.includes(currentPage);
      if (!DISABLE_FRONTEND_RBAC && !isAdmin && !isPublic && !allowed.includes(currentPage)) {
        const guard = document.createElement('div');
        guard.id = 'rbacGuardOverlay';
        guard.style.cssText = 'position:fixed;inset:0;z-index:180;background:rgba(248,252,249,0.96);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:24px;';

        guard.innerHTML = `
          <div class="panel-card" style="max-width:480px;text-align:center;">
            <span class="eyebrow" style="background:#fee2e2;color:#b91c1c;">403 · Phân quyền truy cập</span>
            <h2 style="margin:8px 0;font-family:var(--font-display);">Quyền truy cập bị giới hạn</h2>
            <p style="color:var(--text-secondary);font-size:14px;margin:0 0 12px;">
              ${user ? `Bạn đang đăng nhập với tài khoản: <strong>${user.name} (${roleInfo.label})</strong>.` : 'Trang này yêu cầu quyền truy cập phù hợp.'}
            </p>
            <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:10px;">
              <a href="${resolveRoleHref('pages/auth.html')}" class="btn btn-soft" style="font-size:12px;">Mở trang đăng nhập (auth.html)</a>
              <a href="${resolveRoleHref(roleInfo ? roleInfo.home : 'index.html')}" class="btn btn-soft" style="font-size:12px;">Về trang chủ</a>
            </div>
          </div>
        `;
        document.body.appendChild(guard);
      }

      // 4. Enforce Tab-Level Restrictions (tạm tắt khi DISABLE_FRONTEND_RBAC = true)
      if (!DISABLE_FRONTEND_RBAC && roleInfo && roleInfo.restrictedTabs) {
        roleInfo.restrictedTabs.forEach((tabName) => {
          const tabBtn = document.querySelector(`.tab-btn[data-tab="${tabName}"]`);
          if (tabBtn) {
            tabBtn.disabled = true;
            tabBtn.style.opacity = '0.45';
            tabBtn.style.cursor = 'not-allowed';
            tabBtn.title = 'Vai trò của bạn không có quyền truy cập mục này';
            tabBtn.innerHTML = tabBtn.textContent + ' (Khóa)';
          }
        });
      }

      // 5. Ẩn thẻ xe đang được giữ chỗ 30p hoặc đang trong quá trình thuê + Làm mờ khi chưa đăng nhập
      this.syncBusyVehicleCards();
      this.syncGuestVehicleBlur();
      this.syncStationAddressUI();
      this._syncMyStoreIdentityFromApi();
    },

    getActiveStoreId() {
      const cur = this.getCurrentUser();
      if (!cur) return null;
      const rawId = cur.storeId || cur.store_id;
      if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '' && !isNaN(Number(rawId))) {
        return Number(rawId);
      }
      if (cur.email === 'store@ridehub.vn' || cur.phone === '0901234567') return 1;
      return null;
    },

    getActiveStoreName() {
      const cur = this.getCurrentUser();
      if (!cur) return '';
      if (cur.storeName && String(cur.storeName).trim()) return String(cur.storeName).trim();
      if (cur.email === 'store@ridehub.vn' || cur.phone === '0901234567') return 'GreenRide Quận 1';
      if (cur.role === 'store_owner' || cur.role === 'store_staff') return cur.name || 'Cửa hàng đối tác';
      return '';
    },

    getStoreScopeKey() {
      const cur = this.getCurrentUser();
      if (!cur) return 'store_1';
      const sid = this.getActiveStoreId();
      if (sid && sid > 0) return `store_${sid}`;
      if (cur.email === 'store@ridehub.vn' || cur.phone === '0901234567') return 'store_1';
      const rawIdent = cur.email || cur.phone || cur.id || cur.storeName || '';
      if (rawIdent && (cur.role === 'store_owner' || cur.role === 'store_staff' || cur.storeName)) {
        const clean = String(rawIdent).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        if (clean) return `acc_${clean}`;
      }
      return 'store_1';
    },

    isDefaultDemoStore() {
      return this.getStoreScopeKey() === 'store_1';
    },

    getStoreScopedKey(baseKey) {
      return `${baseKey}__${this.getStoreScopeKey()}`;
    },

    _syncMyStoreIdentityFromApi() {
      if (this._storeIdentitySynced) return;
      const cur = this.getCurrentUser();
      const token = this.getToken();
      if (!cur || !token || String(token).startsWith('demo_') || cur.is_demo === true) return;
      this._storeIdentitySynced = true;
      const apiBase = (global.CONFIG && global.CONFIG.API_BASE_URL)
        ? global.CONFIG.API_BASE_URL.replace(/\/+$/, '')
        : 'http://127.0.0.1:8000/api';
      fetch(`${apiBase}/auth/me`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        credentials: 'include',
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((payload) => {
          const d = payload && (payload.data || payload);
          if (!d) return;
          const curNow = this.getCurrentUser();
          if (!curNow) return;
          const prevRole = curNow.role;
          const prevScope = this.getStoreScopeKey();
          let changed = false;

          if (d.role && d.role !== curNow.role) {
            curNow.role = d.role;
            changed = true;
          }
          if (d.full_name && d.full_name !== curNow.name) {
            curNow.name = d.full_name;
            changed = true;
          }

          const sid = d.store_id || d.storeId;
          if (sid) {
            curNow.storeId = sid;
            curNow.store_id = sid;
            if (d.store_name) curNow.storeName = d.store_name;
            if (d.store_address) curNow.storeAddress = d.store_address;
            if (d.store_status) {
              curNow.storeStatus = String(d.store_status).toLowerCase();
              curNow.storeApprovalStatus = curNow.storeStatus;
            }
            changed = true;
          } else if (d.role === 'customer') {
            if (curNow.storeId || curNow.store_id || curNow.storeApprovalStatus === 'approved') {
              delete curNow.storeId;
              delete curNow.store_id;
              delete curNow.storeName;
              delete curNow.storeAddress;
              delete curNow.storeApprovalStatus;
              delete curNow.storeStatus;
              changed = true;
            }
          }

          if (changed) {
            this.setCurrentUser(curNow);
            this.syncStationAddressUI();
            if (prevRole !== curNow.role) {
              this.applyUI();
            }
            if (prevScope !== this.getStoreScopeKey()) {
              try {
                global.dispatchEvent(new CustomEvent('ridehub:store-scope-changed', { detail: { storeId: sid || null, scopeKey: this.getStoreScopeKey() } }));
              } catch (_) {}
            }
          }
        })
        .catch(() => {});
    },

    getStationAddress() {
      const scopedKey = this.getStoreScopedKey('ridehub_store_station_address');
      const scopedSaved = localStorage.getItem(scopedKey);
      if (scopedSaved && scopedSaved.trim()) return scopedSaved.trim();

      const cur = this.getCurrentUser();
      if (cur && cur.storeAddress && cur.storeAddress.trim()) return cur.storeAddress.trim();
      if (cur && (cur.role === 'store_owner' || cur.role === 'store_staff') && cur.address && cur.address.trim()) {
        return cur.address.trim();
      }
      if (this.isDefaultDemoStore()) {
        const legacySaved = localStorage.getItem('ridehub_store_station_address');
        if (legacySaved && legacySaved.trim()) return legacySaved.trim();
        return '45 Lý Tự Trọng, Phường Bến Nghé, Quận 1, TP.HCM';
      }
      return 'Chưa cập nhật địa chỉ trạm';
    },

    syncStationAddressUI() {
      const addr = this.getStationAddress();
      if (!addr) return;

      // 1. Header card #storeHeaderStationAddress & .store-hero-address-card
      const headerEl = document.getElementById('storeHeaderStationAddress');
      if (headerEl) headerEl.textContent = addr;

      document.querySelectorAll('.store-hero-address-card').forEach((card) => {
        const lines = card.querySelectorAll('div');
        if (lines.length >= 2 && !lines[1].querySelector('strong')) {
          lines[1].textContent = addr;
        }
      });

      // 2. Footer "Trạm chính: ..." across store pages
      document.querySelectorAll('.footer-contact div, .site-footer div').forEach((div) => {
        const st = div.querySelector('strong');
        if (st && st.textContent.trim().startsWith('Trạm chính')) {
          div.innerHTML = `<strong>Trạm chính:</strong> ${addr}`;
        }
      });
    },

    _normVehName(name) {
      return String(name || '')
        .toLowerCase()
        .replace(/\(.*?\)/g, '')
        .replace(/[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]+/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    },

    getBusyVehicles() {
      const busyIds = new Set();
      const busyFullNames = new Set();
      const busyBaseNames = new Set();
      const now = Date.now();
      const HOLD_MAX_MS = 30 * 60 * 1000;

      const markBusy = (id, name) => {
        const cleanId = String(id || '').trim();
        const rawName = String(name || '').trim().toLowerCase();
        const baseName = this._normVehName(name);
        if (cleanId) busyIds.add(cleanId);
        if (rawName) busyFullNames.add(rawName);
        if (baseName) busyBaseNames.add(baseName);
      };

      // Map trạng thái chuyến đi (completed / cancelled thì đã kết thúc thuê -> nhả xe)
      const finishedOrderIds = new Set();
      const finishedVehBaseNames = new Set();
      try {
        const trips = JSON.parse(localStorage.getItem('ridehub_trips_list') || '[]');
        const staticMockTripIds = new Set(['MG-2026-0412', 'MG-2026-0398', 'MG-2026-0311', 'MG-2026-0289']);
        if (Array.isArray(trips)) {
          trips.forEach((t) => {
            if (!t) return;
            const tid = String(t.bookingId || t.id || '');
            const phase = String(t.phase || '').toLowerCase();
            if (phase === 'completed' || phase === 'cancelled') {
              if (tid) finishedOrderIds.add(tid);
              return;
            }
            if ((phase === 'upcoming' || phase === 'ongoing') && !staticMockTripIds.has(String(t.id || ''))) {
              markBusy(t.vehicleId || t.vehicle_id || '', t.vehicle || t.vehicle_name || '');
            }
          });
        }
      } catch (_) {}

      // Map trạng thái hủy bên phía cửa hàng
      const storeCancelledIds = new Set();
      try {
        const sOrders = JSON.parse(localStorage.getItem('ridehub_store_orders_v1') || '[]');
        if (Array.isArray(sOrders)) {
          sOrders.forEach((so) => {
            if (!so) return;
            const st = String(so.status || '').toLowerCase();
            if (st === 'cancelled' || st === 'rejected' || st === 'completed') {
              if (so.id) storeCancelledIds.add(String(so.id));
              if (so.bookingId) storeCancelledIds.add(String(so.bookingId));
            }
          });
        }
      } catch (_) {}

      // 1. Kiểm tra draft đang đặt xe trong vòng 30 phút
      try {
        const draft = JSON.parse(localStorage.getItem('ridehub_checkout_draft') || 'null');
        if (draft && String(draft.status || '').toUpperCase() !== 'CANCELLED') {
          const exp = draft.holdExpiresAtMs || (draft.createdAtMs ? draft.createdAtMs + HOLD_MAX_MS : 0);
          if (exp > now) {
            markBusy(draft.vehicleId || draft.vehicle_id || '', draft.vehicle || draft.vehicle_name || '');
          }
        }
      } catch (_) {}

      // 2. Kiểm tra danh sách đơn đặt xe của khách (cả đang giữ chỗ 30p lẫn đã cọc / đang thuê)
      try {
        const staticMockOrderIds = new Set(['RH-773945', 'RH-884210', 'RH-652190', 'RH-501822']);
        const custOrders = JSON.parse(localStorage.getItem('ridehub_customer_bookings') || '[]');
        if (Array.isArray(custOrders)) {
          custOrders.forEach((o) => {
            if (!o) return;
            const oid = String(o.order_code || o.id || '');
            const bid = o.booking_id ? String(o.booking_id) : '';
            if (staticMockOrderIds.has(oid) && !o.userInteracted) return;
            if (finishedOrderIds.has(oid) || (bid && finishedOrderIds.has(bid))) return;
            if (storeCancelledIds.has(oid) || (bid && storeCancelledIds.has(bid))) return;

            const st = String(o.status || '').toUpperCase();
            if (st === 'CANCELLED' || st === 'REJECTED' || st === 'COMPLETED' || st === 'EXPIRED') return;

            // Đang trong bước đặt / chờ duyệt / chờ thanh toán -> ẩn trong thời gian giữ chỗ 30 phút
            if (['DRAFT', 'PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT', 'HOLD', 'PENDING_PAYMENT'].includes(st)) {
              const exp = Number(o.holdExpiresAtMs || 0);
              if (exp > now) {
                markBusy(o.vehicle_id || o.vehicleId || '', o.vehicle || o.vehicle_name || '');
              }
              return;
            }

            // Đã thanh toán cọc / đã chốt xe / đang trong chuyến thuê -> ẩn cho đến khi hoàn tất trả xe hoặc hủy
            if (['PAID', 'CONFIRMED', 'APPROVED', 'DEPOSIT_PAID', 'BOOKED', 'IN_PROGRESS', 'ACTIVE', 'HANDED_OVER'].includes(st)) {
              if (o.end_time) {
                const endMs = new Date(o.end_time).getTime();
                if (!isNaN(endMs) && endMs < now - 12 * 3600 * 1000) return;
              }
              markBusy(o.vehicle_id || o.vehicleId || '', o.vehicle || o.vehicle_name || '');
            }
          });
        }
      } catch (_) {}

      return { busyIds, busyFullNames, busyBaseNames, finishedVehBaseNames };
    },

    isVehicleBusy(vehId, vehName, precomputed) {
      const info = precomputed || this.getBusyVehicles();
      const cleanId = String(vehId || '').trim();
      const rawName = String(vehName || '').trim().toLowerCase();
      const baseName = this._normVehName(vehName);
      if (cleanId && info.busyIds.has(cleanId)) return true;
      if (rawName && info.busyFullNames.has(rawName)) return true;
      if (baseName && info.busyBaseNames.has(baseName)) return true;
      return false;
    },

    syncBusyVehicleCards() {
      const info = this.getBusyVehicles();
      document.querySelectorAll('.fleet-grid .vehicle-card').forEach((card) => {
        // Trên vehicles.html đã lọc trực tiếp trong renderVehicles(), trên index.html ẩn/hiện trực tiếp thẻ DOM
        if (card.closest('#vehiclesGrid')) return;
        const vid = card.getAttribute('data-veh-id') || '';
        const vname = card.querySelector('h3')?.textContent?.trim() || '';
        const busy = this.isVehicleBusy(vid, vname, info);
        card.style.display = busy ? 'none' : '';
      });
    },

    isLoggedIn() {
      const u = this.getCurrentUser();
      if (!u) return false;
      const tok = this.getToken();
      if (tok && this.isTokenExpired(tok)) return false;
      return true;
    },

    async requireLoginForVehicleDetail(targetHref) {
      if (targetHref) {
        window.location.href = targetHref;
        return true;
      }
      return this.isLoggedIn();
    },

    syncGuestVehicleBlur() {
      if (!document.getElementById('rbacDetailGuestBlurStyle')) {
        const st = document.createElement('style');
        st.id = 'rbacDetailGuestBlurStyle';
        st.textContent = `
          /* Tuyệt đối KHÔNG làm mờ thẻ xe ở bên ngoài danh sách / trang chủ */
          .vehicle-card.is-guest-blur,
          .vehicle-card.is-guest-blur > * {
            filter: none !important;
            opacity: 1 !important;
            pointer-events: auto !important;
          }
          .vehicle-card .guest-card-overlay {
            display: none !important;
          }

          /* Chỉ làm mờ trang Xem chi tiết xe (#detailContent) khi chưa đăng nhập */
          .detail-guest-blur-shell {
            position: relative !important;
          }
          #detailContent.is-guest-blur {
            filter: blur(10px) !important;
            opacity: 0.55 !important;
            pointer-events: none !important;
            user-select: none !important;
            max-height: 78vh !important;
            overflow: hidden !important;
            transition: filter 0.25s ease, opacity 0.25s ease;
          }
          .detail-guest-lock-overlay {
            position: absolute;
            inset: 0;
            z-index: 50;
            display: flex;
            align-items: flex-start;
            justify-content: center;
            padding: 72px 16px 32px;
            background: linear-gradient(180deg, rgba(240, 253, 244, 0.22) 0%, rgba(255, 255, 255, 0.58) 100%);
          }
          .detail-guest-lock-card {
            position: sticky;
            top: 120px;
            max-width: 460px;
            width: 100%;
            background: rgba(255, 255, 255, 0.98);
            border: 1.5px solid #86efac;
            border-radius: 20px;
            padding: 28px 24px;
            text-align: center;
            box-shadow: 0 24px 50px rgba(15, 23, 42, 0.18);
          }
        `;
        document.head.appendChild(st);
      }

      const loggedIn = this.isLoggedIn();
      const inPagesDir = window.location.pathname.includes('/pages/');
      const authHrefBase = inPagesDir ? 'auth.html' : 'pages/auth.html';
      const redirectParam = encodeURIComponent(window.location.pathname.split('/').pop() + window.location.search);
      const authUrl = `${authHrefBase}?redirect=${redirectParam}`;

      // A. Ở bên ngoài (index.html, vehicles.html, search.html): vẫn cho khách xem thẻ xe rõ ràng không làm mờ
      document.querySelectorAll('.vehicle-card').forEach((card) => {
        card.classList.remove('is-guest-blur');
        card.querySelector('.guest-card-overlay')?.remove();
      });

      // B. Làm mờ toàn bộ nội dung trang xem chi tiết xe (#detailContent trên vehicle-detail.html)
      const detailContent = document.getElementById('detailContent');
      if (detailContent) {
        const parent = detailContent.parentElement;
        if (parent && !parent.classList.contains('detail-guest-blur-shell')) {
          parent.classList.add('detail-guest-blur-shell');
        }
        let detailOv = document.getElementById('detailGuestLockOverlay');
        const isNotFoundShown = document.getElementById('detailNotFound') && !document.getElementById('detailNotFound').hidden;

        if (!loggedIn && !isNotFoundShown) {
          detailContent.classList.add('is-guest-blur');
          if (!detailOv && parent) {
            detailOv = document.createElement('div');
            detailOv.id = 'detailGuestLockOverlay';
            detailOv.className = 'detail-guest-lock-overlay';
            detailOv.innerHTML = `
              <div class="detail-guest-lock-card">
                <div style="width:48px;height:48px;margin:0 auto 12px;border-radius:14px;background:#dcfce7;color:#15803d;display:grid;place-items:center;"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div>
                <h2 style="margin:0 0 8px;font-family:var(--font-display);font-size:1.25rem;color:#0f172a;">Đăng nhập để xem chi tiết &amp; thuê xe</h2>
                <p style="margin:0 0 18px;font-size:13.5px;color:#475569;line-height:1.55;">
                  Thông tin phương tiện đang được làm mờ. Vui lòng đăng nhập tài khoản RideHub để xem đầy đủ hình ảnh xe, thông tin chủ xe, bảng giá và đặt lịch thuê.
                </p>
                <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
                  <a href="${authUrl}" class="btn btn-primary" style="min-height:42px;padding:0 22px;font-weight:700;border-radius:12px;text-decoration:none;">Đăng nhập ngay</a>
                  <a href="${inPagesDir ? '../vehicles.html' : 'vehicles.html'}" class="btn btn-soft" style="min-height:42px;padding:0 18px;font-weight:700;border-radius:12px;text-decoration:none;">Quay lại</a>
                </div>
              </div>
            `;
            parent.appendChild(detailOv);
          }
        } else {
          detailContent.classList.remove('is-guest-blur');
          if (detailOv) detailOv.remove();
        }
      }
    }
  };

  const initPageTransitionLoader = () => {
    if (global.__rhTransitionLoaderInit) return;
    global.__rhTransitionLoaderInit = true;

    const inPagesDir = window.location.pathname.includes('/pages/');
    const logoSrc = inPagesDir ? '../assets/logo-rh.png' : 'assets/logo-rh.png';

    if (!document.getElementById('rhTransitionLoaderStyle')) {
      const style = document.createElement('style');
      style.id = 'rhTransitionLoaderStyle';
      style.textContent = `
        .rh-nav-loader {
          position: fixed;
          inset: 0;
          z-index: 9999;
          background: rgba(248, 252, 249, 0.94);
          backdrop-filter: blur(8px);
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 14px;
          opacity: 1;
          transition: opacity 0.28s ease;
        }
        .rh-nav-loader.is-revealing {
          opacity: 0;
          pointer-events: none;
        }
        .rh-nav-loader.is-done {
          display: none;
        }
        .rh-nav-spinner {
          width: 44px;
          height: 44px;
          border-radius: 50%;
          border: 4px solid #dcfce7;
          border-top-color: #16a34a;
          animation: rhNavCircleSpin 0.72s linear infinite;
        }
        @keyframes rhNavCircleSpin {
          to { transform: rotate(360deg); }
        }
      `;
      document.head.appendChild(style);
    }

    const createLoaderEl = (labelText) => {
      let el = document.getElementById('rhNavPageLoader');
      if (el) el.remove();
      el = document.createElement('div');
      el.id = 'rhNavPageLoader';
      el.className = 'rh-nav-loader';
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = `
        <div class="rh-nav-spinner"></div>
        <span style="font-size:13px;font-weight:600;color:#475569;">${labelText || 'Đang tải nội dung...'}</span>
      `;
      document.body.appendChild(el);
      return el;
    };

    const hasIndexLoader = Boolean(document.getElementById('pageLoader'));
    const fromTransition = sessionStorage.getItem('ridehub_page_transition') === '1';
    if (fromTransition) {
      sessionStorage.removeItem('ridehub_page_transition');
      if (!hasIndexLoader) {
        const arrivalEl = createLoaderEl('Đang tải nội dung...');
        setTimeout(() => {
          arrivalEl.classList.add('is-revealing');
          setTimeout(() => arrivalEl.classList.add('is-done'), 740);
        }, 420);
      }
    }

    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = e.target.closest('a[href]');
      if (!anchor) return;
      if (anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
      const rawHref = anchor.getAttribute('href') || '';
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) return;

      let targetUrl;
      try {
        targetUrl = new URL(anchor.href, window.location.href);
      } catch (_) {
        return;
      }
      if (targetUrl.origin !== window.location.origin) return;
      if (targetUrl.pathname === window.location.pathname && targetUrl.search === window.location.search && targetUrl.hash) return;

      // Cho phép khách mở thẳng vehicle-detail.html (nội dung chi tiết sẽ được làm mờ và yêu cầu đăng nhập bên trong trang)

      e.preventDefault();
      sessionStorage.setItem('ridehub_page_transition', '1');
      createLoaderEl('Đang chuyển hướng trang...');
      setTimeout(() => {
        window.location.href = targetUrl.href;
      }, 280);
    });

    window.addEventListener('pageshow', (evt) => {
      if (evt.persisted) {
        document.getElementById('rhNavPageLoader')?.remove();
      }
    });
  };

  const initGlobalChatWidget = () => {
    const currentPage = AuthRBAC.getCurrentPageName();
    if (currentPage === 'auth.html' || currentPage === 'chat.html' || window.location.pathname.includes('auth.html')) {
      return;
    }
    const inPagesDir = window.location.pathname.includes('/pages/');
    const pfx = inPagesDir ? '../' : '';
    if (!document.querySelector('link[href*="chat-widget.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = `${pfx}css/components/chat-widget.css`;
      document.head.appendChild(link);
    }
    if (!document.querySelector('script[src*="chat-widget.js"]')) {
      const script = document.createElement('script');
      script.src = `${pfx}js/components/chat-widget.js`;
      script.defer = true;
      document.body.appendChild(script);
    }
  };

  const initGlobalGeoMap = () => {
    const currentPage = AuthRBAC.getCurrentPageName();
    if (currentPage === 'auth.html' || window.location.pathname.includes('auth.html')) {
      return;
    }
    const inPagesDir = window.location.pathname.includes('/pages/');
    const pfx = inPagesDir ? '../' : '';
    if (!document.querySelector('script[src*="geo-map.js"]')) {
      const script = document.createElement('script');
      script.src = `${pfx}js/components/geo-map.js`;
      script.defer = true;
      document.body.appendChild(script);
    }
    if (!document.querySelector('script[src*="direct-chat.js"]')) {
      const dcScript = document.createElement('script');
      dcScript.src = `${pfx}js/components/direct-chat.js`;
      dcScript.defer = true;
      document.body.appendChild(dcScript);
    }
  };

  const showPendingAuthNotice = () => {
    let msg = '';
    try {
      msg = sessionStorage.getItem('ridehub_auth_notice') || '';
      if (msg) sessionStorage.removeItem('ridehub_auth_notice');
    } catch (_) {}
    if (!msg) {
      const params = new URLSearchParams(window.location.search);
      if (params.get('verified') === '1') {
        msg = 'Xác thực tài khoản thành công! Chào mừng bạn đến với RideHub.';
      }
    }
    if (!msg) return;
    if (typeof global.showRideHubToast === 'function') {
      global.showRideHubToast(msg, 'success');
      return;
    }
    const toast = document.createElement('div');
    toast.style.cssText =
      'position:fixed;right:20px;bottom:20px;z-index:9999;background:#15803d;color:#ffffff;padding:12px 18px;border-radius:12px;font-size:13.5px;font-weight:700;box-shadow:0 12px 30px rgba(21,128,61,0.28);';
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 4500);
  };

  const initGlobalStoreSidebar = () => {
    const storePages = [
      'store-orders.html',
      'store_revenue_dashboard.html',
      'vehicle_management.html',
      'vehicle_schedule.html',
      'handover.html',
      'store-portal.html',
    ];
    const currentPage = AuthRBAC.getCurrentPageName();
    if (!storePages.includes(currentPage)) return;
    if (!document.querySelector('script[src*="store-sidebar.js"]')) {
      const inPagesDir = window.location.pathname.includes('/pages/');
      const pfx = inPagesDir ? '../' : '';
      const script = document.createElement('script');
      script.src = `${pfx}js/components/store-sidebar.js`;
      script.defer = true;
      document.body.appendChild(script);
    }
  };

  const initTokenExpiryInterceptor = () => {
    if (global.__rhFetchInterceptor || typeof global.fetch !== 'function') return;
    global.__rhFetchInterceptor = true;
    const origFetch = global.fetch.bind(global);
    global.fetch = async (...args) => {
      const res = await origFetch(...args);
      try {
        const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
        const isApiCall = url.includes('/api/');
        const isAuthPublicEndpoint =
          url.includes('/auth/login') ||
          url.includes('/auth/register') ||
          url.includes('/auth/firebase-login') ||
          url.includes('/auth/forgot-password');
        if (isApiCall && !isAuthPublicEndpoint && res.status === 401) {
          const curTok = AuthRBAC.getToken();
          const currentUser = AuthRBAC.getCurrentUser();
          const isDemo =
            String(curTok || '').startsWith('demo_') ||
            String(currentUser?.id || '').startsWith('usr_demo') ||
            currentUser?.is_demo === true;

          // Trong chế độ Demo/Thử nghiệm, không tự động hủy phiên
          if (isDemo) {
            return res;
          }

          // Chỉ xem là hết phiên khi JWT thực tế đã hết hạn hoặc endpoint kiểm tra danh tính trả về 401
          const tokenExpired = curTok ? AuthRBAC.isTokenExpired(curTok) : false;
          const isIdentityEndpoint =
            url.includes('/auth/me') ||
            url.includes('/auth/status') ||
            url.includes('/auth/profile') ||
            url.includes('/auth/verify');

          if ((tokenExpired || isIdentityEndpoint) && (currentUser || curTok)) {
            console.warn('[AuthRBAC] Phiên đăng nhập thực sự đã hết hạn hoặc không hợp lệ. Điều hướng tới đăng nhập...');
            AuthRBAC.handleSessionExpired('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
          }
        }
      } catch (_) {}
      return res;
    };
  };

  global.AuthRBAC = AuthRBAC;
  sanitizeStoredKycApprovals();
  initTokenExpiryInterceptor();
  const initRealtimeNotificationWatcher = () => {
    const cur = AuthRBAC.getCurrentUser();
    if (cur && cur.role && !AuthRBAC._seenNotifSigs) {
      AuthRBAC._seenNotifSigs = new Set(
        AuthRBAC.getNotifications(cur.role).map((n) => `${String(n.title || '').trim()}||${String(n.body || '').trim()}`)
      );
    }

    window.addEventListener('storage', (ev) => {
      if (ev.key === STORAGE_NOTIFS) {
        const u = AuthRBAC.getCurrentUser();
        if (u && u.role) {
          AuthRBAC._renderNotifListOnly(u.role, AuthRBAC._notifFilter || 'all');
          AuthRBAC._checkAndAnnounceNewNotifications(u.role);
        }
      }
      if (
        ev.key === STORAGE_ACCOUNTS ||
        ev.key === 'ridehub_store_decisions_v1' ||
        ev.key === 'ridehub_admin_store_approvals' ||
        ev.key === STORAGE_USER
      ) {
        AuthRBAC.applyUI();
      }
      if (
        ev.key === 'ridehub_customer_bookings' ||
        ev.key === 'ridehub_store_orders_v1' ||
        ev.key === 'ridehub_trips_list' ||
        ev.key === 'ridehub_checkout_draft'
      ) {
        AuthRBAC.syncBusyVehicleCards();
      }
    });
    window.addEventListener('pageshow', () => {
      AuthRBAC.syncBusyVehicleCards();
    });

    if (NOTIF_BC) {
      NOTIF_BC.addEventListener('message', (ev) => {
        if (ev.data && ev.data.type === 'NEW_NOTIFS') {
          const u = AuthRBAC.getCurrentUser();
          if (u && u.role) {
            AuthRBAC._renderNotifListOnly(u.role, AuthRBAC._notifFilter || 'all');
            AuthRBAC._checkAndAnnounceNewNotifications(u.role);
          }
        }
      });
    }

    setInterval(() => {
      const u = AuthRBAC.getCurrentUser();
      if (u && u.role && u.role !== 'guest') {
        AuthRBAC.fetchNotificationsFromApi(u.role);
      }
    }, 3500);
  };

  const ensureRideHubFavicon = () => {
    try {
      const inPages = window.location.pathname.includes('/pages/');
      const prefix = inPages ? '../' : '';
      const pngHref = prefix + 'assets/favicon-rh.png?v=20261201';
      const icoHref = prefix + 'favicon.ico?v=20261201';
      if (!document.head) return;
      document.head.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]').forEach((el) => el.remove());
      const l1 = document.createElement('link');
      l1.rel = 'icon';
      l1.type = 'image/png';
      l1.sizes = '64x64';
      l1.href = pngHref;
      const l2 = document.createElement('link');
      l2.rel = 'shortcut icon';
      l2.href = icoHref;
      document.head.appendChild(l1);
      document.head.appendChild(l2);
    } catch (_) {}
  };

  ensureRideHubFavicon();

  document.addEventListener('DOMContentLoaded', () => {
    ensureRideHubFavicon();
    AuthRBAC.applyUI();
    initRealtimeNotificationWatcher();
    initPageTransitionLoader();
    initGlobalChatWidget();
    initGlobalGeoMap();
    initGlobalStoreSidebar();
    showPendingAuthNotice();
  });
})(typeof window !== 'undefined' ? window : globalThis);
