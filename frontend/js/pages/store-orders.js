import {
  escapeHtml,
  formatStoreOrderAmount,
  getEkycInfo,
  mapEkycCustomer,
  normalizeStoreOrdersResponse,
  safeMediaUrl,
} from '../lib/store-orders-logic.mjs';

/**
 * =============================================================================
 * RIDEHUB — QUẢN LÝ ĐƠN HÀNG CỬA HÀNG (STORE ORDERS)
 * Task: TF1A665 — Sprint 3 (Nối API, xác nhận, từ chối, lọc trạng thái)
 * Tiêu chuẩn UI/UX: Data-Dense Dashboard & Bento Grid (ui-ux-pro-max)
 * =============================================================================
 */

(function (global) {
  'use strict';

  function getScopedStorageKey(baseKey) {
    if (global.AuthRBAC && typeof global.AuthRBAC.getStoreScopedKey === 'function') {
      return global.AuthRBAC.getStoreScopedKey(baseKey);
    }
    return baseKey;
  }
  function isDefaultDemoStore() {
    if (global.AuthRBAC && typeof global.AuthRBAC.isDefaultDemoStore === 'function') {
      return global.AuthRBAC.isDefaultDemoStore();
    }
    return true;
  }
  function getCurrentStoreId() {
    if (global.AuthRBAC && typeof global.AuthRBAC.getActiveStoreId === 'function') {
      return global.AuthRBAC.getActiveStoreId();
    }
    return null;
  }
  function getCurrentStoreName() {
    if (global.AuthRBAC && typeof global.AuthRBAC.getActiveStoreName === 'function') {
      return global.AuthRBAC.getActiveStoreName();
    }
    return '';
  }
  function doesBookingBelongToCurrentStore(b) {
    if (!b) return false;
    const mySid = getCurrentStoreId();
    const mySname = String(getCurrentStoreName() || '').trim().toLowerCase();
    const bSid = b.store_id || b.storeId;
    const bSname = String(b.storeName || b.store_name || '').trim().toLowerCase();
    if (bSid !== undefined && bSid !== null && String(bSid).trim() !== '') {
      if (mySid) return Number(bSid) === Number(mySid);
      return isDefaultDemoStore() && Number(bSid) === 1;
    }
    if (bSname) {
      if (mySname) return bSname === mySname;
      return isDefaultDemoStore() && bSname.includes('greenride');
    }
    // Đơn nháp cũ chưa gắn cửa hàng chỉ hiển thị cho trạm mặc định ban đầu
    return isDefaultDemoStore();
  }

  const STORAGE_KEY = 'ridehub_store_orders_v1';
  // Tăng DATA_VERSION khi DEFAULT_ORDERS thay đổi để force reset localStorage cũ
  const DATA_VERSION = '4'; // v4: bỏ trạng thái eKYC mẫu và xóa CCCD cũ chưa được che

  // Dữ liệu mẫu chuẩn nghiệp vụ cho thuê xe tự lái
  const DEFAULT_ORDERS = [
    {
      id: 'RH-8842',
      vehicle: 'VinFast Feliz S',
      category: 'moto',
      categoryLabel: 'Xe máy điện · Tay ga',
      licensePlate: '59A-123.45',
      customer: 'Nguyễn Văn An',
      phone: '0901234567',
      email: 'an.nguyen@ridehub.vn',
      ekycStatus: 'none',
      schedule: '14/11/2026 08:00 → 16/11/2026 08:00',
      durationDays: 2,
      delivery: 'Giao xe tận nơi · 120 Nguyễn Huệ, Q.1',
      addons: '2 nón bảo hiểm 3/4, Áo mưa đôi RideHub',
      total: 320000,
      deposit: 96000,
      collateral: 'Miễn tiền cọc thế chấp (eKYC Hợp lệ)',
      status: 'pending',
      cancelReason: '',
      note: 'Khách cần nhận xe đúng giờ để đi gặp đối tác.'
    },
    {
      id: 'RH-8845',
      vehicle: 'VinFast VF 5 Plus',
      category: 'car',
      categoryLabel: 'Ô tô điện · SUV 5 chỗ',
      licensePlate: '51K-889.92',
      customer: 'Trần Thanh Bình',
      phone: '0901000002',
      email: 'binh.tran@ridehub.vn',
      ekycStatus: 'none',
      schedule: '15/11/2026 09:00 → 17/11/2026 18:00',
      durationDays: 2.5,
      delivery: 'Nhận tại cửa hàng · GreenRide Q.1',
      addons: 'Bảo hiểm chuyến đi mở rộng thân vỏ PTI',
      total: 1875000,
      deposit: 562500,
      collateral: '5.000.000đ hoặc Cavet xe máy chính chủ',
      status: 'pending',
      cancelReason: '',
      note: 'Yêu cầu mức pin xe tối thiểu 95% trước khi bàn giao.'
    },
    {
      id: 'RH-8835',
      vehicle: 'Dat Bike Weaver++',
      category: 'moto',
      categoryLabel: 'Xe máy điện · Côn tay thể thao',
      licensePlate: '59B-987.65',
      customer: 'Lê Kim Chi',
      phone: '0901000003',
      email: 'kimchi.le@ridehub.vn',
      ekycStatus: 'none',
      schedule: '13/11/2026 10:00 → 14/11/2026 10:00',
      durationDays: 1,
      delivery: 'Giao xe tận nơi · 45 Lê Lợi, Q.1',
      addons: 'Giá đỡ điện thoại chống rung MagSafe',
      total: 240000,
      deposit: 72000,
      collateral: '500.000đ tiền mặt (đã giữ cọc)',
      status: 'approved',
      cancelReason: '',
      rescheduleRequest: {
        status: 'pending_store',
        oldSchedule: '13/11/2026 10:00 → 14/11/2026 10:00 (1 ngày)',
        newSchedule: '14/11/2026 10:00 → 16/11/2026 10:00 (2 ngày)',
        durationDiff: '+1 ngày',
        surcharge: 240000,
        reason: 'Khách dời lịch công tác sang ngày 14/11 và xin gia hạn thêm 1 ngày.'
      }
    },
    {
      id: 'RH-8820',
      vehicle: 'VinFast Klara S',
      category: 'moto',
      categoryLabel: 'Xe máy điện · Cốp rộng',
      licensePlate: '59C-456.78',
      customer: 'Hoàng Minh Trí',
      phone: '0901000004',
      email: 'tri.hoang@ridehub.vn',
      ekycStatus: 'none',
      schedule: '14/11/2026 09:00 → 15/11/2026 09:00',
      durationDays: 1,
      delivery: 'Nhận tại cửa hàng · GreenRide Q.1',
      addons: '2 nón bảo hiểm tiêu chuẩn, Bộ sạc theo xe',
      total: 180000,
      deposit: 54000,
      collateral: 'Miễn thế chấp eKYC',
      status: 'approved',
      cancelReason: ''
    },
    {
      id: 'RH-8812',
      vehicle: 'Mazda 3 Luxury 2023',
      category: 'car',
      categoryLabel: 'Ô tô xăng · Sedan 5 chỗ',
      licensePlate: '51H-998.11',
      customer: 'Phạm Quốc Hùng',
      phone: '0901888999',
      email: 'hung.pham@ridehub.vn',
      ekycStatus: 'none',
      schedule: '10/11/2026 07:00 → 12/11/2026 19:00',
      durationDays: 2.5,
      delivery: 'Giao xe tận nơi · Sân bay Tân Sơn Nhất',
      addons: 'Ghế ngồi an toàn cho trẻ em',
      total: 2250000,
      deposit: 675000,
      collateral: '5.000.000đ tiền mặt',
      status: 'cancelled',
      cancelReason: 'Xe gặp sự cố kỹ thuật đột xuất cần bảo dưỡng'
    }
  ];

  // Trạng thái ứng dụng
  let orders = [];
  let currentFilter = 'all';
  let currentCategory = 'all';
  let rejectingOrderId = null;
  let isApiOnline = false;
  let isDemoData = false;
  let isLoading = false;
  let storeApprovalTicker = null;
  let currentOrderPage = 1;
  let ORDERS_PER_PAGE = 4;

  window.changeStoreOrderPage = function (page) {
    currentOrderPage = Math.max(1, Number(page) || 1);
    renderOrders();
    document.getElementById('ordersListContainer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  window.changeStoreOrdersPerPage = function (perPage) {
    ORDERS_PER_PAGE = Number(perPage) || 4;
    currentOrderPage = 1;
    renderOrders();
  };


  function syncDecisionToCustomerTrips(ord, actionType, extra) {
    if (!ord) return;
    extra = extra || {};
    const ordIdStr = String(ord.id || '');
    const ordNum = ordIdStr.replace(/\D/g, '');
    const matchTripOrBooking = (item) => {
      if (!item) return false;
      const itemCode = String(item.order_code || item.id || '');
      const itemNum = itemCode.replace(/\D/g, '');
      if (itemCode && itemCode === ordIdStr) return true;
      if (ordNum && itemNum && ordNum === itemNum) return true;
      const itemVeh = String(item.vehicle || item.vehicle_name || '').toLowerCase();
      const ordVeh = String(ord.vehicle || '').toLowerCase();
      if (ordVeh && itemVeh && (itemVeh.includes(ordVeh) || ordVeh.includes(itemVeh))) return true;
      return false;
    };

    // A. Đồng bộ sang ridehub_trips_list (trang Chuyến đi trips.html)
    try {
      const rawTrips = localStorage.getItem('ridehub_trips_list');
      const trips = rawTrips ? JSON.parse(rawTrips) : [];
      let matchedAny = false;
      trips.forEach((t) => {
        if (!matchTripOrBooking(t)) return;
        matchedAny = true;
        if (actionType === 'approve_order') {
          t.storeApproved = true;
          t.approvedAt = new Date().toLocaleString('vi-VN');
          t.cancelReason = '';
          if (t.phase === 'cancelled') t.phase = 'upcoming';
        } else if (actionType === 'reject_order') {
          t.phase = 'cancelled';
          t.remainingSec = 0;
          t.storeApproved = false;
          t.cancelReason = extra.reason || ord.cancelReason || 'Cửa hàng từ chối nhận đơn';
        } else if (actionType === 'approve_reschedule' && ord.rescheduleRequest) {
          t.schedule = ord.schedule;
          t.totalNum = (Number(t.totalNum) || Number(ord.total) || 320000);
          t.rescheduleRequest = {
            ...ord.rescheduleRequest,
            status: 'approved',
            reviewedAt: new Date().toLocaleString('vi-VN'),
          };
        } else if (actionType === 'reject_reschedule' && ord.rescheduleRequest) {
          t.rescheduleRequest = {
            ...ord.rescheduleRequest,
            status: 'rejected',
            rejectReason: extra.reason || ord.rescheduleRequest.rejectReason || 'Cửa hàng không đáp ứng được khung giờ đề xuất',
            reviewedAt: new Date().toLocaleString('vi-VN'),
          };
        }
      });

      // Lưu thêm bảng trạng thái quyết định theo mã đơn để các chuyến mẫu mặc định trên trips.html cũng nhận được ngay!
      const decisionsRaw = localStorage.getItem('ridehub_order_decisions_v1');
      const decisions = decisionsRaw ? JSON.parse(decisionsRaw) : {};
      decisions[ordIdStr] = {
        orderId: ordIdStr,
        vehicle: ord.vehicle || '',
        status: ord.status,
        storeApproved: ord.status === 'approved',
        cancelReason: ord.cancelReason || extra.reason || '',
        schedule: ord.schedule || '',
        total: ord.total || 0,
        rescheduleRequest: ord.rescheduleRequest ? { ...ord.rescheduleRequest } : null,
        updatedAt: Date.now(),
      };
      localStorage.setItem('ridehub_order_decisions_v1', JSON.stringify(decisions));

      if (matchedAny) {
        localStorage.setItem('ridehub_trips_list', JSON.stringify(trips));
      }
    } catch (_) {}

    // B. Đồng bộ sang ridehub_customer_bookings (trang Đơn thuê booking.html)
    try {
      const cBookings = JSON.parse(localStorage.getItem('ridehub_customer_bookings') || '[]');
      let cChanged = false;
      cBookings.forEach((cOrd) => {
        if (!matchTripOrBooking(cOrd)) return;
        cChanged = true;
        if (actionType === 'approve_reschedule' && ord.rescheduleRequest) {
          cOrd.schedule = ord.schedule;
          cOrd.total = ord.total;
          cOrd.rescheduleStatus = 'approved';
        } else if (actionType === 'reject_reschedule' && ord.rescheduleRequest) {
          cOrd.rescheduleStatus = 'rejected';
          cOrd.rescheduleRejectReason = extra.reason || '';
        }
      });
      if (cChanged) {
        localStorage.setItem('ridehub_customer_bookings', JSON.stringify(cBookings));
      }
    } catch (_) {}
  }

  function formatMmSs(totalSec) {
    const m = Math.floor(totalSec / 60);
    const s = Math.max(0, totalSec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  async function handleOrderApprovalTimeout(orderId) {
    const ord = orders.find(x => String(x.id) === String(orderId));
    if (!ord || ord.status !== 'pending') return;

    ord.status = 'cancelled';
    ord.cancelReason = 'Quá hạn phê duyệt 15 phút phía cửa hàng';
    ord.holdExpiresAtMs = 0;
    saveOrdersToLocal(orders);
    syncDecisionToCustomerTrips(ord, 'reject_order', { reason: ord.cancelReason });

    // Đồng bộ sang danh sách đơn phía khách để giải phóng xe ngay lập tức
    try {
      const cBookings = JSON.parse(localStorage.getItem('ridehub_customer_bookings') || '[]');
      const cOrd = cBookings.find(x => String(x.order_code || x.id) === String(orderId));
      if (cOrd) {
        cOrd.status = 'CANCELLED';
        cOrd.cancelReason = 'Chủ cửa hàng không phản hồi trong thời gian 15 phút';
        cOrd.holdExpiresAtMs = 0;
        localStorage.setItem('ridehub_customer_bookings', JSON.stringify(cBookings));
      }
    } catch (_) {}

    // Gọi API reject backend nếu có
    const numId = parseInt(String(orderId).replace(/\D/g, ''), 10);
    if (numId) {
      try {
        const baseUrl = getApiBaseUrl();
        fetch(`${baseUrl}/bookings/${numId}/reject`, {
          method: 'POST',
          headers: getAuthHeaders(),
          credentials: 'include',
          body: JSON.stringify({ reason: 'Quá hạn duyệt 15 phút phía cửa hàng' })
        }).catch(() => {});
      } catch (_) {}
    }

    showToast('Hết hạn duyệt 15 phút', `Đơn #${ord.id} (${ord.customer} · ${ord.vehicle}) đã tự động hủy do quá hạn duyệt. Thẻ xe đã được mở lại cho khách khác.`, 'error');
  }

  function startStoreApprovalTicker() {
    if (storeApprovalTicker) clearInterval(storeApprovalTicker);
    storeApprovalTicker = setInterval(() => {
      const now = Date.now();
      let hasExpired = false;

      document.querySelectorAll('.store-order-countdown-corner').forEach(badge => {
        const exp = Number(badge.getAttribute('data-exp') || 0);
        const timerVal = badge.querySelector('.store-approval-timer-val');
        const orderId = badge.getAttribute('data-id');
        if (!exp || !timerVal) return;

        const rem = Math.max(0, Math.floor((exp - now) / 1000));
        timerVal.textContent = formatMmSs(rem);

        if (rem <= 180) {
          badge.style.background = '#fef2f2';
          badge.style.borderColor = '#fecaca';
          timerVal.style.color = '#dc2626';
        }

        // Chỉ hủy nếu đơn thực sự đếm về 0 trong phiên hiện tại (không hủy đơn cũ do tải lại trang)
        if (rem <= 0 && (now - exp) < 60000) {
          hasExpired = true;
          handleOrderApprovalTimeout(orderId);
        }
      });

      if (hasExpired) {
        updateMetricsAndBadges();
        renderOrders();
      }
    }, 1000);
  }

  // Cấu hình Base URL
  function getApiBaseUrl() {
    if (typeof global.CONFIG !== 'undefined' && global.CONFIG.API_BASE_URL) {
      return global.CONFIG.API_BASE_URL;
    }
    return 'http://127.0.0.1:8000/api';
  }

  // Lấy Auth Token từ AuthRBAC hoặc Cookies / LocalStorage
  function getAuthToken() {
    if (global.AuthRBAC && typeof global.AuthRBAC.getToken === 'function') {
      const tok = global.AuthRBAC.getToken();
      if (tok) return tok;
    }
    return (
      localStorage.getItem('ridehub_token') ||
      localStorage.getItem('ridehub_auth_token') ||
      localStorage.getItem('token') ||
      ''
    );
  }

  function getAuthHeaders(extraHeaders = {}) {
    const token = getAuthToken();
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...extraHeaders
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  // Toast UI/UX Pro Max (Accessible & Auto Dismiss)
  function showToast(title, message, type = 'success') {
    let container = document.getElementById('toastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toastContainer';
      container.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:9999;display:flex;flex-direction:column;gap:10px;pointer-events:none;';
      document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast-box ${type === 'error' ? 'toast-error' : ''}`;
    toast.style.pointerEvents = 'auto';

    const iconSvg = type === 'success'
      ? (window.RHStoreIcons ? window.RHStoreIcons.svg('check', { size: 20, color: '#16a34a', strokeWidth: 2.5 }) : '')
      : (window.RHStoreIcons ? window.RHStoreIcons.svg('x', { size: 20, color: '#ef4444', strokeWidth: 2.5 }) : '');

    const icon = document.createElement('div');
    icon.style.cssText = 'flex-shrink:0;margin-top:1px;';
    icon.innerHTML = iconSvg;
    const content = document.createElement('div');
    content.style.flex = '1';
    const heading = document.createElement('strong');
    heading.style.cssText = 'display:block;font-size:14px;color:var(--text-primary);margin-bottom:2px;';
    heading.textContent = title;
    const description = document.createElement('div');
    description.style.cssText = 'color:var(--text-secondary);font-size:13px;line-height:1.4;';
    description.textContent = message;
    content.append(heading, description);
    toast.replaceChildren(icon, content);

    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(30px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }

  // Cập nhật nhãn trạng thái kết nối API
  function updateConnectionBadge(online, usingDemoData = false) {
    isApiOnline = online;
    isDemoData = !online && usingDemoData;
    const badge = document.getElementById('apiStatusBadge');
    if (!badge) return;

    const dot = document.createElement('span');
    dot.className = 'status-dot';
    badge.replaceChildren(dot);
    if (online) {
      badge.className = 'status-badge status-badge--available';
      badge.style.background = '#dcfce7';
      badge.style.color = '#15803d';
      dot.style.background = '#16a34a';
      badge.append(document.createTextNode(' API Trực Tuyến'));
    } else {
      badge.className = 'status-badge';
      badge.style.background = '#fef3c7';
      badge.style.color = '#b45309';
      dot.style.background = '#f59e0b';
      badge.append(document.createTextNode(
        isDemoData ? ' Dữ liệu minh họa · API không khả dụng' : ' Dữ liệu ngoại tuyến · API không khả dụng'
      ));
    }
  }

  // =========================================================================
  // HELPER ĐỒNG BỘ VỊ TRÍ GIAO XE TẬN NƠI & CHUẨN HÓA ĐƠN HÀNG
  // =========================================================================
  function getCustomerBookingsLookup() {
    const map = {};
    try {
      const raw = localStorage.getItem('ridehub_customer_bookings');
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          list.forEach((b) => {
            if (!b) return;
            const idStr = String(b.order_code || b.id || '');
            const numStr = idStr.replace(/\D/g, '');
            if (idStr) map[idStr] = b;
            if (numStr) map[numStr] = b;
            if (b.booking_id) map[String(b.booking_id)] = b;
          });
        }
      }
    } catch (_) {}
    return map;
  }

  function resolveOrderDeliveryInfo(o, custLookup) {
    const lookup = custLookup || getCustomerBookingsLookup();
    const idStr = String(o?.id || o?.booking_code || '');
    const numStr = idStr.replace(/\D/g, '');
    const matchedCust = lookup[idStr] || (numStr && lookup[numStr]) || (o?.bookingId && lookup[String(o.bookingId)]) || null;

    const rawDeliveryStr = String(
      o?.delivery ||
      o?.deliveryDisplay ||
      (o?.schedule && typeof o.schedule === 'object' ? o.schedule.delivery_address : '') ||
      matchedCust?.deliveryDisplay ||
      ''
    ).trim();

    const rawMode = String(
      o?.deliveryMode ||
      o?.delivery_mode ||
      (o?.schedule && typeof o.schedule === 'object' ? o.schedule.delivery_mode : '') ||
      matchedCust?.deliveryMode ||
      ''
    ).trim();

    const fee = Number(
      o?.deliveryFee ??
      o?.delivery_fee ??
      (o?.pricing && o.pricing.delivery_fee) ??
      matchedCust?.deliveryFee ??
      0
    );

    const isDelivery = Boolean(
      o?.isDelivery ||
      matchedCust?.isDelivery ||
      rawMode.toLowerCase().includes('tận nơi') ||
      rawDeliveryStr.toLowerCase().includes('tận nơi') ||
      fee > 0
    );

    const stationFallback = (window.AuthRBAC && typeof window.AuthRBAC.getStationAddress === 'function')
      ? window.AuthRBAC.getStationAddress()
      : (localStorage.getItem('ridehub_store_station_address') || '45 Lý Tự Trọng, Quận 1, TP.HCM');

    let address = String(
      o?.deliveryAddress ||
      o?.delivery_address ||
      (o?.schedule && typeof o.schedule === 'object' ? o.schedule.delivery_address : '') ||
      matchedCust?.deliveryAddress ||
      matchedCust?.delivery_address ||
      ''
    ).trim();

    if (!address && rawDeliveryStr) {
      const cleaned = rawDeliveryStr
        .replace(/^giao xe tận nơi\s*[·•\-:]?\s*/i, '')
        .replace(/^nhận tại trạm\s*[·•\-:]?\s*/i, '')
        .replace(/^nhận tại cửa hàng\s*[·•\-:]?\s*/i, '')
        .replace(/^tôi tự đến lấy xe\s*[·•\-:]?\s*/i, '')
        .trim();
      if (cleaned) address = cleaned;
    }

    if (!address || address === 'Tại cửa hàng') {
      address = isDelivery
        ? (localStorage.getItem('ridehub_pickup_address') || 'Chưa cập nhật địa chỉ cụ thể')
        : stationFallback;
    } else {
      address = address
        .replace(/^giao xe tận nơi\s*[·•\-:]?\s*/i, '')
        .replace(/^nhận tại trạm\s*[·•\-:]?\s*/i, '')
        .replace(/^tôi tự đến lấy xe\s*[·•\-:]?\s*/i, '')
        .trim();
    }

    const modeLabel = isDelivery ? 'Giao xe tận nơi' : 'Nhận xe tại trạm';
    const fullText = `${modeLabel} · ${address}`;
    return {
      isDelivery,
      modeLabel,
      address,
      fee: isDelivery ? (fee || 30000) : 0,
      fullText
    };
  }

  function normalizeStoreOrderRecord(raw, custLookup) {
    if (!raw) return raw;
    const isNestedApi = raw.customer && typeof raw.customer === 'object';
    const ekyc = mapEkycCustomer(isNestedApi ? raw.customer : raw);
    const norm = isNestedApi
      ? {
          id: raw.booking_code || `RH-${raw.id}`,
          bookingId: raw.id,
          customer: raw.customer.full_name || 'Khách thuê RideHub',
          phone: raw.customer.phone || '0901 234 567',
          email: raw.customer.email || 'khach@ridehub.vn',
          cccd: ekyc.cccd,
          ekycStatus: ekyc.ekycStatus,
          vehicle: raw.vehicle?.name || 'Phương tiện RideHub',
          licensePlate: raw.vehicle?.license_plate || '59X3-688.88',
          category: String(raw.vehicle?.vehicle_type || '').toLowerCase().includes('car') ? 'car' : 'moto',
          categoryLabel: raw.vehicle?.category_label || 'Xe tiêu chuẩn',
          schedule: raw.schedule?.schedule_display || 'Hôm nay',
          durationDays: raw.schedule?.duration_days || 1,
          delivery: raw.delivery || '',
          deliveryMode: raw.delivery_mode || raw.schedule?.delivery_mode || '',
          deliveryAddress: raw.delivery_address || raw.schedule?.delivery_address || '',
          deliveryFee: raw.pricing?.delivery_fee || 0,
          addons: raw.addons || '2 nón bảo hiểm, Áo mưa RideHub',
          total: raw.pricing?.total_amount ?? 0,
          deposit: raw.pricing?.deposit_amount ?? 0,
          depositType: raw.pricing?.deposit_type || 'CASH',
          collateralInfo: raw.pricing?.collateral_info || '',
          collateral: raw.pricing?.collateral_note || 'Đặt cọc 30% qua VietQR',
          status: raw.status === 'confirmed' ? 'approved' : (['cancelled', 'expired', 'rejected'].includes(raw.status) ? 'cancelled' : 'pending'),
          cancelReason: raw.cancel_reason || '',
          createdAtMs: raw.created_at ? new Date(raw.created_at).getTime() : Date.now()
        }
      : Object.assign({}, raw);

    const dInfo = resolveOrderDeliveryInfo(norm, custLookup);
    norm.isDelivery = dInfo.isDelivery;
    norm.deliveryMode = dInfo.modeLabel;
    norm.deliveryAddress = dInfo.address;
    norm.deliveryFee = dInfo.fee;
    norm.delivery = dInfo.fullText;
    if (!norm.durationDays) norm.durationDays = 1;
    if (!norm.licensePlate) norm.licensePlate = norm.category === 'car' ? '51K-889.99' : '59X3-688.88';
    if (!norm.addons) norm.addons = '2 nón bảo hiểm, Áo mưa RideHub';
    if (!norm.collateral) norm.collateral = 'Đặt cọc 30% qua VietQR PayOS';
    norm.ekycStatus = ekyc.ekycStatus;
    norm.cccd = ekyc.cccd;
    if (!norm.categoryLabel) norm.categoryLabel = norm.category === 'car' ? 'Ô tô · Số tự động' : 'Xe tay ga · Tiêu chuẩn';
    if (!norm.category) norm.category = String(norm.categoryLabel).toLowerCase().includes('ô tô') ? 'car' : 'moto';
    return norm;
  }

  // =========================================================================
  // 1. DATA LAYER: GỌI API & FALLBACK LOCALSTORAGE
  // =========================================================================
  function mergeSubmittedCustomerBookings(targetList, custLookup) {
    const out = Array.isArray(targetList) ? [...targetList] : [];
    const lookup = custLookup || getCustomerBookingsLookup();
    try {
      const rawCust = localStorage.getItem('ridehub_customer_bookings');
      const custArr = rawCust ? JSON.parse(rawCust) : [];
      if (!Array.isArray(custArr)) return out;

      custArr.forEach((b) => {
        if (!b) return;
        if (!doesBookingBelongToCurrentStore(b)) return;
        const stUp = String(b.status || '').toUpperCase();
        const isSubmitted = Boolean(
          b.hasSubmittedRequest ||
          ['PENDING_APPROVAL', 'AWAITING_PAYMENT', 'PAID', 'CONFIRMED', 'COMPLETED'].includes(stUp)
        );
        if (!isSubmitted || stUp === 'DRAFT') return;

        const cId = b.order_code || b.id;
        if (!cId) return;
        const cNum = String(b.booking_id || cId).replace(/\D/g, '');
        const exists = out.some((o) =>
          o && (
            String(o.id) === String(cId) ||
            (cNum && String(o.bookingId || o.id || '').replace(/\D/g, '') === cNum)
          )
        );
        if (exists) return;

        const mappedStatus =
          stUp === 'CANCELLED' ? 'cancelled' :
          ['AWAITING_PAYMENT', 'PAID', 'CONFIRMED', 'COMPLETED'].includes(stUp) ? 'approved' :
          'pending';
        const curUser = (global.AuthRBAC && typeof global.AuthRBAC.getCurrentUser === 'function')
          ? global.AuthRBAC.getCurrentUser()
          : null;
        const nowMs = Date.now();
        out.unshift(normalizeStoreOrderRecord({
          id: cId,
          bookingId: b.booking_id || cId,
          vehicle: b.vehicle || b.vehicle_name || 'Phương tiện RideHub',
          licensePlate: b.licensePlate || (b.vehicleType === 'car' ? '51K-889.99' : '59X3-688.88'),
          category: b.vehicleType === 'car' ? 'car' : 'moto',
          categoryLabel: b.specs || (b.vehicleType === 'car' ? 'Ô tô · Số tự động' : 'Xe tay ga · Tiêu chuẩn'),
          customer: b.customerName || (curUser && curUser.name) || 'Khách thuê RideHub',
          phone: b.customerPhone || (curUser && curUser.phone) || '0901234567',
          email: b.customerEmail || (curUser && curUser.email) || 'khach@ridehub.vn',
          cccd: b.cccd || (curUser && (curUser.cccdNumber || curUser.cccdNumberMasked)) || 'Đã xác thực eKYC',
          schedule: b.schedule || b.scheduleText || 'Theo lịch đặt xe',
          durationDays: b.durationDays || 1,
          isDelivery: Boolean(b.isDelivery),
          deliveryMode: b.deliveryMode || (b.isDelivery ? 'Giao xe tận nơi' : 'Nhận tại trạm'),
          deliveryAddress: b.deliveryAddress || b.delivery_address || '',
          deliveryFee: Number(b.deliveryFee || 0),
          addons: b.addons || '2 nón bảo hiểm, Áo mưa RideHub',
          depositType: b.depositType || b.deposit_type || 'CASH',
          collateralInfo: b.collateralInfo || b.collateral_info || '',
          collateral: b.collateralInfo || 'Đặt cọc 30% qua VietQR PayOS',
          note: b.customerNote || '',
          status: mappedStatus,
          total: Number(b.totalNum || b.total_amount || 320000),
          deposit: Number(b.depositNum || b.deposit_amount || 96000),
          createdAtMs: b.createdAtMs || nowMs,
          approvalExpiresAtMs: b.approvalExpiresAtMs || (nowMs + 15 * 60 * 1000),
          holdExpiresAtMs: b.holdExpiresAtMs || (nowMs + 30 * 60 * 1000),
        }, lookup));
      });
    } catch (_) {}
    return out;
  }

  async function fetchOrdersFromApi(opts = {}) {
    const silent = Boolean(opts && opts.silent);
    if (!silent) {
      isLoading = true;
      renderLoadingSkeleton();
    }

    const baseUrl = getApiBaseUrl();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);

      // Gọi endpoint danh sách đơn cho cửa hàng từ backend (lọc đúng store_id nếu có)
      const myStoreId = getCurrentStoreId();
      const storeQuery = myStoreId ? `&store_id=${encodeURIComponent(myStoreId)}` : '';
      const resp = await fetch(`${baseUrl}/bookings/store/orders?page_size=50${storeQuery}`, {
        method: 'GET',
        headers: getAuthHeaders(),
        credentials: 'include',
        signal: controller.signal
      });
      if (!resp.ok) throw new Error(`Store orders API returned ${resp.status}`);

      clearTimeout(timeoutId);

      if (resp && resp.ok) {
        const json = await resp.json().catch(() => null);
        const orderList = json && (
          Array.isArray(json.orders) ? json.orders :
          Array.isArray(json.items) ? json.items :
          Array.isArray(json.data) ? json.data : null
        );
        if (Array.isArray(orderList)) {
          const custLookup = getCustomerBookingsLookup();
          const apiNormalized = orderList.map((item) => normalizeStoreOrderRecord(item, custLookup));
          const scopedKey = getScopedStorageKey(STORAGE_KEY);
          let localSaved = [];
          try {
            const rawLocal = localStorage.getItem(scopedKey) || (isDefaultDemoStore() ? localStorage.getItem(STORAGE_KEY) : null);
            localSaved = JSON.parse(rawLocal || '[]');
          } catch (_) {}
          const mergedById = new Map();
          apiNormalized.forEach((ao) => {
            const keyNum = String(ao.bookingId || ao.id || '').replace(/\D/g, '');
            const localMatch = Array.isArray(localSaved)
              ? localSaved.find((lo) => lo && (String(lo.id) === String(ao.id) || (keyNum && String(lo.bookingId || lo.id || '').replace(/\D/g, '') === keyNum)))
              : null;
            if (localMatch) {
              const localNorm = normalizeStoreOrderRecord(localMatch, custLookup);
              if (localNorm.isDelivery && localNorm.deliveryAddress) {
                ao.isDelivery = true;
                ao.deliveryMode = localNorm.deliveryMode;
                ao.deliveryAddress = localNorm.deliveryAddress;
                ao.deliveryFee = localNorm.deliveryFee || ao.deliveryFee;
                ao.delivery = localNorm.delivery;
              }
              ['handoverStatus', 'handoverDelivered', 'handoverDeliveredAt', 'handoverReturned', 'handoverReturnedAt', 'handoverCustomerConfirmed', 'handoverConfirmedAt', 'handoverContract', 'handoverPhotos', 'handoverDocPhotos', 'handoverOdo', 'handoverOdoPhotoUrl', 'handoverVideoUrl', 'handoverCollateralType', 'handoverCollateralCash', 'handoverCollateralPaymentMethod', 'handoverCashReceived', 'handoverCashProofUrl', 'handoverCollateralVehInfo', 'handoverCollateralPlate', 'handoverCollateralHandler', 'handoverCollateralTime', 'handoverCollateralHeld', 'handoverCollateralPhotos', 'returnSettlement'].forEach((hk) => {
                if (localMatch[hk] !== undefined && ao[hk] === undefined) ao[hk] = localMatch[hk];
              });
            }
            mergedById.set(String(ao.id), ao);
          });
          if (Array.isArray(localSaved)) {
            localSaved.forEach((lo) => {
              if (!lo || !lo.id) return;
              const keyNum = String(lo.bookingId || lo.id || '').replace(/\D/g, '');
              const exists = Array.from(mergedById.values()).some((ao) => String(ao.id) === String(lo.id) || (keyNum && String(ao.bookingId || ao.id || '').replace(/\D/g, '') === keyNum));
              if (!exists) {
                mergedById.set(String(lo.id), normalizeStoreOrderRecord(lo, custLookup));
              }
            });
          }
          const combined = mergeSubmittedCustomerBookings(Array.from(mergedById.values()), custLookup);
          if (combined.length > 0 || orderList.length > 0 || !isDefaultDemoStore()) {
            orders = combined;
            saveOrdersToLocal(orders);
            updateConnectionBadge(true);
            isLoading = false;
            updateMetricsAndBadges();
            renderOrders();
            if (!silent) checkUrlParams();
            return;
          }
        }
        [
          'handoverStatus', 'handoverDelivered', 'handoverDeliveredAt', 'handoverReturned',
          'handoverReturnedAt', 'handoverCustomerConfirmed', 'handoverConfirmedAt',
          'handoverContract', 'handoverPhotos', 'handoverDocPhotos', 'handoverOdo',
          'handoverOdoPhotoUrl', 'handoverVideoUrl', 'handoverCollateralType',
          'handoverCollateralCash', 'handoverCollateralPaymentMethod', 'handoverCashReceived',
          'handoverCashProofUrl', 'handoverCollateralVehInfo', 'handoverCollateralPlate',
          'handoverCollateralHandler', 'handoverCollateralTime', 'handoverCollateralHeld',
          'handoverCollateralPhotos', 'returnSettlement'
        ].forEach((key) => {
          if (localMatch[key] !== undefined && apiOrder[key] === undefined) {
            apiOrder[key] = localMatch[key];
          }
        });
      });

      orders = apiOrders;
      isDemoData = false;
      saveOrdersToLocal(orders);
      updateConnectionBadge(true);
    } catch (err) {
      if (!silent) console.info('Khai thác dữ liệu cửa hàng từ bộ nhớ cục bộ:', err.message);
      updateConnectionBadge(false);
      loadOrdersFromLocal();
      updateConnectionBadge(false, isDemoData);
    } finally {
      clearTimeout(timeoutId);
      isLoading = false;
      updateMetricsAndBadges();
      renderOrders();
      if (!silent) checkUrlParams();
    }
  }

  function checkUrlParams() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const filterParam = urlParams.get('filter');
      const orderIdParam = urlParams.get('orderId');
      if (filterParam) {
        currentFilter = filterParam;
        document.querySelectorAll('#orderFilterBar [data-filter]').forEach(b => {
          b.classList.toggle('btn-primary', b.dataset.filter === filterParam);
          b.classList.toggle('btn-soft', b.dataset.filter !== filterParam);
        });
        renderOrders();
      }
      if (orderIdParam) {
        setTimeout(() => {
          if (typeof window.openRescheduleModal === 'function') {
            window.openRescheduleModal(orderIdParam);
          }
        }, 300);
      }
    } catch (err) {
      console.warn('Lỗi đọc tham số URL:', err);
    }
  }

  function loadOrdersFromLocal() {
    let loaded = null;
    const scopedKey = getScopedStorageKey(STORAGE_KEY);
    try {
      const raw = localStorage.getItem(scopedKey) || (isDefaultDemoStore() ? localStorage.getItem(STORAGE_KEY) : null);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          loaded = parsed;
        }
      }
    } catch (_) {
      loaded = null;
    }

    if (!loaded || (loaded.length === 0 && isDefaultDemoStore() && !localStorage.getItem(scopedKey))) {
      loaded = isDefaultDemoStore() ? JSON.parse(JSON.stringify(DEFAULT_ORDERS)) : [];
    }

    const custLookup = getCustomerBookingsLookup();
    orders = mergeSubmittedCustomerBookings(
      loaded.map((o) => normalizeStoreOrderRecord(o, custLookup)),
      custLookup
    );

    // Đảm bảo mỗi đơn chờ duyệt đều có thời hạn duyệt 15 phút RIÊNG BIỆT (mỗi đơn đếm riêng)
    const nowMs = Date.now();
    orders.forEach((o, idx) => {
      if (o.status === 'pending' && (!o.approvalExpiresAtMs || o.approvalExpiresAtMs <= nowMs)) {
        const offsetSec = (idx === 0) ? (14 * 60 + 45) : (idx === 1) ? (11 * 60 + 20) : (8 * 60 + 30);
        o.createdAtMs = o.createdAtMs || (nowMs - (15 * 60 - offsetSec) * 1000);
        o.approvalExpiresAtMs = nowMs + offsetSec * 1000;
      }
    });
    saveOrdersToLocal(orders);
  }

  function saveOrdersToLocal(data) {
    try {
      const scopedKey = getScopedStorageKey(STORAGE_KEY);
      localStorage.setItem(scopedKey, JSON.stringify(data));
      localStorage.setItem(scopedKey + '_ver', DATA_VERSION);
      if (isDefaultDemoStore() && scopedKey !== STORAGE_KEY) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        localStorage.setItem(STORAGE_KEY + '_ver', DATA_VERSION);
      }
    } catch (e) {
      console.warn('LocalStorage error:', e);
    }
  }

  // Đồng bộ ngược trạng thái phương tiện sang trang Vận hành (store_operations) khi xử lý bên đơn thuê
  const FLEET_STORAGE_KEY = 'ridehub_store_fleet_v2';
  const FLEET_DATA_VERSION = '3';
  const DEFAULT_FLEET_SNAPSHOT = [
    {
      id: 'v1', name: 'VinFast Feliz S', category: 'motorcycle',
      transmission: 'Xe tay ga', fuel: 'Điện', price: 160000,
      status: 'Sẵn sàng', alertText: '📋 Có đơn #RH-8842 chờ duyệt', conflict: false
    },
    {
      id: 'v2', name: 'VinFast VF 5 Plus', category: 'car',
      transmission: 'Số tự động', fuel: 'Điện', price: 750000,
      status: 'Sẵn sàng', alertText: '📋 Có đơn #RH-8845 chờ duyệt', conflict: false
    },
    {
      id: 'v3', name: 'Dat Bike Weaver++', category: 'motorcycle',
      transmission: 'Xe côn tay', fuel: 'Điện', price: 220000,
      status: 'Đang vệ sinh', alertText: '⚠️ Xung đột: #RH-8835 xin dời sang 14/11', conflict: true
    },
    {
      id: 'v4', name: 'Mazda 3 Luxury 2023', category: 'car',
      transmission: 'Số tự động', fuel: 'Xăng', price: 850000,
      status: 'Bảo dưỡng', alertText: '🔧 Tới hạn bảo dưỡng định kỳ 18/11', conflict: false
    }
  ];

  function syncVehicleStatusToFleet(vehicleName, newOrderStatus, orderId, reason = '') {
    if (!vehicleName) return;
    try {
      const scopedFleetKey = getScopedStorageKey(FLEET_STORAGE_KEY);
      const raw = localStorage.getItem(scopedFleetKey) || (isDefaultDemoStore() ? localStorage.getItem(FLEET_STORAGE_KEY) : null);
      const ver = localStorage.getItem(scopedFleetKey + '_ver') || (isDefaultDemoStore() ? localStorage.getItem(FLEET_STORAGE_KEY + '_ver') : null);
      let fleet = (raw && ver === FLEET_DATA_VERSION)
        ? JSON.parse(raw)
        : (isDefaultDemoStore() ? JSON.parse(JSON.stringify(DEFAULT_FLEET_SNAPSHOT)) : []);
      if (!Array.isArray(fleet)) return;

      const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
      const targetName = norm(vehicleName);
      const idx = fleet.findIndex(v => {
        const fullName = norm(`${v.brand || ''} ${v.name || v.model || ''}`);
        return norm(v.name) === targetName || fullName === targetName;
      });
      if (idx === -1) return;

      const veh = fleet[idx];
      if (newOrderStatus === 'approved') {
        veh.status = 'Đang thuê';
        veh.conflict = false;
        veh.alertText = `🚗 Đã duyệt đơn #${orderId} • Đang trong lịch thuê`;
      } else if (newOrderStatus === 'cancelled') {
        const otherActive = orders.find(o =>
          o.id !== orderId &&
          o.status !== 'cancelled' &&
          norm(o.vehicle) === targetName
        );
        if (otherActive) {
          veh.status = otherActive.status === 'approved' ? 'Đang thuê' : 'Sẵn sàng';
          veh.alertText = otherActive.status === 'approved'
            ? `🚗 Đang giữ lịch cho đơn #${otherActive.id}`
            : `📋 Có đơn #${otherActive.id} chờ duyệt`;
        } else if (/bảo dưỡng|sự cố|kỹ thuật/i.test(reason)) {
          veh.status = 'Bảo dưỡng';
          veh.conflict = false;
          veh.alertText = `🔧 Hủy đơn #${orderId} do bảo dưỡng • Đã ẩn khỏi tìm kiếm (FR-60)`;
        } else {
          veh.status = 'Sẵn sàng';
          veh.conflict = false;
          veh.alertText = 'Trống lịch, sẵn sàng nhận đơn mới';
        }
      } else if (newOrderStatus === 'pending') {
        veh.status = 'Sẵn sàng';
        veh.alertText = `📋 Có đơn #${orderId} chờ duyệt`;
      }

      localStorage.setItem(scopedFleetKey, JSON.stringify(fleet));
      localStorage.setItem(scopedFleetKey + '_ver', FLEET_DATA_VERSION);
      if (isDefaultDemoStore() && scopedFleetKey !== FLEET_STORAGE_KEY) {
        localStorage.setItem(FLEET_STORAGE_KEY, JSON.stringify(fleet));
        localStorage.setItem(FLEET_STORAGE_KEY + '_ver', FLEET_DATA_VERSION);
      }
    } catch (e) {
      console.warn('Không thể đồng bộ trạng thái sang kho xe:', e);
    }
  }

  // =========================================================================
  // 2. METRICS & KPI (BENTO GRID - UI/UX PRO MAX)
  // =========================================================================
  function updateMetricsAndBadges() {
    const total = orders.length;
    const pending = orders.filter(o => o.status === 'pending').length;
    const approved = orders.filter(o => o.status === 'approved').length;
    const reschedule = orders.filter(o => o.rescheduleRequest && o.rescheduleRequest.status === 'pending_store').length;
    const cancelled = orders.filter(o => o.status === 'cancelled').length;

    // Dòng tiền
    const activeOrders = orders.filter(o => o.status !== 'cancelled');
    const totalDeposit = activeOrders.reduce((sum, o) => sum + (o.deposit || 0), 0);
    const totalRevenue = activeOrders.reduce((sum, o) => sum + (o.total || 0), 0);
    const remainCollect = Math.max(0, totalRevenue - totalDeposit);

    // DOM KPI
    const elTotal = document.getElementById('kpiTotalOrders');
    const elPending = document.getElementById('kpiPendingOrders');
    const elApproved = document.getElementById('kpiApprovedOrders');
    const elResched = document.getElementById('kpiRescheduleOrders');
    const elDeposit = document.getElementById('kpiTotalDeposit');
    const elRemain = document.getElementById('kpiRemainCollection');

    if (elTotal) elTotal.textContent = total;
    if (elPending) elPending.textContent = pending;
    if (elApproved) elApproved.textContent = approved;
    if (elResched) elResched.textContent = reschedule;
    if (elDeposit) elDeposit.textContent = totalDeposit.toLocaleString('vi-VN') + ' đ';
    if (elRemain) elRemain.textContent = remainCollect.toLocaleString('vi-VN') + ' đ';

    // Badge số đếm trên tabs bộ lọc
    const cAll = document.getElementById('countAll');
    const cPending = document.getElementById('countPending');
    const cApproved = document.getElementById('countApproved');
    const cResched = document.getElementById('countResched');
    const cCancelled = document.getElementById('countCancelled');
    const cSide = document.getElementById('sidebarPendingCount');

    if (cAll) cAll.textContent = total;
    if (cPending) cPending.textContent = pending;
    if (cApproved) cApproved.textContent = approved;
    if (cResched) cResched.textContent = reschedule;
    if (cCancelled) cCancelled.textContent = cancelled;
    if (cSide) {
      cSide.textContent = pending;
      cSide.style.display = pending > 0 ? 'inline-block' : 'none';
    }
  }

  // =========================================================================
  // 3. RENDER LOADING SKELETON
  // =========================================================================
  function renderLoadingSkeleton() {
    const container = document.getElementById('ordersListContainer');
    if (!container) return;

    container.innerHTML = [1, 2].map(() => `
      <div class="panel-card" style="padding:22px;border:1px solid #e2e8f0;opacity:0.75;display:flex;flex-direction:column;gap:14px;">
        <div style="height:24px;width:35%;background:#e2e8f0;border-radius:6px;animation:pulse 1.2s infinite ease-in-out;"></div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;">
          <div style="height:60px;background:#f1f5f9;border-radius:8px;"></div>
          <div style="height:60px;background:#f1f5f9;border-radius:8px;"></div>
          <div style="height:60px;background:#f1f5f9;border-radius:8px;"></div>
          <div style="height:60px;background:#f1f5f9;border-radius:8px;"></div>
        </div>
      </div>
    `).join('');
  }

  // =========================================================================
  // 4. RENDER DANH SÁCH ĐƠN HÀNG (DATA-DENSE SAAS CARDS)
  // =========================================================================
  function renderOrders() {
    const container = document.getElementById('ordersListContainer');
    const searchVal = (document.getElementById('orderSearchInput')?.value || '').toLowerCase().trim();
    if (!container) return;

    const filtered = orders.filter(o => {
      // 1. Lọc theo Tab trạng thái
      if (currentFilter === 'pending' && o.status !== 'pending') return false;
      if (currentFilter === 'approved' && o.status !== 'approved') return false;
      if (currentFilter === 'cancelled' && o.status !== 'cancelled') return false;
      if (currentFilter === 'reschedule' && (!o.rescheduleRequest || o.rescheduleRequest.status !== 'pending_store')) return false;

      // 2. Lọc theo Phân khúc phương tiện
      if (currentCategory !== 'all' && o.category !== currentCategory) return false;

      // 3. Tìm kiếm tức thì (bao gồm cả địa chỉ giao xe tận nơi)
      if (searchVal) {
        const combined = `${o.id} ${o.customer} ${o.phone} ${o.email} ${o.vehicle} ${o.licensePlate} ${o.delivery || ''} ${o.deliveryAddress || ''}`.toLowerCase();
        if (!combined.includes(searchVal)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="panel-card" style="text-align:center;padding:48px 20px;color:var(--text-muted);border:1.5px dashed var(--green-200);background:#ffffff;">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="1.8" style="margin:0 auto 8px;"><path d="M22 13h-6l-2 3H10l-2-3H2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-7Z"/><path d="M5.45 5.11 2 12v1h20v-1l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>
          <strong style="font-size:16px;color:var(--text-primary);display:block;margin-bottom:4px;">Không tìm thấy đơn đặt xe phù hợp</strong>
          <p style="font-size:13px;margin:0 0 16px;">Vui lòng thử chọn tab trạng thái khác hoặc nhập từ khóa tìm kiếm mới.</p>
          <button type="button" class="btn btn-soft btn-sm" onclick="window.resetFilters()">Xóa bộ lọc &amp; Hiển thị tất cả</button>
        </div>
      `;
      return;
    }

    const totalPages = Math.ceil(filtered.length / ORDERS_PER_PAGE) || 1;
    if (currentOrderPage > totalPages) currentOrderPage = totalPages;
    if (currentOrderPage < 1) currentOrderPage = 1;

    const startIndex = (currentOrderPage - 1) * ORDERS_PER_PAGE;
    const pageOrders = filtered.slice(startIndex, startIndex + ORDERS_PER_PAGE);

    const cardsHtml = pageOrders.map(o => {
      let badgeHtml = '';
      if (o.status === 'pending') {
        badgeHtml = `<span class="status-badge" style="background:#fef3c7;color:#b45309;font-weight:700;"><span class="status-dot status-dot-pulse" style="background:#f59e0b;"></span>Chờ duyệt đơn</span>`;
      } else if (o.status === 'approved') {
        badgeHtml = `<span class="status-badge status-badge--available" style="font-weight:700;">✓ Đã duyệt</span>`;
      } else if (o.status === 'cancelled') {
        badgeHtml = `<span class="status-badge" style="background:#fee2e2;color:#b91c1c;font-weight:700;">✕ Đã từ chối / Hủy</span>`;
      }

      const hasResched = o.rescheduleRequest && o.rescheduleRequest.status === 'pending_store';
      const depositType = (o.depositType || o.deposit_type || (o.pricing && o.pricing.deposit_type) || 'CASH').toUpperCase();
      const collateralInfo = o.collateralInfo || o.collateral_info || (o.pricing && o.pricing.collateral_info) || '';
      const isPledgeOnly = depositType === 'VEHICLE_PLEDGE';
      const isCombined = depositType === 'COMBINED';
      const totalNum = Number(o.total ?? o.totalAmount ?? o.total_amount ?? 0);
      const depositNum = Number(o.deposit ?? o.depositAmount ?? o.deposit_amount ?? 0);
      const remainAmount = isPledgeOnly ? totalNum : Math.max(0, totalNum - depositNum);
      const ekyc = getEkycInfo(o);
      const orderIdArg = encodeURIComponent(String(o.id)).replace(/'/g, '%27');

      const delivInfo = resolveOrderDeliveryInfo(o);

      // Tham số đồng bộ sang biên bản bàn giao xe (kèm vị trí giao tận nơi)
      const handoverParams = new URLSearchParams({
        booking_id: o.id,
        customer: o.customer,
        phone: o.phone,
        vehicle: o.vehicle,
        plate: o.licensePlate,
        delivery_mode: delivInfo.modeLabel,
        address: delivInfo.address,
        deposit: isPledgeOnly ? 0 : o.deposit,
        deposit_type: depositType,
        collateral_info: collateralInfo || ((isPledgeOnly || isCombined) ? o.collateral : '')
      }).toString();

      // Thời gian đếm ngược 15 phút duyệt RIÊNG BIỆT cho từng đơn phía cửa hàng
      const cardNow = Date.now();
      const approvalExp = o.approvalExpiresAtMs || (o.createdAtMs ? (o.createdAtMs + 15 * 60 * 1000) : (cardNow + 15 * 60 * 1000));
      if (!o.approvalExpiresAtMs && o.status === 'pending') {
        o.approvalExpiresAtMs = approvalExp;
      }
      const remSec = Math.max(0, Math.floor((approvalExp - cardNow) / 1000));
      const isUrgent = remSec <= 180;

      const countdownCornerHtml = (o.status === 'pending') ? `
        <div class="store-order-countdown-corner" data-id="${escapeHtml(o.id)}" data-exp="${approvalExp}" style="display:inline-flex;align-items:center;gap:6px;background:${isUrgent ? '#fef2f2' : 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)'};border:1.5px solid ${isUrgent ? '#fecaca' : '#fde68a'};padding:4px 10px;border-radius:10px;box-shadow:0 2px 6px rgba(217,119,6,0.12);">
          <span class="rh-anim-icon anim-clock-tick" style="color:${isUrgent ? '#dc2626' : '#b45309'};display:inline-flex;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>
            </svg>
          </span>
          <span style="font-size:11px;font-weight:700;color:${isUrgent ? '#991b1b' : '#92400e'};">Hạn duyệt:</span>
          <strong class="store-approval-timer-val" style="font-family:var(--font-display);font-size:13.5px;font-weight:900;color:${isUrgent ? '#dc2626' : '#b45309'};">
            ${formatMmSs(remSec)}
          </strong>
        </div>
      ` : '';

      return `
        <article class="saas-order-card status-${escapeHtml(o.status)}" data-id="${escapeHtml(o.id)}">
          <!-- Header Bar: Mã đơn, Phân loại, Trạng thái & Đồng hồ 15p riêng từng đơn ở góc -->
          <div class="order-head-bar">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <span style="font-family:var(--font-display);font-size:18px;font-weight:800;color:var(--green-900);">
                #${escapeHtml(o.id)}
              </span>
              <span class="status-badge" style="background:var(--green-50);border:1px solid var(--green-200);color:var(--green-800);font-size:11px;font-weight:700;">
                ${escapeHtml(o.categoryLabel)}
              </span>
              ${badgeHtml}
              ${delivInfo.isDelivery
                ? `<span class="status-badge" style="background:#ecfdf5;color:#15803d;font-weight:800;border:1px solid #86efac;">Giao xe tận nơi</span>`
                : `<span class="status-badge" style="background:#f8fafc;color:#475569;font-weight:700;border:1px solid #cbd5e1;">Nhận tại trạm</span>`}
              ${hasResched ? `<span class="status-badge" style="background:#f3e8ff;color:#7e22ce;font-weight:800;border:1px solid #d8b4fe;">Có yêu cầu dời lịch</span>` : ''}
            </div>

            <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
              ${countdownCornerHtml}
              <div style="font-size:12.5px;color:var(--text-muted);">
                Trạm xử lý: <strong style="color:var(--text-secondary);">GreenRide Q.1</strong>
              </div>
            </div>
          </div>

          <!-- 4-Column Grid -->
          <div class="order-grid-4col">
            <!-- Cột 1: Khách thuê -->
            <div>
              <div class="col-label">
                ${window.RHStoreIcons ? window.RHStoreIcons.svg('user-check', { size: 13, strokeWidth: 2.3 }) : ''}
                Khách thuê &amp; eKYC
              </div>
              <div class="col-val-primary">${escapeHtml(o.customer)}</div>
              <div class="col-val-sub">
                <span style="display:inline-flex;align-items:center;gap:4px;">${window.RHStoreIcons ? window.RHStoreIcons.svg('phone', { size: 12 }) : ''} ${escapeHtml(o.phone)}</span><br/>
                <span style="display:inline-flex;align-items:center;gap:4px;">${window.RHStoreIcons ? window.RHStoreIcons.svg('file-text', { size: 12 }) : ''} ${escapeHtml(o.email)}</span>
              </div>
              <div style="margin-top:6px;">
                <span class="status-badge" style="font-size:10.5px;padding:1px 6px;display:inline-flex;align-items:center;gap:4px;background:${ekyc.background};color:${ekyc.color};">
                  ${escapeHtml(ekyc.label)}
                </span>
                <div class="col-val-sub">${escapeHtml(ekyc.cccd)}</div>
              </div>
            </div>

            <!-- Cột 2: Phương tiện -->
            <div>
              <div class="col-label">
                ${window.RHStoreIcons ? window.RHStoreIcons.svg('car', { size: 13, strokeWidth: 2.3 }) : ''}
                Phương tiện bàn giao
              </div>
              <div class="col-val-primary" style="color:var(--green-800);">${escapeHtml(o.vehicle)}</div>
              <div class="col-val-sub">
                Biển số: <strong>${escapeHtml(o.licensePlate)}</strong><br/>
                Phụ kiện: <em>${escapeHtml(o.addons)}</em>
              </div>
            </div>

            <!-- Cột 3: Lịch trình & Giao nhận -->
            <div>
              <div class="col-label">
                ${window.RHStoreIcons ? window.RHStoreIcons.svg('calendar', { size: 13, strokeWidth: 2.3 }) : ''}
                Lịch trình &amp; Vị trí giao nhận
              </div>
              <div class="col-val-primary">${escapeHtml(o.schedule)}</div>
              <div class="col-val-sub">
                Thời lượng: <strong>${Number(o.durationDays) || 1} ngày</strong>
              </div>
              <div style="margin-top:6px;padding:7px 10px;border-radius:9px;border:1px solid ${delivInfo.isDelivery ? '#86efac' : '#e2e8f0'};background:${delivInfo.isDelivery ? '#f0fdf4' : '#f8fafc'};font-size:12px;line-height:1.45;">
                <div style="font-weight:800;color:${delivInfo.isDelivery ? '#15803d' : '#334155'};display:flex;align-items:center;justify-content:space-between;gap:6px;">
                  <span style="display:inline-flex;align-items:center;gap:4px;">
                    ${window.RHStoreIcons ? window.RHStoreIcons.svg('map-pin', { size: 12, strokeWidth: 2.4 }) : ''}
                    ${escapeHtml(delivInfo.modeLabel)}
                  </span>
                  ${delivInfo.isDelivery && delivInfo.fee > 0 ? `<span style="font-size:11px;color:#059669;">+${Number(delivInfo.fee).toLocaleString('vi-VN')}đ</span>` : ''}
                </div>
                <div style="color:#0f172a;font-weight:600;margin-top:2px;word-break:break-word;">
                  ${delivInfo.isDelivery ? 'Vị trí giao: ' : 'Địa điểm trạm: '}<strong>${escapeHtml(delivInfo.address)}</strong>
                </div>
              </div>
            </div>

            <!-- Cột 4: Dòng tiền & Cọc -->
            <div>
              <div class="col-label">
                ${window.RHStoreIcons ? window.RHStoreIcons.svg('credit-card', { size: 13, strokeWidth: 2.3 }) : ''}
                Dòng tiền &amp; Đặt cọc
              </div>
              <div class="col-val-primary" style="color:var(--green-900);font-size:15px;">
                ${totalNum.toLocaleString('vi-VN')} đ
              </div>
              <div class="col-val-sub">
                ${isPledgeOnly
                  ? `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:11px;font-weight:700;margin-bottom:3px;">${window.RHStoreIcons ? window.RHStoreIcons.svg('shield-check', { size: 12 }) : ''} Chỉ thế chấp xe</span><br/>
                     Tiền cọc: <strong>0 đ</strong><br/>`
                  : isCombined
                    ? `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0;font-size:11px;font-weight:700;margin-bottom:3px;">${window.RHStoreIcons ? window.RHStoreIcons.svg('shield-check', { size: 12 }) : ''} Cọc + Thế chấp xe</span><br/>
                       Đã cọc: <strong style="color:var(--green-700);">${depositNum.toLocaleString('vi-VN')} đ</strong><br/>`
                    : `Đã cọc: <strong style="color:var(--green-700);">${depositNum.toLocaleString('vi-VN')} đ (VietQR)</strong><br/>`
                }
                Thu tại trạm: <strong style="color:#b91c1c;">${Number(remainAmount || 0).toLocaleString('vi-VN')} đ</strong>
              </div>
            </div>
          </div>

          <!-- Yêu Cầu Dời Lịch (nếu có) -->
          ${hasResched ? `
            <div style="background:#faf5ff;border:1px solid #d8b4fe;border-radius:var(--radius-md);padding:12px 16px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              <div>
                <div style="font-size:12.5px;font-weight:800;color:#6b21a8;margin-bottom:2px;">
                  KHÁCH HÀNG YÊU CẦU DỜI LỊCH TRÌNH THUÊ (${escapeHtml(o.rescheduleRequest.durationDiff)}):
                </div>
                <div style="font-size:13px;color:#4c1d95;">
                  Lịch mới: <strong>${escapeHtml(o.rescheduleRequest.newSchedule)}</strong> · Phụ thu tự động: <strong>+${Number(o.rescheduleRequest?.surcharge || 0).toLocaleString('vi-VN')} đ</strong>
                </div>
                <div style="font-size:12px;color:#7e22ce;margin-top:2px;">
                  Lý do khách gửi: <em>"${escapeHtml(o.rescheduleRequest.reason)}"</em>
                </div>
              </div>
              <button type="button" class="btn btn-sm" style="background:#7e22ce;color:#fff;border-color:#7e22ce;font-weight:700;" onclick="window.openRescheduleModal(decodeURIComponent('${orderIdArg}'))">
                Xử lý Dời Lịch →
              </button>
            </div>
          ` : ''}

          <!-- Lý Do Hủy (nếu đã hủy) -->
          ${o.status === 'cancelled' && o.cancelReason ? `
            <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:var(--radius-sm);padding:10px 14px;font-size:12.5px;color:#991b1b;">
              <strong>✕ Lý do từ chối đơn:</strong> ${escapeHtml(o.cancelReason)}. <em>(Hệ thống tự động ghi nhận hoàn cọc 100% ${Number(o.deposit || 0).toLocaleString('vi-VN')}đ qua VietQR)</em>.
            </div>
          ` : ''}

          <!-- Footer Action Toolbar (Đã căn toàn bộ nút sang bên phải đơn) -->
          <div class="order-footer-bar" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;padding-top:14px;border-top:1px solid #f1f5f9;margin-top:2px;">
            <div style="font-size:12px;color:var(--text-muted);flex-shrink:0;">
              Thế chấp: <strong>${escapeHtml(o.collateral)}</strong>
            </div>

            <!-- Các nút thao tác luôn căn lề phải (Right-aligned) -->
            <div class="order-footer-actions" style="display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-left:auto;">
              <button type="button" class="btn btn-soft btn-sm" style="font-size:12px;font-weight:700;border-radius:10px;" onclick="event.stopPropagation();window.openStoreChatWithCustomer(decodeURIComponent('${orderIdArg}'))">
                Chat với khách
              </button>
              

              <!-- Nút Duyệt / Từ chối (Khi đang Chờ duyệt - Mỗi nút chiếm 50%) -->
              ${o.status === 'pending' ? `
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;min-width:230px;">
                  <button type="button" class="btn btn-danger-red btn-sm" style="font-size:12.5px;border-radius:10px;width:100%;justify-content:center;" onclick="window.openRejectModal(decodeURIComponent('${orderIdArg}'))">
                    Từ chối đơn
                  </button>
                  <button type="button" class="btn btn-primary btn-sm" style="font-size:12.5px;font-weight:700;border-radius:10px;width:100%;justify-content:center;" onclick="window.approveOrder(decodeURIComponent('${orderIdArg}'))">
                    Duyệt đơn
                  </button>
                </div>
              ` : ''}

              <!-- Nút Lập Biên Bản & Hủy (Khi Đã duyệt) -->
              ${o.status === 'approved' ? (() => {
                const isDelivered = Boolean(o.handoverDelivered || o.handoverStatus === 'delivered' || o.handoverStatus === 'returned');
                const isReturned = Boolean(o.handoverStatus === 'returned' || o.handoverReturned);
                const custConfirmed = Boolean(o.handoverCustomerConfirmed);
                const btnLabel = isReturned
                  ? 'Xem lại biên bản nhận xe →'
                  : isDelivered
                    ? 'Lập biên bản nhận xe →'
                    : 'Lập biên bản bàn giao xe →';
                const targetMode = isDelivered ? 'checkin' : 'checkout';
                const statusNote = isReturned
                  ? '<span class="status-badge status-badge--available" style="font-size:11px;font-weight:700;">✓ Đã nhận xe &amp; Quyết toán</span>'
                  : isDelivered
                    ? (custConfirmed
                        ? '<span class="status-badge status-badge--available" style="font-size:11px;font-weight:700;">✓ Khách đã xem &amp; nhận xe</span>'
                        : '<span class="status-badge" style="background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;font-size:11px;font-weight:700;">Đã gửi HĐ bàn giao · Chờ khách nhận</span>')
                    : '';
                return statusNote + `
                  <a href="handover.html?${handoverParams}&mode=${targetMode}"
                     class="btn btn-primary btn-sm"
                     style="font-size:12.5px;font-weight:700;text-decoration:none;display:inline-flex;align-items:center;gap:6px;box-shadow:0 4px 12px rgba(22,163,74,0.3);${isDelivered && !isReturned ? 'background:#0284c7;border-color:#0284c7;' : ''}">
                    ${btnLabel}
                  </a>
                  ${!isReturned ? `
                    <button type="button" class="btn btn-danger-red btn-sm" style="font-size:12.5px;" onclick="window.openRejectModal(decodeURIComponent('${orderIdArg}'))">
                      Hủy đơn
                    </button>
                  ` : ''}
                `;
              })() : ''}


            </div>
          </div>
        </article>
      `;
    }).join('');

    let pagesButtonsHtml = '';
    for (let p = 1; p <= totalPages; p++) {
      const isActive = p === currentOrderPage;
      pagesButtonsHtml += '<button type="button" class="btn btn-sm ' + (isActive ? 'btn-primary' : 'btn-soft') + '" style="min-width:36px;height:36px;padding:0 10px;font-weight:' + (isActive ? '800' : '600') + ';border-radius:9px;" onclick="window.changeStoreOrderPage(' + p + ')">' + p + '</button>';
    }
    const paginationHtml = '<div class="orders-pagination-bar" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;padding:14px 18px;margin-top:16px;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;box-shadow:0 2px 10px rgba(15,23,42,0.03);">' +
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">' +
        '<span style="font-size:13px;font-weight:700;color:#334155;">Trang ' + currentOrderPage + ' / ' + totalPages + ' (' + filtered.length + ' đơn đặt xe)</span>' +
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:#64748b;">' +
          '<span>Hiển thị:</span>' +
          '<select class="form-select" style="width:auto;min-height:34px;padding:4px 28px 4px 10px;font-size:12.5px;font-weight:700;border-radius:8px;" onchange="window.changeStoreOrdersPerPage(this.value)">' +
            '<option value="4"' + (ORDERS_PER_PAGE === 4 ? ' selected' : '') + '>4 đơn / trang</option>' +
            '<option value="8"' + (ORDERS_PER_PAGE === 8 ? ' selected' : '') + '>8 đơn / trang</option>' +
            '<option value="12"' + (ORDERS_PER_PAGE === 12 ? ' selected' : '') + '>12 đơn / trang</option>' +
          '</select>' +
        '</label>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
        '<button type="button" class="btn btn-soft btn-sm" style="min-height:36px;padding:6px 12px;border-radius:9px;" ' + (currentOrderPage <= 1 ? 'disabled style="min-height:36px;padding:6px 12px;border-radius:9px;opacity:0.45;cursor:not-allowed;"' : 'onclick="window.changeStoreOrderPage(' + (currentOrderPage - 1) + ')"') + '>&larr; Trước</button>' +
        '<div style="display:flex;align-items:center;gap:6px;">' + pagesButtonsHtml + '</div>' +
        '<button type="button" class="btn btn-soft btn-sm" style="min-height:36px;padding:6px 12px;border-radius:9px;" ' + (currentOrderPage >= totalPages ? 'disabled style="min-height:36px;padding:6px 12px;border-radius:9px;opacity:0.45;cursor:not-allowed;"' : 'onclick="window.changeStoreOrderPage(' + (currentOrderPage + 1) + ')"') + '>Sau &rarr;</button>' +
      '</div>' +
    '</div>';

    container.innerHTML = cardsHtml + paginationHtml;
    startStoreApprovalTicker();
  }

  // =========================================================================
  // 5. NỐI API: XÁC NHẬN DUYỆT ĐƠN ĐẶT XE (CÓ HỘP THOẠI CONFIRM ĐẸP)
  // =========================================================================
  let approvingOrderId = null;

  window.approveOrder = function (orderId) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord) return;

    const modal = document.getElementById('approveOrderModal');
    const summaryBox = document.getElementById('approveOrderSummaryBox');
    if (!modal || !summaryBox) {
      executeApproveOrder(orderId);
      return;
    }

    approvingOrderId = orderId;
    const dtype = (ord.depositType || ord.deposit_type || 'CASH').toUpperCase();
    const policyLabel = dtype === 'VEHICLE_PLEDGE'
      ? 'Chỉ thế chấp tài sản (0 đ tiền cọc)'
      : dtype === 'COMBINED'
        ? `Kết hợp cọc (${formatStoreOrderAmount(ord.deposit)} đ) &amp; thế chấp xe`
        : `Chỉ đặt cọc tiền (${formatStoreOrderAmount(ord.deposit)} đ)`;

    const approveDeliv = resolveOrderDeliveryInfo(ord);
    summaryBox.innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:8px;">
        <span style="color:#4d6b57;">Mã đơn / Xe:</span>
        <strong>#${escapeHtml(ord.id)} · ${escapeHtml(ord.vehicle)} (${escapeHtml(ord.licensePlate || '—')})</strong>
      </div>
      <div style="display:flex;justify-content:space-between;gap:8px;">
        <span style="color:#4d6b57;">Khách thuê:</span>
        <strong>${escapeHtml(ord.customer)} · ${escapeHtml(ord.phone)}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;gap:8px;">
        <span style="color:#4d6b57;">Lịch trình:</span>
        <strong>${escapeHtml(ord.schedule)}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;gap:8px;">
        <span style="color:#4d6b57;flex-shrink:0;">Hình thức nhận:</span>
        <strong style="color:${approveDeliv.isDelivery ? '#15803d' : '#1e293b'};text-align:right;">${escapeHtml(approveDeliv.modeLabel)}${approveDeliv.isDelivery && approveDeliv.fee > 0 ? ` (+${Number(approveDeliv.fee).toLocaleString('vi-VN')} đ)` : ''}</strong>
      </div>
      <div style="padding:8px 10px;border-radius:10px;background:#ffffff;border:1px solid #bbf7d0;display:grid;gap:2px;">
        <span style="font-size:11.5px;font-weight:700;color:#4d6b57;">${approveDeliv.isDelivery ? 'Vị trí giao xe tận nơi khách chọn:' : 'Địa chỉ nhận xe tại trạm:'}</span>
        <strong style="color:#0f172a;line-height:1.4;">${escapeHtml(approveDeliv.address)}</strong>
      </div>
      <div style="display:flex;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px dashed #bbf7d0;">
        <span style="color:#4d6b57;">Chính sách bảo đảm:</span>
        <strong style="color:#15803d;">${policyLabel}</strong>
      </div>
    `;
    modal.classList.add('is-open');
  };

  async function executeApproveOrder(orderId) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord) return;

    const card = document.querySelector(`.saas-order-card[data-id="${orderId}"]`);
    if (card) card.style.opacity = '0.6';

    const baseUrl = getApiBaseUrl();
    let apiSuccess = false;
    const numericId = parseInt(String(orderId).replace(/\D/g, ''), 10) || orderId;

    try {
      const resp = await fetch(`${baseUrl}/bookings/${numericId}/confirm`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ note: 'Cửa hàng duyệt nhận đơn trực tiếp từ Cổng quản lý' })
      });
      if (resp && resp.ok) {
        apiSuccess = true;
      }
    } catch (e) {
      console.info('API offline, lưu cập nhật duyệt vào bộ nhớ cửa hàng:', e.message);
    }

    ord.status = 'approved';
    ord.approvalExpiresAtMs = 0; // Đã duyệt thì không bao giờ đếm lùi hết hạn nữa
    ord.approvedAt = new Date().toISOString();

    // Đồng bộ tức thì sang danh sách đơn phía khách hàng
    try {
      const cBookings = JSON.parse(localStorage.getItem('ridehub_customer_bookings') || '[]');
      const targetNum = String(orderId).replace(/\D/g, '');
      const cOrd = cBookings.find(x => {
        if (!x) return false;
        const xId = String(x.order_code || x.id || '');
        const xNum = xId.replace(/\D/g, '');
        return xId === String(orderId) || (xNum && xNum === targetNum) || (ord.vehicle && (x.vehicle === ord.vehicle || x.vehicle_name === ord.vehicle));
      });
      if (cOrd) {
        const nowApp = Date.now();
        cOrd.status = 'AWAITING_PAYMENT';
        cOrd.storeApproved = true;
        cOrd.approvalExpiresAtMs = 0;
        cOrd.holdExpiresAtMs = (cOrd.holdExpiresAtMs && cOrd.holdExpiresAtMs > nowApp && cOrd.holdExpiresAtMs <= nowApp + 30 * 60 * 1000)
          ? cOrd.holdExpiresAtMs
          : (nowApp + 30 * 60 * 1000); // Giữ chỗ đúng 30 phút
        localStorage.setItem('ridehub_customer_bookings', JSON.stringify(cBookings));
      }
    } catch (_) {}
    saveOrdersToLocal(orders);
    syncDecisionToCustomerTrips(ord, 'approve_order');
    if (window.AuthRBAC && typeof window.AuthRBAC.pushNotification === 'function') {
      const appDeliv = resolveOrderDeliveryInfo(ord);
      const locNote = appDeliv.isDelivery
        ? `Giao xe tận nơi tại: ${appDeliv.address}.`
        : `Nhận xe tại trạm: ${appDeliv.address}.`;
      window.AuthRBAC.pushNotification({
        role: 'customer',
        type: 'booking',
        title: `Đơn đặt xe #${ord.id} đã được cửa hàng duyệt`,
        body: `Cửa hàng đã xác nhận duyệt đơn thuê ${ord.vehicle} (${ord.schedule || ''}). ${locNote} Vui lòng kiểm tra đơn để thanh toán cọc / nhận xe!`,
        link: 'booking.html'
      });
    }
    updateMetricsAndBadges();
    renderOrders();

    showToast(
      'Đã duyệt nhận đơn đặt xe thành công!',
      `Đơn #${ord.id} (${ord.customer} · ${ord.vehicle}) đã chuyển sang trạng thái ĐÃ DUYỆT${apiSuccess ? ' (Đã đồng bộ lên CSDL API)' : ''}. Bạn có thể tiến hành lập Biên bản bàn giao xe ngay.`
    );
  }

  document.getElementById('cancelApproveModalBtn')?.addEventListener('click', () => {
    document.getElementById('approveOrderModal')?.classList.remove('is-open');
    approvingOrderId = null;
  });

  document.getElementById('confirmApproveModalBtn')?.addEventListener('click', () => {
    const id = approvingOrderId;
    document.getElementById('approveOrderModal')?.classList.remove('is-open');
    approvingOrderId = null;
    if (id) executeApproveOrder(id);
  });

  // =========================================================================
  // 6. NỐI API: TỪ CHỐI ĐƠN & HOÀN CỌC (UI MỚI SANG ĐẸP)
  // =========================================================================
  window.openRejectModal = function (orderId) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord) return;

    rejectingOrderId = orderId;
    const modal = document.getElementById('rejectOrderModal');
    const refundEl = document.getElementById('rejectRefundAmount');
    if (refundEl) refundEl.textContent = formatStoreOrderAmount(ord.deposit) + ' đ';

    const locBox = document.getElementById('rejectOrderLocationBox');
    if (locBox) {
      const rejDeliv = resolveOrderDeliveryInfo(ord);
      locBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span style="color:#64748b;">Đơn hàng / Khách:</span>
          <strong>#${escapeHtml(ord.id)} · ${escapeHtml(ord.customer)} (${escapeHtml(ord.vehicle)})</strong>
        </div>
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span style="color:#64748b;">Hình thức giao nhận:</span>
          <strong style="color:${rejDeliv.isDelivery ? '#15803d' : '#334155'};">${escapeHtml(rejDeliv.modeLabel)}</strong>
        </div>
        <div style="padding-top:4px;border-top:1px dashed #cbd5e1;">
          <span style="color:#64748b;display:block;font-size:11.5px;">${rejDeliv.isDelivery ? 'Vị trí khách chọn giao xe tận nơi:' : 'Địa điểm nhận xe tại trạm:'}</span>
          <strong style="color:#0f172a;line-height:1.4;">${escapeHtml(rejDeliv.address)}</strong>
        </div>
      `;
    }

    // Reset selection card state & custom reason input
    document.querySelectorAll('.reject-reason-card').forEach((card, idx) => {
      const radio = card.querySelector('input[type="radio"]');
      if (idx === 0) {
        card.classList.add('is-active');
        if (radio) radio.checked = true;
      } else {
        card.classList.remove('is-active');
        if (radio) radio.checked = false;
      }
    });
    const customWrap = document.getElementById('customRejectReasonWrap');
    const customInput = document.getElementById('customRejectReasonInput');
    if (customWrap) customWrap.style.display = 'none';
    if (customInput) {
      customInput.value = '';
      customInput.style.borderColor = '#fca5a5';
    }

    modal?.classList.add('is-open');
  };

  // Click vào card lý do từ chối để chọn
  document.addEventListener('click', function (e) {
    const card = e.target.closest('.reject-reason-card');
    if (card) {
      document.querySelectorAll('.reject-reason-card').forEach(c => c.classList.remove('is-active'));
      card.classList.add('is-active');
      const radio = card.querySelector('input[type="radio"]');
      if (radio) radio.checked = true;

      const customWrap = document.getElementById('customRejectReasonWrap');
      const customInput = document.getElementById('customRejectReasonInput');
      const isOther = radio && radio.value === 'OTHER';
      if (customWrap) {
        customWrap.style.display = isOther ? 'block' : 'none';
      }
      if (isOther && customInput) {
        setTimeout(() => customInput.focus(), 50);
      }
    }
  });

  document.getElementById('customRejectReasonInput')?.addEventListener('input', function () {
    this.style.borderColor = '#fca5a5';
  });

  document.getElementById('confirmRejectModalBtn')?.addEventListener('click', async function () {
    if (!rejectingOrderId) return;
    const ord = orders.find(o => o.id === rejectingOrderId);
    if (!ord) return;

    const reasonRadio = document.querySelector('input[name="rejectReason"]:checked');
    let reason = reasonRadio ? reasonRadio.value : 'Lý do điều phối nội bộ';
    if (reason === 'OTHER') {
      const customInput = document.getElementById('customRejectReasonInput');
      const customVal = (customInput?.value || '').trim();
      if (customVal.length < 3) {
        if (customInput) {
          customInput.style.borderColor = '#dc2626';
          customInput.focus();
        }
        showToast('Vui lòng nhập lý do từ chối', 'Bạn đã chọn mục Khác, vui lòng nhập rõ lý do từ chối (tối thiểu 3 ký tự).', 'error');
        return;
      }
      reason = customVal;
    }

    const baseUrl = getApiBaseUrl();
    let apiSuccess = false;
    const numericId = parseInt(String(rejectingOrderId).replace(/\D/g, ''), 10) || rejectingOrderId;

    try {
      const resp = await fetch(`${baseUrl}/bookings/${numericId}/reject`, {
        method: 'POST',
        headers: getAuthHeaders(),
        credentials: 'include',
        body: JSON.stringify({ reason: reason, note: 'Từ chối qua giao diện Cửa hàng' })
      });
      if (resp && resp.ok) {
        apiSuccess = true;
      }
    } catch (e) {
      console.info('API offline, lưu trạng thái hủy vào bộ nhớ cửa hàng:', e.message);
    }

    ord.status = 'cancelled';
    ord.cancelReason = reason;
    ord.rejectReason = reason;
    ord.cancelledBy = 'store';
    ord.holdExpiresAtMs = 0; // Hủy giữ chỗ để giải phóng xe ngay lập tức

    // Đồng bộ tức thì sang danh sách đơn phía khách hàng để mở lại xe
    try {
      const cBookings = JSON.parse(localStorage.getItem('ridehub_customer_bookings') || '[]');
      const cOrd = cBookings.find(x => String(x.order_code || x.id) === String(rejectingOrderId) || String(x.order_code || x.id).replace(/\D/g, '') === String(rejectingOrderId).replace(/\D/g, ''));
      if (cOrd) {
        cOrd.status = 'CANCELLED';
        cOrd.cancelReason = reason;
        cOrd.holdExpiresAtMs = 0;
        localStorage.setItem('ridehub_customer_bookings', JSON.stringify(cBookings));
      }
    } catch (_) {}

    saveOrdersToLocal(orders);
    syncDecisionToCustomerTrips(ord, 'reject_order', { reason });
    updateMetricsAndBadges();
    renderOrders();

    // Gửi thông báo đến tài khoản khách hàng về lý do từ chối / hủy đơn
    if (window.AuthRBAC && typeof window.AuthRBAC.pushNotification === 'function') {
      window.AuthRBAC.pushNotification({
        role: 'customer',
        type: 'alert',
        title: `Đơn đặt xe #${ord.id} bị cửa hàng từ chối / hủy`,
        body: `Cửa hàng đã từ chối đơn thuê ${ord.vehicle} (${ord.schedule || ''}). Lý do: "${reason}". Hệ thống tự động hoàn 100% tiền cọc (nếu đã thanh toán).`,
        link: 'booking.html'
      });
    }

    document.getElementById('rejectOrderModal')?.classList.remove('is-open');

    showToast(
      'Đã từ chối đơn hàng & Xác nhận hoàn cọc!',
      `Đơn #${ord.id} đã hủy${apiSuccess ? ' (Đã đồng bộ API)' : ''}. Hệ thống đã gửi email giải thích lý do kèm mã hoàn 100% cọc (${ord.deposit.toLocaleString('vi-VN')}đ) qua VietQR cho khách hàng.`,
      'error'
    );
    rejectingOrderId = null;
  });

  document.getElementById('cancelRejectModalBtn')?.addEventListener('click', function () {
    document.getElementById('rejectOrderModal')?.classList.remove('is-open');
    rejectingOrderId = null;
  });

  // =========================================================================
  // 6.1 SỬA & HOÀN TÁC TRẠNG THÁI ĐƠN HÀNG (TRÁNH THAO TÁC NHẦM)
  // =========================================================================
  let changingOrderId = null;

  window.openChangeStatusModal = function (orderId) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord) return;

    changingOrderId = orderId;
    const modal = document.getElementById('changeStatusModal');
    const sub = document.getElementById('changeStatusModalSub');
    if (sub) {
      sub.textContent = `Đơn hàng #${ord.id} · Khách: ${ord.customer} (${ord.vehicle})`;
    }

    const noteInput = document.getElementById('changeStatusNoteInput');
    if (noteInput) noteInput.value = '';

    // Highlight current status
    document.querySelectorAll('.status-switch-option').forEach(opt => {
      const target = opt.dataset.targetStatus;
      const radio = opt.querySelector('input[type="radio"]');
      if (target === ord.status) {
        opt.classList.add('is-active');
        if (radio) radio.checked = true;
      } else {
        opt.classList.remove('is-active');
        if (radio) radio.checked = false;
      }
    });

    modal?.classList.add('is-open');
  };

  // Click vào tùy chọn trạng thái
  document.addEventListener('click', function (e) {
    const opt = e.target.closest('.status-switch-option');
    if (opt) {
      document.querySelectorAll('.status-switch-option').forEach(o => o.classList.remove('is-active'));
      opt.classList.add('is-active');
      const radio = opt.querySelector('input[type="radio"]');
      if (radio) radio.checked = true;
    }
  });

  // Xác nhận sửa trạng thái
  document.getElementById('confirmChangeStatusBtn')?.addEventListener('click', async function () {
    if (!changingOrderId) return;
    const ord = orders.find(o => o.id === changingOrderId);
    if (!ord) return;

    const checkedRadio = document.querySelector('input[name="targetStatusChoice"]:checked');
    const targetStatus = checkedRadio ? checkedRadio.value : 'pending';
    const note = document.getElementById('changeStatusNoteInput')?.value.trim() || 'Người dùng điều chỉnh lại trạng thái';

    await window.changeOrderStatus(changingOrderId, targetStatus, note);
    document.getElementById('changeStatusModal')?.classList.remove('is-open');
    changingOrderId = null;
  });

  window.changeOrderStatus = async function (orderId, targetStatus, reason = '') {
    const ord = orders.find(o => o.id === orderId);
    if (!ord) return;

    const oldStatus = ord.status;
    ord.status = targetStatus;
    if (targetStatus === 'cancelled') {
      ord.cancelReason = reason || 'Cửa hàng hủy đơn';
    } else {
      ord.cancelReason = '';
    }

    if (targetStatus === 'cancelled') {
      ord.rejectReason = ord.cancelReason;
      ord.cancelledBy = 'store';
    }
    saveOrdersToLocal(orders);

    // Đồng bộ sang danh sách đơn đặt xe & chuyến đi của khách hàng + bắn thông báo
    try {
      const cBookings = JSON.parse(localStorage.getItem('ridehub_customer_bookings') || '[]');
      const targetNum = String(orderId).replace(/\D/g, '');
      const cOrd = cBookings.find((x) => x && (String(x.order_code || x.id) === String(orderId) || (targetNum && String(x.order_code || x.id).replace(/\D/g, '') === targetNum)));
      if (cOrd) {
        if (targetStatus === 'approved') {
          const nowChg = Date.now();
          cOrd.status = 'AWAITING_PAYMENT';
          cOrd.storeApproved = true;
          cOrd.approvalExpiresAtMs = 0;
          cOrd.holdExpiresAtMs = (cOrd.holdExpiresAtMs && cOrd.holdExpiresAtMs > nowChg && cOrd.holdExpiresAtMs <= nowChg + 30 * 60 * 1000)
            ? cOrd.holdExpiresAtMs
            : (nowChg + 30 * 60 * 1000);
        } else if (targetStatus === 'cancelled') {
          cOrd.status = 'CANCELLED';
          cOrd.cancelReason = ord.cancelReason;
          cOrd.holdExpiresAtMs = 0;
        }
        localStorage.setItem('ridehub_customer_bookings', JSON.stringify(cBookings));
      }
    } catch (_) {}

    if (targetStatus === 'approved') {
      syncDecisionToCustomerTrips(ord, 'approve_order');
      window.AuthRBAC?.pushNotification?.({
        role: 'customer',
        type: 'booking',
        title: `Đơn đặt xe #${ord.id} đã được cửa hàng duyệt`,
        body: `Cửa hàng đã xác nhận duyệt đơn thuê ${ord.vehicle} (${ord.schedule || ''}).`,
        link: 'booking.html'
      });
    } else if (targetStatus === 'cancelled') {
      syncDecisionToCustomerTrips(ord, 'reject_order', { reason: ord.cancelReason });
      window.AuthRBAC?.pushNotification?.({
        role: 'customer',
        type: 'alert',
        title: `Đơn đặt xe #${ord.id} bị cửa hàng hủy`,
        body: `Đơn thuê ${ord.vehicle} đã bị hủy. Lý do: "${ord.cancelReason}".`,
        link: 'booking.html'
      });
    }

    updateMetricsAndBadges();
    renderOrders();

    const baseUrl = getApiBaseUrl();
    const numericId = parseInt(String(orderId).replace(/\D/g, ''), 10) || orderId;
    try {
      if (targetStatus === 'approved') {
        await fetch(`${baseUrl}/bookings/${numericId}/confirm`, {
          method: 'POST',
          headers: getAuthHeaders(),
          credentials: 'include',
          body: JSON.stringify({ note: reason || 'Chuyển trạng thái sang Đã duyệt' })
        });
      } else if (targetStatus === 'cancelled') {
        await fetch(`${baseUrl}/bookings/${numericId}/reject`, {
          method: 'POST',
          headers: getAuthHeaders(),
          credentials: 'include',
          body: JSON.stringify({ reason: reason || 'Cửa hàng hủy đơn', note: reason })
        });
      }
    } catch (_) { }

    const statusNames = {
      pending: 'Chờ duyệt',
      approved: 'Đã duyệt',
      cancelled: 'Đã hủy'
    };

    showToast(
      'Tính năng chưa khả dụng',
      'Thay đổi trạng thái đơn chưa được hỗ trợ. Dùng các nút Duyệt, Từ chối hoặc Hủy có sẵn.',
      'info'
    );
  };

  // Hoàn tác nhanh 1 chạm (Quick Revert)
  window.quickRevertStatus = async function (orderId, targetStatus) {
    await window.changeOrderStatus(orderId, targetStatus, 'Hoàn tác nhanh từ danh sách');
  };

  // =========================================================================
  // 7. NỐI API: XỬ LÝ YÊU CẦU DỜI LỊCH TRÌNH
  // =========================================================================
  window.openRescheduleModal = function (orderId) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord || !ord.rescheduleRequest) return;
    const orderIdArg = encodeURIComponent(String(ord.id)).replace(/'/g, '%27');

    const modal = document.getElementById('rescheduleModal');
    const sub = document.getElementById('rescheduleModalSub');
    const body = document.getElementById('rescheduleModalBody');

    if (sub) {
      sub.innerHTML = `
        <span style="font-weight:700;color:#1e293b;">Đơn #${escapeHtml(ord.id)}</span>
        <span>·</span>
        <span style="color:#475569;"><strong>${escapeHtml(ord.customer)}</strong> (${escapeHtml(ord.phone)})</span>
        <span>·</span>
        <span style="color:#059669;font-weight:700;">${escapeHtml(ord.vehicle)} (${escapeHtml(ord.licensePlate)})</span>
      `;
    }

    const originalTotal = Number(ord.total) || 0;
    const deposit = Number(ord.deposit) || 0;
    const surcharge = Number(ord.rescheduleRequest.surcharge) || 0;
    const newTotal = originalTotal + surcharge;
    const remainAfterReschedule = Math.max(0, newTotal - deposit);

    if (body) {
      body.innerHTML = `
        <!-- Khối So Sánh Trực Quan 2 Khung Thời Gian (Timeline Comparison Cards) -->
        <div class="reschedule-compare-grid">
          <!-- Cột 1: Lịch ban đầu -->
          <div class="reschedule-card-old">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <span style="font-size:11px;font-weight:800;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;display:flex;align-items:center;gap:4px;">
                  Lịch thuê ban đầu
                </span>
                <span style="font-size:10.5px;font-weight:700;background:#e2e8f0;color:#334155;padding:2px 7px;border-radius:6px;">
                  ${Number(ord.durationDays) || 1} ngày
                </span>
              </div>
              <div style="font-size:13.5px;font-weight:700;color:#1e293b;line-height:1.5;">
                ${escapeHtml(ord.rescheduleRequest.oldSchedule)}
              </div>
            </div>
            <div style="margin-top:10px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#64748b;">
              <span>Đã cọc 30%:</span>
              <strong style="color:#16a34a;">${formatStoreOrderAmount(ord.deposit)} đ</strong>
            </div>
          </div>

          <!-- Cột giữa: Mũi tên & Tag chênh lệch thời gian -->
          <div class="reschedule-arrow-col">
            <span style="font-size:11px;font-weight:800;background:#ede9fe;color:#7c3aed;padding:3px 10px;border-radius:999px;white-space:nowrap;margin-bottom:6px;border:1.5px solid #ddd6fe;box-shadow:0 2px 6px rgba(124,58,237,0.12);">
              ${escapeHtml(ord.rescheduleRequest.durationDiff)}
            </span>
            <div style="width:36px;height:36px;border-radius:50%;background:#7c3aed;color:#ffffff;display:grid;place-items:center;font-size:16px;font-weight:900;box-shadow:0 4px 10px rgba(124,58,237,0.3);">
              →
            </div>
          </div>

          <!-- Cột 2: Lịch mới đề xuất (Nổi Bật) -->
          <div class="reschedule-card-new">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <span style="font-size:11px;font-weight:800;color:#7c3aed;text-transform:uppercase;letter-spacing:0.5px;display:flex;align-items:center;gap:4px;">
                  Lịch mới đề xuất
                </span>
                <span style="font-size:10.5px;font-weight:800;background:#7c3aed;color:#ffffff;padding:2px 8px;border-radius:6px;">
                  Mới
                </span>
              </div>
              <div style="font-size:14px;font-weight:800;color:#4c1d95;line-height:1.5;">
                ${escapeHtml(ord.rescheduleRequest.newSchedule)}
              </div>
            </div>
            <div style="margin-top:10px;padding-top:8px;border-top:1.5px dashed #d8b4fe;display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#7c3aed;">
              <span>Phụ phí gia hạn:</span>
              <strong style="color:#6d28d9;font-size:13px;">+${formatStoreOrderAmount(ord.rescheduleRequest.surcharge)} đ</strong>
            </div>
          </div>
        </div>

        <!-- Khối Thông Báo Kiểm Tra Lịch Trống Phương Tiện -->
        <div style="background:#f0fdf4;border:1.5px solid #bbf7d0;border-radius:12px;padding:10px 14px;display:flex;align-items:center;gap:10px;font-size:12.5px;color:#166534;">
          <span style="width:20px;height:20px;border-radius:50%;background:#22c55e;color:#fff;display:inline-grid;place-items:center;font-size:11px;font-weight:900;flex-shrink:0;">✓</span>
          <div>
            <strong>Tình trạng xe:</strong> Phương tiện <strong>${escapeHtml(ord.vehicle)} (${escapeHtml(ord.licensePlate)})</strong> hoàn toàn trống lịch trong khoảng thời gian mới. Đủ điều kiện duyệt dời lịch!
          </div>
        </div>

        <!-- Lý Do Khách Hàng Gửi -->
        <div class="reschedule-reason-callout">
          <div style="flex:1;">
            <div style="font-size:11.5px;font-weight:800;color:#6b21a8;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:3px;">
              Lý do khách hàng đề xuất:
            </div>
            <div style="font-size:13.5px;color:#334155;font-style:italic;line-height:1.5;">
              "${escapeHtml(ord.rescheduleRequest.reason)}"
            </div>
          </div>
        </div>

        <!-- Hạch toán tài chính dời lịch (Bento Financial Box) -->
        <div class="reschedule-finance-box">
          <div style="font-size:11.5px;font-weight:800;color:#6b21a8;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;">
            <span>Hạch toán dòng tiền &amp; Phụ thu dời lịch</span>
            <span style="font-size:11px;font-weight:700;color:#7c3aed;background:#ffffff;padding:2px 10px;border-radius:999px;border:1px solid #ddd6fe;">Thu trực tiếp khi giao xe</span>
          </div>
          
          <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13px;color:#475569;">
            <span>Giá thuê theo hợp đồng ban đầu:</span>
            <strong style="color:#1e293b;">${formatStoreOrderAmount(originalTotal)} đ</strong>
          </div>
          <div style="display:flex;justify-content:space-between;margin-bottom:8px;font-size:13px;color:#7c3aed;">
            <span>Phụ phí gia hạn ngày thuê (${escapeHtml(ord.rescheduleRequest.durationDiff)}):</span>
            <strong style="color:#6d28d9;font-weight:800;">+${formatStoreOrderAmount(surcharge)} đ</strong>
          </div>
          <div style="display:flex;justify-content:space-between;margin-bottom:10px;font-size:13px;color:#16a34a;">
            <span>Đã thanh toán cọc giữ chỗ 30% (VietQR):</span>
            <strong>-${formatStoreOrderAmount(deposit)} đ</strong>
          </div>

          <div style="border-top:1.5px dashed #c084fc;padding-top:12px;margin-top:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:14px;color:#4c1d95;margin-bottom:8px;">
              <span style="font-weight:700;">Tổng giá trị hợp đồng mới:</span>
              <strong style="font-size:1.15rem;font-family:var(--font-display);">${formatStoreOrderAmount(newTotal)} đ</strong>
            </div>

            <div style="background:#ffffff;border:1.5px solid #a855f7;border-radius:10px;padding:10px 14px;display:flex;justify-content:space-between;align-items:center;box-shadow:0 2px 8px rgba(124,58,237,0.08);">
              <span style="font-size:12.5px;font-weight:700;color:#6b21a8;">Số tiền thực tế còn lại thu tại thời điểm giao xe:</span>
              <span style="font-size:1.2rem;font-weight:900;color:#7c3aed;font-family:var(--font-display);">
                ${formatStoreOrderAmount(remainAfterReschedule)} đ
              </span>
            </div>
          </div>
        </div>

        <!-- Thanh nút thao tác (Mỗi nút Từ chối & Xác nhận chiếm 50%) -->
        <div style="display:flex;flex-direction:column;gap:10px;border-top:1px solid #f1f5f9;padding-top:16px;margin-top:2px;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;width:100%;">
            <button type="button" class="btn btn-danger-red" style="border-radius:12px;padding:11px 18px;font-weight:700;color:#ffffff !important;border:1.5px solid #dc2626 !important;background:#dc2626 !important;width:100%;justify-content:center;min-height:44px;" onclick="window.rejectReschedule(decodeURIComponent('${orderIdArg}'))">
              Từ chối dời lịch
            </button>
            <button type="button" class="btn btn-primary" style="background:#15803d !important;border:1.5px solid #15803d !important;border-radius:12px;padding:11px 18px;font-weight:800;box-shadow:0 4px 14px rgba(21,128,61,0.35);color:#fff !important;width:100%;justify-content:center;min-height:44px;" onclick="window.approveReschedule(decodeURIComponent('${orderIdArg}'))">
              Duyệt dời lịch
            </button>
          </div>
          <div style="text-align:right;">
            <button type="button" class="btn btn-danger-red btn-sm" style="border-radius:10px;padding:6px 14px;font-size:12.5px;background:#dc2626 !important;color:#ffffff !important;border:1.5px solid #dc2626 !important;" onclick="document.getElementById('rescheduleModal').classList.remove('is-open');">
              Đóng cửa sổ
            </button>
          </div>
        </div>
      `;
    }

    modal?.classList.add('is-open');
  };

  window.approveReschedule = async function (orderId) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord || !ord.rescheduleRequest) return;

    showToast(
      'Tính năng chưa khả dụng',
      'Backend hiện chưa cung cấp chức năng xử lý yêu cầu dời lịch.',
      'error'
    );
  };

  window.rejectReschedule = async function (orderId) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord || !ord.rescheduleRequest) return;

    showToast(
      'Tính năng chưa khả dụng',
      'Backend hiện chưa cung cấp chức năng xử lý yêu cầu dời lịch.',
      'error'
    );
  };

  // =========================================================================
  // 8. POPUP XEM CHI TIẾT & THẨM ĐỊNH eKYC (CHUẨN FORM XE RIDEHUB 100%)
  // =========================================================================
  window.viewOrderDetail = function (orderId) {
    const ord = orders.find(o => o.id === orderId);
    if (!ord) return;
    const orderIdArg = encodeURIComponent(String(ord.id)).replace(/'/g, '%27');

    const modal = document.getElementById('storeOrderDetailModal');
    const titleEl = document.getElementById('sodModalTitle');
    const badgeEl = document.getElementById('sodStatusBadge');
    const bodyEl = document.getElementById('sodModalBody');

    if (titleEl) {
      titleEl.textContent = `${ord.vehicle} (${ord.category === 'car' ? '2024' : '2025'})`;
    }
    if (badgeEl) {
      if (ord.status === 'approved') {
        badgeEl.className = 'status-badge status-badge--available';
        badgeEl.textContent = '✓ Đã duyệt';
      } else if (ord.status === 'cancelled') {
        badgeEl.className = 'status-badge status-badge--maintenance';
        badgeEl.textContent = '✕ Đã từ chối';
      } else {
        badgeEl.className = 'status-badge status-badge--booked';
        badgeEl.textContent = 'Chờ duyệt';
      }
    }

    const remainPay = Math.max(0, ord.total - ord.deposit);
    const ekyc = getEkycInfo(ord);
    const handoverParams = new URLSearchParams({
      booking_id: ord.id,
      customer: ord.customer,
      phone: ord.phone,
      vehicle: ord.vehicle,
      plate: ord.licensePlate,
      deposit: ord.deposit
    }).toString();

    // SVG minh họa xe điện chuẩn RideHub
    const isCar = ord.category === 'car';
    const vehicleSvg = isCar
      ? `<svg width="240" height="110" viewBox="0 0 240 110" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="35" y="42" width="170" height="42" rx="14" fill="#16a34a"/>
          <path d="M60 42L85 16H155L180 42H60Z" fill="#22c55e" opacity="0.85"/>
          <path d="M88 20H120V40H68L88 20Z" fill="#dcfce7" opacity="0.9"/>
          <path d="M125 20H152L172 40H125V20Z" fill="#dcfce7" opacity="0.9"/>
          <circle cx="70" cy="84" r="18" fill="#14532d"/>
          <circle cx="70" cy="84" r="9" fill="#f0fdf4"/>
          <circle cx="170" cy="84" r="18" fill="#14532d"/>
          <circle cx="170" cy="84" r="9" fill="#f0fdf4"/>
          <rect x="195" y="52" width="12" height="6" rx="3" fill="#fef08a"/>
          <rect x="33" y="52" width="8" height="6" rx="2" fill="#ef4444"/>
         </svg>`
      : `<svg width="220" height="115" viewBox="0 0 220 115" fill="none" xmlns="http://www.w3.org/2000/svg">
          <!-- Bánh trước -->
          <circle cx="45" cy="82" r="20" stroke="#14532d" stroke-width="8" fill="#f0fdf4"/>
          <!-- Bánh sau -->
          <circle cx="175" cy="82" r="20" stroke="#14532d" stroke-width="8" fill="#f0fdf4"/>
          <!-- Khung xe điện RideHub -->
          <path d="M45 82L80 45H125L105 82H150L175 82" stroke="#16a34a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M80 45L68 22H55" stroke="#15803d" stroke-width="5" stroke-linecap="round"/>
          <!-- Yên xe & Thân cốp điện -->
          <path d="M98 40C98 32 110 26 128 26C142 26 155 35 155 45C155 48 142 54 125 54C108 54 98 48 98 40Z" fill="#4ade80" opacity="0.9"/>
          <!-- Đèn pha LED -->
          <circle cx="53" cy="22" r="4" fill="#fef08a"/>
         </svg>`;

    const modalDeliv = resolveOrderDeliveryInfo(ord);
    const isSelfPickup = !modalDeliv.isDelivery;
    const odoPhotoUrl = safeMediaUrl(ord.handoverOdoPhotoUrl);
    const handoverVideoUrl = safeMediaUrl(ord.handoverVideoUrl);

    if (bodyEl) {
      bodyEl.innerHTML = `
        <!-- 1. Banner Xe Minh Họa Chuẩn Form RideHub -->
        <div class="vehicle-visual-banner">
          ${vehicleSvg}
          <div style="margin-top:10px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:center;">
            <span class="plate-badge-pill">${escapeHtml(ord.licensePlate)}</span>
            <span style="font-size:12px;font-weight:700;color:var(--green-900);background:#ffffff;padding:3px 10px;border-radius:999px;border:1px solid #bbf7d0;">
              Trạm sạc trực tuyến 98%
            </span>
          </div>
        </div>

        <!-- 2. Tag Phân Loại (Pills chuẩn như ảnh 2) -->
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <span class="amenity-chip">${isCar ? 'Ô tô điện' : 'Xe máy điện'}</span>
          <span class="amenity-chip">Số tự động</span>
          <span class="amenity-chip">Động cơ điện thông minh</span>
          <span class="amenity-chip">${isCar ? '5 chỗ ngồi' : '2 chỗ ngồi'}</span>
        </div>

        <!-- 3. Thời Gian Thuê Xe (Chuẩn Box ảnh 2) -->
        <div class="modal-box-soft">
          <div class="modal-section-title">
            <span>Thời gian thuê xe (${Number(ord.durationDays) || 1} ngày)</span>
            <span style="color:var(--green-700);font-weight:700;font-size:11px;">Đã khóa lịch giữ xe</span>
          </div>
          <div style="background:#ffffff;padding:10px 14px;border-radius:10px;border:1.5px solid #dcfce7;font-weight:800;color:var(--green-800);font-size:14px;display:flex;align-items:center;gap:8px;">
            <span>${escapeHtml(ord.schedule)}</span>
          </div>
        </div>

        <!-- 4. Hình Thức Nhận Xe (Nút Toggle chuẩn ảnh 2) -->
        <div class="modal-box-soft">
          <div class="modal-section-title">Hình thức nhận xe</div>
          <div class="toggle-delivery-mode">
            <button type="button" class="toggle-delivery-btn ${isSelfPickup ? 'is-active' : 'is-inactive'}">
              <span>${isSelfPickup ? '✓' : '○'}</span>
              <span>Tôi tự đến lấy xe (0đ)</span>
            </button>
            <button type="button" class="toggle-delivery-btn ${!isSelfPickup ? 'is-active' : 'is-inactive'}">
              <span>${!isSelfPickup ? '✓' : '○'}</span>
              <span>Giao xe tận nơi (+${Number(modalDeliv.fee || 30000).toLocaleString('vi-VN')}đ)</span>
            </button>
          </div>
          <div style="margin-top:10px;padding:10px 12px;border-radius:10px;background:#ffffff;border:1px solid #bbf7d0;font-size:13px;color:var(--green-900);font-weight:700;line-height:1.45;">
            <span style="color:#64748b;font-weight:600;">${modalDeliv.isDelivery ? 'Vị trí giao xe tận nơi:' : 'Nhận xe tại trạm:'}</span>
            <span style="display:block;color:#0f172a;margin-top:2px;">${escapeHtml(modalDeliv.address)}</span>
          </div>
        </div>

        <!-- 5. Tiện Ích Bổ Sung (Chuẩn checkbox list ảnh 2) -->
        <div class="modal-box-soft">
          <div class="modal-section-title">Tiện ích &amp; Phụ kiện bàn giao</div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="pill-checkbox-item">
              <span style="color:var(--green-600);font-size:16px;">☑</span>
              <span>${escapeHtml(ord.addons)}</span>
            </div>
            <div class="pill-checkbox-item">
              <span style="color:var(--green-600);font-size:16px;">☑</span>
              <span>Bảo hiểm chuyến đi mở rộng PTI</span>
            </div>
          </div>
          <div style="margin-top:8px;font-size:12.5px;color:var(--text-secondary);font-style:italic;">
            Ghi chú từ khách: "${escapeHtml(ord.note || 'Khách yêu cầu xe sạch sẽ và đầy pin.')}"
          </div>
        </div>

        <!-- 6. Hồ Sơ Khách Thuê & Thẩm Định eKYC -->
        <div class="modal-box-soft">
          <div class="modal-section-title">
            <span>Hồ sơ khách thuê &amp; Thẩm định eKYC</span>
            <span class="status-badge" style="font-size:10px;padding:2px 8px;background:${ekyc.background};color:${ekyc.color};">${ekyc.label}</span>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;font-size:13px;background:#ffffff;padding:12px 14px;border-radius:10px;border:1px solid #dcfce7;">
            <div>Họ và tên: <strong style="color:var(--text-primary);">${escapeHtml(ord.customer)}</strong></div>
            <div>Số điện thoại: <strong>${escapeHtml(ord.phone)}</strong></div>
            <div>Email: <strong>${escapeHtml(ord.email)}</strong></div>
            <div>Số CCCD: <strong>${escapeHtml(ekyc.cccd)}</strong></div>
          </div>
        </div>

        <!-- 7. Tiện Nghi Trên Xe (Tags chuẩn ảnh 2) -->
        <div class="modal-box-soft">
          <div class="modal-section-title">Các tiện nghi trang bị theo xe</div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <span class="amenity-chip">Cốp rộng</span>
            <span class="amenity-chip">2 nón bảo hiểm</span>
            <span class="amenity-chip">Áo mưa đôi</span>
            <span class="amenity-chip">Bộ sạc thông minh</span>
            <span class="amenity-chip">Khóa Smartkey</span>
          </div>
        </div>

        <!-- 8. Hạch Toán Chi Phí & Đặt Cọc VietQR -->
        <div style="background:linear-gradient(135deg, #f0fdf4 0%, #e6f7ec 100%);border:1.5px solid #bbf7d0;padding:16px 18px;border-radius:14px;font-size:13.5px;">
          <div class="modal-section-title" style="color:var(--green-950);">
            Hạch toán chi phí &amp; Đặt cọc VietQR
          </div>
          <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
            <span>Tổng chi phí thuê xe:</span>
            <strong>${formatStoreOrderAmount(ord.total)} đ</strong>
          </div>
          <div style="display:flex;justify-content:space-between;margin-bottom:6px;color:var(--green-800);">
            <span>Đã cọc giữ chỗ 30% (VietQR):</span>
            <strong>- ${formatStoreOrderAmount(ord.deposit)} đ</strong>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:15px;font-weight:800;border-top:1.5px dashed #86efac;padding-top:10px;margin-top:6px;color:#b91c1c;">
            <span>Số tiền còn lại thu tại thời điểm giao xe:</span>
            <span style="background:#ffffff;padding:4px 12px;border-radius:8px;border:1px solid #fca5a5;box-shadow:0 2px 4px rgba(0,0,0,0.04);">
              ${remainPay.toLocaleString('vi-VN')} đ
            </span>
          </div>
          <div style="font-size:12px;color:var(--text-muted);margin-top:8px;">
            Điều kiện thế chấp trạm: <strong>${escapeHtml(ord.collateral)}</strong>
          </div>
        </div>

        <!-- Action Footer Buttons (Quy chuẩn mỗi nút chiếm 50%) -->
        <div style="margin-top:14px;border-top:1px solid #e2f2e5;padding-top:14px;display:flex;flex-direction:column;gap:10px;">
          ${ord.status === 'pending' ? `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;width:100%;">
              <button type="button" class="btn btn-danger-red" style="border-radius:12px;padding:12px 18px;font-size:13.5px;font-weight:700;width:100%;justify-content:center;min-height:44px;" onclick="document.getElementById('storeOrderDetailModal').classList.remove('is-open');window.openRejectModal(decodeURIComponent('${orderIdArg}'));">
                Từ chối đơn
              </button>
              <button type="button" class="btn btn-primary" style="border-radius:12px;font-weight:700;padding:12px 18px;box-shadow:0 4px 14px rgba(22,163,74,0.3);width:100%;justify-content:center;min-height:44px;" onclick="window.approveOrder(decodeURIComponent('${orderIdArg}'));document.getElementById('storeOrderDetailModal').classList.remove('is-open');">
                Duyệt nhận đơn ngay
              </button>
            </div>
          ` : ''}

          ${(ord.handoverDelivered || ord.handoverStatus === 'delivered' || ord.handoverStatus === 'returned') ? (() => {
            const hColType = ord.handoverCollateralType || ((ord.depositType === 'COMBINED') ? 'combined' : (ord.depositType === 'VEHICLE_PLEDGE') ? 'vehicle' : 'cash');
            const hCashAmt = Number(ord.handoverCollateralCash ?? ord.deposit ?? 0).toLocaleString('vi-VN') + ' đ';
            const hPolLabel = hColType === 'combined'
              ? `Kết hợp Cọc (${hCashAmt}) & Thế chấp (${ord.handoverCollateralVehInfo || ord.collateral})`
              : hColType === 'vehicle'
                ? `Chỉ thế chấp: ${ord.handoverCollateralVehInfo || ord.collateral} ${ord.handoverCollateralPlate ? '(BS: ' + ord.handoverCollateralPlate + ')' : ''}`
                : `Cọc nhận xe: ${hCashAmt} (${ord.handoverCollateralPaymentMethod || 'VietQR/Tiền mặt'})`;
            const safeCollateralLabel = escapeHtml(hPolLabel);
            return `
              <div class="modal-box-soft" style="border:1.5px solid #86efac;background:#f0fdf4;">
                <div class="modal-section-title" style="color:#14532d;">Biên bản bàn giao đã kết nối (ODO · Video 360° · Bảo đảm &amp; Cọc)</div>
                <div style="font-size:12.5px;color:#1e293b;line-height:1.6;">
                  <div>· <strong>3. Đồng hồ ODO lúc giao:</strong> ${escapeHtml(ord.handoverOdo ? `${ord.handoverOdo} km` : 'Theo ảnh ODO đính kèm')} ${odoPhotoUrl ? `— <a href="${escapeHtml(odoPhotoUrl)}" target="_blank" rel="noopener noreferrer" style="color:#15803d;font-weight:700;">Xem ảnh ODO</a>` : ''}</div>
                  <div>· <strong>Video quay quanh xe (360°):</strong> ${handoverVideoUrl ? '✓ Đã đính kèm video thực tế' : 'Chưa đính kèm video riêng'}</div>
                  <div>· <strong>Hình thức bảo đảm &amp; Cọc nhận xe:</strong> ${safeCollateralLabel}</div>
                </div>
                ${handoverVideoUrl ? `<video src="${escapeHtml(handoverVideoUrl)}" controls playsinline style="width:100%;max-height:180px;border-radius:10px;background:#0f172a;margin-top:8px;"></video>` : ''}
                ${odoPhotoUrl ? `<img src="${escapeHtml(odoPhotoUrl)}" alt="Ảnh ODO" style="width:100%;max-height:140px;object-fit:cover;border-radius:10px;border:1px solid #bbf7d0;margin-top:8px;" />` : ''}
              </div>
            `;
          })() : ''}

          ${ord.status === 'approved' ? (() => {
            const isDelivered = Boolean(ord.handoverDelivered || ord.handoverStatus === 'delivered' || ord.handoverStatus === 'returned');
            const isReturned = Boolean(ord.handoverStatus === 'returned' || ord.handoverReturned);
            const targetMode = isDelivered ? 'checkin' : 'checkout';
            const modalBtnLabel = isReturned
              ? 'Xem lại biên bản nhận xe &amp; quyết toán →'
              : isDelivered
                ? 'Tiến hành Lập biên bản nhận xe →'
                : 'Tiến hành Lập biên bản bàn giao xe →';
            return `
              <div style="display:grid;grid-template-columns:1fr auto;gap:12px;width:100%;">
                <a href="handover.html?${handoverParams}&mode=${targetMode}"
                   class="btn btn-primary" style="text-decoration:none;border-radius:12px;font-weight:700;padding:12px 20px;display:inline-flex;align-items:center;justify-content:center;gap:6px;box-shadow:0 4px 14px rgba(22,163,74,0.3);min-height:44px;${isDelivered && !isReturned ? 'background:#0284c7;border-color:#0284c7;' : ''}">
                  ${modalBtnLabel}
                </a>
                <button type="button" class="btn btn-danger-red" style="border-radius:12px;padding:12px 18px;font-size:13px;min-height:44px;" onclick="document.getElementById('storeOrderDetailModal').classList.remove('is-open');window.openRejectModal(decodeURIComponent('${orderIdArg}'));">
                  Hủy đơn
                </button>
              </div>
            `;
          })() : ''}



          <div style="text-align:right;">
            <button type="button" class="btn btn-danger-red btn-sm" style="border-radius:10px;font-weight:700;padding:6px 14px;color:#ffffff !important;background:#dc2626 !important;border:1.5px solid #dc2626 !important;font-size:12.5px;" onclick="document.getElementById('storeOrderDetailModal').classList.remove('is-open');">
              Đóng cửa sổ
            </button>
          </div>
        </div>
      `;
    }

    modal?.classList.add('is-open');
  };

  document.getElementById('closeOrderModalBtn')?.addEventListener('click', function () {
    document.getElementById('storeOrderDetailModal')?.classList.remove('is-open');
  });

  // =========================================================================
  // 9. EVENT LISTENERS CHO BỘ LỌC & TÌM KIẾM
  // =========================================================================
  document.getElementById('orderSearchInput')?.addEventListener('input', function () {
    currentOrderPage = 1;
    renderOrders();
  });

  document.querySelectorAll('#orderFilterBar [data-filter]').forEach(btn => {
    btn.addEventListener('click', function () {
      document.querySelectorAll('#orderFilterBar [data-filter]').forEach(b => {
        b.classList.remove('btn-primary');
        b.classList.add('btn-soft');
      });
      this.classList.remove('btn-soft');
      this.classList.add('btn-primary');
      currentFilter = this.dataset.filter;
      currentOrderPage = 1;
      renderOrders();
    });
  });

  document.getElementById('vehicleCategoryFilter')?.addEventListener('change', function (e) {
    currentCategory = e.target.value;
    currentOrderPage = 1;
    renderOrders();
  });

  window.resetFilters = function () {
    currentFilter = 'all';
    currentCategory = 'all';
    currentOrderPage = 1;
    const searchInput = document.getElementById('orderSearchInput');
    if (searchInput) searchInput.value = '';

    const catSelect = document.getElementById('vehicleCategoryFilter');
    if (catSelect) catSelect.value = 'all';

    document.querySelectorAll('#orderFilterBar [data-filter]').forEach(b => {
      b.classList.toggle('btn-primary', b.dataset.filter === 'all');
      b.classList.toggle('btn-soft', b.dataset.filter !== 'all');
    });

    renderOrders();
  };

  // Nút làm mới dữ liệu từ API
  window.refreshOrdersFromApi = function () {
    fetchOrdersFromApi();
    showToast('Đang cập nhật...', 'Hệ thống đang đồng bộ dữ liệu mới nhất từ trạm xe.', 'success');
  };

  // Modal backdrop click & phím ESC
  [
    document.getElementById('storeOrderDetailModal'),
    document.getElementById('rejectOrderModal'),
    document.getElementById('rescheduleModal')
  ].forEach(m => {
    m?.addEventListener('click', function (e) {
      if (e.target === this) {
        this.classList.remove('is-open');
      }
    });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      document.querySelectorAll('.app-modal-backdrop.is-open').forEach(m => m.classList.remove('is-open'));
    }
  });

  // Global export
  global.RideHubStoreOrders = {
    getOrders() { return orders; },
    reload: fetchOrdersFromApi,
  };

  window.addEventListener('storage', (ev) => {
    if (ev.key === STORAGE_KEY || ev.key === 'ridehub_customer_bookings' || ev.key === 'ridehub_trips_list' || ev.key === 'ridehub_handover_records_v1') {
      loadOrdersFromLocal();
      updateMetricsAndBadges();
      renderOrders();
    }
  });

  // Đồng bộ địa chỉ trạm chính từ Profile
  const stationAddr = localStorage.getItem('ridehub_store_station_address');
  if (stationAddr) {
    const el = document.getElementById('storeHeaderStationAddress');
    if (el) el.textContent = stationAddr;
  }


  window.openStoreChatWithCustomer = function (orderId) {
    const ord = orders.find((x) => String(x.id) === String(orderId));
    const custName = (ord && ord.customer) ? ord.customer : 'Khách thuê RideHub';
    const custRawKey = (ord && (ord.customerId || ord.email || ord.phone || ord.customer)) || 'khach_thue';
    if (window.RideHubDirectChat) {
      const DC = window.RideHubDirectChat;
      const chanId = DC.buildStoreCustomerChannelId('greenride_q1', custRawKey);
      // Đảm bảo kênh đã có mặt trong danh sách hội thoại của cửa hàng
      try {
        const reg = JSON.parse(localStorage.getItem('ridehub_direct_threads_v2') || '{}');
        if (!reg[chanId]) {
          reg[chanId] = {
            channelId: chanId,
            customerKey: String(custRawKey).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 36),
            customerName: custName,
            ownerKey: 'greenride_q1',
            ownerName: 'GreenRide Quận 1 (Chủ xe)',
            ownerInitials: 'GR',
            vehicleName: ord ? ord.vehicle : '',
            updatedAt: Date.now(),
          };
          localStorage.setItem('ridehub_direct_threads_v2', JSON.stringify(reg));
        }
      } catch (_) {}
      DC.openChatModal({ channelId: chanId });
    } else {
      window.location.href = '../chat.html?as_role=store_owner';
    }
  };

  // Khởi động khi tải trang & tự động đồng bộ đơn mới
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => fetchOrdersFromApi());
  } else {
    fetchOrdersFromApi();
  }
  window.addEventListener('focus', () => fetchOrdersFromApi({ silent: true }));
  setInterval(() => fetchOrdersFromApi({ silent: true }), 8000);

})(typeof window !== 'undefined' ? window : this);
