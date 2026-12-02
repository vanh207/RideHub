// =============================================================================
// handover.js — Biên bản Giao/Nhận xe | RideHub
// Task: TF1B2C3 | Sprint 2 | Hạn: 19/11/2026
// =============================================================================

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// CONFIG — Tất cả hằng số tiền/đơn giá đặt tập trung ở đây
// ─────────────────────────────────────────────────────────────────────────────
const HO_CONFIG = {
  MAX_PHOTOS: 20,
  MAX_FILE_SIZE_MB: 5,
  ALLOWED_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  FUEL_PRICE_PER_LEVEL: 80_000,   // VNĐ / mức xăng (1/4 bình)
  CLEANING_FEE: 150_000,           // VNĐ — phí vệ sinh xe bẩn
  OVERTIME_RATE_PER_HOUR: 50_000, // VNĐ / giờ quá giờ
  OVER_KM_RATE: 3_500,            // VNĐ / km vượt
  DRAFT_KEY: 'rh_handover_draft_v1',
  SYNC_RECORDS_KEY: 'ridehub_handover_records_v1',
  TRIPS_STORAGE_KEY: 'ridehub_trips_list',
  get STORE_ORDERS_KEY() {
    return (typeof window !== 'undefined' && window.AuthRBAC && typeof window.AuthRBAC.getStoreScopedKey === 'function')
      ? window.AuthRBAC.getStoreScopedKey('ridehub_store_orders_v1')
      : 'ridehub_store_orders_v1';
  },
  API_BASE_URL: (typeof CONFIG !== 'undefined' && CONFIG.API_BASE_URL) ? CONFIG.API_BASE_URL : 'http://127.0.0.1:8000/api',
};

// Tải cấu hình biểu phí cửa hàng từ LocalStorage (tách theo cửa hàng)
(function loadInitialStoreFeeConfig() {
  try {
    const feeKey = (typeof window !== 'undefined' && window.AuthRBAC && typeof window.AuthRBAC.getStoreScopedKey === 'function')
      ? window.AuthRBAC.getStoreScopedKey('ridehub_store_fee_config')
      : 'ridehub_store_fee_config';
    const raw = localStorage.getItem(feeKey)
      || ((typeof window === 'undefined' || !window.AuthRBAC || window.AuthRBAC.isDefaultDemoStore()) ? localStorage.getItem('ridehub_store_fee_config') : null);
    if (raw) {
      const cfg = JSON.parse(raw);
      if (cfg.overtimeRate) HO_CONFIG.OVERTIME_RATE_PER_HOUR = Number(cfg.overtimeRate);
      if (cfg.cleaningFee) HO_CONFIG.CLEANING_FEE = Number(cfg.cleaningFee);
      if (cfg.overKmRate) HO_CONFIG.OVER_KM_RATE = Number(cfg.overKmRate);
    }
  } catch (_) {}
})();

function getAuthToken() {
  try {
    const keys = ['ridehub_auth_token', 'ridehub_token', 'access_token', 'token'];
    for (const k of keys) {
      const v = localStorage.getItem(k);
      if (v) return v;
    }
    const match = document.cookie.match(/(?:^|;\s*)(?:ridehub_token|access_token|token)=([^;]+)/);
    if (match && match[1]) return decodeURIComponent(match[1]);
  } catch (_) {}
  return '';
}

async function loadHandoverFeePolicies() {
  try {
    const res = await fetch(`${HO_CONFIG.API_BASE_URL}/policies/fees`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return;
    const data = await res.json();
    const overtime = Number(data.late_return_fee_per_hour_vnd);
    const mileage = Number(data.over_mileage_fee_per_km_vnd);
    const cleaning = Number(data.cleaning_fee_vnd);
    if (Number.isFinite(overtime) && overtime >= 0) {
      HO_CONFIG.OVERTIME_RATE_PER_HOUR = overtime;
    }
    if (Number.isFinite(mileage) && mileage >= 0) {
      HO_CONFIG.OVER_MILEAGE_FEE_PER_KM = mileage;
      state.contract.overKmFee = mileage;
    }
    if (Number.isFinite(cleaning) && cleaning >= 0) {
      HO_CONFIG.CLEANING_FEE = cleaning;
    }
  } catch (_) {}
}

async function loadCustomerIdentity(bookingId, token) {
  if (!bookingId || !token) return null;
  try {
    const res = await fetch(`${HO_CONFIG.API_BASE_URL}/bookings/${bookingId}/customer-identity`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.document_number) return null;
    state.contract.customerCCCD = data.document_number;
    state.contract.customerName = data.full_name || state.contract.customerName;
    state.contract.customerPhone = data.phone || state.contract.customerPhone;
    state.contract.identityVerified = true;
    state.checkout.customerName = state.contract.customerName;
    state.checkin.customerName = state.contract.customerName;
    return data;
  } catch (_) {
    return null;
  }
}

const FUEL_LEVELS = ['E', '1/4', '2/4', '3/4', 'FULL'];
const FUEL_SEGS = 4; // số đoạn trên thanh xăng (0 → 4 đoạn)
const FUEL_IDX = { 'E': 0, '1/4': 1, '2/4': 2, '3/4': 3, 'FULL': 4 };

// ─────────────────────────────────────────────────────────────────────────────
// MOCK DATA — Đánh dấu rõ: chỉ dùng trong demo, thay bằng API call khi có backend
// ─────────────────────────────────────────────────────────────────────────────
const MOCK_CONTRACT = {
  contractId: 'HD-2026-08842',
  licensePlate: '51G-888.42',
  brand: 'VinFast',
  model: 'VF 5 Plus',
  year: 2024,
  color: 'Trắng Ngọc',
  chassisNo: '...X842',      // rút gọn
  engineNo: '...A991',       // rút gọn
  registrationExp: '15/06/2027',
  insuranceExp: '20/03/2027',
  kmPerDayLimit: 200,
  overKmFee: 3_000,
  deposit: 5_000_000,        // VNĐ
  baseDeposit: 5_000_000,    // Tiền cọc gốc theo hợp đồng (để khôi phục nếu đổi lại CASH/COMBINED)
  depositType: 'CASH',       // 'CASH' | 'VEHICLE_PLEDGE' | 'COMBINED'
  collateralInfo: '',        // Thông tin xe thế chấp
  collateralHeld: false,     // Đã nhận giữ xe thế chấp tại trạm
  collateralOutHandler: '',  // Nhân viên tiếp nhận thế chấp
  collateralOutTime: '',     // Thời gian tiếp nhận
  collateralOutCustConfirmed: false, // Khách xác nhận giao tài sản
  collateralReturned: false, // Đã trả lại xe thế chấp lúc check-in
  collateralInHandler: '',   // Nhân viên bàn giao trả tài sản
  collateralInTime: '',      // Thời gian bàn giao trả
  collateralInCustConfirmed: false, // Khách xác nhận đã nhận lại tài sản
  rentDays: 2,
  pricePerDay: 937_500,
  customerName: 'Trần Thanh Bình',
  customerPhone: '0901000002',
  customerCCCD: '079200012345',
  customerLicense: 'B2 — 0790123456',
  staffName: 'Kim Cương',
  staffId: 'NV-021',
  stationName: 'GreenRide Q.1',
  pickupAddr: 'Nhận tại cửa hàng · GreenRide Q.1',
  returnAddr: 'Nhận tại cửa hàng · GreenRide Q.1',
};

// ─────────────────────────────────────────────────────────────────────────────
// STATE — single source of truth
// ─────────────────────────────────────────────────────────────────────────────
let state = {
  activeTab: 'checkout',   // 'checkout' | 'checkin'
  contract: { ...MOCK_CONTRACT },

  checkout: {
    datetime: '',
    odo: '',
    fuel: 'FULL',
    video360: null,     // { id, name, size, type, blob, url }
    photos: [],         // [{id, file, url, label, note, required}]
    checklist: [],      // populated from CHECKLIST_ITEMS
    damages: [],        // [{id, x, y, type, severity, note, age:'old'}]
    signedDocPhotos: [], // [{id, file, url, name}]
    customerName: MOCK_CONTRACT.customerName,
    staffName: MOCK_CONTRACT.staffName,
    note: '',
    videoUrl: '',
    videoName: '',
    cashProofUrl: '',
    cashPaymentMethod: 'Chuyển khoản VietQR',
    cashReceived: false,
    collateralPhotos: [],
  },
  checkin: {
    datetime: '',
    odo: '',
    fuel: 'FULL',
    photos: [],
    checklist: [],
    damages: [],        // age:'new' for new damages found on return
    signedDocPhotos: [], // [{id, file, url, name}]
    customerName: MOCK_CONTRACT.customerName,
    staffName: MOCK_CONTRACT.staffName,
    note: '',
    overtimeHours: 0,
    cleaningFee: false,
    customFee: 0,
    customFeeNote: '',
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// CHECKLIST items template
// ─────────────────────────────────────────────────────────────────────────────
const CHECKLIST_ITEMS = [
  { id: 'giay-dkx', name: 'Giấy đăng ký xe (cà vẹt)' },
  { id: 'dang-kiem', name: 'Giấy đăng kiểm xe' },
  { id: 'bao-hiem', name: 'Giấy bảo hiểm xe' },
  { id: 'chia-khoa', name: 'Chìa khóa xe (bộ chính)' },
  { id: 'chia-khoa-dp', name: 'Chìa khóa dự phòng' },
  { id: 'lop-dp', name: 'Lốp dự phòng' },
  { id: 'kich', name: 'Bộ kích & cờ-lê lốp' },
  { id: 'camera', name: 'Camera hành trình' },
  { id: 'sac-cap', name: 'Sạc / cáp điện (nếu xe điện)' },
  { id: 'bom-xe', name: 'Bơm hơi điện' },
  { id: 'hop-cuu-thuong', name: 'Hộp cứu thương' },
  { id: 'tham-lot', name: 'Thảm lót sàn (bộ 4)' },
];

// ─────────────────────────────────────────────────────────────────────────────
// Required photo slots for checkout
// ─────────────────────────────────────────────────────────────────────────────
const REQUIRED_PHOTO_SLOTS = [
  { id: 'req-front',    label: 'Đầu xe' },
  { id: 'req-rear',     label: 'Đuôi xe' },
  { id: 'req-left',     label: 'Bên trái' },
  { id: 'req-right',    label: 'Bên phải' },
  { id: 'req-odo',      label: '3. Ảnh chụp đồng hồ ODO xe' },
];

// ─────────────────────────────────────────────────────────────────────────────
// UTILS
// ─────────────────────────────────────────────────────────────────────────────
function formatVnd(n) {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(n || 0);
}
function formatNum(n) {
  return new Intl.NumberFormat('vi-VN').format(n || 0);
}
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function qs(sel, ctx = document) { return ctx.querySelector(sel); }
function qsa(sel, ctx = document) { return [...ctx.querySelectorAll(sel)]; }

function showToast(msg, type = 'info', duration = 3200) {
  const t = qs('#hoToast');
  if (!t) return;
  t.textContent = msg;
  t.className = `ho-toast ${type}`;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), duration);
}

function setText(el, txt) { if (el) el.textContent = txt ?? '—'; }

function clamp(val, min, max) { return Math.max(min, Math.min(max, val)); }

// Nén ảnh upload thành Data URL (JPEG) để đồng bộ bền vững qua localStorage sang trang khách hàng
function _fileToCompressedDataUrl(file, maxDim = 960, quality = 0.78) {
  return new Promise((resolve) => {
    if (!file) return resolve('');
    const reader = new FileReader();
    reader.onerror = () => resolve('');
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) return resolve('');
      const img = new Image();
      img.onerror = () => resolve(rawDataUrl);
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) return resolve(rawDataUrl);
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const compressed = canvas.toDataURL('image/jpeg', quality);
          resolve(compressed || rawDataUrl);
        } catch (_) {
          resolve(rawDataUrl);
        }
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

async function _ensurePhaseMediaEncoded(phase) {
  if (!phase) return;
  const tasks = [];
  (phase.photos || []).forEach(p => {
    if (p._encodePromise) tasks.push(p._encodePromise);
    else if (p.file && !p.dataUrl) {
      p._encodePromise = _fileToCompressedDataUrl(p.file).then(d => { if (d) p.dataUrl = d; });
      tasks.push(p._encodePromise);
    }
  });
  (phase.signedDocPhotos || []).forEach(d => {
    if (d._encodePromise) tasks.push(d._encodePromise);
    else if (d.file && !d.dataUrl) {
      d._encodePromise = _fileToCompressedDataUrl(d.file).then(res => { if (res) d.dataUrl = res; });
      tasks.push(d._encodePromise);
    }
  });
  if (tasks.length) await Promise.all(tasks);
}

function _normId(id) {
  return String(id || '').replace(/^#/, '').trim();
}

function _loadHandoverRecords() {
  try {
    const raw = localStorage.getItem(HO_CONFIG.SYNC_RECORDS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function _saveHandoverRecords(map) {
  try {
    localStorage.setItem(HO_CONFIG.SYNC_RECORDS_KEY, JSON.stringify(map));
  } catch (e) {
    console.warn('[Handover] Không thể lưu ridehub_handover_records_v1 (có thể đầy localStorage):', e);
    throw new Error('Dung lượng ảnh vượt quá bộ nhớ trình duyệt. Vui lòng giảm số lượng ảnh hoặc chọn ảnh nhẹ hơn.');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CALCULATIONS
// ─────────────────────────────────────────────────────────────────────────────
function calcDistance(odoIn, odoOut) {
  const dist = (Number(odoIn) || 0) - (Number(odoOut) || 0);
  return Math.max(0, dist);
}
function calcAllowedKm(rentDays, kmPerDay) {
  return (rentDays || 0) * (kmPerDay || 0);
}
function calcOverKm(distance, allowedKm) {
  return Math.max(0, distance - allowedKm);
}
function calcOverKmFee(overKm, feePerKm) {
  return overKm * (feePerKm || 0);
}
function calcFuelFee(fuelOut, fuelIn) {
  const diff = FUEL_IDX[fuelOut] - FUEL_IDX[fuelIn];
  if (diff <= 0) return 0;
  return diff * HO_CONFIG.FUEL_PRICE_PER_LEVEL;
}
function calcOvertimeFee(hours, rate) {
  return Math.max(0, hours || 0) * (rate || HO_CONFIG.OVERTIME_RATE_PER_HOUR);
}
function calcSettlement() {
  const co = state.checkout;
  const ci = state.checkin;
  const c = state.contract;

  const dist = calcDistance(ci.odo, co.odo);
  const allowed = calcAllowedKm(c.rentDays, c.kmPerDayLimit);
  
  // Ưu tiên số km vượt nhập thủ công nếu có, ngược lại tính theo ODO
  const manualOverKm = Number(ci.overKmManual);
  const overKm = (!isNaN(manualOverKm) && manualOverKm > 0) ? manualOverKm : calcOverKm(dist, allowed);
  const overKmFeeRate = HO_CONFIG.OVER_KM_RATE || c.overKmFee || 3500;
  const overKmFee = calcOverKmFee(overKm, overKmFeeRate);

  const fuelFee = 0; // Đã bỏ tính phí nhiên liệu khi trả xe theo yêu cầu
  const overtimeRate = HO_CONFIG.OVERTIME_RATE_PER_HOUR || 50000;
  const overtimeFee = calcOvertimeFee(Number(ci.overtimeHours), overtimeRate);

  // Phí vệ sinh: nếu check tính phí, lấy từ ô nhập tiền hoặc HO_CONFIG.CLEANING_FEE
  const cleaningAmountInput = qs('#ciCleaningAmountInput');
  const cleaningAmount = cleaningAmountInput ? (Number(cleaningAmountInput.value) || HO_CONFIG.CLEANING_FEE) : HO_CONFIG.CLEANING_FEE;
  const cleaningFee = ci.cleaningFee ? cleaningAmount : 0;

  const customFee = Number(ci.customFee) || 0;

  // Phí hư hỏng mới: lấy từ damages[age=new] mà có severity
  const damageFee = ci.damages
    .filter(d => d.age === 'new')
    .reduce((s, d) => s + (Number(d.fee) || 0), 0);

  const totalDeductions = overKmFee + fuelFee + overtimeFee + cleaningFee + customFee + damageFee;
  const refund = c.deposit - totalDeductions;

  return {
    deposit: c.deposit,
    overKm, overKmFee, fuelFee,
    overtimeFee, cleaningFee, customFee, damageFee,
    totalDeductions,
    refund,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER — Contract Info
// ─────────────────────────────────────────────────────────────────────────────
function renderContractInfo() {
  const c = state.contract;
  const fields = {
    '#hoContractId': c.contractId,
    '#hoPlate': c.licensePlate,
    '#hoVehicle': `${c.brand} ${c.model} (${c.year}) — ${c.color}`,
    '#hoRegExp': c.registrationExp,
    '#hoInsExp': c.insuranceExp,
    '#hoKmLimit': `${formatNum(c.kmPerDayLimit)} km/ngày × ${c.rentDays} ngày = ${formatNum(calcAllowedKm(c.rentDays, c.kmPerDayLimit))} km`,
    '#coKmLimitPreview': `${formatNum(c.kmPerDayLimit)} km/ngày × ${c.rentDays} ngày = ${formatNum(calcAllowedKm(c.rentDays, c.kmPerDayLimit))} km · Phí vượt: ${formatVnd(c.overKmFee)}/km`,
    '#hoOverFee': formatVnd(c.overKmFee) + '/km',
    '#hoDeposit': c.depositType === 'VEHICLE_PLEDGE'
      ? '0 ₫ (Miễn cọc tiền)'
      : formatVnd(c.deposit),
  };
  for (const [sel, val] of Object.entries(fields)) {
    const el = qs(sel);
    if (el) setText(el, val);
  }

  const policyEl = qs('#hoPolicySelect');
  if (policyEl) policyEl.value = c.depositType || 'CASH';

  const hasCash = !c.depositType || c.depositType === 'CASH' || c.depositType === 'COMBINED';
  const cashBox = qs('#coCashDepositBox');
  if (cashBox) {
    cashBox.hidden = !hasCash;
    const cashAmtEl = qs('#coCashDepositAmount');
    if (cashAmtEl && !cashAmtEl.dataset.userEdited && Number(c.deposit || 0) >= 0) {
      cashAmtEl.value = Number(c.deposit || 0);
    }
    const cashMethodEl = qs('#coCashDepositMethod');
    if (cashMethodEl && state.checkout.cashPaymentMethod) {
      cashMethodEl.value = state.checkout.cashPaymentMethod;
    }
    const cashChk = qs('#coCashDepositReceived');
    if (cashChk) cashChk.checked = Boolean(state.checkout.cashReceived);
    const cashBadge = qs('#coCashStatusBadge');
    if (cashBadge) {
      cashBadge.textContent = state.checkout.cashReceived ? '✓ Đã xác nhận thu cọc' : 'Chưa xác nhận thu cọc';
      cashBadge.className = `ho-collateral-badge ${state.checkout.cashReceived ? 'is-held' : ''}`;
    }
    const proofWrap = qs('#coCashProofPreviewWrap');
    const proofImg = qs('#coCashProofPreview');
    if (proofWrap && proofImg) {
      if (state.checkout.cashProofUrl) {
        proofImg.src = state.checkout.cashProofUrl;
        proofWrap.style.display = 'flex';
      } else {
        proofWrap.style.display = 'none';
      }
    }
  }

  const hasPledge = c.depositType === 'VEHICLE_PLEDGE' || c.depositType === 'COMBINED';
  const coBox = qs('#coCollateralBox');
  if (coBox) {
    coBox.hidden = !hasPledge;
    const infoEl = qs('#coCollateralInfo');
    if (infoEl && infoEl.value !== (c.collateralInfo || '')) infoEl.value = c.collateralInfo || '';
    const plateEl = qs('#coCollateralPlate');
    if (plateEl && plateEl.value !== (c.collateralPlate || '')) plateEl.value = c.collateralPlate || '';
    const handlerEl = qs('#coCollateralHandler');
    if (handlerEl) handlerEl.value = c.collateralOutHandler || c.staffName || '';
    const timeEl = qs('#coCollateralTime');
    if (timeEl && c.collateralOutTime) timeEl.value = c.collateralOutTime;
    const heldEl = qs('#coCollateralHeld');
    if (heldEl) heldEl.checked = Boolean(c.collateralHeld);
    const custConfEl = qs('#coCollateralCustConfirmed');
    if (custConfEl) custConfEl.checked = Boolean(c.collateralOutCustConfirmed);
    setText(qs('#coCollateralCustName'), state.checkout.customerName || c.customerName || 'Khách thuê');
    const coBadge = qs('#coCollateralStatusBadge');
    if (coBadge) {
      const heldOk = Boolean(c.collateralHeld);
      coBadge.textContent = heldOk
        ? (c.collateralOutCustConfirmed ? '✓ Đã tiếp nhận (2 bên xác nhận)' : '✓ Đang giữ tại trạm')
        : 'Chưa tiếp nhận';
      coBadge.className = `ho-collateral-badge ${heldOk ? 'is-held' : ''}`;
    }
  }

  const ciBox = qs('#ciCollateralReturnBox');
  if (ciBox) {
    ciBox.hidden = !hasPledge;
    setText(qs('#ciCollateralInfoText'), c.collateralInfo || 'Xe cá nhân + Giấy tờ gốc theo hợp đồng');
    const handlerEl = qs('#ciCollateralHandler');
    if (handlerEl) handlerEl.value = c.collateralInHandler || state.checkin.staffName || c.staffName || '';
    const timeEl = qs('#ciCollateralTime');
    if (timeEl && c.collateralInTime) timeEl.value = c.collateralInTime;
    const retEl = qs('#ciCollateralReturned');
    if (retEl) retEl.checked = Boolean(c.collateralReturned);
    const custConfEl = qs('#ciCollateralCustConfirmed');
    if (custConfEl) custConfEl.checked = Boolean(c.collateralInCustConfirmed);
    setText(qs('#ciCollateralCustName'), state.checkin.customerName || c.customerName || 'Khách thuê');
    const ciBadge = qs('#ciCollateralStatusBadge');
    if (ciBadge) {
      const retOk = Boolean(c.collateralReturned && c.collateralInCustConfirmed);
      ciBadge.textContent = retOk
        ? '✓ Đã hoàn trả khách (2 bên xác nhận)'
        : c.collateralReturned
          ? 'Đã bàn giao (Chờ khách xác nhận)'
          : 'Đang giữ tại trạm';
      ciBadge.className = `ho-collateral-badge ${retOk ? 'is-returned' : 'is-held'}`;
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER — ODO & distance
// ─────────────────────────────────────────────────────────────────────────────
function renderOdo(tabKey) {
  const co = state.checkout;
  const ci = state.checkin;
  const c = state.contract;

  if (tabKey === 'checkout') {
    // nothing to calculate yet
    return;
  }
  // checkin tab
  const dist = calcDistance(ci.odo, co.odo);
  const allowed = calcAllowedKm(c.rentDays, c.kmPerDayLimit);
  const overKm = calcOverKm(dist, allowed);
  const overKmFee = calcOverKmFee(overKm, c.overKmFee);

  setText(qs('#ciOdoDistVal'), `${formatNum(dist)} km`);
  setText(qs('#ciOdoAllowed'), `${formatNum(allowed)} km`);
  const overEl = qs('#ciOdoOver');
  setText(overEl, overKm > 0 ? `${formatNum(overKm)} km → ${formatVnd(overKmFee)}` : 'Không vượt');
  if (overEl) overEl.className = 'ho-odo-stat-val ' + (overKm > 0 ? 'over' : 'ok');

  renderSettlement();
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER — Fuel gauge
// ─────────────────────────────────────────────────────────────────────────────
function renderFuel(tabKey) {
  const level = state[tabKey].fuel;
  const idx = FUEL_IDX[level] ?? 4;
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';

  // Update buttons
  qsa(`.ho-fuel-btn[data-tab="${tabKey}"]`).forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.level === level);
    btn.setAttribute('aria-pressed', btn.dataset.level === level ? 'true' : 'false');
  });

  // Update gauge segments
  qsa(`.ho-fuel-seg[data-tab="${tabKey}"]`).forEach((seg, i) => {
    const filled = i < idx;
    seg.classList.toggle('filled', filled);
    seg.classList.toggle('warn', filled && idx <= 1);
  });

  if (tabKey === 'checkout') {
    const badge = qs('#ciFuelOutBadge');
    if (badge) setText(badge, level === 'E' ? 'E (Hết)' : level);
  }

  // Fuel warning & fee (checkin only)
  if (tabKey === 'checkin') {
    const fuelFee = calcFuelFee(state.checkout.fuel, state.checkin.fuel);
    const warn = qs('#ciFuelWarning');
    if (warn) {
      warn.classList.toggle('visible', fuelFee > 0);
      setText(qs('#ciFuelWarningFee'), fuelFee > 0 ? `Phí bù xăng: ${formatVnd(fuelFee)}` : '');
    }
    renderSettlement();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER — Photos
// ─────────────────────────────────────────────────────────────────────────────
function renderPhotos(tabKey) {
  const phase = state[tabKey];
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';

  // Required slots
  REQUIRED_PHOTO_SLOTS.forEach(slot => {
    const container = qs(`#${prefix}Photo_${slot.id}`);
    if (!container) return;
    const existing = phase.photos.find(p => p.required === slot.id);
    _renderPhotoSlot(container, existing, slot.label, slot.id, tabKey);
  });

  // Extra photos grid
  const extraGrid = qs(`#${prefix}ExtraGrid`);
  if (extraGrid) {
    extraGrid.innerHTML = '';
    const extras = phase.photos.filter(p => !p.required);
    extras.forEach(photo => {
      const slot = document.createElement('div');
      slot.className = 'ho-photo-slot has-image';
      extraGrid.appendChild(slot);
      _buildPhotoThumb(slot, photo, tabKey);
      // Note input below slot
      const noteWrap = document.createElement('div');
      noteWrap.className = 'ho-photo-note';
      const noteInput = document.createElement('input');
      noteInput.type = 'text';
      noteInput.placeholder = 'Ghi chú ảnh...';
      noteInput.value = photo.note || '';
      noteInput.setAttribute('aria-label', 'Ghi chú cho ảnh');
      noteInput.addEventListener('input', () => {
        photo.note = noteInput.value;
      });
      noteWrap.appendChild(noteInput);
      extraGrid.appendChild(noteWrap);
    });
  }
}

function _renderPhotoSlot(container, photo, label, slotId, tabKey) {
  container.innerHTML = '';
  if (photo) {
    container.classList.add('has-image');
    container.classList.remove('required-empty');
    _buildPhotoThumb(container, photo, tabKey);
    const badge = document.createElement('span');
    badge.className = 'ho-photo-required-badge';
    badge.textContent = label;
    container.appendChild(badge);
  } else {
    container.classList.remove('has-image');
    // Icon + label
    const icon = document.createElement('div');
    icon.className = 'ho-photo-slot-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="7" width="18" height="14" rx="2"/><circle cx="12" cy="14" r="3.5"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
    const lbl = document.createElement('div');
    lbl.className = 'ho-photo-slot-label';
    // Use textContent to avoid XSS
    lbl.textContent = label;
    container.appendChild(icon);
    container.appendChild(lbl);
    container.addEventListener('click', () => triggerPhotoUpload(tabKey, slotId), { once: true });
  }
}

function _buildPhotoThumb(container, photo, tabKey) {
  const img = document.createElement('img');
  img.className = 'thumb';
  img.src = photo.url;
  img.alt = photo.label || 'Ảnh xe';
  img.addEventListener('click', (e) => { e.stopPropagation(); openLightbox(photo.url); });
  container.appendChild(img);

  const delBtn = document.createElement('button');
  delBtn.className = 'del-btn';
  delBtn.type = 'button';
  delBtn.setAttribute('aria-label', 'Xóa ảnh');
  delBtn.textContent = '×';
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    removePhoto(tabKey, photo.id);
  });
  container.appendChild(delBtn);
}

function triggerPhotoUpload(tabKey, requiredSlotId = null) {
  const phase = state[tabKey];
  if (phase.photos.length >= HO_CONFIG.MAX_PHOTOS) {
    showToast(`Tối đa ${HO_CONFIG.MAX_PHOTOS} ảnh cho mỗi biên bản.`, 'error');
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = HO_CONFIG.ALLOWED_TYPES.join(',');
  input.multiple = !requiredSlotId;
  input.setAttribute('capture', 'environment'); // mobile camera
  input.addEventListener('change', () => {
    [...(input.files || [])].forEach(file => handlePhotoFile(tabKey, file, requiredSlotId));
  });
  input.click();
}

function handlePhotoFile(tabKey, file, requiredSlotId = null) {
  // Validate type
  if (!HO_CONFIG.ALLOWED_TYPES.includes(file.type)) {
    showToast(`"${file.name}" không đúng định dạng (chỉ JPG, PNG, WebP).`, 'error');
    return;
  }
  // Validate size
  if (file.size > HO_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024) {
    showToast(`"${file.name}" quá ${HO_CONFIG.MAX_FILE_SIZE_MB}MB.`, 'error');
    return;
  }
  const phase = state[tabKey];
  if (phase.photos.length >= HO_CONFIG.MAX_PHOTOS) {
    showToast(`Đã đạt tối đa ${HO_CONFIG.MAX_PHOTOS} ảnh.`, 'error');
    return;
  }

  const url = URL.createObjectURL(file);
  const photo = {
    id: uid(),
    file,
    url,
    dataUrl: '',
    label: file.name,
    note: '',
    required: requiredSlotId || null,
  };
  _compressFileToDataUrl(file, (dUrl) => {
    if (dUrl) photo.dataUrl = dUrl;
  });

  // Replace if same required slot
  if (requiredSlotId) {
    const idx = phase.photos.findIndex(p => p.required === requiredSlotId);
    if (idx >= 0) {
      URL.revokeObjectURL(phase.photos[idx].url);
      phase.photos.splice(idx, 1, photo);
    } else {
      phase.photos.push(photo);
    }
  } else {
    phase.photos.push(photo);
  }

  renderPhotos(tabKey);
}

function removePhoto(tabKey, photoId) {
  const phase = state[tabKey];
  const idx = phase.photos.findIndex(p => p.id === photoId);
  if (idx < 0) return;
  URL.revokeObjectURL(phase.photos[idx].url);
  phase.photos.splice(idx, 1);
  renderPhotos(tabKey);
}

// ─────────────────────────────────────────────────────────────────────────────
// LIGHTBOX
// ─────────────────────────────────────────────────────────────────────────────
function openLightbox(src) {
  const lb = qs('#hoLightbox');
  const img = qs('#hoLightboxImg');
  if (!lb || !img) return;
  img.src = src;
  img.alt = 'Phóng to ảnh xe';
  lb.classList.add('open');
}
function closeLightbox() {
  const lb = qs('#hoLightbox');
  if (lb) { lb.classList.remove('open'); qs('#hoLightboxImg').src = ''; }
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER — Checklist
// ─────────────────────────────────────────────────────────────────────────────
function initChecklist(tabKey) {
  if (tabKey === 'checkout') {
    state.checkout.checklist = [];
  } else {
    state.checkin.checklist = state.checkout.checklist.map(item => ({ ...item }));
  }
}

function renderChecklist(tabKey) {
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';
  const container = qs(`#${prefix}Checklist`);
  if (!container) return;
  container.innerHTML = '';

  if (!state[tabKey].checklist.length) {
    container.innerHTML = '<div style="padding:12px;border-radius:10px;background:#f8fafc;color:#64748b;font-size:13px;">Chưa có mục kiểm tra nào. Nhập chủ đề phía trên và bấm <strong>Thêm</strong> để tạo dòng kiểm tra.</div>';
    return;
  }

  state[tabKey].checklist.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'ho-checklist-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', item.name);

    // Name
    const nameEl = document.createElement('span');
    nameEl.className = 'ho-checklist-name';
    nameEl.textContent = item.name;

    // Status buttons (Đủ / Thiếu / Hư hỏng trên 1 dòng)
    const statusWrap = document.createElement('div');
    statusWrap.className = 'ho-checklist-status';
    const statuses = [
      { key: 'ok', label: 'Đủ', cls: 'ok' },
      { key: 'miss', label: 'Thiếu', cls: 'miss' },
      { key: 'broken', label: 'Hư hỏng', cls: 'broken' },
    ];
    statuses.forEach(s => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ho-status-btn ${s.cls}${item.status === s.key ? ' is-active' : ''}`;
      btn.textContent = s.label;
      btn.setAttribute('aria-pressed', item.status === s.key ? 'true' : 'false');
      btn.addEventListener('click', () => {
        item.status = s.key;
        renderChecklist(tabKey);
      });
      statusWrap.appendChild(btn);
    });

    // Note input (shown if 'miss' or 'broken')
    const noteWrap = document.createElement('div');
    noteWrap.className = 'ho-checklist-note';
    if (item.status === 'miss' || item.status === 'broken') {
      const noteInput = document.createElement('input');
      noteInput.type = 'text';
      noteInput.placeholder = 'Ghi chú...';
      noteInput.value = item.note || '';
      noteInput.setAttribute('aria-label', `Ghi chú: ${item.name}`);
      noteInput.addEventListener('input', () => { item.note = noteInput.value; });
      noteWrap.appendChild(noteInput);
    }

    // Edit & Delete actions
    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'ho-checklist-item-actions';
    actionsWrap.style.cssText = 'display:inline-flex;align-items:center;gap:6px;margin-left:auto;';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'ho-btn-sm';
    editBtn.textContent = 'Sửa';
    editBtn.style.cssText = 'padding:4px 10px;font-size:12px;border-radius:8px;border:1px solid #cbd5e1;background:#ffffff;color:#334155;cursor:pointer;';
    editBtn.addEventListener('click', async () => {
      const nextName = typeof window.showRideHubPrompt === 'function'
        ? await window.showRideHubPrompt({
            title: 'Chỉnh sửa mục kiểm tra',
            message: 'Cập nhật tên hạng mục kiểm tra bàn giao phương tiện:',
            defaultValue: item.name,
            confirmText: 'Lưu thay đổi',
            cancelText: 'Hủy',
            isDanger: false
          })
        : null;
      if (nextName !== null && nextName.trim()) {
        item.name = nextName.trim();
        renderChecklist(tabKey);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ho-btn-sm';
    delBtn.textContent = 'Xóa';
    delBtn.style.cssText = 'padding:4px 10px;font-size:12px;border-radius:8px;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;cursor:pointer;';
    delBtn.addEventListener('click', () => {
      state[tabKey].checklist.splice(idx, 1);
      renderChecklist(tabKey);
    });

    actionsWrap.appendChild(editBtn);
    actionsWrap.appendChild(delBtn);

    row.appendChild(nameEl);
    row.appendChild(statusWrap);
    row.appendChild(noteWrap);
    row.appendChild(actionsWrap);
    container.appendChild(row);
  });
}

function checklistSelectAll(tabKey) {
  state[tabKey].checklist.forEach(item => {
    item.status = 'ok';
    item.note = '';
  });
  renderChecklist(tabKey);
}

// ─────────────────────────────────────────────────────────────────────────────
// BODY DIAGRAM — Damage pins
// ─────────────────────────────────────────────────────────────────────────────
let _damageModalResolve = null;

function renderDamages(tabKey) {
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';
  const container = qs(`#${prefix}BodyDiagram`);
  const listEl = qs(`#${prefix}DamageList`);
  if (!container) return;

  // Remove old pins
  qsa('.damage-pin', container).forEach(p => p.remove());

  const damages = state[tabKey].damages;

  // Draw pins
  damages.forEach(d => {
    const pin = document.createElement('button');
    pin.className = `damage-pin ${d.age}`;
    pin.type = 'button';
    pin.style.left = `${d.x}%`;
    pin.style.top = `${d.y}%`;
    pin.setAttribute('aria-label', `Vết ${d.type} — ${d.severity} — Nhấn để sửa`);
    pin.textContent = d.age === 'old' ? '●' : '✕';
    pin.addEventListener('click', (e) => {
      e.stopPropagation();
      openDamageModal(tabKey, d);
    });
    container.appendChild(pin);
  });

  // Render list
  if (listEl) {
    listEl.innerHTML = '';
    if (!damages.length) {
      const empty = document.createElement('p');
      empty.style.cssText = 'color:#6b8a76;font-size:13px;margin:0;';
      empty.textContent = 'Chưa có vết xước nào được đánh dấu.';
      listEl.appendChild(empty);
      return;
    }
    damages.forEach(d => {
      const item = document.createElement('div');
      item.className = 'ho-damage-item';

      const header = document.createElement('div');
      header.className = 'ho-damage-item-header';

      const badge = document.createElement('span');
      badge.className = `ho-damage-badge ${d.age}`;
      badge.textContent = d.age === 'old' ? 'Vết cũ (lúc giao)' : 'Vết mới (lúc trả)';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ho-damage-del';
      delBtn.setAttribute('aria-label', 'Xóa vết xước');
      delBtn.textContent = 'Xóa';
      delBtn.addEventListener('click', () => {
        state[tabKey].damages = state[tabKey].damages.filter(x => x.id !== d.id);
        renderDamages(tabKey);
      });

      header.appendChild(badge);
      header.appendChild(delBtn);
      item.appendChild(header);

      const desc = document.createElement('p');
      desc.style.cssText = 'margin:4px 0 0;font-size:13px;';
      // Use textContent to avoid XSS
      desc.textContent = `${d.type} · ${d.severity}${d.note ? ' · ' + d.note : ''}${d.fee ? ' · Phí dự kiến: ' + formatVnd(d.fee) : ''}`;
      item.appendChild(desc);

      listEl.appendChild(item);
    });
  }
}

function openDamageModal(tabKey, existingDamage = null) {
  const modal = qs('#hoDamageModal');
  if (!modal) return;
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');

  const title = qs('#hoDamageModalTitle');
  setText(title, existingDamage ? 'Sửa vết xước' : 'Thêm vết xước');

  // Populate form
  const typeEl = qs('#dmgType');
  const sevEl = qs('#dmgSeverity');
  const ageEl = qs('#dmgAge');
  const noteEl = qs('#dmgNote');
  const feeEl = qs('#dmgFee');
  if (existingDamage) {
    if (typeEl) typeEl.value = existingDamage.type;
    if (sevEl) sevEl.value = existingDamage.severity;
    if (ageEl) ageEl.value = existingDamage.age;
    if (noteEl) noteEl.value = existingDamage.note || '';
    if (feeEl) feeEl.value = existingDamage.fee || '';
  } else {
    if (typeEl) typeEl.value = 'xước';
    if (sevEl) sevEl.value = 'nhẹ';
    if (ageEl) ageEl.value = tabKey === 'checkout' ? 'old' : 'new';
    if (noteEl) noteEl.value = '';
    if (feeEl) feeEl.value = '';
  }

  // Confirm
  const confirmBtn = qs('#dmgConfirm');
  const newConfirm = confirmBtn.cloneNode(true);
  confirmBtn.parentNode.replaceChild(newConfirm, confirmBtn);
  newConfirm.addEventListener('click', () => {
    const data = {
      type: typeEl ? typeEl.value : 'xước',
      severity: sevEl ? sevEl.value : 'nhẹ',
      age: ageEl ? ageEl.value : (tabKey === 'checkout' ? 'old' : 'new'),
      note: noteEl ? noteEl.value : '',
      fee: feeEl ? Number(feeEl.value) || 0 : 0,
    };
    if (existingDamage) {
      Object.assign(existingDamage, data);
    }
    // existingDamage already added when clicking map; nothing to push again
    closeDamageModal();
    renderDamages(tabKey);
    if (state.activeTab === 'checkin') renderSettlement();
  });
}

function closeDamageModal() {
  const modal = qs('#hoDamageModal');
  if (modal) { modal.classList.remove('open'); modal.setAttribute('aria-hidden', 'true'); }
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER — Settlement (Check-in only)
// ─────────────────────────────────────────────────────────────────────────────
function renderSettlement() {
  const s = calcSettlement();
  const dtype = state.contract.depositType || 'CASH';
  const isPledgeOnly = dtype === 'VEHICLE_PLEDGE';
  const isCombined = dtype === 'COMBINED';
  const fields = {
    '#settlDepositLabel': isPledgeOnly
      ? 'Chính sách bảo đảm'
      : isCombined
        ? 'Tiền cọc ban đầu (+ Thế chấp xe)'
        : 'Tiền cọc ban đầu',
    '#settlDeposit': isPledgeOnly ? 'Chỉ thế chấp tài sản (0 ₫ cọc)' : formatVnd(s.deposit),
    '#settlOverKm': s.overKm > 0 ? `${formatNum(s.overKm)} km × ${formatVnd(state.contract.overKmFee)} = ${formatVnd(s.overKmFee)}` : '0 ₫ (trong hạn mức)',
    '#settlFuel': s.fuelFee > 0 ? formatVnd(s.fuelFee) : '0 ₫',
    '#settlOvertime': s.overtimeFee > 0 ? formatVnd(s.overtimeFee) : '0 ₫',
    '#settlCleaning': s.cleaningFee > 0 ? formatVnd(s.cleaningFee) : '0 ₫',
    '#settlDamage': s.damageFee > 0 ? formatVnd(s.damageFee) : '0 ₫',
    '#settlCustom': s.customFee > 0 ? formatVnd(s.customFee) : '0 ₫',
    '#settlTotal': formatVnd(s.totalDeductions),
    '#settlRefund': isPledgeOnly ? formatVnd(s.totalDeductions) : formatVnd(Math.abs(s.refund)),
  };
  for (const [sel, val] of Object.entries(fields)) {
    const el = qs(sel);
    if (el) setText(el, val);
  }
  const refundRow = qs('#settlRefundRow');
  if (refundRow) {
    if (isPledgeOnly) {
      if (s.totalDeductions > 0) {
        refundRow.className = 'ho-settlement-row charge';
        setText(qs('#settlRefundLabel'), `Khách cần thanh toán phụ phí`);
      } else {
        refundRow.className = 'ho-settlement-row refund';
        setText(qs('#settlRefundLabel'), `Không phát sinh phụ phí (Hoàn trả tài sản thế chấp)`);
      }
    } else if (s.refund >= 0) {
      refundRow.className = 'ho-settlement-row refund';
      setText(qs('#settlRefundLabel'), isCombined ? `Hoàn cọc khách &amp; trả tài sản thế chấp` : `Hoàn cọc khách`);
    } else {
      refundRow.className = 'ho-settlement-row charge';
      setText(qs('#settlRefundLabel'), `Khách cần trả thêm`);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SIGNED PAPER PROTOCOL PHOTOS (Ảnh biên bản giấy đã ký)
// ─────────────────────────────────────────────────────────────────────────────
function renderSignedDocs(tabKey) {
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';
  const grid = qs(`#${prefix}SignedDocGrid`);
  const zone = qs(`#${prefix}SignedDocZone`);
  const errEl = qs(`#${prefix}SignedDocErr`);
  if (!grid) return;

  const docs = state[tabKey].signedDocPhotos || [];
  grid.innerHTML = '';

  if (docs.length > 0) {
    zone?.classList.remove('is-error');
    if (errEl) { errEl.textContent = ''; errEl.classList.remove('visible'); }
  }

  docs.forEach((doc, idx) => {
    const item = document.createElement('div');
    item.className = 'ho-doc-item';

    const img = document.createElement('img');
    img.src = doc.url;
    img.alt = doc.name || `Ảnh biên bản trang ${idx + 1}`;
    img.addEventListener('click', () => openLightbox(doc.url, img.alt));

    const badge = document.createElement('span');
    badge.className = 'ho-doc-badge';
    badge.textContent = `Trang ${idx + 1}`;

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'del-btn';
    del.innerHTML = '&times;';
    del.setAttribute('aria-label', `Xoá ảnh biên bản trang ${idx + 1}`);
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      try { if (doc.url && doc.url.startsWith('blob:')) URL.revokeObjectURL(doc.url); } catch {}
      state[tabKey].signedDocPhotos = state[tabKey].signedDocPhotos.filter(d => d.id !== doc.id);
      renderSignedDocs(tabKey);
    });

    item.appendChild(img);
    item.appendChild(badge);
    item.appendChild(del);
    grid.appendChild(item);
  });
}

function triggerSignedDocUpload(tabKey) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/webp';
  input.multiple = true;
  input.addEventListener('change', () => {
    [...(input.files || [])].forEach(f => handleSignedDocFile(tabKey, f));
  });
  input.click();
}

function handleSignedDocFile(tabKey, file) {
  if (!file) return;
  if (!HO_CONFIG.ALLOWED_TYPES.includes(file.type)) {
    showToast('Chỉ hỗ trợ ảnh JPG, PNG, WebP cho biên bản giấy.', 'error');
    return;
  }
  if (file.size > HO_CONFIG.MAX_FILE_SIZE_MB * 1024 * 1024) {
    showToast(`File "${file.name}" vượt quá ${HO_CONFIG.MAX_FILE_SIZE_MB}MB.`, 'error');
    return;
  }
  const url = URL.createObjectURL(file);
  const docObj = { id: uid(), file, url, dataUrl: '', name: file.name };
  state[tabKey].signedDocPhotos.push(docObj);
  _compressFileToDataUrl(file, (dUrl) => {
    if (dUrl) docObj.dataUrl = dUrl;
  });
  renderSignedDocs(tabKey);
}

// ─────────────────────────────────────────────────────────────────────────────
// TAB SWITCH
// ─────────────────────────────────────────────────────────────────────────────
function switchTab(tabKey) {
  state.activeTab = tabKey;
  qsa('[role="tab"]').forEach(btn => {
    const isActive = btn.dataset.tab === tabKey;
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    btn.tabIndex = isActive ? 0 : -1;
  });
  qsa('[role="tabpanel"]').forEach(panel => {
    panel.hidden = panel.id !== `panel-${tabKey}`;
  });
  if (tabKey === 'checkin') {
    renderOdo('checkin');
    renderFuel('checkin');
    renderSettlement();
  }
  const submitBtn = qs('#hoSubmitBtn');
  if (submitBtn && !submitBtn.disabled) {
    const iconHtml = window.RHStoreIcons ? window.RHStoreIcons.svg('check', { size: 15, strokeWidth: 2.5 }) : '';
    submitBtn.innerHTML = tabKey === 'checkout'
      ? iconHtml + ' Hoàn tất bàn giao xe & Gửi hợp đồng'
      : iconHtml + ' Hoàn tất nhận xe & Gửi quyết toán QR';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// VALIDATE — kiểm tra và báo đỏ các trường chưa điền
// ─────────────────────────────────────────────────────────────────────────────
function clearPhaseErrors(tabKey) {
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';
  const panel = qs(`#panel-${tabKey}`);
  if (panel) {
    qsa('.is-error', panel).forEach(el => el.classList.remove('is-error'));
    qsa('.required-empty', panel).forEach(el => el.classList.remove('required-empty'));
    qsa('.ho-field-error.visible', panel).forEach(el => {
      el.classList.remove('visible');
      el.textContent = '';
    });
  }
}

function validatePhase(tabKey) {
  clearPhaseErrors(tabKey);
  const phase = state[tabKey];
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';
  let firstError = null;
  const errors = [];

  function markError(inputId, msg) {
    const el = qs(`#${inputId}`);
    if (el) {
      el.classList.add('is-error');
      const errEl = qs(`#${inputId}Err`);
      if (errEl) {
        errEl.textContent = msg;
        errEl.classList.add('visible');
      }
      if (!firstError) firstError = el;
    }
    errors.push(msg);
  }

  // Họ tên khách & nhân viên
  const custInput = qs(`#${prefix}CustName`);
  if (!custInput?.value.trim()) {
    markError(`${prefix}CustName`, 'Vui lòng nhập họ tên khách thuê.');
  }

  const staffInput = qs(`#${prefix}StaffName`);
  if (!staffInput?.value.trim()) {
    markError(`${prefix}StaffName`, 'Vui lòng nhập họ tên nhân viên.');
  }

  // Ngày giờ
  const dtInput = qs(`#${prefix}Dt`);
  if (!dtInput?.value && !phase.datetime) {
    markError(`${prefix}Dt`, 'Vui lòng chọn thời gian.');
  }

  // ODO (chỉ kiểm tra ở tab Check-in; tab Check-out đã bỏ nhập ODO)
  if (tabKey === 'checkin') {
    const odoInput = qs(`#${prefix}Odo`);
    if (!odoInput?.value && odoInput?.value !== '0' && !phase.odo && phase.odo !== 0) {
      markError(`${prefix}Odo`, 'Vui lòng nhập số km ODO.');
    }
  }

  // Kiểm tra xác nhận tiền cọc khi Check-out
  if (tabKey === 'checkout') {
    const pol = qs('#hoPolicySelect')?.value || state.contract.depositType || 'CASH';
    if (pol === 'CASH' || pol === 'COMBINED') {
      const cashReceived = qs('#coCashDepositReceived')?.checked;
      if (!cashReceived) {
        errors.push('Vui lòng tick xác nhận "Đã nhận đủ tiền cọc lúc giao xe" trước khi gửi hợp đồng.');
      }
    }
  }

  // 5 Ảnh bắt buộc
  const missingPhotos = REQUIRED_PHOTO_SLOTS.filter(slot =>
    !phase.photos.find(p => p.required === slot.id)
  );
  if (missingPhotos.length > 0) {
    const missingNames = missingPhotos.map(s => s.label).join(', ');
    errors.push(`Thiếu ảnh bắt buộc: ${missingNames}`);
    missingPhotos.forEach(slot => {
      const slotEl = qs(`#${prefix}Photo_${slot.id}`);
      if (slotEl) {
        slotEl.classList.add('required-empty');
        if (!firstError) firstError = slotEl;
      }
    });
  }

  // Ảnh biên bản giấy đã ký
  if (!phase.signedDocPhotos || phase.signedDocPhotos.length === 0) {
    const msg = 'Vui lòng chụp/tải lên ảnh biên bản giấy đã ký xác nhận.';
    errors.push(msg);
    const zone = qs(`#${prefix}SignedDocZone`);
    const errEl = qs(`#${prefix}SignedDocErr`);
    if (zone) {
      zone.classList.add('is-error');
      if (!firstError) firstError = zone;
    }
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.add('visible');
    }
  }

  return { errors, firstError };
}

// ─────────────────────────────────────────────────────────────────────────────
// DRAFT — localStorage
// ─────────────────────────────────────────────────────────────────────────────
function saveDraft() {
  try {
    const draft = {
      activeTab: state.activeTab,
      checkout: _serializePhase(state.checkout),
      checkin: _serializePhase(state.checkin),
    };
    localStorage.setItem(HO_CONFIG.DRAFT_KEY, JSON.stringify(draft));
    showToast('Đã lưu nháp.', 'success', 2000);
  } catch (e) {
    showToast('Không thể lưu nháp (localStorage đầy?)', 'error');
  }
}

function _serializePhase(phase) {
  // Skip file objects & blob URLs
  return {
    ...phase,
    photos: phase.photos.map(p => ({ id: p.id, label: p.label, note: p.note, required: p.required })),
    signedDocPhotos: [],
  };
}

function loadDraft() {
  try {
    const raw = localStorage.getItem(HO_CONFIG.DRAFT_KEY);
    if (!raw) return false;
    const draft = JSON.parse(raw);
    if (draft.checkout) {
      Object.assign(state.checkout, draft.checkout);
      state.checkout.photos = []; // can't restore blob URLs
      state.checkout.signedDocPhotos = [];
    }
    if (draft.checkin) {
      Object.assign(state.checkin, draft.checkin);
      state.checkin.photos = [];
      state.checkin.signedDocPhotos = [];
    }
    return true;
  } catch (e) {
    return false;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SYNC TO CUSTOMER (trips.html & store-orders)
// ─────────────────────────────────────────────────────────────────────────────
function _phaseHasUserInput(tabKey) {
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';
  const p = state[tabKey];
  const odoVal = qs(`#${prefix}Odo`)?.value?.trim() || String(p.odo || '').trim();
  const dtVal = qs(`#${prefix}Dt`)?.value?.trim() || String(p.datetime || '').trim();
  const noteVal = qs(`#${prefix}Note`)?.value?.trim() || String(p.note || '').trim();
  if (odoVal || dtVal || noteVal) return true;
  if ((p.photos && p.photos.length > 0) || (p.signedDocPhotos && p.signedDocPhotos.length > 0) || p.video360) return true;
  if (p.damages && p.damages.length > 0) return true;
  if (tabKey === 'checkin') {
    if (Number(p.overtimeHours) > 0 || p.cleaningFee || Number(p.customFee) > 0 || (p.customFeeNote && p.customFeeNote.trim())) {
      return true;
    }
    if (p.fuel && p.fuel !== state.checkout.fuel) return true;
  }
  return false;
}

function _exportPhaseForSync(tabKey, submitted) {
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';
  const p = state[tabKey];
  const c = state.contract;
  const odoVal = qs(`#${prefix}Odo`)?.value?.trim() || p.odo || '';
  const dtVal = qs(`#${prefix}Dt`)?.value?.trim() || p.datetime || '';
  const custName = qs(`#${prefix}CustName`)?.value?.trim() || p.customerName || c.customerName || '';
  const staffName = qs(`#${prefix}StaffName`)?.value?.trim() || p.staffName || c.staffName || '';
  const noteVal = qs(`#${prefix}Note`)?.value?.trim() || p.note || '';

  const allPhotos = (p.photos || []).map(ph => ({
    id: ph.id,
    url: ph.dataUrl || (ph.url && !String(ph.url).startsWith('blob:') ? ph.url : ''),
    label: ph.label || '',
    note: ph.note || '',
    required: ph.required || null,
  })).filter(ph => ph.url);

  const carPhotos = allPhotos.filter(ph => ph.required !== 'req-odo');
  const odoPhotos = allPhotos.filter(ph => ph.required === 'req-odo');
  const docPhotos = (p.signedDocPhotos || []).map((d, i) => ({
    id: d.id,
    url: d.dataUrl || (d.url && !String(d.url).startsWith('blob:') ? d.url : ''),
    name: d.name || `Biên bản trang ${i + 1}`,
  })).filter(d => d.url);

  const out = {
    submitted: Boolean(submitted),
    submittedAt: submitted ? new Date().toLocaleString('vi-VN') : '',
    datetime: dtVal,
    customerName: custName,
    staffName: staffName,
    odo: odoVal,
    fuel: p.fuel || 'FULL',
    note: noteVal,
    carPhotos,
    odoPhotos,
    docPhotos,
    checklist: (p.checklist || []).map(item => ({
      id: item.id,
      name: item.name,
      status: item.status || 'ok',
      note: item.note || '',
    })),
    damages: (p.damages || []).map(d => ({
      id: d.id,
      x: d.x,
      y: d.y,
      type: d.type,
      severity: d.severity,
      note: d.note || '',
      fee: Number(d.fee) || 0,
      age: d.age || (tabKey === 'checkout' ? 'old' : 'new'),
    })),
  };

  if (tabKey === 'checkout') {
    out.video360 = p.video360 ? {
      id: p.video360.id,
      name: p.video360.name || 'video-360.webm',
      size: p.video360.size || 0,
      type: p.video360.type || 'video/webm',
    } : null;
    out.customerPhone = qs('#coCustPhone')?.value?.trim() || c.customerPhone || '';
    out.customerCCCD = qs('#coCustCCCD')?.value?.trim() || c.customerCCCD || '';
    out.customerLicense = qs('#coCustLicense')?.value?.trim() || c.customerLicense || '';
    out.pickupAddr = qs('#coPickupAddr')?.value?.trim() || c.pickupAddr || '';
  } else {
    const dist = calcDistance(odoVal, qs('#coOdo')?.value || state.checkout.odo);
    const allowedKm = calcAllowedKm(c.rentDays, c.kmPerDayLimit);
    out.distance = dist;
    out.allowedKm = allowedKm;
    out.overtimeHours = Number(qs('#ciOvertimeHours')?.value ?? p.overtimeHours) || 0;
    out.cleaningFee = Boolean(qs('#ciCleaningFee')?.checked ?? p.cleaningFee);
    out.customFee = Number(qs('#ciCustomFee')?.value ?? p.customFee) || 0;
    out.customFeeNote = qs('#ciCustomFeeNote')?.value?.trim() || p.customFeeNote || '';
    out.settlement = calcSettlement();
  }
  return out;
}

function _openVideoIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('No IndexedDB'));
    const req = indexedDB.open('ridehub_handover_media_db', 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('videos')) {
        db.createObjectStore('videos', { keyPath: 'id' });
      }
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = () => reject(req.error);
  });
}

async function _saveVideoToIdb(videoId, blob) {
  if (!videoId || !blob) return false;
  try {
    const db = await _openVideoIdb();
    return await new Promise((resolve) => {
      const tx = db.transaction('videos', 'readwrite');
      tx.objectStore('videos').put({ id: videoId, blob, updatedAt: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (_) {
    return false;
  }
}

async function _loadVideoFromIdb(videoId) {
  if (!videoId) return null;
  try {
    const db = await _openVideoIdb();
    return await new Promise((resolve) => {
      if (!db.objectStoreNames.contains('videos')) return resolve(null);
      const tx = db.transaction('videos', 'readonly');
      const getReq = tx.objectStore('videos').get(videoId);
      getReq.onsuccess = () => resolve(getReq.result?.blob || null);
      getReq.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

function renderVideo360() {
  const preview = qs('#coVideo360Preview');
  const clearBtn = qs('#coVideoClearBtn');
  const metaEl = qs('#coVideo360Meta');
  const v = state.checkout.video360;
  if (!preview || !metaEl) return;

  if (v && (v.url || v.id)) {
    if (v.url) {
      preview.src = v.url;
      preview.hidden = false;
    } else {
      preview.hidden = true;
    }
    if (clearBtn) clearBtn.hidden = false;
    const sizeMb = v.size ? ` (${(v.size / 1024 / 1024).toFixed(1)} MB)` : '';
    metaEl.textContent = `✓ Đã đính kèm: ${v.name || 'video-360'}${sizeMb}`;
    metaEl.style.color = '#15803d';
  } else {
    preview.removeAttribute('src');
    preview.load();
    preview.hidden = true;
    if (clearBtn) clearBtn.hidden = true;
    metaEl.textContent = 'Chưa có video 360°';
    metaEl.style.color = '#475569';
  }
}

function _setCheckoutVideoBlob(blob, name) {
  if (!blob) return;
  if (state.checkout.video360?.url && state.checkout.video360.url.startsWith('blob:')) {
    try { URL.revokeObjectURL(state.checkout.video360.url); } catch (_) {}
  }
  const vidId = `${_normId(state.contract.contractId || 'HD')}_co_360`;
  const url = URL.createObjectURL(blob);
  state.checkout.video360 = {
    id: vidId,
    name: name || 'video-360.webm',
    size: blob.size || 0,
    type: blob.type || 'video/webm',
    blob,
    url,
  };
  _saveVideoToIdb(vidId, blob);
  renderVideo360();
}

let _activeMediaRecorder = null;
let _activeMediaStream = null;
let _recordedChunks = [];

function _stopCameraRecording() {
  if (_activeMediaRecorder && _activeMediaRecorder.state !== 'inactive') {
    _activeMediaRecorder.stop();
  }
  if (_activeMediaStream) {
    _activeMediaStream.getTracks().forEach(tr => tr.stop());
    _activeMediaStream = null;
  }
  const liveEl = qs('#coVideoLivePreview');
  if (liveEl) {
    liveEl.srcObject = null;
    liveEl.hidden = true;
  }
  const recBtn = qs('#coVideoRecordBtn');
  if (recBtn) {
    recBtn.textContent = '🎥 Quay trực tiếp (Camera)';
    recBtn.style.background = '#eff6ff';
    recBtn.style.borderColor = '#93c5fd';
    recBtn.style.color = '#1d4ed8';
  }
}

async function toggleLiveVideo360Record() {
  const recBtn = qs('#coVideoRecordBtn');
  const liveEl = qs('#coVideoLivePreview');

  if (_activeMediaRecorder && _activeMediaRecorder.state === 'recording') {
    _stopCameraRecording();
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showToast('Trình duyệt không hỗ trợ quay trực tiếp. Vui lòng chọn "Chọn / Quay video từ thiết bị".', 'info', 4000);
    qs('#coVideo360Input')?.click();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: true });
    _activeMediaStream = stream;
    _recordedChunks = [];
    if (liveEl) {
      liveEl.srcObject = stream;
      liveEl.hidden = false;
    }

    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ? 'video/webm;codecs=vp8' : 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType });
    _activeMediaRecorder = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) _recordedChunks.push(e.data);
    };
    recorder.onstop = () => {
      if (_recordedChunks.length > 0) {
        const blob = new Blob(_recordedChunks, { type: mimeType });
        _setCheckoutVideoBlob(blob, `quay-360-${Date.now()}.webm`);
        showToast('Đã lưu video quay quanh xe 360°.', 'success', 2500);
      }
      _activeMediaRecorder = null;
    };

    recorder.start();
    if (recBtn) {
      recBtn.textContent = '⏹ Dừng quay & Lưu video';
      recBtn.style.background = '#fee2e2';
      recBtn.style.borderColor = '#fca5a5';
      recBtn.style.color = '#b91c1c';
    }
  } catch (err) {
    showToast('Không truy cập được camera. Vui lòng dùng nút chọn video từ thiết bị.', 'error', 3500);
  }
}

async function _syncHandoverToCustomerRecords({ saveCheckout, saveCheckin }) {
  await Promise.all([
    _ensurePhaseMediaEncoded(state.checkout),
    _ensurePhaseMediaEncoded(state.checkin),
  ]);
  if (state.checkout.video360?.blob && state.checkout.video360?.id) {
    await _saveVideoToIdb(state.checkout.video360.id, state.checkout.video360.blob);
  }

  const c = state.contract;
  const key = _normId(c.contractId || 'HD-2026-08842');
  const map = _loadHandoverRecords();
  const prev = map[key] || {};

  const coData = saveCheckout ? _exportPhaseForSync('checkout', true) : (prev.checkout || _exportPhaseForSync('checkout', false));
  const ciData = saveCheckin ? _exportPhaseForSync('checkin', true) : (prev.checkin || _exportPhaseForSync('checkin', false));

  const vehicleTitle = `${c.brand || ''} ${c.model || ''}`.trim() || 'Xe thuê RideHub';
  const hasPledge = c.depositType === 'VEHICLE_PLEDGE' || c.depositType === 'COMBINED';
  const collateralInfo = hasPledge ? (qs('#coCollateralInfo')?.value?.trim() || c.collateralInfo || '') : '';

  const record = {
    contractId: key,
    bookingId: key,
    vehicleName: vehicleTitle,
    vehicleFullLabel: `${vehicleTitle}${c.year ? ` (${c.year})` : ''}`,
    licensePlate: c.licensePlate || '',
    pickupAddr: qs('#coPickupAddr')?.value?.trim() || c.pickupAddr || 'Tại cửa hàng RideHub',
    returnAddr: c.returnAddr || qs('#coPickupAddr')?.value?.trim() || 'Tại cửa hàng RideHub',
    depositType: c.depositType || 'CASH',
    deposit: c.depositType === 'VEHICLE_PLEDGE' ? 0 : (Number(c.deposit) || 0),
    collateralInfo,
    collateralHeld: hasPledge ? Boolean(qs('#coCollateralHeld')?.checked ?? c.collateralHeld) : false,
    collateralOutHandler: hasPledge ? (qs('#coCollateralHandler')?.value?.trim() || c.collateralOutHandler || coData.staffName || '') : '',
    collateralOutTime: hasPledge ? (qs('#coCollateralTime')?.value || c.collateralOutTime || '') : '',
    collateralOutCustConfirmed: hasPledge ? Boolean(qs('#coCollateralCustConfirmed')?.checked ?? c.collateralOutCustConfirmed) : false,
    collateralReturned: hasPledge ? Boolean(qs('#ciCollateralReturned')?.checked ?? c.collateralReturned) : false,
    collateralInHandler: hasPledge ? (qs('#ciCollateralHandler')?.value?.trim() || c.collateralInHandler || ciData.staffName || '') : '',
    collateralInTime: hasPledge ? (qs('#ciCollateralTime')?.value || c.collateralInTime || '') : '',
    collateralInCustConfirmed: hasPledge ? Boolean(qs('#ciCollateralCustConfirmed')?.checked ?? c.collateralInCustConfirmed) : false,
    kmPerDayLimit: c.kmPerDayLimit || 200,
    rentDays: c.rentDays || 2,
    overKmFee: c.overKmFee || HO_CONFIG.OVER_MILEAGE_FEE_PER_KM,
    checkoutSubmitted: Boolean(coData.submitted || prev.checkoutSubmitted),
    checkinSubmitted: Boolean(ciData.submitted || prev.checkinSubmitted),
    customerConfirmed: Boolean(prev.customerConfirmed),
    customerConfirmedAt: prev.customerConfirmedAt || '',
    updatedAt: new Date().toISOString(),
    checkout: coData,
    checkin: ciData,
  };

  map[key] = record;
  _saveHandoverRecords(map);

  // Đồng bộ trực tiếp vào danh sách chuyến đi của khách hàng (ridehub_trips_list) nếu trùng mã đơn/xe & đưa lên đầu danh sách
  try {
    const rawTrips = localStorage.getItem(HO_CONFIG.TRIPS_STORAGE_KEY);
    if (rawTrips) {
      const parsed = JSON.parse(rawTrips);
      if (Array.isArray(parsed)) {
        // Loại bỏ trùng lặp theo id trước khi cập nhật
        const trips = [];
        const seenIds = new Set();
        parsed.forEach(item => {
          const idKey = _normId(item?.id);
          if (!idKey || seenIds.has(idKey)) return;
          seenIds.add(idKey);
          trips.push(item);
        });
        const normVeh = s => String(s || '').toLowerCase().replace(/\(\d{4}\)/g, '').replace(/\s+/g, ' ').trim();
        const tIdx = trips.findIndex(t => _normId(t.id) === key || (normVeh(t.vehicle) && normVeh(t.vehicle) === normVeh(vehicleTitle)));
        if (tIdx !== -1) {
          const trip = trips[tIdx];
          trip.handoverContractId = key;
          trip.handoverDelivered = Boolean(record.checkoutSubmitted);
          trip.handoverCheckinCompleted = Boolean(record.checkinSubmitted);
          trip.handoverUpdatedAt = record.updatedAt;
          trip.handoverOdo = coData.odo || trip.handoverOdo;
          trip.handoverCarPhotos = (coData.carPhotos || []).map(p => p.url);
          if (coData.odoPhotos && coData.odoPhotos[0]) trip.handoverOdoPhotoUrl = coData.odoPhotos[0].url;
          trip.handoverDocPhotos = (coData.docPhotos || []).map(d => d.url);
          trip.handoverCollateralType = record.depositType === 'CASH' ? 'cash' : 'vehicle';
          trip.handoverCollateralCash = record.deposit;
          trip.handoverCollateralVehInfo = record.collateralInfo || trip.handoverCollateralVehInfo;
          trip.handoverCollateralPlate = record.licensePlate || trip.handoverCollateralPlate;
          trip.handoverProtocolData = record;
          // Đưa chuyến đi vừa lập biên bản lên đầu danh sách
          if (tIdx > 0) {
            trips.splice(tIdx, 1);
            trips.unshift(trip);
          }
          localStorage.setItem(HO_CONFIG.TRIPS_STORAGE_KEY, JSON.stringify(trips));
        }
      }
    }
  } catch (_) {}

  // Đồng bộ vào danh sách đơn cửa hàng (ridehub_store_orders_v1)
  try {
    const rawOrders = localStorage.getItem(HO_CONFIG.STORE_ORDERS_KEY);
    if (rawOrders) {
      const orders = JSON.parse(rawOrders);
      if (Array.isArray(orders)) {
        const oIdx = orders.findIndex(o => _normId(o.id) === key);
        if (oIdx !== -1) {
          orders[oIdx].handoverDelivered = Boolean(record.checkoutSubmitted);
          orders[oIdx].handoverCheckinCompleted = Boolean(record.checkinSubmitted);
          orders[oIdx].handoverProtocolData = record;
          if (record.checkinSubmitted && ciData.settlement) {
            orders[oIdx].returnSettlement = ciData.settlement;
          }
          localStorage.setItem(HO_CONFIG.STORE_ORDERS_KEY, JSON.stringify(orders));
        }
      }
    }
  } catch (_) {}

  // Gửi thông báo cho khách hàng
  try {
    if (window.AuthRBAC?.pushNotification) {
      window.AuthRBAC.pushNotification({
        role: 'customer',
        type: 'booking',
        title: saveCheckin
          ? `Cửa hàng đã lập biên bản Check-in trả xe #${key}`
          : `Cửa hàng đã lập biên bản giao xe #${key}`,
        body: saveCheckin
          ? `Biên bản nhận xe & quyết toán ${vehicleTitle} (ODO trả: ${ciData.odo || '—'} km) đã được đồng bộ về mục Chuyến đi.`
          : `Biên bản giao xe ${vehicleTitle} (ODO: ${coData.odo || '—'} km, Nhiên liệu: ${coData.fuel}) đã sẵn sàng để bạn kiểm tra & xác nhận tại trang Chuyến đi.`,
        link: 'trips.html',
      });
    }
  } catch (_) {}

  return record;
}

// ─────────────────────────────────────────────────────────────────────────────
// SUBMIT — Nút luôn sáng xanh, hỗ trợ lưu Check-out trước giao xe hoặc Check-in / cả 2
// ─────────────────────────────────────────────────────────────────────────────
function _compressFileToDataUrl(file, cb) {
  try {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 900;
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((img.naturalWidth || 640) * scale));
          canvas.height = Math.max(1, Math.round((img.naturalHeight || 480) * scale));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          cb(canvas.toDataURL('image/jpeg', 0.72));
        } catch (_) { cb(typeof reader.result === 'string' ? reader.result : ''); }
      };
      img.onerror = () => cb(typeof reader.result === 'string' ? reader.result : '');
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  } catch (_) { cb(''); }
}

function buildDefaultHandoverContractText() {
  const c = state.contract || {};
  const custName = qs('#coCustName')?.value?.trim() || state.checkout.customerName || c.customerName || 'Khách thuê';
  const custPhone = qs('#coCustPhone')?.value?.trim() || c.customerPhone || '—';
  const custCccd = qs('#coCustCCCD')?.value?.trim() || c.customerCCCD || '—';
  const custLic = qs('#coCustLicense')?.value?.trim() || c.customerLicense || '—';
  const storeRep = qs('#coStoreRepName')?.value?.trim() || qs('#coStaffName')?.value?.trim() || c.staffName || 'Đại diện GreenRide Q.1';
  const pickupAddr = qs('#coPickupAddr')?.value?.trim() || c.pickupAddr || '45 Lý Tự Trọng, Quận 1, TP.HCM';
  const vehName = `${c.brand || ''} ${c.model || ''}`.trim() || 'Phương tiện RideHub';
  const plate = c.licensePlate || 'Đang cập nhật';
  const dtStr = qs('#coDt')?.value ? qs('#coDt').value.replace('T', ' ') : new Date().toLocaleString('vi-VN');
  const pol = qs('#hoPolicySelect')?.value || c.depositType || 'CASH';
  const depAmt = Number(qs('#coCashDepositAmount')?.value || c.deposit || 0).toLocaleString('vi-VN') + 'đ';
  const pledgeText = qs('#coCollateralInfo')?.value?.trim() || c.collateralInfo || 'Không thế chấp xe';
  const cashMethod = qs('#coCashDepositMethod')?.value || state.checkout.cashPaymentMethod || 'Chuyển khoản VietQR';
  const pledgePlate = qs('#coCollateralPlate')?.value?.trim() || c.collateralPlate || '';
  const pledgeFull = pledgePlate ? `${pledgeText} (BS: ${pledgePlate})` : pledgeText;
  const guaranteeLine = pol === 'VEHICLE_PLEDGE'
    ? `Thế chấp tài sản: ${pledgeFull} (Miễn cọc tiền)`
    : pol === 'COMBINED'
      ? `Đặt cọc tiền: ${depAmt} (${cashMethod}) + Thế chấp: ${pledgeFull}`
      : `Đặt cọc giữ xe: ${depAmt} (${cashMethod})`;
  const odoStr = qs('#coOdo')?.value?.trim() || state.checkout.odo || 'Theo ảnh đồng hồ ODO';
  const hasOdoPhoto = (state.checkout.photos || []).some((p) => p.required === 'req-odo');
  const hasVideo360 = Boolean(state.checkout.videoUrl || state.checkout.videoPreviewUrl);
  return [
    'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
    'Độc lập - Tự do - Hạnh phúc',
    '----------------------------------------',
    `HỢP ĐỒNG BÀN GIAO & THUÊ PHƯƠNG TIỆN TỰ LÁI (${qs('#coContractDocNo')?.value || ('HD-BG-' + (c.contractId || 'RH'))})`,
    '',
    `1. BÊN GIAO XE (BÊN A): ${c.stationName || 'GreenRide Q.1'} — Đại diện: ${storeRep}`,
    `   Địa chỉ trạm: ${localStorage.getItem('ridehub_store_station_address') || '45 Lý Tự Trọng, Quận 1, TP.HCM'}`,
    `2. BÊN NHẬN THUÊ (BÊN B): Ông/Bà ${custName}`,
    `   SĐT: ${custPhone} | CCCD: ${custCccd} | GPLX: ${custLic}`,
    `3. PHƯƠNG TIỆN BÀN GIAO: ${vehName} — Biển số: ${plate}`,
    `   Thời điểm giao xe: ${dtStr} | Địa điểm bàn giao: ${pickupAddr}`,
    `   3. Ảnh chụp đồng hồ ODO xe: ${odoStr}${odoStr && odoStr !== 'Theo ảnh đồng hồ ODO' ? ' km' : ''} (${hasOdoPhoto ? 'Đã chụp ảnh đồng hồ ODO' : 'Đang cập nhật ảnh ODO'})`,
    `   Video quay quanh xe (360°): ${hasVideo360 ? 'Đã đính kèm video 360° kiểm tra ngoại thất' : 'Kiểm tra trực tiếp theo 5 ảnh bắt buộc'}`,
    `   Định mức quãng đường: ${c.kmPerDayLimit || 200} km/ngày (Phí vượt: ${formatVnd(c.overKmFee || 3500)}/km)`,
    `4. ĐẶT CỌC & TÀI SẢN BẢO ĐẢM: ${guaranteeLine}`,
    '5. CAM KẾT HAI BÊN:',
    '   - Bên A bàn giao xe đúng chủng loại, đầy đủ giấy tờ hợp lệ, phanh/đèn/lốp an toàn, ảnh hiện trạng 4 góc + 3. Ảnh chụp đồng hồ ODO xe và Video quay quanh xe (360°).',
    '   - Bên B kiểm tra hiện trạng xe, đồng ý các điều khoản sử dụng, không giao xe cho bên thứ 3, chịu trách nhiệm phí phạt nguội/VETC và trả xe đúng giờ.',
    '   - Khi hoàn trả xe, hai bên lập Biên bản nhận xe và quyết toán phụ phí phát sinh (nếu có) qua VietQR hoặc tiền mặt.'
  ].join('\n');
}

function _buildHandoverContractPayload() {
  return {
    contractCode: qs('#coContractDocNo')?.value?.trim() || `HD-BG-${state.contract.contractId}`,
    storeRepName: qs('#coStoreRepName')?.value?.trim() || qs('#coStaffName')?.value?.trim() || 'Đại diện cửa hàng',
    customerName: qs('#coCustName')?.value?.trim() || state.checkout.customerName,
    customerPhone: qs('#coCustPhone')?.value?.trim() || state.contract.customerPhone,
    vehicle: `${state.contract.brand} ${state.contract.model}`.trim(),
    licensePlate: state.contract.licensePlate,
    pickupLocation: qs('#coPickupAddr')?.value?.trim() || state.contract.pickupAddr,
    handoverTime: qs('#coDt')?.value || new Date().toLocaleString('vi-VN'),
    termsText: buildDefaultHandoverContractText(),
    storeSigned: true,
    createdAt: new Date().toLocaleString('vi-VN'),
  };
}

function _syncPhaseStateToOrderAndTrips(targetPhase, extraData) {
  const ordId = String(state.contract.contractId || '');
  const ordNum = ordId.replace(/\D/g, '');
  const matchById = (item) => {
    if (!item) return false;
    const iId = String(item.order_code || item.bookingId || item.id || '');
    const iNum = iId.replace(/\D/g, '');
    if (iId === ordId || (ordNum && iNum && ordNum === iNum)) return true;
    const cVeh = `${state.contract.brand} ${state.contract.model}`.trim().toLowerCase();
    const iVeh = String(item.vehicle || '').toLowerCase();
    return Boolean(cVeh && iVeh && (iVeh.includes(cVeh) || cVeh.includes(iVeh)));
  };

  // 1. Lưu record bàn giao chi tiết theo bookingId để lần sau mở Check-in tự khôi phục
  try {
    const recKey = 'ridehub_handover_records_v1';
    const recs = JSON.parse(localStorage.getItem(recKey) || '{}');
    const prev = recs[ordId] || {};
    recs[ordId] = {
      ...prev,
      ...(extraData || {}),
      contract: state.contract,
      updatedAt: Date.now(),
    };
    localStorage.setItem(recKey, JSON.stringify(recs));
  } catch (_) {}

  const policyVal = qs('#hoPolicySelect')?.value || state.contract.depositType || 'CASH';
  const collateralTypeNorm = policyVal === 'COMBINED' ? 'combined' : policyVal === 'VEHICLE_PLEDGE' ? 'vehicle' : 'cash';
  const collateralCashAmt = policyVal === 'VEHICLE_PLEDGE' ? 0 : Number(qs('#coCashDepositAmount')?.value || state.contract.deposit || 0);
  const cashMethodVal = qs('#coCashDepositMethod')?.value || state.checkout.cashPaymentMethod || 'Chuyển khoản VietQR';
  const cashReceivedVal = Boolean(qs('#coCashDepositReceived')?.checked || state.checkout.cashReceived);
  const collateralInfoVal = qs('#coCollateralInfo')?.value?.trim() || state.contract.collateralInfo || '';
  const collateralPlateVal = qs('#coCollateralPlate')?.value?.trim() || state.contract.collateralPlate || '';
  const collateralHandlerVal = qs('#coCollateralHandler')?.value?.trim() || state.contract.collateralOutHandler || '';
  const collateralTimeVal = qs('#coCollateralTime')?.value || state.contract.collateralOutTime || '';
  const collateralHeldVal = Boolean(qs('#coCollateralHeld')?.checked || state.contract.collateralHeld);
  const odoVal = qs('#coOdo')?.value?.trim() || state.checkout.odo || '';

  // 2. Cập nhật danh sách đơn hàng cửa hàng (theo scope cửa hàng)
  let matchedStoreOrder = null;
  try {
    const scopedOrdersKey = HO_CONFIG.STORE_ORDERS_KEY;
    const sOrders = JSON.parse(localStorage.getItem(scopedOrdersKey) || '[]');
    sOrders.forEach((o) => {
      if (!matchById(o)) return;
      matchedStoreOrder = o;
      if (targetPhase === 'checkout') {
        o.handoverStatus = 'delivered';
        o.handoverDelivered = true;
        o.handoverDeliveredAt = new Date().toLocaleString('vi-VN');
        o.handoverContract = extraData.contractObj;
        o.handoverPhotos = extraData.carPhotos;
        o.handoverDocPhotos = extraData.docPhotos;
        o.handoverOdo = odoVal;
        if (extraData.odoPhoto) o.handoverOdoPhotoUrl = extraData.odoPhoto;
        if (extraData.videoUrl) o.handoverVideoUrl = extraData.videoUrl;
        o.depositType = policyVal;
        o.handoverCollateralType = collateralTypeNorm;
        o.handoverCollateralCash = collateralCashAmt;
        o.handoverCollateralPaymentMethod = cashMethodVal;
        o.handoverCashReceived = cashReceivedVal;
        if (extraData.cashProofUrl) o.handoverCashProofUrl = extraData.cashProofUrl;
        o.handoverCollateralVehInfo = collateralInfoVal;
        o.handoverCollateralPlate = collateralPlateVal;
        o.handoverCollateralHandler = collateralHandlerVal;
        o.handoverCollateralTime = collateralTimeVal;
        o.handoverCollateralHeld = collateralHeldVal;
        if (Array.isArray(extraData.collateralPhotos) && extraData.collateralPhotos.length) {
          o.handoverCollateralPhotos = extraData.collateralPhotos;
        }
      } else {
        o.handoverStatus = 'returned';
        o.handoverReturned = true;
        o.handoverReturnedAt = new Date().toLocaleString('vi-VN');
        o.returnSettlement = extraData.returnSettlement;
      }
    });
    localStorage.setItem(scopedOrdersKey, JSON.stringify(sOrders));
  } catch (_) {}

  // 3. Đồng bộ sang Chuyến đi của khách hàng (ridehub_trips_list)
  try {
    const trips = JSON.parse(localStorage.getItem('ridehub_trips_list') || '[]');
    let tObj = trips.find(matchById);
    if (!tObj) {
      tObj = {
        id: ordId || ('RH-' + Date.now().toString().slice(-6)),
        bookingId: ordId,
        vehicle: `${state.contract.brand} ${state.contract.model}`.trim() || 'Xe thuê RideHub',
        specs: 'Số tự động · Tiêu chuẩn RideHub',
        schedule: (matchedStoreOrder && matchedStoreOrder.schedule) || 'Theo lịch hợp đồng',
        deliveryMode: (matchedStoreOrder && matchedStoreOrder.deliveryMode) || 'Nhận tại trạm',
        address: qs('#coPickupAddr')?.value?.trim() || state.contract.pickupAddr || '45 Lý Tự Trọng, Q.1, TP.HCM',
        addons: matchedStoreOrder && matchedStoreOrder.addons ? [matchedStoreOrder.addons] : [],
        totalNum: Number(matchedStoreOrder?.total || 320000),
        depositNum: Number(matchedStoreOrder?.deposit || state.contract.deposit || 96000),
        phase: 'upcoming',
        storeApproved: true,
        remainingSec: 3600 * 6,
      };
      trips.unshift(tObj);
    }
    if (targetPhase === 'checkout') {
      tObj.handoverDelivered = true;
      tObj.handoverDeliveredAt = new Date().toLocaleString('vi-VN');
      tObj.handoverContract = extraData.contractObj;
      if (extraData.carPhotos && extraData.carPhotos.length) tObj.handoverCarPhotos = extraData.carPhotos;
      if (extraData.odoPhoto) tObj.handoverOdoPhotoUrl = extraData.odoPhoto;
      if (extraData.videoUrl) tObj.handoverVideoUrl = extraData.videoUrl;
      if (extraData.docPhotos && extraData.docPhotos.length) tObj.handoverDocPhotos = extraData.docPhotos;
      tObj.handoverCollateralType = collateralTypeNorm;
      tObj.handoverCollateralVehInfo = collateralInfoVal;
      tObj.handoverCollateralPlate = collateralPlateVal;
      tObj.handoverCollateralHandler = collateralHandlerVal;
      tObj.handoverCollateralTime = collateralTimeVal;
      tObj.handoverCollateralHeld = collateralHeldVal;
      tObj.handoverCollateralCash = collateralCashAmt;
      tObj.handoverCollateralPaymentMethod = cashMethodVal;
      tObj.handoverCashReceived = cashReceivedVal;
      if (extraData.cashProofUrl) tObj.handoverCashProofUrl = extraData.cashProofUrl;
      if (Array.isArray(extraData.collateralPhotos) && extraData.collateralPhotos.length) {
        tObj.handoverCollateralPhotos = extraData.collateralPhotos;
      }
      tObj.handoverOdo = odoVal || '12.450';
    } else {
      tObj.handoverReturned = true;
      tObj.returnSettlement = extraData.returnSettlement;
    }
    localStorage.setItem('ridehub_trips_list', JSON.stringify(trips));
  } catch (_) {}
}

async function submitHandover() {
  const targetTab = state.activeTab === 'checkin' ? 'checkin' : 'checkout';
  const res = validatePhase(targetTab);
  if (res.errors.length > 0) {
    res.firstError?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    showToast(res.errors[0] || `Vui lòng điền đủ các mục báo đỏ ở tab ${targetTab === 'checkout' ? 'Giao xe' : 'Nhận xe'}!`, 'error', 4500);
    return;
  }

  const submitBtn = qs('#hoSubmitBtn');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="ho-spinner"></span> Đang lưu...';
  }

  try {
    const token = getAuthToken();
    const numericBookingId = _resolveNumericBookingId();
    const ordId = state.contract.contractId || 'RH-ORDER';

    if (targetTab === 'checkout') {
      const contractObj = _buildHandoverContractPayload();
      const carPhotos = (state.checkout.photos || []).map((p) => p.dataUrl || p.url).filter((u) => u && !u.startsWith('blob:'));
      const odoItem = (state.checkout.photos || []).find((p) => p.required === 'req-odo');
      const odoPhoto = (odoItem && (odoItem.dataUrl || odoItem.url)) || '';
      const docPhotos = (state.checkout.signedDocPhotos || []).map((d) => d.dataUrl || d.url).filter((u) => u && !u.startsWith('blob:'));
      const videoUrl = state.checkout.videoUrl || '';
      const cashProofUrl = state.checkout.cashProofUrl || '';
      const collateralPhotos = Array.isArray(state.checkout.collateralPhotos) ? state.checkout.collateralPhotos : [];

      _syncPhaseStateToOrderAndTrips('checkout', {
        contractObj,
        carPhotos,
        odoPhoto: (odoPhoto && !odoPhoto.startsWith('blob:') ? odoPhoto : ''),
        videoUrl,
        cashProofUrl,
        collateralPhotos,
        docPhotos,
      });

      if (token && numericBookingId > 0) {
        try { await _submitSinglePhaseToBackend('checkout', numericBookingId, token, contractObj); } catch (apiErr) { console.warn('[Handover API]', apiErr); }
      }
      if (window.AuthRBAC && typeof window.AuthRBAC.pushNotification === 'function') {
        window.AuthRBAC.pushNotification({
          role: 'customer',
          type: 'booking',
          title: `Cửa hàng đã bàn giao xe & Hợp đồng #${ordId}`,
          body: `Hợp đồng bàn giao ${contractObj.contractCode} đã sẵn sàng. Vui lòng vào Chuyến đi để xem và xác nhận nhận xe!`,
          link: 'trips.html'
        });
      }
      showToast('Đã hoàn tất bàn giao xe & gửi Hợp đồng cho khách hàng! Nút trên đơn đã chuyển sang "Lập biên bản nhận xe".', 'success', 5000);
    } else {
      const settl = calcSettlement();
      const extraScratch = Number(settl.damageFee || 0);
      const extraOther = Number(settl.overtimeFee || 0) + Number(settl.overKmFee || 0) + Number(settl.cleaningFee || 0) + Number(settl.customFee || 0);
      const totalCustomerPay = (state.contract.depositType === 'VEHICLE_PLEDGE') ? settl.totalDeductions : Math.max(0, settl.totalDeductions);
      const returnSettlement = {
        hasScratch: extraScratch > 0,
        scratchFee: extraScratch,
        hasToll: extraOther > 0,
        tollFee: extraOther,
        overtimeFee: settl.overtimeFee,
        overKmFee: settl.overKmFee,
        cleaningFee: settl.cleaningFee,
        damageFee: settl.damageFee,
        customFee: settl.customFee,
        customFeeNote: state.checkin.customFeeNote || '',
        totalDeductions: settl.totalDeductions,
        payableAmount: totalCustomerPay,
        refundAmount: Math.max(0, settl.refund),
        createdAt: new Date().toLocaleString('vi-VN'),
      };

      _syncPhaseStateToOrderAndTrips('checkin', { returnSettlement });

      if (token && numericBookingId > 0) {
        try { await _submitSinglePhaseToBackend('checkin', numericBookingId, token, null); } catch (apiErr) { console.warn('[Handover API]', apiErr); }
      }
      if (window.AuthRBAC && typeof window.AuthRBAC.pushNotification === 'function') {
        window.AuthRBAC.pushNotification({
          role: 'customer',
          type: 'payment',
          title: `Biên bản nhận xe & Quyết toán QR #${ordId}`,
          body: `Cửa hàng đã lập biên bản nhận xe. Vui lòng vào Chuyến đi -> Quyết toán trả xe để kiểm tra & quét mã QR thanh toán.`,
          link: 'trips.html'
        });
      }
      showToast('Đã hoàn tất Lập biên bản nhận xe & gửi mã QR quyết toán cho khách hàng!', 'success', 5000);
    }
    try { localStorage.removeItem(HO_CONFIG.DRAFT_KEY); } catch {}
  } catch (err) {
    showToast(err?.message || 'Lỗi khi gửi biên bản. Vui lòng thử lại.', 'error', 5000);
    console.error('[Handover] Submit error:', err);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      const iconHtml = window.RHStoreIcons ? window.RHStoreIcons.svg('check', { size: 15, strokeWidth: 2.5 }) : '';
      submitBtn.innerHTML = state.activeTab === 'checkout'
        ? iconHtml + ' Hoàn tất bàn giao xe & Gửi hợp đồng'
        : iconHtml + ' Hoàn tất nhận xe & Gửi quyết toán QR';
    }
  }
}

async function _submitSinglePhaseToBackend(tabKey, bookingId, token, contractObj) {
  const co = state.checkout;
  const ci = state.checkin;
  const c = state.contract;
  const settl = calcSettlement();
  const suffix = Date.now().toString().slice(-5);
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const hasPledge = c.depositType === 'VEHICLE_PLEDGE' || c.depositType === 'COMBINED';
  if (tabKey === 'checkout') {
    const coBody = {
      protocol_code: `BB-OUT-${bookingId}-${suffix}`,
      booking_id: bookingId,
      protocol_type: 'CHECK_OUT',
      handover_location: qs('#coPickupAddr')?.value?.trim() || c.pickupAddr || 'Cửa hàng RideHub',
      vehicle_name: `${c.brand} ${c.model}`.trim() || 'Xe thuê',
      license_plate: c.licensePlate || 'Chưa cập nhật',
      vehicle_category: 'CAR',
      customer_name: qs('#coCustName')?.value?.trim() || co.customerName,
      customer_cccd: qs('#coCustCCCD')?.value?.trim() || c.customerCCCD || '',
      customer_phone: qs('#coCustPhone')?.value?.trim() || c.customerPhone || '',
      customer_license: qs('#coCustLicense')?.value?.trim() || c.customerLicense || '',
      odo_checkout: Number(qs('#coOdo')?.value || co.odo) || 0,
      fuel_checkout: _mapFuelForApi(co.fuel),
      free_km_limit: calcAllowedKm(c.rentDays, c.kmPerDayLimit),
      checklist_data: _mapChecklistForApi(co.checklist),
      deposit_type: c.depositType || 'CASH',
      collateral_info: hasPledge ? (qs('#coCollateralInfo')?.value?.trim() || c.collateralInfo || null) : null,
      collateral_status: hasPledge ? (c.collateralHeld ? 'HELD' : 'PENDING') : null,
      collateral_handler_name: hasPledge ? (qs('#coCollateralHandler')?.value?.trim() || c.collateralOutHandler || co.staffName || null) : null,
      collateral_handled_at: hasPledge && (qs('#coCollateralTime')?.value || c.collateralOutTime) ? (qs('#coCollateralTime')?.value || c.collateralOutTime) : null,
      collateral_customer_confirmed: hasPledge ? Boolean(c.collateralOutCustConfirmed) : false,
      deposit_original: c.depositType === 'VEHICLE_PLEDGE' ? 0 : (c.deposit || 0),
      notes: ((co.note || '') + (contractObj ? ('\n--- HỢP ĐỒNG BÀN GIAO ---\n' + contractObj.termsText) : '')).trim() || null,
    };
    const coRes = await fetch(`${HO_CONFIG.API_BASE_URL}/handover/checkout`, { method: 'POST', headers, body: JSON.stringify(coBody) });
    if (coRes.ok) {
      const coProtocol = await coRes.json();
      const coVehicleFiles = co.photos.filter(p => p.file).map(p => p.file);
      await _uploadMediaBatch(coProtocol.id, coVehicleFiles, 'VEHICLE_PHOTO', coVehicleFiles.map((_, i) => `Ảnh giao xe ${i + 1}`), token);
      const coDocFiles = (co.signedDocPhotos || []).filter(d => d.file).map(d => d.file);
      await _uploadMediaBatch(coProtocol.id, coDocFiles, 'SIGNED_DOCUMENT', coDocFiles.map((_, i) => `Biên bản giao xe ${i + 1}`), token);
    }
  } else {
    const holdFine = Math.min(c.deposit || 0, Math.max(0, settl.totalDeductions));
    const refundImm = Math.max(0, (c.deposit || 0) - holdFine);
    const ciBody = {
      protocol_code: `BB-IN-${bookingId}-${suffix}`,
      booking_id: bookingId,
      odo_checkin: Number(qs('#ciOdo')?.value || ci.odo) || 0,
      fuel_checkin: _mapFuelForApi(ci.fuel),
      handover_location: qs('#coPickupAddr')?.value?.trim() || c.returnAddr || 'Cửa hàng RideHub',
      checklist_data: _mapChecklistForApi(ci.checklist),
      fee_overtime: settl.overtimeFee,
      fee_excess_km: settl.overKmFee,
      fee_fuel: settl.fuelFee,
      fee_cleaning: settl.cleaningFee,
      fee_damage: settl.damageFee + settl.customFee,
      deposit_type: c.depositType || 'CASH',
      collateral_info: hasPledge ? (c.collateralInfo || null) : null,
      collateral_status: hasPledge ? (c.collateralReturned ? 'RETURNED' : 'HELD') : null,
      collateral_handler_name: hasPledge ? (qs('#ciCollateralHandler')?.value?.trim() || c.collateralInHandler || ci.staffName || null) : null,
      collateral_handled_at: hasPledge && (qs('#ciCollateralTime')?.value || c.collateralInTime) ? (qs('#ciCollateralTime')?.value || c.collateralInTime) : null,
      collateral_customer_confirmed: hasPledge ? Boolean(c.collateralInCustConfirmed) : false,
      deposit_original: c.depositType === 'VEHICLE_PLEDGE' ? 0 : (c.deposit || 0),
      hold_fine_deposit: c.depositType === 'VEHICLE_PLEDGE' ? 0 : holdFine,
      refund_immediate: c.depositType === 'VEHICLE_PLEDGE' ? 0 : refundImm,
      notes: ci.note || null,
    };
    const ciRes = await fetch(`${HO_CONFIG.API_BASE_URL}/handover/checkin`, { method: 'POST', headers, body: JSON.stringify(ciBody) });
    if (ciRes.ok) {
      const ciProtocol = await ciRes.json();
      const ciVehicleFiles = ci.photos.filter(p => p.file).map(p => p.file);
      await _uploadMediaBatch(ciProtocol.id, ciVehicleFiles, 'VEHICLE_PHOTO', ciVehicleFiles.map((_, i) => `Ảnh nhận xe ${i + 1}`), token);
      const ciDocFiles = (ci.signedDocPhotos || []).filter(d => d.file).map(d => d.file);
      await _uploadMediaBatch(ciProtocol.id, ciDocFiles, 'SIGNED_DOCUMENT', ciDocFiles.map((_, i) => `Biên bản nhận xe ${i + 1}`), token);
    }
  }
}

function _resolveNumericBookingId() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('booking_id') || state.contract.contractId || '';
  if (/^\d+$/.test(String(raw).trim())) return Number(raw);
  return 0;
}

function _mapChecklistForApi(items) {
  return (items || []).map(c => ({
    item: c.name,
    ok: c.status === 'ok' || c.status === 'na',
    status: c.status || 'ok',
    note: c.note || null,
  }));
}

function _mapFuelForApi(fuel) {
  if (fuel === 'E') return 'EMPTY';
  if (fuel === '2/4') return '1/2';
  return fuel || 'FULL';
}

async function _uploadMediaBatch(protocolId, files, mediaType, captions, token) {
  if (!files || files.length === 0) return [];
  const fd = new FormData();
  files.forEach(f => fd.append('files', f));
  fd.append('media_type', mediaType);
  if (captions && captions.length) fd.append('captions', captions.join('|'));

  const res = await fetch(`${HO_CONFIG.API_BASE_URL}/handover/${protocolId}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: fd,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `Upload ảnh (${mediaType}) thất bại (${res.status})`);
  }
  return res.json();
}

async function _submitToBackend(bookingId, token, opts = { submitCheckout: true, submitCheckin: true }) {
  const co = state.checkout;
  const ci = state.checkin;
  const c = state.contract;
  const settl = calcSettlement();
  const suffix = Date.now().toString().slice(-5);

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const hasPledge = c.depositType === 'VEHICLE_PLEDGE' || c.depositType === 'COMBINED';

  if (opts.submitCheckout) {
    // 1. Tạo biên bản CHECK_OUT
    const coBody = {
      protocol_code: `BB-OUT-${bookingId}-${suffix}`,
      booking_id: bookingId,
      protocol_type: 'CHECK_OUT',
      handover_location: qs('#coPickupAddr')?.value?.trim() || c.pickupAddr || 'Cửa hàng RideHub',
      vehicle_name: `${c.brand} ${c.model}`.trim() || 'Xe thuê',
      license_plate: c.licensePlate || 'Chưa cập nhật',
      vehicle_category: 'CAR',
      customer_name: qs('#coCustName')?.value?.trim() || co.customerName,
      customer_cccd: qs('#coCustCCCD')?.value?.trim() || c.customerCCCD || '',
      customer_phone: qs('#coCustPhone')?.value?.trim() || c.customerPhone || '',
      customer_license: qs('#coCustLicense')?.value?.trim() || c.customerLicense || '',
      odo_checkout: Number(qs('#coOdo')?.value || co.odo) || 0,
      fuel_checkout: _mapFuelForApi(co.fuel),
      free_km_limit: calcAllowedKm(c.rentDays, c.kmPerDayLimit),
      checklist_data: _mapChecklistForApi(co.checklist),
      deposit_type: c.depositType || 'CASH',
      collateral_info: hasPledge ? (qs('#coCollateralInfo')?.value?.trim() || c.collateralInfo || null) : null,
      collateral_status: hasPledge ? (c.collateralHeld ? 'HELD' : 'PENDING') : null,
      collateral_handler_name: hasPledge ? (qs('#coCollateralHandler')?.value?.trim() || c.collateralOutHandler || co.staffName || null) : null,
      collateral_handled_at: hasPledge && (qs('#coCollateralTime')?.value || c.collateralOutTime) ? (qs('#coCollateralTime')?.value || c.collateralOutTime) : null,
      collateral_customer_confirmed: hasPledge ? Boolean(c.collateralOutCustConfirmed) : false,
      deposit_original: c.depositType === 'VEHICLE_PLEDGE' ? 0 : (c.deposit || 0),
      notes: co.note || null,
    };

    const coRes = await fetch(`${HO_CONFIG.API_BASE_URL}/handover/checkout`, {
      method: 'POST',
      headers,
      body: JSON.stringify(coBody),
    });
    if (!coRes.ok) {
      const err = await coRes.json().catch(() => ({}));
      throw new Error(err.detail || `Lưu Check-out thất bại (${coRes.status})`);
    }
    const coProtocol = await coRes.json();

    // Upload ảnh xe & ảnh biên bản giấy Check-out
    const coVehicleFiles = co.photos.filter(p => p.file).map(p => p.file);
    const coVehicleCaptions = co.photos.filter(p => p.file).map(p => p.label || 'Ảnh xe lúc giao');
    await _uploadMediaBatch(coProtocol.id, coVehicleFiles, 'VEHICLE_PHOTO', coVehicleCaptions, token);

    const coDocFiles = (co.signedDocPhotos || []).filter(d => d.file).map(d => d.file);
    const coDocCaptions = (co.signedDocPhotos || []).filter(d => d.file).map((_, i) => `Biên bản giao xe trang ${i + 1}`);
    await _uploadMediaBatch(coProtocol.id, coDocFiles, 'SIGNED_DOCUMENT', coDocCaptions, token);
  }

  if (opts.submitCheckin) {
    // 2. Tạo biên bản CHECK_IN
    const holdFine = Math.min(c.deposit || 0, Math.max(0, settl.totalDeductions));
    const refundImm = Math.max(0, (c.deposit || 0) - holdFine);
    const ciBody = {
      protocol_code: `BB-IN-${bookingId}-${suffix}`,
      booking_id: bookingId,
      odo_checkin: Number(qs('#ciOdo')?.value || ci.odo) || 0,
      fuel_checkin: _mapFuelForApi(ci.fuel),
      handover_location: qs('#coPickupAddr')?.value?.trim() || c.returnAddr || 'Cửa hàng RideHub',
      checklist_data: _mapChecklistForApi(ci.checklist),
      overtime_hours: Number(ci.overtimeHours) || 0,
      cleaning_fee_applied: Boolean(ci.cleaningFee),
      fee_overtime: settl.overtimeFee,
      fee_excess_km: settl.overKmFee,
      fee_fuel: settl.fuelFee,
      fee_cleaning: settl.cleaningFee,
      fee_damage: settl.damageFee + settl.customFee,
      deposit_type: c.depositType || 'CASH',
      collateral_info: hasPledge ? (c.collateralInfo || null) : null,
      collateral_status: hasPledge ? (c.collateralReturned ? 'RETURNED' : 'HELD') : null,
      collateral_handler_name: hasPledge ? (qs('#ciCollateralHandler')?.value?.trim() || c.collateralInHandler || ci.staffName || null) : null,
      collateral_handled_at: hasPledge && (qs('#ciCollateralTime')?.value || c.collateralInTime) ? (qs('#ciCollateralTime')?.value || c.collateralInTime) : null,
      collateral_customer_confirmed: hasPledge ? Boolean(c.collateralInCustConfirmed) : false,
      deposit_original: c.depositType === 'VEHICLE_PLEDGE' ? 0 : (c.deposit || 0),
      hold_fine_deposit: c.depositType === 'VEHICLE_PLEDGE' ? 0 : holdFine,
      refund_immediate: c.depositType === 'VEHICLE_PLEDGE' ? 0 : refundImm,
      notes: ci.note || null,
    };

    const ciRes = await fetch(`${HO_CONFIG.API_BASE_URL}/handover/checkin`, {
      method: 'POST',
      headers,
      body: JSON.stringify(ciBody),
    });
    if (!ciRes.ok) {
      const err = await ciRes.json().catch(() => ({}));
      throw new Error(err.detail || `Lưu Check-in thất bại (${ciRes.status})`);
    }
    const ciProtocol = await ciRes.json();

    // Upload ảnh xe & ảnh biên bản giấy Check-in
    const ciVehicleFiles = ci.photos.filter(p => p.file).map(p => p.file);
    const ciVehicleCaptions = ci.photos.filter(p => p.file).map(p => p.label || 'Ảnh xe lúc nhận');
    await _uploadMediaBatch(ciProtocol.id, ciVehicleFiles, 'VEHICLE_PHOTO', ciVehicleCaptions, token);

    const ciDocFiles = (ci.signedDocPhotos || []).filter(d => d.file).map(d => d.file);
    const ciDocCaptions = (ci.signedDocPhotos || []).filter(d => d.file).map((_, i) => `Biên bản nhận xe trang ${i + 1}`);
    await _uploadMediaBatch(ciProtocol.id, ciDocFiles, 'SIGNED_DOCUMENT', ciDocCaptions, token);
  }
}

function buildPayload(tabKey) {
  const phase = state[tabKey];
  const formData = new FormData();
  formData.append('contractId', state.contract.contractId);
  formData.append('phase', tabKey);
  formData.append('datetime', phase.datetime);
  formData.append('odo', phase.odo);
  formData.append('fuel', phase.fuel);
  formData.append('checklist', JSON.stringify(phase.checklist));
  formData.append('damages', JSON.stringify(phase.damages));
  formData.append('note', phase.note || '');
  if (tabKey === 'checkin') {
    formData.append('overtimeHours', state.checkin.overtimeHours);
    formData.append('cleaningFee', state.checkin.cleaningFee ? '1' : '0');
    formData.append('customFee', state.checkin.customFee);
    formData.append('customFeeNote', state.checkin.customFeeNote);
    formData.append('settlement', JSON.stringify(calcSettlement()));
  }
  (phase.signedDocPhotos || []).forEach((d, i) => {
    if (d.file) formData.append(`signed_doc_${i}`, d.file, d.name);
  });
  phase.photos.forEach((p, i) => {
    if (p.file) formData.append(`photo_${i}`, p.file, p.label);
  });
  return formData;
}

/** Mock submit — xóa khi có backend */
function _mockSubmit(payload) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      console.log('[MOCK] Handover submitted. Payload keys:', [...payload.keys()]);
      resolve({ success: true });
    }, 1200);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// DRAG & DROP for extra photos
// ─────────────────────────────────────────────────────────────────────────────
function initDragDrop(tabKey) {
  const prefix = tabKey === 'checkout' ? 'co' : 'ci';
  const zone = qs(`#${prefix}DropZone`);
  if (!zone) return;

  zone.addEventListener('dragover', e => { e.preventDefault(); zone.style.borderColor = '#16a34a'; });
  zone.addEventListener('dragleave', () => { zone.style.borderColor = ''; });
  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.style.borderColor = '';
    [...(e.dataTransfer.files || [])].forEach(f => handlePhotoFile(tabKey, f));
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// BIND UI events
// ─────────────────────────────────────────────────────────────────────────────
function bindEvents() {
  // Tab keyboard navigation
  const tabList = qs('[role="tablist"]');
  if (tabList) {
    tabList.addEventListener('keydown', e => {
      const tabs = qsa('[role="tab"]', tabList);
      const idx = tabs.indexOf(document.activeElement);
      if (e.key === 'ArrowRight' && idx < tabs.length - 1) tabs[idx + 1].focus();
      if (e.key === 'ArrowLeft' && idx > 0) tabs[idx - 1].focus();
    });
  }

  // Tab buttons
  qsa('[role="tab"]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') switchTab(btn.dataset.tab); });
  });

  // ODO inputs
  ['coOdo', 'ciOdo'].forEach(id => {
    const el = qs(`#${id}`);
    if (!el) return;
    el.addEventListener('input', () => {
      const tabKey = id.startsWith('co') ? 'checkout' : 'checkin';
      state[tabKey].odo = el.value;
      renderOdo(tabKey);
      el.classList.remove('is-error');
      const errEl = qs(`#${id}Err`);
      if (errEl) { errEl.classList.remove('visible'); errEl.textContent = ''; }
    });
  });

  // Datetime inputs
  ['coDt', 'ciDt'].forEach(id => {
    const el = qs(`#${id}`);
    if (!el) return;
    el.addEventListener('change', () => {
      const tabKey = id.startsWith('co') ? 'checkout' : 'checkin';
      state[tabKey].datetime = el.value;
      el.classList.remove('is-error');
      const errEl = qs(`#${id}Err`);
      if (errEl) { errEl.classList.remove('visible'); errEl.textContent = ''; }
    });
  });

  // Clear errors on typing for other fields
  ['coCustName', 'ciCustName', 'coStaffName', 'ciStaffName'].forEach(id => {
    const el = qs(`#${id}`);
    if (!el) return;
    el.addEventListener('input', () => {
      el.classList.remove('is-error');
      const errEl = qs(`#${id}Err`);
      if (errEl) { errEl.classList.remove('visible'); errEl.textContent = ''; }
    });
  });

  // Fuel buttons
  qsa('.ho-fuel-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      state[tab].fuel = btn.dataset.level;
      renderFuel(tab);
    });
  });

  // Checklist select-all
  qsa('.ho-checklist-all').forEach(btn => {
    btn.addEventListener('click', () => checklistSelectAll(btn.dataset.tab));
  });

  // Add extra photo buttons
  qsa('.ho-photo-add-btn').forEach(btn => {
    btn.addEventListener('click', () => triggerPhotoUpload(btn.dataset.tab));
  });

  // Body diagram click
  ['co', 'ci'].forEach(prefix => {
    const diag = qs(`#${prefix}BodyDiagram`);
    if (!diag) return;
    const tabKey = prefix === 'co' ? 'checkout' : 'checkin';
    diag.addEventListener('click', (e) => {
      if (e.target.classList.contains('damage-pin')) return;
      const rect = diag.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * 100;
      const y = ((e.clientY - rect.top) / rect.height) * 100;
      const newDmg = {
        id: uid(), x, y,
        type: 'xước', severity: 'nhẹ', note: '', fee: 0,
        age: tabKey === 'checkout' ? 'old' : 'new',
      };
      state[tabKey].damages.push(newDmg);
      renderDamages(tabKey);
      openDamageModal(tabKey, newDmg);
    });
  });

  // Damage modal cancel
  qs('#dmgCancel')?.addEventListener('click', () => {
    // Remove last added pin if cancelled (it was already pushed)
    const tabKey = state.activeTab;
    // We only remove if cancel was for a new (uncommitted) damage
    // For simplicity: just close modal; pin is already in state
    closeDamageModal();
  });
  qs('#hoDamageModal')?.addEventListener('click', (e) => {
    if (e.target === qs('#hoDamageModal')) closeDamageModal();
  });

  // Lightbox close
  qs('#hoLightboxClose')?.addEventListener('click', closeLightbox);
  qs('#hoLightbox')?.addEventListener('click', e => { if (e.target === qs('#hoLightbox')) closeLightbox(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeLightbox(); closeDamageModal(); } });

  // Signed paper protocol upload & name sync
  ['checkout', 'checkin'].forEach(tabKey => {
    const prefix = tabKey === 'checkout' ? 'co' : 'ci';
    const docZone = qs(`#${prefix}SignedDocZone`);
    if (docZone) {
      docZone.addEventListener('click', () => triggerSignedDocUpload(tabKey));
      docZone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          triggerSignedDocUpload(tabKey);
        }
      });
    }

    // Name sync
    const custNameInput = qs(`#${prefix}CustName`);
    if (custNameInput) {
      custNameInput.addEventListener('input', () => {
        state[tabKey].customerName = custNameInput.value;
      });
    }
    const staffNameInput = qs(`#${prefix}StaffName`);
    if (staffNameInput) {
      staffNameInput.addEventListener('input', () => {
        state[tabKey].staffName = staffNameInput.value;
      });
    }
  });

  // Check-in settlement inputs (Phụ phí quá giờ, quá km, vệ sinh, phụ phí khác)
  const ciOvertime = qs('#ciOvertimeHours');
  if (ciOvertime) ciOvertime.addEventListener('input', () => { state.checkin.overtimeHours = ciOvertime.value; renderSettlement(); });

  const ciOverKm = qs('#ciOverKmInput');
  if (ciOverKm) ciOverKm.addEventListener('input', () => { state.checkin.overKmManual = ciOverKm.value; renderSettlement(); });

  const ciCleaning = qs('#ciCleaningFee');
  const ciCleaningAmount = qs('#ciCleaningAmountInput');
  const ciCleaningStatus = qs('#ciCleaningFeeActiveText');
  if (ciCleaning) {
    ciCleaning.addEventListener('change', () => {
      state.checkin.cleaningFee = ciCleaning.checked;
      if (ciCleaningAmount) {
        ciCleaningAmount.disabled = !ciCleaning.checked;
        ciCleaningAmount.style.background = ciCleaning.checked ? '#ffffff' : '#f1f5f9';
        ciCleaningAmount.style.color = ciCleaning.checked ? '#0f172a' : '#64748b';
      }
      if (ciCleaningStatus) {
        ciCleaningStatus.textContent = ciCleaning.checked ? '(Đang tính phí)' : '(Không tính)';
        ciCleaningStatus.style.color = ciCleaning.checked ? '#15803d' : '#64748b';
      }
      renderSettlement();
    });
  }
  if (ciCleaningAmount) {
    ciCleaningAmount.addEventListener('input', () => {
      ciCleaningAmount.dataset.userEdited = '1';
      renderSettlement();
    });
  }

  const ciCustomFee = qs('#ciCustomFee');
  if (ciCustomFee) ciCustomFee.addEventListener('input', () => { state.checkin.customFee = Number(ciCustomFee.value) || 0; renderSettlement(); });
  const ciCustomNote = qs('#ciCustomFeeNote');
  if (ciCustomNote) ciCustomNote.addEventListener('input', () => { state.checkin.customFeeNote = ciCustomNote.value; });

  // Cấu hình biểu phí phụ thu cửa hàng
  function updateFeeHints() {
    const otHint = qs('#ciOvertimeHint');
    const kmHint = qs('#ciOverKmHint');
    const clHint = qs('#ciCleaningHint');
    const clAmount = qs('#ciCleaningAmountInput');

    if (otHint) otHint.textContent = `${Number(HO_CONFIG.OVERTIME_RATE_PER_HOUR).toLocaleString('vi-VN')} ₫/giờ`;
    if (kmHint) kmHint.textContent = `${Number(HO_CONFIG.OVER_KM_RATE || 3500).toLocaleString('vi-VN')} ₫/km`;
    if (clHint) clHint.textContent = `${Number(HO_CONFIG.CLEANING_FEE).toLocaleString('vi-VN')} ₫ (nếu xe bẩn)`;
    if (clAmount && !clAmount.dataset.userEdited) {
      clAmount.value = HO_CONFIG.CLEANING_FEE;
    }
  }

  function saveStoreFeeConfig(showToastMsg = true) {
    const cfgOt = qs('#cfgOvertimeRate');
    const cfgKm = qs('#cfgOverKmRate');
    const cfgCl = qs('#cfgCleaningFee');

    const newCfg = {
      overtimeRate: Number(cfgOt?.value) || 50000,
      overKmRate: Number(cfgKm?.value) || 3500,
      cleaningFee: Number(cfgCl?.value) || 150000
    };

    try {
      const feeKey = (typeof window !== 'undefined' && window.AuthRBAC && typeof window.AuthRBAC.getStoreScopedKey === 'function')
        ? window.AuthRBAC.getStoreScopedKey('ridehub_store_fee_config')
        : 'ridehub_store_fee_config';
      localStorage.setItem(feeKey, JSON.stringify(newCfg));
    } catch (_) {}

    HO_CONFIG.OVERTIME_RATE_PER_HOUR = newCfg.overtimeRate;
    HO_CONFIG.OVER_KM_RATE = newCfg.overKmRate;
    HO_CONFIG.CLEANING_FEE = newCfg.cleaningFee;
    if (state.contract) {
      state.contract.overKmFee = newCfg.overKmRate;
    }

    updateFeeHints();
    renderSettlement();

    if (showToastMsg && window.showRideHubToast) {
      window.showRideHubToast('Đã lưu cấu hình biểu phí phụ thu của cửa hàng!');
    }
  }

  const cfgOt = qs('#cfgOvertimeRate');
  const cfgKm = qs('#cfgOverKmRate');
  const cfgCl = qs('#cfgCleaningFee');
  if (cfgOt) cfgOt.value = HO_CONFIG.OVERTIME_RATE_PER_HOUR;
  if (cfgKm) cfgKm.value = HO_CONFIG.OVER_KM_RATE || 3500;
  if (cfgCl) cfgCl.value = HO_CONFIG.CLEANING_FEE;

  updateFeeHints();

  const btnSaveCfg = qs('#btnSaveFeeConfig');
  if (btnSaveCfg) {
    btnSaveCfg.addEventListener('click', () => saveStoreFeeConfig(true));
  }
  [cfgOt, cfgKm, cfgCl].forEach(el => {
    if (el) el.addEventListener('change', () => saveStoreFeeConfig(false));
  });

  // Note textareas
  qs('#coNote')?.addEventListener('input', e => { state.checkout.note = e.target.value; });
  qs('#ciNote')?.addEventListener('input', e => { state.checkin.note = e.target.value; });

  // Collateral policy & audit trail inputs
  function _nowLocalIso() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  qs('#hoPolicySelect')?.addEventListener('change', e => {
    const val = e.target.value;
    state.contract.depositType = val;
    if (val === 'VEHICLE_PLEDGE') {
      state.contract.deposit = 0;
    } else {
      state.contract.deposit = state.contract.baseDeposit || 5_000_000;
    }
    renderContractInfo();
    renderSettlement();
  });

  function renderCollateralPhotosPreview() {
    const grid = qs('#coCollateralPhotosGrid');
    if (!grid) return;
    const list = Array.isArray(state.checkout.collateralPhotos) ? state.checkout.collateralPhotos : [];
    grid.innerHTML = list.map((src, idx) => `
      <div style="position:relative;border-radius:8px;overflow:hidden;border:1px solid #cbd5e1;aspect-ratio:1;">
        <img src="${src}" alt="Ảnh thế chấp ${idx + 1}" style="width:100%;height:100%;object-fit:cover;display:block;cursor:pointer;" />
        <button type="button" data-del-col-photo="${idx}" style="position:absolute;top:2px;right:2px;width:20px;height:20px;border-radius:50%;border:0;background:rgba(220,38,38,0.9);color:#fff;font-weight:800;font-size:12px;cursor:pointer;line-height:1;">×</button>
      </div>
    `).join('');
    grid.querySelectorAll('[data-del-col-photo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.checkout.collateralPhotos.splice(Number(btn.dataset.delColPhoto), 1);
        renderCollateralPhotosPreview();
      });
    });
  }

  function renderVideo360Preview() {
    const emptyEl = qs('#coVideo360Empty');
    const wrapEl = qs('#coVideo360PreviewWrap');
    const vidEl = qs('#coVideo360Preview');
    const nameEl = qs('#coVideo360Name');
    const clrBtn = qs('#coVideo360ClearBtn');
    const url = state.checkout.videoPreviewUrl || state.checkout.videoUrl || '';
    if (!wrapEl || !vidEl) return;
    if (url) {
      vidEl.src = url;
      wrapEl.style.display = 'block';
      if (emptyEl) emptyEl.style.display = 'none';
      if (clrBtn) clrBtn.style.display = 'inline-flex';
      if (nameEl) nameEl.textContent = `✓ Đã đính kèm vào biên bản: ${state.checkout.videoName || 'Video quay quanh xe (360°)'}`;
    } else {
      vidEl.removeAttribute('src');
      wrapEl.style.display = 'none';
      if (emptyEl) emptyEl.style.display = 'block';
      if (clrBtn) clrBtn.style.display = 'none';
    }
  }

  qs('#coVideo360Input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      showToast('Vui lòng chọn tệp video (MP4, WebM, MOV).', 'error');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      showToast('Video vượt quá 25MB. Vui lòng chọn video ngắn hơn.', 'error');
      return;
    }
    const objUrl = URL.createObjectURL(file);
    state.checkout.videoPreviewUrl = objUrl;
    state.checkout.videoName = file.name;
    if (file.size <= 12 * 1024 * 1024) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          state.checkout.videoUrl = reader.result;
        }
      };
      reader.readAsDataURL(file);
    } else {
      state.checkout.videoUrl = objUrl;
    }
    renderVideo360Preview();
    showToast(`Đã thêm video 360° "${file.name}" vào biên bản bàn giao.`, 'success');
  });

  qs('#coVideo360ClearBtn')?.addEventListener('click', () => {
    state.checkout.videoUrl = '';
    state.checkout.videoPreviewUrl = '';
    state.checkout.videoName = '';
    const inp = qs('#coVideo360Input');
    if (inp) inp.value = '';
    renderVideo360Preview();
  });

  qs('#coCashDepositAmount')?.addEventListener('input', (e) => {
    e.target.dataset.userEdited = '1';
    state.contract.deposit = Math.max(0, Number(e.target.value) || 0);
    setText(qs('#hoDeposit'), state.contract.depositType === 'VEHICLE_PLEDGE' ? '0 ₫ (Miễn cọc tiền)' : formatVnd(state.contract.deposit));
    renderSettlement();
  });

  qs('#coCashDepositMethod')?.addEventListener('change', (e) => {
    state.checkout.cashPaymentMethod = e.target.value;
  });

  qs('#coCashDepositReceived')?.addEventListener('change', (e) => {
    state.checkout.cashReceived = e.target.checked;
    const cashBadge = qs('#coCashStatusBadge');
    if (cashBadge) {
      cashBadge.textContent = e.target.checked ? '✓ Đã xác nhận thu cọc' : 'Chưa xác nhận thu cọc';
      cashBadge.className = `ho-collateral-badge ${e.target.checked ? 'is-held' : ''}`;
    }
  });

  qs('#coCashProofInput')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    _compressFileToDataUrl(file, (dUrl) => {
      if (dUrl) {
        state.checkout.cashProofUrl = dUrl;
        renderContractInfo();
        showToast('Đã đính kèm ảnh chứng từ cọc vào biên bản!', 'success');
      }
    });
  });

  qs('#coCollateralPhotosInput')?.addEventListener('change', (e) => {
    const files = [...(e.target.files || [])].slice(0, 6);
    if (!files.length) return;
    if (!Array.isArray(state.checkout.collateralPhotos)) state.checkout.collateralPhotos = [];
    files.forEach((f) => {
      _compressFileToDataUrl(f, (dUrl) => {
        if (dUrl) {
          state.checkout.collateralPhotos.push(dUrl);
          renderCollateralPhotosPreview();
        }
      });
    });
  });

  qs('#coCollateralPlate')?.addEventListener('input', (e) => {
    state.contract.collateralPlate = e.target.value;
  });

  qs('#coCollateralInfo')?.addEventListener('input', e => {
    state.contract.collateralInfo = e.target.value;
    setText(qs('#ciCollateralInfoText'), e.target.value || 'Xe cá nhân + Giấy tờ gốc theo hợp đồng');
  });
  qs('#coCollateralHandler')?.addEventListener('input', e => {
    state.contract.collateralOutHandler = e.target.value;
  });
  qs('#coCollateralTime')?.addEventListener('change', e => {
    state.contract.collateralOutTime = e.target.value;
  });
  qs('#coCollateralHeld')?.addEventListener('change', e => {
    state.contract.collateralHeld = e.target.checked;
    if (e.target.checked && !state.contract.collateralOutTime) {
      state.contract.collateralOutTime = _nowLocalIso();
    }
    if (e.target.checked && !state.contract.collateralOutHandler) {
      state.contract.collateralOutHandler = qs('#coStaffName')?.value?.trim() || state.contract.staffName || '';
    }
    renderContractInfo();
  });
  qs('#coCollateralCustConfirmed')?.addEventListener('change', e => {
    state.contract.collateralOutCustConfirmed = e.target.checked;
    renderContractInfo();
  });

  qs('#ciCollateralHandler')?.addEventListener('input', e => {
    state.contract.collateralInHandler = e.target.value;
  });
  qs('#ciCollateralTime')?.addEventListener('change', e => {
    state.contract.collateralInTime = e.target.value;
  });
  qs('#ciCollateralReturned')?.addEventListener('change', e => {
    state.contract.collateralReturned = e.target.checked;
    if (e.target.checked && !state.contract.collateralInTime) {
      state.contract.collateralInTime = _nowLocalIso();
    }
    if (e.target.checked && !state.contract.collateralInHandler) {
      state.contract.collateralInHandler = qs('#ciStaffName')?.value?.trim() || state.contract.staffName || '';
    }
    renderContractInfo();
  });
  qs('#ciCollateralCustConfirmed')?.addEventListener('change', e => {
    state.contract.collateralInCustConfirmed = e.target.checked;
    renderContractInfo();
  });

  // Contract selector change
  qs('#hoContractSelect')?.addEventListener('change', e => {
    const selectedId = e.target.value;
    const item = _collectAvailableContracts().find(x => _normId(x.contractId) === _normId(selectedId));
    if (item) {
      _applyContractPreset(item);
      _restoreRecordToState(item.contractId);
      _rerenderAllPhases();
    }
  });

  // Video 360° upload & live camera recording
  qs('#coVideoUploadBtn')?.addEventListener('click', () => qs('#coVideo360Input')?.click());
  qs('#coVideo360Input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) {
      _setCheckoutVideoBlob(file, file.name);
      showToast('Đã đính kèm video quay quanh xe 360°.', 'success', 2500);
    }
    e.target.value = '';
  });
  qs('#coVideoRecordBtn')?.addEventListener('click', toggleLiveVideo360Record);
  qs('#coVideoClearBtn')?.addEventListener('click', () => {
    _stopCameraRecording();
    if (state.checkout.video360?.url && state.checkout.video360.url.startsWith('blob:')) {
      try { URL.revokeObjectURL(state.checkout.video360.url); } catch (_) {}
    }
    state.checkout.video360 = null;
    renderVideo360();
  });

  // Draft
  qs('#hoDraftBtn')?.addEventListener('click', saveDraft);

  // Submit
  qs('#hoSubmitBtn')?.addEventListener('click', () => submitHandover());

  // Xem Biên bản đầy đủ (kết nối ODO, Video 360° và Hình thức bảo đảm & Cọc nhận xe)
  qs('#hoPreviewFullBtn')?.addEventListener('click', () => {
    const modal = qs('#hoContractPreviewModal');
    const body = qs('#hoContractPreviewBody');
    if (!modal || !body) return;

    const pol = qs('#hoPolicySelect')?.value || state.contract.depositType || 'CASH';
    const depAmt = pol === 'VEHICLE_PLEDGE' ? 0 : Number(qs('#coCashDepositAmount')?.value || state.contract.deposit || 0);
    const cashMethod = qs('#coCashDepositMethod')?.value || state.checkout.cashPaymentMethod || 'Chuyển khoản VietQR';
    const cashOk = Boolean(qs('#coCashDepositReceived')?.checked || state.checkout.cashReceived);
    const pledgeInfo = qs('#coCollateralInfo')?.value?.trim() || state.contract.collateralInfo || 'Không áp dụng';
    const pledgePlate = qs('#coCollateralPlate')?.value?.trim() || state.contract.collateralPlate || '';
    const odoVal = qs('#coOdo')?.value?.trim() || state.checkout.odo || 'Chưa nhập số km';
    const odoSlot = (state.checkout.photos || []).find((p) => p.required === 'req-odo');
    const odoImgSrc = (odoSlot && (odoSlot.dataUrl || odoSlot.url)) || '';
    const vidSrc = state.checkout.videoPreviewUrl || state.checkout.videoUrl || '';

    const policyLabel = pol === 'COMBINED'
      ? 'Kết hợp đặt cọc tiền & thế chấp tài sản'
      : pol === 'VEHICLE_PLEDGE'
        ? 'Chỉ thế chấp tài sản (0đ tiền cọc)'
        : 'Chỉ đặt cọc tiền';

    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:14px;white-space:normal;">
        <div style="padding:12px 14px;border-radius:12px;background:#f0fdf4;border:1px solid #bbf7d0;">
          <strong style="color:#14532d;display:block;margin-bottom:4px;">Thông tin chung Biên bản Bàn giao (#${state.contract.contractId})</strong>
          <div>Phương tiện: <strong>${state.contract.brand} ${state.contract.model}</strong> (${state.contract.licensePlate})</div>
          <div>Khách thuê: <strong>${qs('#coCustName')?.value || state.contract.customerName}</strong> · Nhân viên giao: <strong>${qs('#coStaffName')?.value || state.contract.staffName}</strong></div>
        </div>

        <div style="padding:12px 14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;">
          <strong style="display:block;margin-bottom:6px;">1. Video quay quanh xe (360°)</strong>
          ${vidSrc ? `<video src="${vidSrc}" controls style="width:100%;max-height:200px;border-radius:10px;background:#0f172a;"></video>` : '<span style="color:#64748b;">Chưa tải video quay quanh xe (360°).</span>'}
        </div>

        <div style="padding:12px 14px;border-radius:12px;background:#f8fafc;border:1px solid #e2e8f0;">
          <strong style="display:block;margin-bottom:6px;">3. Ảnh chụp đồng hồ ODO xe (Số km lúc giao: ${odoVal} km)</strong>
          ${odoImgSrc ? `<img src="${odoImgSrc}" alt="ODO" style="width:100%;max-height:180px;object-fit:cover;border-radius:10px;border:1px solid #cbd5e1;" />` : '<span style="color:#64748b;">Chưa tải ảnh đồng hồ ODO xe.</span>'}
        </div>

        <div style="padding:12px 14px;border-radius:12px;background:#f0fdf4;border:1px solid #86efac;">
          <strong style="color:#14532d;display:block;margin-bottom:6px;">5. Hình thức bảo đảm &amp; Cọc nhận xe</strong>
          <div>· Chính sách: <strong>${policyLabel}</strong></div>
          ${pol !== 'VEHICLE_PLEDGE' ? `<div>· Cọc nhận xe: <strong>${depAmt.toLocaleString('vi-VN')}đ</strong> (${cashMethod}) · ${cashOk ? '✓ Đã xác nhận thu đủ' : 'Chưa tick xác nhận'}</div>` : ''}
          ${state.checkout.cashProofUrl ? `<div style="margin-top:6px;"><img src="${state.checkout.cashProofUrl}" alt="Chứng từ cọc" style="width:110px;height:80px;object-fit:cover;border-radius:8px;border:1px solid #86efac;" /></div>` : ''}
          ${pol !== 'CASH' ? `<div style="margin-top:4px;">· Tài sản thế chấp: <strong>${pledgeInfo}</strong> ${pledgePlate ? '(BS: ' + pledgePlate + ')' : ''}</div>` : ''}
          ${(state.checkout.collateralPhotos || []).length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">${state.checkout.collateralPhotos.map(s => `<img src="${s}" style="width:70px;height:56px;object-fit:cover;border-radius:6px;" />`).join('')}</div>` : ''}
        </div>
      </div>
    `;
    modal.classList.add('is-open');
  });
  qs('#hoContractCloseBtn')?.addEventListener('click', () => qs('#hoContractPreviewModal')?.classList.remove('is-open'));
  qs('#hoContractPrintBtn')?.addEventListener('click', () => window.print());

  // Print
  qs('#hoPrintBtn')?.addEventListener('click', () => window.print());
}

// ─────────────────────────────────────────────────────────────────────────────
// CONTRACT DIRECTORY & RECORD RESTORE
// ─────────────────────────────────────────────────────────────────────────────
const DEFAULT_CUSTOMER_TRIPS = [
  { contractId: 'MG-2026-0412', vehicle: 'VinFast Feliz S (2025)', plate: '59A-123.45', pickupAddr: '45 Lý Tự Trọng, Quận 1, TP.HCM', customerName: 'Khách thuê RideHub', deposit: 117000, rentDays: 2 },
  { contractId: 'MG-2026-0398', vehicle: 'VinFast VF 5 Plus (2025)', plate: '51K-889.92', pickupAddr: '240 Võ Văn Ngân, Thủ Đức, TP.HCM', customerName: 'Trần Thanh Bình', deposit: 241500, rentDays: 1 },
  { contractId: 'MG-2026-0381', vehicle: 'Honda Vision (2024)', plate: '59C-381.09', pickupAddr: '72 Cách Mạng Tháng 8, Quận 3, TP.HCM', customerName: 'Khách thuê RideHub', deposit: 84000, rentDays: 1.5 },
];

function _collectAvailableContracts() {
  const list = [];
  const seen = new Set();
  const pushItem = (item) => {
    const k = _normId(item.contractId);
    if (!k || seen.has(k)) return;
    seen.add(k);
    list.push({ ...item, contractId: k });
  };

  // 1. Hiện tại (từ URL hoặc mock)
  if (state.contract.contractId) {
    pushItem({
      contractId: state.contract.contractId,
      vehicle: `${state.contract.brand} ${state.contract.model}`.trim() || 'VinFast VF 5 Plus',
      plate: state.contract.licensePlate,
      pickupAddr: state.contract.pickupAddr,
      customerName: state.contract.customerName,
      customerPhone: state.contract.customerPhone,
      deposit: state.contract.baseDeposit || state.contract.deposit,
      depositType: state.contract.depositType,
      collateralInfo: state.contract.collateralInfo,
      rentDays: state.contract.rentDays,
    });
  }

  // 2. Chuyến đi khách hàng đã đặt (ridehub_trips_list)
  try {
    const rawTrips = localStorage.getItem(HO_CONFIG.TRIPS_STORAGE_KEY);
    const trips = rawTrips ? JSON.parse(rawTrips) : [];
    if (Array.isArray(trips)) {
      trips.forEach(t => {
        pushItem({
          contractId: t.id,
          vehicle: t.vehicle || 'Xe thuê RideHub',
          plate: t.licensePlate || t.handoverCollateralPlate || 'Đang cập nhật',
          pickupAddr: t.address || 'Tại cửa hàng RideHub',
          customerName: t.customer || state.contract.customerName,
          customerPhone: t.phone || '',
          deposit: Number(t.depositNum || t.handoverCollateralCash || 300000),
          depositType: t.handoverCollateralType === 'vehicle' ? 'VEHICLE_PLEDGE' : 'CASH',
          collateralInfo: t.handoverCollateralVehInfo || '',
          rentDays: Number(t.durationDays || 2),
        });
      });
    }
  } catch (_) {}

  // 3. Đơn hàng cửa hàng (ridehub_store_orders_v1)
  try {
    const rawOrders = localStorage.getItem(HO_CONFIG.STORE_ORDERS_KEY);
    const orders = rawOrders ? JSON.parse(rawOrders) : [];
    if (Array.isArray(orders)) {
      orders.forEach(o => {
        if (o.status === 'cancelled') return;
        pushItem({
          contractId: o.id,
          vehicle: o.vehicle || 'Xe thuê RideHub',
          plate: o.licensePlate || 'Đang cập nhật',
          pickupAddr: o.delivery || 'Tại cửa hàng RideHub',
          customerName: o.customer || '',
          customerPhone: o.phone || '',
          customerCCCD: o.cccd || '',
          deposit: Number(o.deposit || 0),
          depositType: o.depositType || 'CASH',
          collateralInfo: o.collateral || '',
          rentDays: Number(o.durationDays || 2),
        });
      });
    }
  } catch (_) {}

  // 4. Các chuyến mặc định trên trang trips.html
  DEFAULT_CUSTOMER_TRIPS.forEach(pushItem);

  // 5. Hợp đồng mẫu mặc định
  pushItem({
    contractId: MOCK_CONTRACT.contractId,
    vehicle: `${MOCK_CONTRACT.brand} ${MOCK_CONTRACT.model}`,
    plate: MOCK_CONTRACT.licensePlate,
    pickupAddr: MOCK_CONTRACT.pickupAddr,
    customerName: MOCK_CONTRACT.customerName,
    customerPhone: MOCK_CONTRACT.customerPhone,
    customerCCCD: MOCK_CONTRACT.customerCCCD,
    customerLicense: MOCK_CONTRACT.customerLicense,
    deposit: MOCK_CONTRACT.baseDeposit,
    depositType: MOCK_CONTRACT.depositType,
    collateralInfo: MOCK_CONTRACT.collateralInfo,
    rentDays: MOCK_CONTRACT.rentDays,
  });

  return list;
}

function _populateContractSelect() {
  const sel = qs('#hoContractSelect');
  if (!sel) return;
  const items = _collectAvailableContracts();
  const curKey = _normId(state.contract.contractId);
  sel.innerHTML = items.map(item => `
    <option value="${item.contractId}" ${item.contractId === curKey ? 'selected' : ''}>
      ${item.contractId} • ${item.vehicle}
    </option>
  `).join('');
}

function _applyContractPreset(item) {
  state.contract = {
    ...MOCK_CONTRACT,
    contractId: item.contractId,
    licensePlate: item.plate || MOCK_CONTRACT.licensePlate,
    brand: item.vehicle || MOCK_CONTRACT.brand,
    model: '',
    customerName: item.customerName || MOCK_CONTRACT.customerName,
    customerPhone: item.customerPhone || MOCK_CONTRACT.customerPhone,
    customerCCCD: item.customerCCCD || MOCK_CONTRACT.customerCCCD,
    customerLicense: item.customerLicense || MOCK_CONTRACT.customerLicense,
    pickupAddr: item.pickupAddr || MOCK_CONTRACT.pickupAddr,
    returnAddr: item.pickupAddr || MOCK_CONTRACT.returnAddr,
    depositType: (item.depositType || 'CASH').toUpperCase(),
    baseDeposit: Number(item.deposit || MOCK_CONTRACT.baseDeposit),
    deposit: (item.depositType === 'VEHICLE_PLEDGE') ? 0 : Number(item.deposit || MOCK_CONTRACT.deposit),
    collateralInfo: item.collateralInfo || '',
    rentDays: Number(item.rentDays || 2),
  };

  // Reset phase inputs before restoring any saved record
  state.checkout = {
    datetime: '', odo: '', fuel: 'FULL', video360: null, photos: [], checklist: [], damages: [],
    signedDocPhotos: [], customerName: state.contract.customerName, staffName: state.contract.staffName, note: '',
  };
  state.checkin = {
    datetime: '', odo: '', fuel: 'FULL', photos: [], checklist: [], damages: [],
    signedDocPhotos: [], customerName: state.contract.customerName, staffName: state.contract.staffName, note: '',
    overtimeHours: 0, cleaningFee: false, customFee: 0, customFeeNote: '',
  };
  initChecklist('checkout');
  initChecklist('checkin');
}

function _restoreRecordToState(contractId) {
  const key = _normId(contractId);
  const rec = _loadHandoverRecords()[key];
  if (!rec) return false;

  if (rec.depositType) state.contract.depositType = rec.depositType;
  if (typeof rec.deposit === 'number') state.contract.deposit = rec.deposit;
  if (rec.collateralInfo !== undefined) state.contract.collateralInfo = rec.collateralInfo;
  state.contract.collateralHeld = Boolean(rec.collateralHeld);
  state.contract.collateralOutHandler = rec.collateralOutHandler || '';
  state.contract.collateralOutTime = rec.collateralOutTime || '';
  state.contract.collateralOutCustConfirmed = Boolean(rec.collateralOutCustConfirmed);
  state.contract.collateralReturned = Boolean(rec.collateralReturned);
  state.contract.collateralInHandler = rec.collateralInHandler || '';
  state.contract.collateralInTime = rec.collateralInTime || '';
  state.contract.collateralInCustConfirmed = Boolean(rec.collateralInCustConfirmed);

  ['checkout', 'checkin'].forEach(tabKey => {
    const src = rec[tabKey];
    if (!src) return;
    const dst = state[tabKey];
    dst.datetime = src.datetime || '';
    dst.odo = src.odo || '';
    dst.fuel = src.fuel || 'FULL';
    dst.customerName = src.customerName || dst.customerName;
    dst.staffName = src.staffName || dst.staffName;
    dst.note = src.note || '';
    if (tabKey === 'checkout') {
      dst.video360 = src.video360 ? { ...src.video360, url: '' } : null;
      if (dst.video360?.id) {
        _loadVideoFromIdb(dst.video360.id).then((blob) => {
          if (blob && state.checkout.video360?.id === dst.video360.id) {
            state.checkout.video360.blob = blob;
            state.checkout.video360.url = URL.createObjectURL(blob);
            renderVideo360();
          }
        });
      }
    }
    const mergedPhotos = [...(src.carPhotos || []), ...(src.odoPhotos || [])].map(p => ({
      id: p.id || uid(),
      file: null,
      url: p.url,
      dataUrl: p.url,
      label: p.label || '',
      note: p.note || '',
      required: p.required || null,
    }));
    dst.photos = mergedPhotos;
    dst.signedDocPhotos = (src.docPhotos || []).map((d, i) => ({
      id: d.id || uid(),
      file: null,
      url: d.url,
      dataUrl: d.url,
      name: d.name || `Biên bản trang ${i + 1}`,
    }));
    if (Array.isArray(src.checklist) && src.checklist.length) {
      dst.checklist = src.checklist.map(c => ({ ...c }));
    }
    if (Array.isArray(src.damages)) {
      dst.damages = src.damages.map(d => ({ ...d }));
    }
    if (tabKey === 'checkin') {
      dst.overtimeHours = Number(src.overtimeHours) || 0;
      dst.cleaningFee = Boolean(src.cleaningFee);
      dst.customFee = Number(src.customFee) || 0;
      dst.customFeeNote = src.customFeeNote || '';
    }
  });
  return true;
}

function _rerenderAllPhases() {
  _populateContractSelect();
  renderContractInfo();
  renderVideo360();
  ['checkout', 'checkin'].forEach(tabKey => {
    renderPhotos(tabKey);
    renderSignedDocs(tabKey);
    renderChecklist(tabKey);
    renderDamages(tabKey);
    renderFuel(tabKey);
  });
  _prefillFormFields();
  renderOdo('checkin');
  renderSettlement();
}

// ─────────────────────────────────────────────────────────────────────────────
// BOOT
// ─────────────────────────────────────────────────────────────────────────────
async function boot() {
  await loadHandoverFeePolicies();

  // Đọc query parameters truyền từ trang danh sách đơn store-orders.html (nếu có)
  try {
    const params = new URLSearchParams(window.location.search);
    const bookingId = params.get('booking_id');
    const customer = params.get('customer');
    const phone = params.get('phone');
    const vehicle = params.get('vehicle');
    const plate = params.get('plate');
    const deposit = params.get('deposit');
    const depositType = params.get('deposit_type');
    const collateralInfo = params.get('collateral_info');
    const deliveryMode = params.get('delivery_mode');
    const deliveryAddr = params.get('address');

    if (bookingId) state.contract.contractId = bookingId;
    if (customer) {
      state.contract.customerName = customer;
      state.checkout.customerName = customer;
      state.checkin.customerName = customer;
    }
    if (phone) state.contract.customerPhone = phone;
    if (plate) state.contract.licensePlate = plate;
    if (vehicle) {
      state.contract.brand = vehicle;
      state.contract.model = '';
    }
    if (depositType) {
      const upper = depositType.toUpperCase();
      state.contract.depositType = (upper === 'VEHICLE_PLEDGE' || upper === 'COMBINED') ? upper : 'CASH';
    }
    if (collateralInfo) {
      state.contract.collateralInfo = collateralInfo;
    }
    if (deliveryAddr) {
      const fullPickup = deliveryMode ? `${deliveryMode} · ${deliveryAddr}` : deliveryAddr;
      state.contract.pickupAddr = fullPickup;
      state.contract.returnAddr = fullPickup;
    }
    if (deposit !== null && deposit !== '' && Number(deposit) > 0) {
      state.contract.baseDeposit = Number(deposit);
    }
    if (state.contract.depositType === 'VEHICLE_PLEDGE') {
      state.contract.deposit = 0;
    } else if (deposit !== null && deposit !== '') {
      state.contract.deposit = Number(deposit) || state.contract.deposit;
    }
  } catch (_) {}

  // Init checklists
  initChecklist('checkout');
  initChecklist('checkin');

  // Khôi phục biên bản đã lưu trước đó (nếu có) hoặc nháp
  const hasSavedRecord = _restoreRecordToState(state.contract.contractId);
  const hasDraft = !hasSavedRecord && loadDraft();

  await loadCustomerIdentity(state.contract.contractId, getAuthToken());

  // Render contract selector & info
  _populateContractSelect();
  renderContractInfo();
  renderVideo360();

  // Render both phases
  ['checkout', 'checkin'].forEach(tabKey => {
    renderPhotos(tabKey);
    renderSignedDocs(tabKey);
    renderChecklist(tabKey);
    renderDamages(tabKey);
    renderFuel(tabKey);
    initDragDrop(tabKey);
  });

  // Prefill form fields from state / saved record
  _prefillFormFields();

  // Render settlement
  renderOdo('checkin');
  renderSettlement();

  // Kiểm tra tham số mode=checkin / checkout trên URL khi mở từ đơn thuê
  try {
    const urlMode = new URLSearchParams(window.location.search).get('mode');
    if (urlMode === 'checkin') state.activeTab = 'checkin';
    else if (urlMode === 'checkout') state.activeTab = 'checkout';
  } catch (_) {}

  // Switch to initial tab
  switchTab(state.activeTab);

  // Bind all events
  bindEvents();

  if (hasSavedRecord) {
    showToast(`Đã tải biên bản đồng bộ của hợp đồng #${_normId(state.contract.contractId)}.`, 'info', 3000);
  } else if (hasDraft) {
    showToast('Đã khôi phục nháp lưu trước.', 'info', 3000);
    const badge = qs('#hoDraftBadge');
    if (badge) badge.style.display = 'inline-flex';
  }
}

function _prefillFormFields() {
  const c = state.contract;
  // Checkout fields
  const coFields = {
    coCustName: state.checkout.customerName,
    coStaffName: state.checkout.staffName,
    coCustPhone: c.customerPhone,
    coCustCCCD: c.customerCCCD,
    coCustLicense: c.customerLicense,
    coPickupAddr: c.pickupAddr,
    coDt: state.checkout.datetime,
    coOdo: state.checkout.odo,
    coNote: state.checkout.note,
  };
  for (const [id, val] of Object.entries(coFields)) {
    const el = qs(`#${id}`);
    if (el) el.value = val ?? '';
  }
  const cccdEl = qs('#coCustCCCD');
  if (cccdEl) cccdEl.readOnly = Boolean(c.identityVerified);
  // Checkin fields
  const ciFields = {
    ciCustName: state.checkin.customerName,
    ciStaffName: state.checkin.staffName,
    ciDt: state.checkin.datetime,
    ciOdo: state.checkin.odo,
    ciNote: state.checkin.note,
    ciOvertimeHours: state.checkin.overtimeHours || '',
    ciCustomFee: state.checkin.customFee || '',
    ciCustomFeeNote: state.checkin.customFeeNote || '',
  };
  for (const [id, val] of Object.entries(ciFields)) {
    const el = qs(`#${id}`);
    if (el) el.value = val ?? '';
  }
  const ciClean = qs('#ciCleaningFee');
  if (ciClean) ciClean.checked = Boolean(state.checkin.cleaningFee);
}

// Đồng bộ trực tiếp khi khách hàng xác nhận bàn giao ở tab trips.html
window.addEventListener('storage', (e) => {
  if (e.key === HO_CONFIG.SYNC_RECORDS_KEY) {
    const rec = _loadHandoverRecords()[_normId(state.contract.contractId)];
    if (rec && rec.customerConfirmed) {
      state.contract.collateralOutCustConfirmed = Boolean(rec.collateralOutCustConfirmed || rec.customerConfirmed);
      renderContractInfo();
      showToast('Khách hàng vừa xác nhận biên bản bàn giao trên trang Chuyến đi!', 'success', 4000);
    }
  }
});

// Wait for DOM
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}



// Gắn sự kiện thêm mục checklist động & chi phí phát sinh Check-in
document.addEventListener('DOMContentLoaded', () => {
  const addBtn = qs('#coAddChecklistBtn');
  const topicIn = qs('#coNewChecklistTopic');
  addBtn?.addEventListener('click', () => {
    const topic = (topicIn?.value || '').trim();
    if (!topic) return;
    state.checkout.checklist.push({ id: 'custom_' + Date.now(), name: topic, status: 'ok', note: '' });
    if (topicIn) topicIn.value = '';
    renderChecklist('checkout');
  });

  const extraCosts = [];
  const modeRadios = document.querySelectorAll('input[name="ciExtraCostMode"]');
  const extraWrap = qs('#ciExtraCostWrap');
  const listBox = qs('#ciExtraCostList');
  const deductChk = qs('#ciDeductFromDepositChk');
  const summaryEl = qs('#ciExtraCostCalcSummary');

  const renderExtraCosts = () => {
    if (!listBox) return;
    listBox.innerHTML = extraCosts.map((c, idx) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:#fff;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
        <span><strong>${c.topic}</strong>: ${Number(c.amount).toLocaleString('vi-VN')}đ</span>
        <button type="button" data-del-cost="${idx}" style="border:0;background:#fee2e2;color:#b91c1c;border-radius:6px;padding:3px 8px;font-size:11.5px;font-weight:700;cursor:pointer;">Xóa</button>
      </div>
    `).join('');
    listBox.querySelectorAll('[data-del-cost]').forEach((b) => {
      b.addEventListener('click', () => {
        extraCosts.splice(Number(b.dataset.delCost), 1);
        renderExtraCosts();
      });
    });
    const totalExtra = extraCosts.reduce((s, c) => s + Number(c.amount || 0), 0);
    const depositAmt = Number(qs('#coCashDepositAmount')?.value || state.contract.deposit || 0);
    const deduct = deductChk?.checked;
    if (summaryEl) {
      if (!deduct) {
        summaryEl.textContent = `Tổng phát sinh: ${totalExtra.toLocaleString('vi-VN')}đ (Khách thanh toán thêm)`;
      } else {
        const diff = depositAmt - totalExtra;
        summaryEl.textContent = diff >= 0
          ? `Tổng phát sinh: ${totalExtra.toLocaleString('vi-VN')}đ · Hoàn lại khách: ${diff.toLocaleString('vi-VN')}đ`
          : `Tổng phát sinh: ${totalExtra.toLocaleString('vi-VN')}đ · Khách cần bù thêm: ${Math.abs(diff).toLocaleString('vi-VN')}đ`;
      }
    }
  };

  modeRadios.forEach((r) => {
    r.addEventListener('change', () => {
      if (extraWrap) extraWrap.hidden = r.value !== 'has';
      renderExtraCosts();
    });
  });

  qs('#ciAddExtraCostBtn')?.addEventListener('click', () => {
    const tEl = qs('#ciExtraCostTopic');
    const aEl = qs('#ciExtraCostAmt');
    const topic = (tEl?.value || '').trim();
    const amount = Number(aEl?.value || 0);
    if (!topic || amount <= 0) return;
    extraCosts.push({ topic, amount });
    if (tEl) tEl.value = '';
    if (aEl) aEl.value = '';
    renderExtraCosts();
  });

  deductChk?.addEventListener('change', renderExtraCosts);
});

  // TÌM KIẾM ĐỊA CHỈ BÀN GIAO XE (CHUẨN NHƯ PHẦN THUÊ XE)
  document.addEventListener('DOMContentLoaded', () => {
    const inputPickup = document.getElementById('coPickupAddr');
    const btnSearch = document.getElementById('btnSearchHandoverLocation');
    const btnStation = document.getElementById('btnHandoverStationDefault');
    const resultsBox = document.getElementById('handoverSearchResults');
    const mapWrap = document.getElementById('handoverMapWrap');
    const mapIframe = document.getElementById('handoverMapIframe');
    const getStationAddr = () => (window.AuthRBAC && window.AuthRBAC.getStationAddress ? window.AuthRBAC.getStationAddress() : '') || localStorage.getItem('ridehub_store_station_address') || '45 Lý Tự Trọng, Phường Bến Nghé, Quận 1, TP.HCM';

    btnStation?.addEventListener('click', () => {
      if (inputPickup) inputPickup.value = 'Tại trạm chính · ' + getStationAddr();
      if (resultsBox) resultsBox.style.display = 'none';
      if (mapWrap && mapIframe) {
        mapWrap.style.display = 'block';
        mapIframe.src = 'https://maps.google.com/maps?q=' + encodeURIComponent(getStationAddr()) + '&t=&z=15&ie=UTF8&iwloc=&output=embed';
      }
    });

    async function searchHandoverLocation() {
      const q = (inputPickup ? inputPickup.value : '').trim();
      if (!q) return;
      if (resultsBox) {
        resultsBox.style.display = 'block';
        resultsBox.innerHTML = '<div style="color:#64748b;padding:6px;">Đang tìm địa chỉ trên bản đồ...</div>';
      }
      try {
        let items = [];
        if (window.RideHubGeoMap && typeof window.RideHubGeoMap.searchVietnamAddress === 'function') {
          items = await window.RideHubGeoMap.searchVietnamAddress(q);
        } else {
          const res = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=vi&q=' + encodeURIComponent(q) + '&countrycodes=vn&limit=5');
          if (res.ok) items = await res.json();
        }
        if (!items || !items.length) {
          if (resultsBox) resultsBox.innerHTML = '<div style="color:#ef4444;padding:6px;">Không tìm thấy địa chỉ. Vui lòng ghi rõ đường, quận/huyện!</div>';
          return;
        }
        if (resultsBox) {
          resultsBox.innerHTML = items.map((it, idx) => {
            const firstLine = it.display_name.split(',')[0];
            return '<div class="ho-addr-item" data-idx="' + idx + '" style="padding:6px 10px;border-radius:6px;cursor:pointer;margin-bottom:4px;border:1px solid #e2e8f0;background:#fff;">' +
              '<div style="font-weight:700;color:#0f172a;">' + firstLine + '</div>' +
              '<div style="font-size:11px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + it.display_name + '</div>' +
            '</div>';
          }).join('');

          resultsBox.querySelectorAll('.ho-addr-item').forEach(el => {
            el.addEventListener('click', () => {
              const idx = Number(el.dataset.idx);
              const chosen = items[idx];
              if (chosen && inputPickup) {
                inputPickup.value = chosen.display_name;
                resultsBox.style.display = 'none';
                if (mapWrap && mapIframe) {
                  mapWrap.style.display = 'block';
                  mapIframe.src = 'https://maps.google.com/maps?q=' + encodeURIComponent(chosen.display_name) + '&t=&z=15&ie=UTF8&iwloc=&output=embed';
                }
              }
            });
          });
        }
      } catch (e) {
        if (resultsBox) resultsBox.innerHTML = '<div style="color:#ef4444;padding:6px;">Lỗi kết nối bản đồ.</div>';
      }
    }

    btnSearch?.addEventListener('click', searchHandoverLocation);
    inputPickup?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        searchHandoverLocation();
      }
    });
  });
