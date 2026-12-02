/* ==========================================================================
   RideHub / GreenRide — Dashboard Cửa Hàng & Báo Cáo Doanh Thu (JavaScript)
   Xử lý biểu đồ doanh thu theo Ngày/Tháng, thẻ KPI, bộ lọc, bảng đối soát
   và Tự động kết nối Backend FastAPI (/api/stores/{store_id}/revenue/report)
   ========================================================================== */

(function (global) {
  'use strict';

  // Cấu hình URL Backend FastAPI (tương thích port 8000 hoặc Live Server)
  const API_BASE_URL = window.CONFIG?.API_BASE_URL || 'http://127.0.0.1:8000/api';
  function _revScopeKey(base) {
    return (window.AuthRBAC && typeof window.AuthRBAC.getStoreScopedKey === 'function')
      ? window.AuthRBAC.getStoreScopedKey(base)
      : base;
  }
  function _revIsDefaultStore() {
    return (window.AuthRBAC && typeof window.AuthRBAC.isDefaultDemoStore === 'function')
      ? window.AuthRBAC.isDefaultDemoStore()
      : true;
  }
  function _revGetStoreId() {
    if (window.AuthRBAC && typeof window.AuthRBAC.getActiveStoreId === 'function') {
      const sid = window.AuthRBAC.getActiveStoreId();
      if (sid) return sid;
    }
    return _revIsDefaultStore() ? 1 : null;
  }
  function _revGetToken() {
    if (window.AuthRBAC && typeof window.AuthRBAC.getToken === 'function') {
      const t = window.AuthRBAC.getToken();
      if (t) return t;
    }
    return localStorage.getItem('ridehub_token') || localStorage.getItem('ridehub_auth_token') || localStorage.getItem('access_token') || localStorage.getItem('token') || '';
  }
  function _revMatchesStore(b) {
    if (!b) return false;
    const mySid = _revGetStoreId();
    const bSid = b.store_id || b.storeId;
    if (bSid !== undefined && bSid !== null && String(bSid).trim() !== '') {
      return mySid ? Number(bSid) === Number(mySid) : (_revIsDefaultStore() && Number(bSid) === 1);
    }
    return _revIsDefaultStore();
  }
  let PLATFORM_FEE_RATE = 0.10;
  let PLATFORM_FEE_PERCENT = 10;

  function applyPlatformFeePercent(percent) {
    const value = resolvePlatformFeePercent({ platform_fee_percent: percent });
    PLATFORM_FEE_PERCENT = value;
    (TRANSACTIONS || []).forEach((transaction) => {
      const total = Number(transaction.total) || 0;
      transaction.platformFee = calculatePlatformFee(total, value);
      transaction.net = calculateNetRevenue(total, value);
    });
    const pct = String(value).replace(/\.0$/, '');
    const netLabel = document.getElementById('statNetRevenueLabel');
    if (netLabel) netLabel.textContent = `Thực nhận (Sau phí sàn ${pct}%)`;
    const tableHeader = document.getElementById('platformFeeTableHeader');
    if (tableHeader) tableHeader.textContent = `Phí sàn (${pct}%)`;
    const shareLabel = document.getElementById('storeSharePercentLabel');
    if (shareLabel) shareLabel.textContent = `${100 - value}%`;
    const feeLabel = document.getElementById('platformFeePercentLabel');
    if (feeLabel) feeLabel.textContent = `${pct}%`;
    const noteLabel = document.getElementById('platformFeeNotePercent');
    if (noteLabel) noteLabel.textContent = `${pct}%`;
    const payoutFeeLabel = document.getElementById('payoutFeePercentLabel');
    if (payoutFeeLabel) payoutFeeLabel.textContent = `${pct}%`;
  }

  // =========================================================================
  // DỮ LIỆU MẪU (MOCK DATA FALLBACK KHI CHƯA KẾT NỐI SERVER)
  // =========================================================================

  const pad2 = (n) => String(n).padStart(2, '0');

  function formatDateDMY(dt) {
    return `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}/${dt.getFullYear()}`;
  }
  function formatDateDM(dt) {
    return `${pad2(dt.getDate())}/${pad2(dt.getMonth() + 1)}`;
  }
  function toDateKey(dt) {
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }
  function parseOrderDate(val, fallbackNow) {
    if (typeof val === 'number' && val > 0) {
      const d = new Date(val);
      if (!isNaN(d.getTime())) return d;
    }
    const s = String(val || '').trim();
    if (s) {
      // DD/MM/YYYY [HH:mm]
      const m1 = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{1,2}))?/);
      if (m1) {
        const d = new Date(Number(m1[3]), Number(m1[2]) - 1, Number(m1[1]), Number(m1[4] || 12), Number(m1[5] || 0));
        if (!isNaN(d.getTime())) return d;
      }
      // DD/MM without year
      const m2 = s.match(/(\d{1,2})\/(\d{1,2})/);
      if (m2) {
        const ref = fallbackNow || new Date();
        const d = new Date(ref.getFullYear(), Number(m2[2]) - 1, Number(m2[1]), 12, 0);
        if (!isNaN(d.getTime())) return d;
      }
      const iso = new Date(s);
      if (!isNaN(iso.getTime())) return iso;
    }
    return fallbackNow || new Date();
  }

  function buildSeededTransactions() {
    const now = new Date();
    const mk = (daysAgo, hh, mm, id, veh, cust, total, depositNum, status, statusText, surcharge = 0, deliveryFee = 0, days = 1) => {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hh, mm);
      const fee = calculatePlatformFee(total, PLATFORM_FEE_PERCENT);
      return {
        id,
        date: `${formatDateDMY(d)} ${pad2(hh)}:${pad2(mm)}`,
        dateMs: d.getTime(),
        vehicle: veh,
        customer: cust,
        total,
        platformFee: fee,
        net: total - fee,
        depositNum,
        deposit: depositNum > 0 ? `${depositNum.toLocaleString('vi-VN')}đ (${status === 'holding_deposit' ? 'Đang giữ' : 'Đã hoàn'})` : 'Miễn cọc eKYC',
        surchargeAmount: surcharge,
        deliveryFee,
        days,
        status,
        statusText,
      };
    };
    return [
      mk(0, 14, 20, 'RH-8830', 'VinFast VF 5 Plus', 'Trần Minh Quang', 1850000, 500000, 'settled', 'Đã giải ngân VietQR', 150000, 50000, 2),
      mk(0, 10, 45, 'RH-8828', 'VinFast Feliz S', 'Nguyễn Thu Trang', 320000, 0, 'holding_deposit', 'Đang giữ cọc', 0, 30000, 2),
      mk(1, 17, 30, 'RH-8825', 'Dat Bike Weaver++', 'Lê Kim Chi', 480000, 300000, 'holding_deposit', 'Đang giữ cọc', 40000, 0, 2),
      mk(2, 10, 15, 'RH-8822', 'VinFast Klara S', 'Hoàng Minh Trí', 300000, 0, 'settled', 'Đã giải ngân VietQR', 0, 0, 2),
      mk(3, 18, 0, 'RH-8819', 'VinFast VF 8 Plus', 'Phạm Đức Duy', 2400000, 2000000, 'pending_settle', 'Chờ giải ngân', 120000, 60000, 2),
      mk(4, 9, 10, 'RH-8815', 'VinFast Feliz S', 'Đặng Tuấn Kiệt', 350000, 0, 'settled', 'Đã giải ngân VietQR', 30000, 0, 2),
      mk(5, 16, 40, 'RH-8810', 'Mazda 3 Luxury', 'Võ Thanh Tùng', 1700000, 1000000, 'settled', 'Đã giải ngân VietQR', 0, 40000, 2),
      mk(6, 12, 0, 'RH-8805', 'Honda Vision Smartkey', 'Bùi Gia Huy', 420000, 500000, 'pending_settle', 'Chờ giải ngân', 0, 20000, 3),
    ];
  }

  let DAILY_REVENUE_DATA = [];
  let MONTHLY_REVENUE_DATA = [];
  let TOP_VEHICLES = [];
  let TRANSACTIONS = _revIsDefaultStore() ? buildSeededTransactions() : [];
  let backendReportOverride = null;
  let backendTimelineOverride = { day: null, month: null };

  // Trạng thái hiện tại của Dashboard
  let currentViewMode = 'daily'; // 'daily' hoặc 'monthly'
  let currentRangeFilter = 'this_month'; // 'this_month', 'last_7_days', 'last_30_days', 'this_year'
  let currentCategoryFilter = 'all'; // 'all', 'scooter', 'car'
  let currentSearchQuery = '';
  let currentPayoutFilter = 'all';
  let currentTxPage = 1;
  const TX_PER_PAGE = 6;
  let currentWithdrawalFilter = 'ALL';
  let currentWithdrawalPage = 1;
  const WD_PER_PAGE = 5;
  const WITHDRAWAL_STORAGE_KEY = _revScopeKey('ridehub_withdrawal_requests_v1');
  const FLEET_STORAGE_KEY = _revScopeKey('ridehub_store_fleet_v2');
  const BANK_STORAGE_KEY = _revScopeKey('ridehub_store_bank');
  const BALANCE_STORAGE_KEY = _revScopeKey('ridehub_store_available_balance');

  function formatDots(num) {
    const clean = Math.max(0, Math.round(Number(num) || 0));
    return String(clean).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function parseDots(str) {
    return parseInt(String(str || '').replace(/\D/g, ''), 10) || 0;
  }

  function isVehicleCar(nameOrType) {
    const s = String(nameOrType || '').toLowerCase();
    return s.includes('ô tô') || s.includes('vf ') || s.includes('vf5') || s.includes('vf8') || s.includes('mazda') || s.includes('fortuner') || s.includes('sedan') || s.includes('suv');
  }

  function getWithdrawalRequests() {
    try {
      const raw = localStorage.getItem(WITHDRAWAL_STORAGE_KEY);
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      }
    } catch (_) {}
    return [];
  }

  function saveWithdrawalRequests(list) {
    try {
      localStorage.setItem(WITHDRAWAL_STORAGE_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  async function syncWithdrawalsFromBackend() {
    try {
      const token = _revGetToken();
      const mySid = _revGetStoreId();
      const qs = mySid ? `?store_id=${encodeURIComponent(mySid)}` : '';
      const res = await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/stores/payout-requests${qs}`, {
        headers: {
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !Array.isArray(data.items)) return;

      const localList = getWithdrawalRequests();
      const mapById = new Map(localList.map((item) => [String(item.id), item]));
      let changed = false;

      data.items.forEach((srv) => {
        if (mySid && srv.storeId != null && Number(srv.storeId) !== Number(mySid)) return;
        const key = String(srv.id);
        const existing = mapById.get(key);
        if (!existing) {
          localList.unshift(srv);
          mapById.set(key, srv);
          changed = true;
        } else if (existing.status !== srv.status || existing.rejectReason !== srv.rejectReason) {
          existing.status = srv.status;
          existing.reviewedAt = srv.reviewedAt || existing.reviewedAt || '';
          existing.rejectReason = srv.rejectReason || '';
          if (srv.status === 'REJECTED' && !existing.balanceRefunded) {
            const curBal = parseInt(localStorage.getItem(BALANCE_STORAGE_KEY) || (_revIsDefaultStore() ? '43785000' : '0'), 10);
            localStorage.setItem(BALANCE_STORAGE_KEY, String(curBal + (Number(existing.amount) || 0)));
            existing.balanceRefunded = true;
          }
          changed = true;
        }
      });

      if (changed) {
        localList.sort((a, b) => String(b.createdIso || b.id).localeCompare(String(a.createdIso || a.id)));
        saveWithdrawalRequests(localList);
        renderWithdrawalHistoryTable();
      }
    } catch (_) {}
  }

  function renderWithdrawalHistoryTable() {
    const tbody = document.getElementById('withdrawalHistoryBody');
    const countEl = document.getElementById('withdrawalRecordCount');
    const pagEl = document.getElementById('withdrawalPaginationButtons');
    if (!tbody) return;

    const all = getWithdrawalRequests();
    const filtered = currentWithdrawalFilter === 'ALL'
      ? all
      : all.filter((w) => String(w.status || 'PENDING').toUpperCase() === currentWithdrawalFilter);

    if (countEl) {
      countEl.innerHTML = filtered.length > 0
        ? `Hiển thị <strong>${filtered.length}</strong> lệnh rút tiền đối soát`
        : 'Chưa có lệnh rút tiền đối soát nào phù hợp';
    }

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align:center;padding:24px;color:var(--text-muted);">
            Chưa có yêu cầu rút tiền đối soát nào. Bấm "+ Tạo lệnh rút tiền" để gửi yêu cầu lên Admin phê duyệt.
          </td>
        </tr>
      `;
      if (pagEl) pagEl.innerHTML = '';
      return;
    }

    const totalPages = Math.ceil(filtered.length / WD_PER_PAGE) || 1;
    if (currentWithdrawalPage > totalPages) currentWithdrawalPage = totalPages;
    if (currentWithdrawalPage < 1) currentWithdrawalPage = 1;

    const start = (currentWithdrawalPage - 1) * WD_PER_PAGE;
    const pageItems = filtered.slice(start, start + WD_PER_PAGE);

    tbody.innerHTML = pageItems
      .map((w) => {
        const st = String(w.status || 'PENDING').toUpperCase();
        let badgeHtml = '<span class="status-badge status-badge--pending">Chờ Admin duyệt</span>';
        if (st === 'APPROVED') {
          badgeHtml = '<span class="status-badge status-badge--settled">Đã duyệt giải ngân</span>';
        } else if (st === 'REJECTED') {
          badgeHtml = '<span class="status-badge status-badge--rejected">Bị từ chối (Đã hoàn số dư)</span>';
        }
        const noteHtml = st === 'REJECTED' && w.rejectReason
          ? `<span style="color:#dc2626;font-weight:700;">Lý do từ chối: ${w.rejectReason}</span>`
          : `<span style="color:var(--text-secondary);">${w.note || 'Đối soát doanh thu cửa hàng'}</span>`;

        return `
          <tr>
            <td><strong style="color:var(--green-800);">${w.id}</strong></td>
            <td style="font-size:12px;color:var(--text-secondary);">${w.createdAt || '—'}</td>
            <td><strong>${w.bankName || 'MB Bank'}</strong> · ${w.accountNumber || ''}</td>
            <td>${w.accountOwner || '—'}</td>
            <td><strong style="color:var(--green-700);font-size:14px;">${formatDots(w.amount)}đ</strong></td>
            <td style="max-width:260px;white-space:normal;font-size:12.5px;">${noteHtml}</td>
            <td>${badgeHtml}</td>
            <td style="font-size:12px;color:var(--text-muted);">${w.reviewedAt || 'Đang chờ xử lý'}</td>
          </tr>
        `;
      })
      .join('');

    if (pagEl) {
      if (totalPages <= 1) {
        pagEl.innerHTML = '';
      } else {
        let btns = `<button class="btn btn-soft btn-sm" type="button" ${currentWithdrawalPage === 1 ? 'disabled' : `onclick="window.changeWithdrawalPage(${currentWithdrawalPage - 1})"`}>‹ Trước</button>`;
        for (let i = 1; i <= totalPages; i++) {
          btns += `<button class="btn ${i === currentWithdrawalPage ? 'btn-primary' : 'btn-soft'} btn-sm" type="button" onclick="window.changeWithdrawalPage(${i})">${i}</button>`;
        }
        btns += `<button class="btn btn-soft btn-sm" type="button" ${currentWithdrawalPage === totalPages ? 'disabled' : `onclick="window.changeWithdrawalPage(${currentWithdrawalPage + 1})"`}>Sau ›</button>`;
        pagEl.innerHTML = btns;
      }
    }
  }

  window.changeWithdrawalPage = function (page) {
    currentWithdrawalPage = Number(page) || 1;
    renderWithdrawalHistoryTable();
  };

  function updateDynamicDateLabels() {
    const now = new Date();
    const m = now.getMonth() + 1;
    const y = now.getFullYear();
    const btnMonth = document.getElementById('btnRangeThisMonth');
    if (btnMonth) btnMonth.textContent = `Tháng ${m}/${y}`;
    const btnYear = document.getElementById('btnRangeThisYear');
    if (btnYear) btnYear.textContent = `Cả năm ${y}`;
    const topBadge = document.getElementById('topVehiclesMonthBadge');
    if (topBadge) topBadge.textContent = currentViewMode === 'monthly' || currentRangeFilter === 'this_year' ? `Năm ${y}` : `Tháng ${m}/${y}`;
  }

  function updateRealtimeClockBadge() {
    const el = document.getElementById('dashboardRealtimeBadge');
    if (!el) return;
    const now = new Date();
    el.textContent = `● Thời gian thực: ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())} · ${formatDateDMY(now)}`;
  }

  function getOrdersForCurrentScope() {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const list = Array.isArray(TRANSACTIONS) ? TRANSACTIONS : [];
    return list.filter((t) => {
      if (!t || t.status === 'cancelled' || t.status === 'rejected') return false;
      if (currentCategoryFilter === 'car' && !isVehicleCar(t.vehicle)) return false;
      if (currentCategoryFilter === 'scooter' && isVehicleCar(t.vehicle)) return false;

      const dt = parseOrderDate(t.dateMs || t.date, now);
      const tMs = dt.getTime();
      if (currentRangeFilter === 'last_7_days') {
        const min7 = todayStart - 6 * 86400000;
        if (tMs < min7) return false;
      } else if (currentRangeFilter === 'last_30_days') {
        const min30 = todayStart - 29 * 86400000;
        if (tMs < min30) return false;
      } else if (currentRangeFilter === 'this_year' || currentViewMode === 'monthly') {
        if (dt.getFullYear() !== now.getFullYear()) return false;
      } else {
        // this_month
        if (dt.getFullYear() !== now.getFullYear() || dt.getMonth() !== now.getMonth()) return false;
      }
      return true;
    });
  }

  function recomputeDashboardRealtime() {
    updateDynamicDateLabels();
    updateRealtimeClockBadge();

    const now = new Date();
    const scopeOrders = getOrdersForCurrentScope();
    const allValidOrders = (TRANSACTIONS || []).filter((t) => t && t.status !== 'cancelled' && t.status !== 'rejected');

    let gross = scopeOrders.reduce((s, t) => s + (Number(t.total) || 0), 0);
    let tripCount = scopeOrders.length;

    if (backendReportOverride && currentCategoryFilter === 'all' && Number(backendReportOverride.total_revenue || 0) > gross) {
      gross = Number(backendReportOverride.total_revenue);
      tripCount = Number(backendReportOverride.completed_orders || tripCount);
    }

    const fee = calculatePlatformFee(gross, PLATFORM_FEE_PERCENT);
    const withdrawals = getWithdrawalRequests().filter((w) => {
      const st = String(w.status || '').toUpperCase();
      return st === 'PENDING' || st === 'APPROVED';
    });
    const withdrawnTotal = withdrawals.reduce((s, w) => s + (Number(w.amount) || 0), 0);

    // Tính số dư khả dụng thực tế theo toàn bộ đơn hợp lệ
    const allGross = allValidOrders.reduce((s, t) => s + (Number(t.total) || 0), 0);
    const allEarnedNet = calculateNetRevenue(allGross, PLATFORM_FEE_PERCENT);
    const computedAvail = Math.max(0, allEarnedNet - withdrawnTotal);
    if (currentCategoryFilter === 'all') {
      localStorage.setItem(BALANCE_STORAGE_KEY, String(computedAvail));
    }

    const netDisplayed = currentCategoryFilter === 'all' && currentRangeFilter === 'this_month'
      ? Math.max(0, (gross - fee) - withdrawnTotal)
      : (gross - fee);

    const aov = tripCount > 0 ? Math.round(gross / tripCount) : 0;

    // Tiền cọc đang giữ
    const holdingOrders = allValidOrders.filter((t) => t.status === 'holding_deposit' || t.status === 'pending_settle');
    const depositHolding = holdingOrders.reduce((s, t) => {
      if (Number(t.depositNum) > 0) return s + Number(t.depositNum);
      const parsedDep = parseInt(String(t.deposit || '').replace(/\D/g, ''), 10) || 0;
      return s + parsedDep;
    }, 0);

    // Phụ phí & giao nhận
    const surchargeSum = scopeOrders.reduce((s, t) => s + (Number(t.surchargeAmount) || 0), 0);
    const deliverySum = scopeOrders.reduce((s, t) => s + (Number(t.deliveryFee) || 0), 0);
    const extraTotal = surchargeSum + deliverySum;

    // Tỷ lệ lấp đầy kho xe từ ridehub_store_fleet_v2 theo đúng cửa hàng
    let totalFleet = 0;
    let busyFleet = 0;
    try {
      const rawFleet = localStorage.getItem(FLEET_STORAGE_KEY) || (_revIsDefaultStore() ? localStorage.getItem('ridehub_store_fleet_v2') : null);
      if (rawFleet) {
        const fl = JSON.parse(rawFleet);
        if (Array.isArray(fl)) {
          totalFleet = fl.length;
          busyFleet = fl.filter((v) => v.status === 'Đang thuê').length;
        }
      }
    } catch (_) {}
    if (totalFleet === 0 && _revIsDefaultStore()) {
      totalFleet = 4;
      busyFleet = holdingOrders.length > 0 ? Math.min(4, holdingOrders.length) : 1;
    }
    const occRate = totalFleet > 0 ? Math.min(100, Math.round((busyFleet / totalFleet) * 1000) / 10) : 0;

    const setTxt = (id, text) => {
      const el = document.getElementById(id);
      if (el) {
        el.dataset.countupStopped = '1';
        el.textContent = text;
      }
    };
    setTxt('statGrossRevenue', formatDots(gross) + 'đ');
    setTxt('statNetRevenue', formatDots(netDisplayed) + 'đ');
    setTxt('statPlatformFee', formatDots(fee) + 'đ');
    setTxt('statDepositHolding', formatDots(depositHolding) + 'đ');
    setTxt('statDepositCount', `Từ ${holdingOrders.length} cuốc xe đang giữ cọc / hoạt động`);
    setTxt('statCompletedTrips', `${tripCount} cuốc`);
    setTxt('statAov', formatDots(aov) + 'đ');
    setTxt('statOccupancyRate', `${occRate}%`);
    setTxt('statOccupancyDetail', `${busyFleet}/${totalFleet} xe đang cho thuê hoặc giữ chỗ`);
    setTxt('statSurchargeRevenue', formatDots(extraTotal) + 'đ');
    setTxt('statTripsRate', tripCount > 0 ? `${tripCount} đơn hợp lệ` : 'Chưa có đơn');
    setTxt('statGrossCompare', `Cập nhật lúc ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())} hôm nay`);

    // Cơ cấu nguồn thu động
    let carSum = 0;
    let scooterSum = 0;
    scopeOrders.forEach((t) => {
      if (isVehicleCar(t.vehicle)) carSum += Number(t.total) || 0;
      else scooterSum += Number(t.total) || 0;
    });
    const denom = Math.max(1, carSum + scooterSum + surchargeSum + deliverySum);
    const setBd = (amtId, barId, val) => {
      const pct = Math.round((val / denom) * 1000) / 10;
      const aEl = document.getElementById(amtId);
      const bEl = document.getElementById(barId);
      if (aEl) aEl.textContent = `${formatDots(val)}đ (${pct}%)`;
      if (bEl) bEl.style.width = `${Math.min(100, Math.max(val > 0 ? 4 : 0, pct))}%`;
    };
    setBd('bdCarAmt', 'bdCarBar', carSum);
    setBd('bdScooterAmt', 'bdScooterBar', scooterSum);
    setBd('bdSurchargeAmt', 'bdSurchargeBar', surchargeSum);
    setBd('bdDeliveryAmt', 'bdDeliveryBar', deliverySum);

    // Top 5 xe sinh lời cao nhất theo đơn thực tế
    const vehAgg = new Map();
    scopeOrders.forEach((t) => {
      const vName = String(t.vehicle || 'Xe RideHub').split('(')[0].trim();
      const prev = vehAgg.get(vName) || {
        name: vName,
        plate: t.plate || 'Biển đối tác',
        days: 0,
        revenue: 0,
        type: isVehicleCar(vName) ? 'Ô tô' : 'Xe máy',
      };
      prev.days += Number(t.days) || 1;
      prev.revenue += Number(t.total) || 0;
      vehAgg.set(vName, prev);
    });
    const topArr = Array.from(vehAgg.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5)
      .map((item) => ({
        ...item,
        rate: Math.min(100, Math.max(15, Math.round((item.days / 30) * 100))),
      }));
    TOP_VEHICLES = topArr;
  }

  function updateFilteredKpiSummary() {
    recomputeDashboardRealtime();
  }

  // =========================================================================
  // SEED localStorage — đồng bộ dữ liệu mẫu ra localStorage để store_operations
  // và store-orders đọc cùng nguồn dữ liệu khi chưa có API
  // =========================================================================
  const ORDERS_STORAGE_KEY = _revScopeKey('ridehub_store_orders_v1');
  const ORDERS_DATA_VERSION = '3';

  // Danh sách đơn hàng chuẩn — nguồn sự thật chung cho cả 3 trang
  const SEED_ORDERS = [
    {
      id: 'RH-8842', vehicle: 'VinFast Feliz S', category: 'moto',
      categoryLabel: 'Xe máy điện • Tay ga', licensePlate: '59A-123.45',
      customer: 'Nguyễn Văn An', phone: '0901234567', email: 'an.nguyen@ridehub.vn',
      cccd: '079201008899', ekycStatus: 'pass',
      schedule: '14/11/2026 08:00 → 16/11/2026 08:00', durationDays: 2,
      delivery: 'Giao xe tận nơi • 120 Nguyễn Huệ, Q.1',
      addons: '2 nón bảo hiểm 3/4, Áo mưa đôi RideHub',
      total: 320000, deposit: 96000,
      collateral: 'Miễn tiền cọc thế chấp (eKYC Hợp lệ)',
      status: 'pending', cancelReason: '',
      note: 'Khách cần nhận xe đúng giờ để đi gặp đối tác.'
    },
    {
      id: 'RH-8845', vehicle: 'VinFast VF 5 Plus', category: 'car',
      categoryLabel: 'Ô tô điện • SUV 5 chỗ', licensePlate: '51K-889.92',
      customer: 'Trần Thanh Bình', phone: '0901000002', email: 'binh.tran@ridehub.vn',
      cccd: '079202001122', ekycStatus: 'pass',
      schedule: '15/11/2026 09:00 → 17/11/2026 18:00', durationDays: 2.5,
      delivery: 'Nhận tại cửa hàng • GreenRide Q.1',
      addons: 'Bảo hiểm chuyến đi mở rộng thân vỏ PTI',
      total: 1875000, deposit: 562500,
      collateral: '5.000.000đ hoặc Cavet xe máy chính chủ',
      status: 'pending', cancelReason: '',
      note: 'Yêu cầu mức pin xe tối thiểu 95% trước khi bàn giao.'
    },
    {
      id: 'RH-8835', vehicle: 'Dat Bike Weaver++', category: 'moto',
      categoryLabel: 'Xe máy điện • Côn tay thể thao', licensePlate: '59B-987.65',
      customer: 'Lê Kim Chi', phone: '0901000003', email: 'kimchi.le@ridehub.vn',
      cccd: '079199003344', ekycStatus: 'pass',
      schedule: '13/11/2026 10:00 → 14/11/2026 10:00', durationDays: 1,
      delivery: 'Giao xe tận nơi • 45 Lê Lợi, Q.1',
      addons: 'Giá đỡ điện thoại chống rung MagSafe',
      total: 240000, deposit: 72000,      collateral: '500.000đ tiền mặt (đã giữ cọc)',
      status: 'approved', cancelReason: '',
      rescheduleRequest: {
        status: 'pending_store',
        oldSchedule: '13/11/2026 10:00 → 14/11/2026 10:00 (1 ngày)',
        newSchedule: '14/11/2026 10:00 → 16/11/2026 10:00 (2 ngày)',
        durationDiff: '+1 ngày', surcharge: 220000,
        reason: 'Khách dời lịch công tác sang ngày 14/11 và xin gia hạn thêm 1 ngày.'
      }
    },
    {
      id: 'RH-8820', vehicle: 'VinFast Klara S', category: 'moto',
      categoryLabel: 'Xe máy điện • Cốp rộng', licensePlate: '59C-456.78',
      customer: 'Hoàng Minh Trí', phone: '0901000004', email: 'tri.hoang@ridehub.vn',
      cccd: '079198005566', ekycStatus: 'pass',
      schedule: '14/11/2026 09:00 → 15/11/2026 09:00', durationDays: 1,
      delivery: 'Nhận tại cửa hàng • GreenRide Q.1',
      addons: '2 nón bảo hiểm tiêu chuẩn, Bộ sạc theo xe',
      total: 180000, deposit: 54000,
      collateral: 'Miễn thế chấp eKYC',
      status: 'approved', cancelReason: ''
    },
    {
      id: 'RH-8812', vehicle: 'Mazda 3 Luxury 2023', category: 'car',
      categoryLabel: 'Ô tô xăng • Sedan 5 chỗ', licensePlate: '51H-998.11',
      customer: 'Phạm Quốc Hùng', phone: '0901888999', email: 'hung.pham@ridehub.vn',
      cccd: '079195007788', ekycStatus: 'pass',
      schedule: '10/11/2026 07:00 → 12/11/2026 19:00', durationDays: 2.5,
      delivery: 'Giao xe tận nơi • Sân bay Tân Sơn Nhất',
      addons: 'Ghế ngồi an toàn cho trẻ em',
      total: 2250000, deposit: 675000,
      collateral: '5.000.000đ tiền mặt',
      status: 'cancelled',
      cancelReason: 'Xe gặp sự cố kỹ thuật đột xuất cần bảo dưỡng'
    }
  ];

  function seedOrdersToLocalStorage() {
    if (!_revIsDefaultStore()) return;
    try {
      const existing = localStorage.getItem(ORDERS_STORAGE_KEY);
      const ver = localStorage.getItem(ORDERS_STORAGE_KEY + '_ver');
      if (!existing || ver !== ORDERS_DATA_VERSION) {
        localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(SEED_ORDERS));
        localStorage.setItem(ORDERS_STORAGE_KEY + '_ver', ORDERS_DATA_VERSION);
        console.info('[RideHub] Đã đồng bộ dữ liệu đơn hàng mẫu vào localStorage (v' + ORDERS_DATA_VERSION + ')');
      }
    } catch (e) {
      console.warn('[RideHub] Không thể seed localStorage:', e);
    }
  }

  // Khởi tạo các thành phần giao diện
  function initDashboard() {
    const related = loadTransactionsFromRelatedPages();
    if (related && related.length > 0) {
      TRANSACTIONS = related;
    }
    recomputeDashboardRealtime();
    renderRevenueChart();
    renderTopVehiclesTable();
    renderTransactionsTable();
    renderWithdrawalHistoryTable();
    bindEventListeners();
  }

  // =========================================================================
  // 1. HIỆU ỨNG ĐẾM SỐ (COUNT-UP ANIMATION)
  // =========================================================================
  function initCountUpAnimation() {
    document.querySelectorAll('[data-countup]').forEach((el) => {
      animateCountUp(el);
    });
  }

  function animateCountUp(el) {
    const target = parseFloat(el.dataset.countup || '0');
    const suffix = el.dataset.suffix || '';
    const dur = 1200;
    const start = performance.now();

    const step = (now) => {
      if (el.dataset.countupStopped === '1') return;
      const p = Math.min((now - start) / dur, 1);
      const ease = 1 - Math.pow(1 - p, 3);
      const cur = target * ease;

      if (target >= 1000) {
        el.textContent = Math.round(cur).toLocaleString('vi-VN') + suffix;
      } else if (Number.isInteger(target)) {
        el.textContent = Math.round(cur) + suffix;
      } else {
        el.textContent = cur.toFixed(1) + suffix;
      }

      if (p < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }

  // =========================================================================
  // 2. VẼ BIỂU ĐỒ DOANH THU TƯƠNG TÁC (INTERACTIVE SVG REVENUE CHART)
  // =========================================================================
  function syncRealtimeRevenueFromStoreOrders() {
    const related = loadTransactionsFromRelatedPages();
    if (related && related.length > 0) {
      TRANSACTIONS = related;
    }

    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const todayKey = toDateKey(now);
    const validOrders = (TRANSACTIONS || []).filter((t) => t && t.status !== 'cancelled' && t.status !== 'rejected');

    // Khởi tạo trục ngày cho tháng hiện tại (từ ngày 01 đến hết tháng)
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const monthBuckets = [];
    const monthBucketByKey = new Map();
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(y, m, d);
      const key = toDateKey(dt);
      const row = {
        label: formatDateDM(dt),
        dateKey: key,
        day: d,
        month: m + 1,
        isToday: key === todayKey,
        car: 0,
        scooter: 0,
        trips: 0,
      };
      monthBuckets.push(row);
      monthBucketByKey.set(key, row);
    }

    // Trục 30 ngày gần nhất tính đến hôm nay (dùng cho 7 ngày qua & 30 ngày qua)
    const rollingBuckets = [];
    const rollingByKey = new Map();
    for (let i = 29; i >= 0; i--) {
      const dt = new Date(y, m, now.getDate() - i);
      const key = toDateKey(dt);
      const row = {
        label: formatDateDM(dt),
        dateKey: key,
        day: dt.getDate(),
        month: dt.getMonth() + 1,
        isToday: key === todayKey,
        car: 0,
        scooter: 0,
        trips: 0,
      };
      rollingBuckets.push(row);
      rollingByKey.set(key, row);
    }

    // Trục 12 tháng năm hiện tại
    const yearlyBuckets = [];
    for (let mo = 1; mo <= 12; mo++) {
      yearlyBuckets.push({
        label: `T${mo}`,
        month: mo,
        isToday: mo === (m + 1),
        car: 0,
        scooter: 0,
        trips: 0,
      });
    }

    validOrders.forEach((o) => {
      const amt = Number(o.total || 0);
      if (amt <= 0) return;
      const isCar = isVehicleCar(o.vehicle);
      const dt = parseOrderDate(o.dateMs || o.date, now);
      const dKey = toDateKey(dt);

      const mTarget = monthBucketByKey.get(dKey);
      if (mTarget) {
        if (isCar) mTarget.car += amt;
        else mTarget.scooter += amt;
        mTarget.trips += 1;
      }

      const rTarget = rollingByKey.get(dKey);
      if (rTarget) {
        if (isCar) rTarget.car += amt;
        else rTarget.scooter += amt;
        rTarget.trips += 1;
      }

      if (dt.getFullYear() === y) {
        const yTarget = yearlyBuckets[dt.getMonth()];
        if (yTarget) {
          if (isCar) yTarget.car += amt;
          else yTarget.scooter += amt;
          yTarget.trips += 1;
        }
      }
    });

    // Áp dụng dữ liệu backend timeline nếu API trả về hợp lệ
    if (Array.isArray(backendTimelineOverride.day) && backendTimelineOverride.day.length > 0) {
      backendTimelineOverride.day.forEach((b) => {
        const foundM = monthBuckets.find((x) => x.label === b.label);
        if (foundM) {
          foundM.car = Math.max(foundM.car, b.car);
          foundM.scooter = Math.max(foundM.scooter, b.scooter);
          foundM.trips = Math.max(foundM.trips, b.trips);
        }
        const foundR = rollingBuckets.find((x) => x.label === b.label);
        if (foundR) {
          foundR.car = Math.max(foundR.car, b.car);
          foundR.scooter = Math.max(foundR.scooter, b.scooter);
          foundR.trips = Math.max(foundR.trips, b.trips);
        }
      });
    }
    if (Array.isArray(backendTimelineOverride.month) && backendTimelineOverride.month.length > 0) {
      backendTimelineOverride.month.forEach((b) => {
        const foundY = yearlyBuckets.find((x) => x.label === b.label);
        if (foundY) {
          foundY.car = Math.max(foundY.car, b.car);
          foundY.scooter = Math.max(foundY.scooter, b.scooter);
          foundY.trips = Math.max(foundY.trips, b.trips);
        }
      });
    }

    DAILY_REVENUE_DATA = monthBuckets;
    DAILY_REVENUE_DATA._rolling30 = rollingBuckets;
    MONTHLY_REVENUE_DATA = yearlyBuckets;
  }

  function renderRevenueChart() {
    const svg = document.getElementById('revenueChartSvg');
    if (!svg) return;

    syncRealtimeRevenueFromStoreOrders();
    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth() + 1;

    // Xác định bộ dữ liệu theo chế độ xem (Ngày vs Tháng) và khoảng thời gian (Hôm nay / 7 ngày / 30 ngày / Năm)
    let data = [];
    let title = '';
    let subtitle = '';
    const rolling30 = DAILY_REVENUE_DATA._rolling30 || DAILY_REVENUE_DATA;

    if (currentViewMode === 'monthly' || currentRangeFilter === 'this_year') {
      data = MONTHLY_REVENUE_DATA;
      title = `Biểu đồ doanh thu 12 Tháng — Năm ${curYear}`;
      subtitle = `Phân tích xu hướng tăng trưởng doanh thu realtime theo từng tháng trong năm ${curYear}.`;
    } else if (currentRangeFilter === 'last_7_days') {
      data = rolling30.slice(-7);
      title = `Biểu đồ doanh thu 7 ngày qua (${data[0]?.label || ''} — ${data[data.length - 1]?.label || ''}/${curYear})`;
      subtitle = 'Hiển thị doanh thu 7 ngày gần nhất tính đến hôm nay (' + formatDateDMY(now) + ').';
    } else if (currentRangeFilter === 'last_30_days') {
      data = rolling30;
      title = `Biểu đồ doanh thu 30 ngày qua (${data[0]?.label || ''} — ${data[data.length - 1]?.label || ''}/${curYear})`;
      subtitle = 'Theo dõi biến động doanh thu realtime 30 ngày gần nhất tính đến hôm nay.';
    } else {
      data = DAILY_REVENUE_DATA;
      title = `Biểu đồ doanh thu theo Ngày — Tháng ${curMonth}/${curYear}`;
      subtitle = `Rê chuột hoặc chạm vào từng cột/điểm để xem chi tiết doanh thu từng ngày trong tháng ${curMonth}/${curYear}.`;
    }

    const filter = currentCategoryFilter;

    // Cập nhật tiêu đề biểu đồ
    const titleEl = document.getElementById('chartTitle');
    const subtitleEl = document.getElementById('chartSubtitle');
    if (titleEl) titleEl.textContent = title;
    if (subtitleEl) subtitleEl.textContent = subtitle;

    // Kích thước canvas SVG
    const width = 960;
    const height = 340;
    const padding = { top: 35, right: 30, bottom: 45, left: 65 };
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;

    // Tìm giá trị max để scale trục Y
    let maxVal = 0;
    data.forEach((d) => {
      let val = 0;
      if (filter === 'all') val = d.car + d.scooter;
      else if (filter === 'car') val = d.car;
      else if (filter === 'scooter') val = d.scooter;
      if (val > maxVal) maxVal = val;
    });

    // Làm tròn maxVal lên mốc đẹp
    maxVal = maxVal > 0 ? Math.ceil(maxVal / 1000000) * 1000000 : 5000000;
    if (currentViewMode === 'monthly') {
      maxVal = Math.max(maxVal, 60000000);
    } else {
      maxVal = Math.max(maxVal, 5000000);
    }

    let svgHtml = '';

    // Lưới ngang & Nhãn trục Y (4 mốc)
    const ySteps = 4;
    for (let i = 0; i <= ySteps; i++) {
      const yVal = (maxVal / ySteps) * i;
      const yPos = padding.top + chartHeight - (chartHeight / ySteps) * i;
      
      // Đường lưới ngang
      svgHtml += `
        <line x1="${padding.left}" y1="${yPos}" x2="${width - padding.right}" y2="${yPos}" 
          stroke="${i === 0 ? '#cbd5e1' : '#e2e8f0'}" stroke-width="${i === 0 ? 1.5 : 1}" stroke-dasharray="${i === 0 ? '0' : '4 4'}" />
      `;

      // Nhãn trục Y
      let labelText = '';
      if (yVal >= 1000000) {
        labelText = (yVal / 1000000).toFixed(yVal % 1000000 === 0 ? 0 : 1) + ' Tr';
      } else if (yVal === 0) {
        labelText = '0đ';
      } else {
        labelText = (yVal / 1000) + 'k';
      }

      svgHtml += `
        <text x="${padding.left - 10}" y="${yPos + 4}" fill="#64748b" font-size="11" font-weight="700" text-anchor="end" font-family="Plus Jakarta Sans">
          ${labelText}
        </text>
      `;
    }

    // Tính toán tọa độ các cột và điểm đường xu hướng
    const stepX = chartWidth / data.length;
    const barWidth = Math.max(12, Math.min(36, stepX * 0.58));
    const trendPoints = [];
    const xFontSize = data.length > 20 ? '9.2' : (data.length > 12 ? '11' : '11.5');

    data.forEach((item, index) => {
      const centerX = padding.left + index * stepX + stepX / 2;
      const barX = centerX - barWidth / 2;

      let carVal = filter === 'scooter' ? 0 : item.car;
      let scooterVal = filter === 'car' ? 0 : item.scooter;
      let totalVal = carVal + scooterVal;

      const carHeight = (carVal / maxVal) * chartHeight;
      const scooterHeight = (scooterVal / maxVal) * chartHeight;
      const totalHeight = carHeight + scooterHeight;

      const scooterY = padding.top + chartHeight - scooterHeight;
      const carY = scooterY - carHeight;
      const totalY = padding.top + chartHeight - totalHeight;

      trendPoints.push({ x: centerX, y: totalY, data: item, total: totalVal });

      const isToday = Boolean(item.isToday);
      const labelColor = isToday ? '#15803d' : '#475569';
      const labelWeight = isToday ? '900' : '700';
      if (isToday) {
        svgHtml += `<line x1="${centerX}" y1="${padding.top}" x2="${centerX}" y2="${padding.top + chartHeight}" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.55" />`;
        svgHtml += `<text x="${centerX}" y="${padding.top - 10}" fill="#15803d" font-size="10" font-weight="800" text-anchor="middle" font-family="Plus Jakarta Sans">Hôm nay</text>`;
      }

      // Nhãn trục X
      svgHtml += `
        <text x="${centerX}" y="${height - padding.bottom + 22}" fill="${labelColor}" font-size="${xFontSize}" font-weight="${labelWeight}" text-anchor="middle" font-family="Plus Jakarta Sans">
          ${item.label}
        </text>
      `;

      // Cột Bar Chart (gồm phần ô tô và phần xe máy)
      svgHtml += `
        <g class="chart-bar-group" 
           data-tip-label="${item.label}" 
           data-tip-car="${carVal.toLocaleString('vi-VN')}đ" 
           data-tip-scooter="${scooterVal.toLocaleString('vi-VN')}đ" 
           data-tip-total="${totalVal.toLocaleString('vi-VN')}đ" 
           data-tip-trips="${item.trips}">
          <!-- Nền bắt hover rộng toàn cột -->
          <rect x="${centerX - stepX / 2}" y="${padding.top}" width="${stepX}" height="${chartHeight}" fill="transparent" />
          
          <!-- Cột Xe máy điện (Bên dưới) -->
          ${scooterHeight > 0 ? `
            <rect x="${barX}" y="${scooterY}" width="${barWidth}" height="${scooterHeight}" 
              rx="${carHeight > 0 ? 0 : 4}" fill="#4ade80" />
          ` : ''}

          <!-- Cột Ô tô điện (Chồng lên trên) -->
          ${carHeight > 0 ? `
            <rect x="${barX}" y="${carY}" width="${barWidth}" height="${carHeight}" 
              rx="4" fill="#16a34a" />
          ` : ''}
        </g>
      `;
    });

    // Vẽ đường cong Spline xu hướng (Trend Line)
    if (trendPoints.length > 1) {
      let pathD = `M ${trendPoints[0].x} ${trendPoints[0].y}`;
      for (let i = 0; i < trendPoints.length - 1; i++) {
        const p0 = trendPoints[i];
        const p1 = trendPoints[i + 1];
        const cx1 = (p0.x + p1.x) / 2;
        const cy1 = p0.y;
        const cx2 = (p0.x + p1.x) / 2;
        const cy2 = p1.y;
        pathD += ` C ${cx1} ${cy1}, ${cx2} ${cy2}, ${p1.x} ${p1.y}`;
      }

      svgHtml += `
        <path d="${pathD}" fill="none" stroke="#f59e0b" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
      `;

      // Các điểm node tròn trên đường xu hướng
      const pointRadius = data.length > 20 ? 3.2 : 4;
      trendPoints.forEach((pt) => {
        svgHtml += `
          <circle class="chart-point" cx="${pt.x}" cy="${pt.y}" r="${pointRadius}" fill="#ffffff" stroke="#f59e0b" stroke-width="2.5" 
            data-tip-label="${pt.data.label}" 
            data-tip-car="${pt.data.car.toLocaleString('vi-VN')}đ" 
            data-tip-scooter="${pt.data.scooter.toLocaleString('vi-VN')}đ" 
            data-tip-total="${pt.total.toLocaleString('vi-VN')}đ" 
            data-tip-trips="${pt.data.trips}" />
        `;
      });
    }

    svg.innerHTML = svgHtml;
    attachChartTooltipEvents();

    // Cập nhật dải thông số tóm tắt động dưới biểu đồ theo realtime dữ liệu
    let peakVal = 0;
    let peakLabel = '';
    let totalRevSum = 0;
    let totalTripsSum = 0;

    data.forEach((d) => {
      let val = (filter === 'car') ? d.car : (filter === 'scooter' ? d.scooter : (d.car + d.scooter));
      if (val > peakVal) {
        peakVal = val;
        peakLabel = d.label;
      }
      totalRevSum += val;
      totalTripsSum += (d.trips || 0);
    });

    let elapsedCount = 0;
    let totalCarRev = 0;
    let totalScooterRev = 0;
    data.forEach((d) => {
      if (currentViewMode === 'monthly' || currentRangeFilter === 'this_year') {
        if ((d.month || 0) <= curMonth) elapsedCount++;
      } else {
        const dt = d.dateKey ? parseLocalYMD(d.dateKey) : now;
        if (dt <= now) elapsedCount++;
      }
      totalCarRev += Number(d.car || 0);
      totalScooterRev += Number(d.scooter || 0);
    });
    const avgDivisor = Math.max(1, elapsedCount || data.length);
    const avgVal = Math.round(totalRevSum / avgDivisor);
    const sumPeakEl = document.getElementById('sumPeakRevenue');
    const sumAvgEl = document.getElementById('sumAvgRevenue') || document.getElementById('sumAverageDaily');
    const sumRatioEl = document.getElementById('sumRatio');

    if (sumPeakEl) {
      sumPeakEl.textContent = peakVal > 0
        ? `${peakVal.toLocaleString('vi-VN')}đ (${currentViewMode === 'daily' ? 'Ngày ' : ''}${peakLabel})`
        : '0đ (Chưa phát sinh)';
    }
    if (sumAvgEl) {
      sumAvgEl.textContent = `${avgVal.toLocaleString('vi-VN')}đ / ${currentViewMode === 'daily' ? 'ngày' : 'tháng'}`;
    }
    if (sumRatioEl) {
      const sumBoth = totalCarRev + totalScooterRev;
      if (sumBoth > 0) {
        const carPct = Math.round((totalCarRev / sumBoth) * 100);
        const scPct = 100 - carPct;
        sumRatioEl.textContent = `${carPct}% Ô tô · ${scPct}% Xe máy (${totalTripsSum} cuốc)`;
      } else {
        sumRatioEl.textContent = '0% Ô tô · 0% Xe máy';
      }
    }
  }

  // =========================================================================
  // 3. XỬ LÝ TOOLTIP BIỂU ĐỒ (FLOATING HOVER TOOLTIP)
  // =========================================================================
  function attachChartTooltipEvents() {
    const tooltip = document.getElementById('revenueChartTooltip');
    if (!tooltip) return;

    const showTooltipAt = (el, clientX, clientY) => {
      const label = el.dataset.tipLabel;
      const car = el.dataset.tipCar;
      const scooter = el.dataset.tipScooter;
      const total = el.dataset.tipTotal;
      const trips = el.dataset.tipTrips;

      tooltip.innerHTML = `
        <div style="font-weight:800;border-bottom:1px solid rgba(255,255,255,0.2);padding-bottom:4px;margin-bottom:4px;">
          ${currentViewMode === 'daily' ? 'Ngày ' : 'Tháng '}${label}
        </div>
        <div>Ô tô: <strong>${car}</strong></div>
        <div>Xe máy: <strong>${scooter}</strong></div>
        <div style="margin-top:2px;color:#86efac;">Tổng thu: <strong>${total}</strong></div>
        <div style="font-size:11px;color:#cbd5e1;">Hoàn tất: <strong>${trips} cuốc</strong></div>
      `;
      const pad = 110;
      const clampedX = Math.min(Math.max(clientX, pad), window.innerWidth - pad);
      const clampedY = Math.max(clientY - 16, 120);
      tooltip.style.left = clampedX + 'px';
      tooltip.style.top = clampedY + 'px';
      tooltip.style.opacity = '1';
    };

    const interactiveEls = document.querySelectorAll('.chart-bar-group, .chart-point');

    interactiveEls.forEach((el) => {
      el.addEventListener('mouseenter', (e) => showTooltipAt(el, e.clientX, e.clientY));
      el.addEventListener('mousemove', (e) => showTooltipAt(el, e.clientX, e.clientY));
      el.addEventListener('mouseleave', () => {
        tooltip.style.opacity = '0';
      });
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const rect = el.getBoundingClientRect();
        showTooltipAt(el, e.clientX || (rect.left + rect.width / 2), e.clientY || rect.top);
      });
    });

    if (!global.__chartTooltipOutsideBound) {
      global.__chartTooltipOutsideBound = true;
      document.addEventListener('click', () => {
        const tip = document.getElementById('revenueChartTooltip');
        if (tip) tip.style.opacity = '0';
      });
    }
  }

  // =========================================================================
  // 4. RENDER BẢNG TOP XE SINH LỜI
  // =========================================================================
  function renderTopVehiclesTable() {
    const tbody = document.getElementById('topVehiclesTableBody');
    if (!tbody) return;

    const list = TOP_VEHICLES.filter((v) => {
      if (currentCategoryFilter === 'car') return v.type === 'Ô tô';
      if (currentCategoryFilter === 'scooter') return v.type === 'Xe máy';
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;padding:18px;color:var(--text-muted);">Không có dữ liệu xe trong nhóm lọc này.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map((v, index) => `
      <tr>
        <td>
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="width:20px;height:20px;border-radius:50%;background:${index === 0 ? '#16a34a' : 'var(--bg-surface-soft)'};color:${index === 0 ? '#fff' : 'var(--text-secondary)'};font-weight:800;font-size:11px;display:grid;place-items:center;">
              ${index + 1}
            </span>
            <div>
              <strong style="color:var(--text-primary);display:block;">${v.name}</strong>
              <span style="font-size:11.5px;color:var(--text-muted);">${v.plate} · ${v.type}</span>
            </div>
          </div>
        </td>
        <td><strong>${v.days}</strong> ngày</td>
        <td><strong style="color:var(--green-700);">${formatDots(v.revenue)}đ</strong></td>
        <td>
          <span class="status-badge status-badge--available" style="font-size:11px;">
            ${v.rate}%
          </span>
        </td>
      </tr>
    `).join('');
  }

  // =========================================================================
  // 5. RENDER BẢNG GIAO DỊCH ĐỐI SOÁT PAYOS VIETQR
  // =========================================================================
  function renderTransactionsTable() {
    const tbody = document.getElementById('transactionTableBody');
    const countEl = document.getElementById('tableRecordCount');
    const pagEl = document.getElementById('txPaginationButtons');
    if (!tbody) return;

    const filtered = getFilteredTransactions();

    if (filtered.length === 0) {
      if (countEl) countEl.innerHTML = 'Không có giao dịch nào phù hợp với bộ lọc hiện tại';
      tbody.innerHTML = `
        <tr>
          <td colspan="10" style="text-align:center;padding:28px;color:var(--text-muted);">
            Không tìm thấy giao dịch đối soát nào phù hợp với bộ lọc.
          </td>
        </tr>
      `;
      if (pagEl) pagEl.innerHTML = '';
      return;
    }

    const totalPages = Math.ceil(filtered.length / TX_PER_PAGE) || 1;
    if (currentTxPage > totalPages) currentTxPage = totalPages;
    if (currentTxPage < 1) currentTxPage = 1;

    const startIdx = (currentTxPage - 1) * TX_PER_PAGE;
    const pageItems = filtered.slice(startIdx, startIdx + TX_PER_PAGE);

    if (countEl) {
      countEl.innerHTML = `Hiển thị <strong>${startIdx + 1}–${Math.min(startIdx + TX_PER_PAGE, filtered.length)}</strong> trên tổng số <strong>${filtered.length}</strong> giao dịch`;
    }

    tbody.innerHTML = pageItems.map((t) => {
      let badgeClass = 'status-badge--settled';
      if (t.status === 'pending_settle') badgeClass = 'status-badge--pending';
      if (t.status === 'holding_deposit') badgeClass = 'status-badge--holding';

      return `
        <tr>
          <td><strong style="color:var(--green-800);">${t.id}</strong></td>
          <td style="color:var(--text-secondary);font-size:12px;">${t.date}</td>
          <td><strong>${t.vehicle}</strong></td>
          <td>${t.customer}</td>
          <td>${formatDots(t.total)}đ</td>
          <td style="color:#dc2626;">-${formatDots(t.platformFee)}đ</td>
          <td><strong style="color:var(--green-700);">${formatDots(t.net)}đ</strong></td>
          <td style="color:var(--text-muted);font-size:12px;">${t.deposit}</td>
          <td>
            <span class="status-badge ${badgeClass}">${t.statusText}</span>
          </td>
          <td>
            <button class="btn btn-soft btn-sm" type="button" onclick="showReceiptToast('${t.id}')">
              Biên lai
            </button>
          </td>
        </tr>
      `;
    }).join('');

    if (pagEl) {
      if (totalPages <= 1) {
        pagEl.innerHTML = `<button class="btn btn-primary btn-sm" type="button">1</button>`;
      } else {
        let btns = `<button class="btn btn-soft btn-sm" type="button" ${currentTxPage === 1 ? 'disabled' : `onclick="window.changeTxPage(${currentTxPage - 1})"`}>‹ Trang trước</button>`;
        for (let p = 1; p <= totalPages; p++) {
          btns += `<button class="btn ${p === currentTxPage ? 'btn-primary' : 'btn-soft'} btn-sm" type="button" onclick="window.changeTxPage(${p})">${p}</button>`;
        }
        btns += `<button class="btn btn-soft btn-sm" type="button" ${currentTxPage === totalPages ? 'disabled' : `onclick="window.changeTxPage(${currentTxPage + 1})"`}>Trang sau ›</button>`;
        pagEl.innerHTML = btns;
      }
    }
  }

  window.changeTxPage = function (page) {
    currentTxPage = Number(page) || 1;
    renderTransactionsTable();
  }

  // =========================================================================
  // 6. GẮN CÁC SỰ KIỆN TƯƠNG TÁC
  // =========================================================================
  function bindEventListeners() {
    // 1. Chuyển đổi chế độ xem: Theo Ngày vs Theo Tháng
    const dailyBtn = document.getElementById('viewDailyBtn');
    const monthlyBtn = document.getElementById('viewMonthlyBtn');
    const quickFilters = document.querySelectorAll('#dateQuickFilters .btn');

    if (dailyBtn && monthlyBtn) {
      dailyBtn.addEventListener('click', () => {
        currentViewMode = 'daily';
        dailyBtn.classList.add('is-active');
        monthlyBtn.classList.remove('is-active');
        if (currentRangeFilter === 'this_year') {
          currentRangeFilter = 'this_month';
        }
        quickFilters.forEach((b) => {
          b.classList.toggle('is-active', b.dataset.range === currentRangeFilter);
        });
        renderRevenueChart();
        loadRevenueDataFromBackend(1, 'day');
      });

      monthlyBtn.addEventListener('click', () => {
        currentViewMode = 'monthly';
        currentRangeFilter = 'this_year';
        monthlyBtn.classList.add('is-active');
        dailyBtn.classList.remove('is-active');
        quickFilters.forEach((b) => {
          b.classList.toggle('is-active', b.dataset.range === 'this_year');
        });
        renderRevenueChart();
        loadRevenueDataFromBackend(1, 'month');
      });
    }

    // 2. Lọc theo khoảng thời gian nhanh (Tháng 11/2026, 7 ngày qua, 30 ngày qua, Cả năm 2026)
    quickFilters.forEach((btn) => {
      btn.addEventListener('click', () => {
        quickFilters.forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        const range = btn.dataset.range;
        currentRangeFilter = range;
        currentTxPage = 1;
        if (range === 'this_year') {
          currentViewMode = 'monthly';
          if (monthlyBtn) monthlyBtn.classList.add('is-active');
          if (dailyBtn) dailyBtn.classList.remove('is-active');
          loadRevenueDataFromBackend(1, 'month');
        } else {
          currentViewMode = 'daily';
          if (dailyBtn) dailyBtn.classList.add('is-active');
          if (monthlyBtn) monthlyBtn.classList.remove('is-active');
          loadRevenueDataFromBackend(1, 'day');
        }
        updateFilteredKpiSummary();
        renderRevenueChart();
        renderTopVehiclesTable();
        renderTransactionsTable();
      });
    });

    // 3. Lọc theo loại phương tiện (Ô tô vs Xe máy)
    const catFilter = document.getElementById('vehicleCategoryFilter');
    if (catFilter) {
      catFilter.addEventListener('change', (e) => {
        currentCategoryFilter = e.target.value;
        currentTxPage = 1;
        updateFilteredKpiSummary();
        renderRevenueChart();
        renderTopVehiclesTable();
        renderTransactionsTable();
      });
    }

    // 3.1 Nút Đặt lại toàn bộ bộ lọc
    document.getElementById('btnResetDashboardFilters')?.addEventListener('click', () => {
      currentViewMode = 'daily';
      currentRangeFilter = 'this_month';
      currentCategoryFilter = 'all';
      currentSearchQuery = '';
      currentPayoutFilter = 'all';
      currentTxPage = 1;

      if (dailyBtn) dailyBtn.classList.add('is-active');
      if (monthlyBtn) monthlyBtn.classList.remove('is-active');
      quickFilters.forEach((b) => b.classList.toggle('is-active', b.dataset.range === 'this_month'));
      if (catFilter) catFilter.value = 'all';
      const sInp = document.getElementById('transactionSearchInput');
      if (sInp) sInp.value = '';
      const pSel = document.getElementById('payoutStatusFilter');
      if (pSel) pSel.value = 'all';

      updateFilteredKpiSummary();
      renderRevenueChart();
      renderTopVehiclesTable();
      renderTransactionsTable();
      showToast('Đã đặt lại toàn bộ bộ lọc doanh thu.');
    });

    // 4. Tìm kiếm trong bảng giao dịch
    const searchInput = document.getElementById('transactionSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        currentSearchQuery = e.target.value.trim();
        currentTxPage = 1;
        renderTransactionsTable();
      });
    }

    // 5. Lọc trạng thái PayOS trong bảng
    const statusSelect = document.getElementById('payoutStatusFilter');
    if (statusSelect) {
      statusSelect.addEventListener('change', (e) => {
        currentPayoutFilter = e.target.value;
        currentTxPage = 1;
        renderTransactionsTable();
      });
    }

    // 5.1 Lọc trạng thái Lịch sử rút tiền đối soát
    document.getElementById('withdrawalStatusFilter')?.addEventListener('change', (e) => {
      currentWithdrawalFilter = e.target.value || 'ALL';
      currentWithdrawalPage = 1;
      renderWithdrawalHistoryTable();
    });

    // 6. Mở và đóng Modal Rút tiền Đối soát & Tách dấu chấm tự động
    const openPayoutBtn = document.getElementById('openPayoutModalBtn');
    const closePayoutBtn = document.getElementById('closePayoutModalBtn');
    const payoutModal = document.getElementById('payoutModal');
    const withdrawAllBtn = document.getElementById('withdrawAllBtn');
    const payoutInput = document.getElementById('payoutAmountInput');
    const confirmPayoutBtn = document.getElementById('confirmPayoutBtn');

    function getStoreBank() {
      try {
        const raw = localStorage.getItem(BANK_STORAGE_KEY) || (_revIsDefaultStore() ? localStorage.getItem('ridehub_store_bank') : null);
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      const curU = window.AuthRBAC ? window.AuthRBAC.getCurrentUser() : null;
      return {
        bankName: 'MB Bank',
        accountNumber: _revIsDefaultStore() ? '090123456789' : '',
        accountOwner: _revIsDefaultStore() ? 'CTY TNHH GREENRIDE VIETNAM' : ((curU && (curU.storeName || curU.name)) || ''),
      };
    }

    function saveStoreBank(bank) {
      localStorage.setItem(BANK_STORAGE_KEY, JSON.stringify(bank));
    }

    function getAvailableBalance() {
      const stored = localStorage.getItem(BALANCE_STORAGE_KEY);
      if (stored !== null) return Math.max(0, parseInt(stored, 10) || 0);
      return _revIsDefaultStore() ? 43785000 : 0;
    }

    function updateBalanceUI() {
      const bal = getAvailableBalance();
      const balEl = document.getElementById('payoutAvailableBalance');
      if (balEl) balEl.textContent = `${formatDots(bal)} VNĐ`;
      if (payoutInput) {
        const currentVal = parseDots(payoutInput.value);
        if (!currentVal || currentVal > bal) {
          payoutInput.value = formatDots(bal);
        } else {
          payoutInput.value = formatDots(currentVal);
        }
      }
      const netRevEl = document.getElementById('statNetRevenue');
      if (netRevEl && bal !== 43785000) {
        netRevEl.dataset.countupStopped = '1';
        netRevEl.textContent = `${formatDots(bal)}đ`;
      }
    }

    // Định dạng dấu chấm (.) phân tách hàng nghìn ngay khi nhập số tiền rút
    if (payoutInput) {
      payoutInput.value = formatDots(parseDots(payoutInput.value) || getAvailableBalance());
      payoutInput.addEventListener('input', () => {
        const rawDigits = payoutInput.value.replace(/\D/g, '');
        if (!rawDigits) {
          payoutInput.value = '';
          return;
        }
        payoutInput.value = formatDots(parseInt(rawDigits, 10));
      });
    }

    function renderBankUI() {
      const bank = getStoreBank();
      const bankCard = document.getElementById('payoutBankCard');
      const bankForm = document.getElementById('payoutBankForm');
      const bankLogo = document.getElementById('payoutBankLogo');
      const bankNameAcc = document.getElementById('payoutBankNameAcc');
      const bankOwner = document.getElementById('payoutBankOwner');

      if (bank && bank.accountNumber) {
        if (bankCard) bankCard.style.display = 'flex';
        if (bankForm) bankForm.style.display = 'none';
        if (bankLogo) {
          bankLogo.textContent = (bank.bankName || 'MB').slice(0, 3).toUpperCase();
        }
        if (bankNameAcc) {
          bankNameAcc.textContent = `${bank.accountNumber} (${bank.bankName})`;
        }
        if (bankOwner) {
          bankOwner.textContent = `Chủ TK: ${bank.accountOwner || 'CHỦ TÀI KHOẢN'}`;
        }
      } else {
        if (bankCard) bankCard.style.display = 'none';
        if (bankForm) bankForm.style.display = 'flex';
      }
    }

    document.getElementById('btnEditStoreBank')?.addEventListener('click', () => {
      const bankCard = document.getElementById('payoutBankCard');
      const bankForm = document.getElementById('payoutBankForm');
      const bank = getStoreBank();
      if (bankCard) bankCard.style.display = 'none';
      if (bankForm) {
        bankForm.style.display = 'flex';
        const sel = document.getElementById('payoutNewBankSelect');
        const num = document.getElementById('payoutNewAccNum');
        const own = document.getElementById('payoutNewAccOwner');
        if (sel && bank) sel.value = bank.bankName || 'MB Bank';
        if (num && bank) num.value = bank.accountNumber || '';
        if (own && bank) own.value = bank.accountOwner || '';
      }
    });

    document.getElementById('btnCancelEditBank')?.addEventListener('click', renderBankUI);

    document.getElementById('btnSaveStoreBank')?.addEventListener('click', () => {
      const sel = document.getElementById('payoutNewBankSelect');
      const num = document.getElementById('payoutNewAccNum');
      const own = document.getElementById('payoutNewAccOwner');

      const bankName = (sel ? sel.value : 'MB Bank').trim();
      const accNum = (num ? num.value : '').trim();
      const accOwn = (own ? own.value : '').trim().toUpperCase();

      if (!accNum || accNum.length < 6) {
        showToast('Vui lòng nhập số tài khoản ngân hàng hợp lệ.');
        if (num) num.focus();
        return;
      }
      if (!accOwn || accOwn.length < 3) {
        showToast('Vui lòng nhập tên chủ tài khoản (in hoa không dấu).');
        if (own) own.focus();
        return;
      }

      saveStoreBank({ bankName, accountNumber: accNum, accountOwner: accOwn });
      renderBankUI();
      showToast('Đã lưu thông tin tài khoản ngân hàng thụ hưởng thành công!');
    });

    if (openPayoutBtn && payoutModal) {
      openPayoutBtn.addEventListener('click', () => {
        updateBalanceUI();
        renderBankUI();
        payoutModal.classList.add('is-open');
      });
    }

    if (closePayoutBtn && payoutModal) {
      closePayoutBtn.addEventListener('click', () => {
        payoutModal.classList.remove('is-open');
      });
    }

    if (withdrawAllBtn && payoutInput) {
      withdrawAllBtn.addEventListener('click', () => {
        payoutInput.value = formatDots(getAvailableBalance());
      });
    }

    // Gửi yêu cầu rút tiền đối soát lên Admin phê duyệt + lưu Lịch sử rút tiền
    if (confirmPayoutBtn && payoutModal) {
      confirmPayoutBtn.addEventListener('click', async () => {
        const val = parseDots(payoutInput ? payoutInput.value : '0');
        const currentBal = getAvailableBalance();
        const bank = getStoreBank();

        if (!bank || !bank.accountNumber) {
          showToast('Vui lòng thêm thông tin tài khoản ngân hàng trước khi rút tiền.');
          const bankCard = document.getElementById('payoutBankCard');
          const bankForm = document.getElementById('payoutBankForm');
          if (bankCard) bankCard.style.display = 'none';
          if (bankForm) bankForm.style.display = 'flex';
          return;
        }

        if (val < 100000) {
          showToast('Số tiền rút tối thiểu là 100.000 VNĐ.');
          return;
        }
        if (val > currentBal) {
          showToast(`Số dư khả dụng hiện tại (${formatDots(currentBal)}đ) không đủ để rút.`);
          return;
        }

        confirmPayoutBtn.disabled = true;
        confirmPayoutBtn.textContent = 'Đang gửi yêu cầu rút tiền lên Admin...';

        const curUser = window.AuthRBAC ? window.AuthRBAC.getCurrentUser() : null;
        const storeName = (window.AuthRBAC && typeof window.AuthRBAC.getActiveStoreName === 'function' ? window.AuthRBAC.getActiveStoreName() : '') || (curUser && curUser.storeName) || 'Cửa hàng RideHub';
        const myStoreId = _revGetStoreId();
        const reqId = `WD-${Date.now().toString().slice(-6)}`;
        const now = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const nowStr = `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
        const noteVal = document.getElementById('payoutNoteInput')?.value.trim() || 'Đối soát rút doanh thu cửa hàng';

        const newReq = {
          id: reqId,
          storeId: myStoreId,
          storeName,
          bankName: bank.bankName,
          accountNumber: bank.accountNumber,
          accountOwner: bank.accountOwner,
          amount: val,
          note: noteVal,
          status: 'PENDING',
          createdAt: nowStr,
          createdIso: now.toISOString(),
          reviewedAt: '',
          rejectReason: '',
          balanceRefunded: false,
        };

        // 1. Lưu ngay vào lịch sử rút tiền riêng của cửa hàng này
        const list = getWithdrawalRequests();
        list.unshift(newReq);
        saveWithdrawalRequests(list);

        // 2. Tạm trừ số dư khả dụng chờ Admin phê duyệt
        const nextBal = Math.max(0, currentBal - val);
        localStorage.setItem(BALANCE_STORAGE_KEY, String(nextBal));

        // 3. Đồng bộ lên Backend API (/api/stores/payout-request)
        const token = _revGetToken();
        try {
          await fetch(`${API_BASE_URL.replace(/\/+$/, '')}/stores/payout-request`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            credentials: 'include',
            body: JSON.stringify({
              id: reqId,
              store_id: myStoreId,
              store_name: storeName,
              amount: val,
              bank_name: bank.bankName,
              account_number: bank.accountNumber,
              account_owner: bank.accountOwner,
              note: noteVal,
            }),
          });
        } catch (_) {}

        // 4. Đẩy thông báo chuông tới Admin để vào trang Duyệt hồ sơ xét duyệt ngay
        if (window.AuthRBAC?.pushNotification) {
          window.AuthRBAC.pushNotification({
            role: 'admin',
            type: 'payment',
            title: `Yêu cầu rút tiền đối soát #${reqId}`,
            body: `${storeName} gửi yêu cầu rút ${formatDots(val)}đ về ${bank.bankName} (${bank.accountNumber}). Vui lòng kiểm tra và phê duyệt.`,
            link: 'pages/admin-approvals.html?tab=payouts',
          });
        }

        if (document.getElementById('payoutNoteInput')) {
          document.getElementById('payoutNoteInput').value = '';
        }
        confirmPayoutBtn.disabled = false;
        confirmPayoutBtn.textContent = 'Xác nhận tạo lệnh chuyển khoản gửi Admin duyệt →';
        payoutModal.classList.remove('is-open');

        currentWithdrawalPage = 1;
        updateBalanceUI();
        renderWithdrawalHistoryTable();
        document.getElementById('withdrawalHistorySection')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        showToast(`Đã gửi yêu cầu rút ${formatDots(val)}đ (#${reqId}) lên Admin chờ phê duyệt!`);
      });
    }

    // Lắng nghe cập nhật thời gian thực khi Admin duyệt hoặc từ chối ở tab khác
    window.addEventListener('storage', (ev) => {
      if (ev.key === WITHDRAWAL_STORAGE_KEY || ev.key === 'ridehub_store_available_balance') {
        updateBalanceUI();
        renderWithdrawalHistoryTable();
      }
    });

    // 7. Xuất file báo cáo CSV
    const exportBtn = document.getElementById('exportReportBtn');
    if (exportBtn) {
      exportBtn.addEventListener('click', exportRevenueReportCSV);
    }
  }

  // =========================================================================
  // 6.1 BỘ LỌC GIAO DỊCH DÙNG CHUNG (CHO CẢ HIỂN THỊ BẢNG VÀ XUẤT FILE CSV)
  // =========================================================================
  function getFilteredTransactions() {
    return TRANSACTIONS.filter((t) => {
      // 1. Lọc theo phân loại xe trên thanh công cụ
      if (currentCategoryFilter === 'car' && !isVehicleCar(t.vehicle)) return false;
      if (currentCategoryFilter === 'scooter' && isVehicleCar(t.vehicle)) return false;

      // 2. Lọc theo khoảng thời gian thực tế
      const now = new Date();
      const dt = parseOrderDate(t.dateMs || t.date, now);
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      if (currentRangeFilter === 'last_7_days') {
        if (dt.getTime() < todayStart - 6 * 86400000) return false;
      } else if (currentRangeFilter === 'last_30_days') {
        if (dt.getTime() < todayStart - 29 * 86400000) return false;
      } else if (currentRangeFilter === 'this_year' || currentViewMode === 'monthly') {
        if (dt.getFullYear() !== now.getFullYear()) return false;
      } else {
        if (dt.getFullYear() !== now.getFullYear() || dt.getMonth() !== now.getMonth()) return false;
      }

      // 3. Lọc theo trạng thái giải ngân PayOS
      if (currentPayoutFilter !== 'all' && t.status !== currentPayoutFilter) {
        return false;
      }

      // 4. Lọc theo từ khóa tìm kiếm (mã đơn, xe, tên khách)
      if (currentSearchQuery) {
        const q = currentSearchQuery.toLowerCase();
        return (
          (t.id && t.id.toLowerCase().includes(q)) ||
          (t.vehicle && t.vehicle.toLowerCase().includes(q)) ||
          (t.customer && t.customer.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }

  // =========================================================================
  // 7. HÀM XUẤT BÁO CÁO CSV CHUẨN THỰC TẾ (UTF-8 BOM CHO EXCEL + DÒNG TỔNG KẾT)
  // =========================================================================
  function exportRevenueReportCSV() {
    // 1. Lấy đúng danh sách giao dịch thực tế đang được lọc trên màn hình
    const listToExport = getFilteredTransactions();

    if (!listToExport || listToExport.length === 0) {
      showToast('Không có giao dịch nào phù hợp để xuất báo cáo!');
      return;
    }

    // 2. Tiêu đề bảng cột CSV (Kèm mã BOM \uFEFF để Excel mở không bị lỗi font Tiếng Việt)
    const feePct = String(PLATFORM_FEE_PERCENT).replace(/\.0$/, '');
    const netPct = String(100 - PLATFORM_FEE_PERCENT).replace(/\.0$/, '');
    let csv = `\uFEFFMã đơn,Thời gian,Phương tiện,Khách thuê,Tổng tiền thuê (VNĐ),Phí sàn ${feePct}% (VNĐ),Thực nhận ${netPct}% (VNĐ),Tiền cọc,Trạng thái\n`;
    
    let sumTotal = 0;
    let sumFee = 0;
    let sumNet = 0;

    // 3. Đổ từng dòng dữ liệu thực tế
    listToExport.forEach((t) => {
      const totalNum = Number(t.total || 0);
      const feeNum = Number(t.platformFee || 0);
      const netNum = Number(t.net || 0);
      sumTotal += totalNum;
      sumFee += feeNum;
      sumNet += netNum;

      csv += `"${t.id}","${t.date}","${t.vehicle}","${t.customer}","${totalNum.toLocaleString('vi-VN')}","${feeNum.toLocaleString('vi-VN')}","${netNum.toLocaleString('vi-VN')}","${t.deposit}","${t.statusText}"\n`;
    });

    // 4. Thêm dòng TỔNG CỘNG ở cuối file để đối soát số liệu
    csv += `\n"TỔNG CỘNG (${listToExport.length} đơn)","","","","${sumTotal.toLocaleString('vi-VN')}","${sumFee.toLocaleString('vi-VN')}","${sumNet.toLocaleString('vi-VN')}","",""\n`;

    // 5. Tự động lấy tên cửa hàng thực tế của người dùng để đặt tên file
    let storeName = 'Cua_Hang';
    try {
      const userRaw = localStorage.getItem('ridehub_current_user') || localStorage.getItem('ridehub_user');
      if (userRaw) {
        const u = JSON.parse(userRaw);
        if (u.storeName) storeName = u.storeName.replace(/\s+/g, '_');
        else if (u.name) storeName = u.name.replace(/\s+/g, '_');
      }
    } catch (_) {}

    const now = new Date();
    const dateStamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Bao_Cao_Doanh_Thu_${storeName}_${dateStamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`Đã xuất báo cáo ${listToExport.length} giao dịch thành công!`);
  }

  // =========================================================================
  // 7.1 ĐỒNG BỘ DỮ LIỆU ĐƠN THỰC TẾ TỪ CÁC TRANG CÓ LIÊN QUAN (FALLBACK SYNC)
  // =========================================================================
  function loadTransactionsFromRelatedPages() {
    let collectedOrders = [];

    // Nguồn A: Trang Quản lý đơn hàng cửa hàng (store-orders.html theo từng cửa hàng)
    try {
      const rawStoreOrders = localStorage.getItem(ORDERS_STORAGE_KEY) || (_revIsDefaultStore() ? localStorage.getItem('ridehub_store_orders_v1') : null);
      if (rawStoreOrders) {
        const storeOrders = JSON.parse(rawStoreOrders);
        if (Array.isArray(storeOrders) && storeOrders.length > 0) {
          storeOrders.forEach((o) => {
            const total = Number(o.total || 0);
            const fee = calculatePlatformFee(total, PLATFORM_FEE_PERCENT);
            const net = total - fee;
            const st = (o.status || '').toLowerCase();
            const isCompleted = st === 'completed' || st === 'settled';
            const isApproved = st === 'approved' || st === 'confirmed';

            let statusKey = 'pending_settle';
            let statusText = 'Chờ đối soát';
            if (isCompleted) {
              statusKey = 'settled';
              statusText = 'Đã giải ngân VietQR';
            } else if (st === 'cancelled') {
              statusKey = 'cancelled';
              statusText = 'Đã hủy đơn';
            } else if (isApproved) {
              statusKey = 'pending_settle';
              statusText = 'Đã duyệt / Chờ giao xe';
            }

            const rawDateStr = o.createdAtMs ? formatDateDMY(new Date(o.createdAtMs)) : (o.schedule ? o.schedule.split('→')[0].trim() : (o.created_at || formatDateDMY(new Date())));
            collectedOrders.push({
              id: o.id || `RH-${o.booking_id || '0001'}`,
              date: rawDateStr,
              dateMs: o.createdAtMs || parseOrderDate(rawDateStr, new Date()).getTime(),
              vehicle: o.vehicle || (o.vehicleName || 'Xe điện RideHub'),
              customer: o.customer || (o.customerName || 'Khách thuê'),
              total: total,
              platformFee: fee,
              net: net,
              depositNum: typeof o.deposit === 'number' ? o.deposit : 0,
              deposit: typeof o.deposit === 'number' ? `${o.deposit.toLocaleString('vi-VN')}đ` : (o.collateral || o.deposit || 'Miễn cọc eKYC'),
              surchargeAmount: Number(o.surchargeAmount || o.overtimeFee || 0),
              deliveryFee: Number(o.deliveryFee || 0),
              status: statusKey,
              statusText: statusText
            });
          });
        }
      }
    } catch (e) {
      console.warn('Lỗi đọc ridehub_store_orders_v1:', e);
    }

    // Nguồn B: Trang Đặt xe khách hàng (ridehub_bookings_db)
    try {
      const rawBookings = localStorage.getItem('ridehub_bookings_db');
      if (rawBookings) {
        const bookings = JSON.parse(rawBookings);
        if (Array.isArray(bookings) && bookings.length > 0) {
          bookings.forEach((b) => {
            if (!_revMatchesStore(b)) return;
            const bId = b.booking_code || `RH-${b.id || '0001'}`;
            // Tránh trùng đơn đã lấy từ Nguồn A
            if (collectedOrders.some((item) => item.id === bId)) return;

            const total = Number(b.total_amount || b.total || b.pricing?.total_amount || 0);
            const fee = calculatePlatformFee(total, PLATFORM_FEE_PERCENT);
            const net = total - fee;
            const st = (b.status || '').toLowerCase();
            const isCompleted = st === 'completed';

            collectedOrders.push({
              id: bId,
              date: b.created_at ? new Date(b.created_at).toLocaleDateString('vi-VN') : 'Hôm nay',
              vehicle: b.vehicle_name || b.vehicle?.name || 'Xe điện RideHub',
              customer: b.customer_name || b.customer?.full_name || 'Khách thuê',
              total: total,
              platformFee: fee,
              net: net,
              deposit: b.deposit_amount ? `${Number(b.deposit_amount).toLocaleString('vi-VN')}đ` : 'Miễn cọc eKYC',
              status: isCompleted ? 'settled' : 'pending_settle',
              statusText: isCompleted ? 'Đã giải ngân VietQR' : 'Chờ đối soát'
            });
          });
        }
      }
    } catch (e) {
      console.warn('Lỗi đọc ridehub_bookings_db:', e);
    }

    // Nguồn C: Đơn thuê khách hàng (ridehub_customer_bookings)
    try {
      const rawCustomerBookings = localStorage.getItem('ridehub_customer_bookings');
      if (rawCustomerBookings) {
        const cBookings = JSON.parse(rawCustomerBookings);
        if (Array.isArray(cBookings) && cBookings.length > 0) {
          cBookings.forEach((b) => {
            if (!_revMatchesStore(b)) return;
            const bId = b.order_code || b.id || `RH-${b.id || '9000'}`;
            if (collectedOrders.some((item) => item.id === bId)) return;

            const total = Number(b.totalNum || b.total_amount || 0);
            const fee = calculatePlatformFee(total, PLATFORM_FEE_PERCENT);
            const net = total - fee;
            const st = (b.status || '').toLowerCase();
            const isCompleted = st === 'paid' || st === 'completed' || st === 'settled';
            const isCancelled = st === 'cancelled';

            let statusKey = 'pending_settle';
            let statusText = 'Chờ đối soát';
            if (isCompleted) {
              statusKey = 'settled';
              statusText = 'Đã giải ngân VietQR';
            } else if (isCancelled) {
              statusKey = 'cancelled';
              statusText = 'Đã hủy đơn';
            } else if (st === 'awaiting_payment' || st === 'approved') {
              statusKey = 'pending_settle';
              statusText = 'Đã duyệt / Chờ cọc';
            }

            const bDateStr = b.createdAt || (b.createdAtMs ? formatDateDMY(new Date(b.createdAtMs)) : formatDateDMY(new Date()));
            collectedOrders.push({
              id: bId,
              date: bDateStr,
              dateMs: b.createdAtMs || parseOrderDate(bDateStr, new Date()).getTime(),
              vehicle: b.vehicle || b.vehicle_name || 'Xe thuê RideHub',
              customer: b.customer_name || 'Khách thuê cá nhân',
              total: total,
              platformFee: fee,
              net: net,
              depositNum: Number(b.depositNum || 0),
              deposit: b.depositNum ? `${Number(b.depositNum).toLocaleString('vi-VN')}đ` : 'Miễn cọc eKYC',
              surchargeAmount: Number(b.surchargeAmount || 0),
              deliveryFee: Number(b.deliveryFee || 0),
              status: statusKey,
              statusText: statusText
            });
          });
        }
      }
    } catch (e) {
      console.warn('Lỗi đọc ridehub_customer_bookings:', e);
    }

    return collectedOrders.length > 0 ? collectedOrders : null;
  }

  // =========================================================================
  // 8. KẾT NỐI API BACKEND FASTAPI (TỰ ĐỘNG ĐỒNG BỘ DỮ LIỆU THẬT)
  // =========================================================================
  async function loadRevenueDataFromBackend(storeId = null, period = 'day') {
    try {
      // Chuẩn hóa param period
      period = (period === 'month' || period === 'monthly') ? 'month' : 'day';

      // Tự động nhận diện đúng store_id của tài khoản cửa hàng đang đăng nhập (không mặc định đè store 1)
      storeId = storeId || _revGetStoreId();

      const token = _revGetToken();
      const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      // 1. Gọi API Báo cáo Doanh thu tổng quan (KPI + Biểu đồ + Top xe)
      let backendReportLoaded = false;
      try {
        const revUrl = storeId
          ? `${API_BASE_URL}/stores/${storeId}/revenue/report?period=${period}&limit_top_vehicles=5`
          : `${API_BASE_URL}/stores/me/revenue?period=${period}`;
        const response = await fetch(revUrl, {
          method: 'GET',
          headers: headers,
          credentials: 'include'
        });

        if (response.ok) {
          const resData = await response.json();
          console.log('Đã nhận dữ liệu doanh thu từ Backend:', resData);
          applyPlatformFeePercent(resData.summary?.platform_fee_percent);

          if (resData.summary) {
            backendReportOverride = resData.summary;
            backendReportLoaded = true;
          }

          if (resData.timeline && resData.timeline.length > 0) {
            const mappedData = resData.timeline.map((item) => {
              let label = item.time_bucket;
              if (label.includes('-')) {
                const parts = label.split('-');
                if (parts.length === 3) label = `${parts[2]}/${parts[1]}`;
                else if (parts.length === 2) label = `T${parseInt(parts[1], 10)}`;
              }
              const total = Number(item.rental_revenue || 0) + Number(item.delivery_revenue || 0);
              return {
                label: label,
                car: Math.round(total * 0.6),
                scooter: Math.round(total * 0.4),
                trips: item.completed_orders || 0
              };
            });
            backendTimelineOverride[period === 'month' ? 'month' : 'day'] = mappedData;
            renderRevenueChart();
          }

          // 1.3 Cập nhật danh sách Top xe thuê nhiều nhất
          if (resData.top_vehicles) {
            const mappedVehicles = resData.top_vehicles.map((v) => ({
              name: `${v.brand} ${v.model}`,
              plate: v.plate_number,
              days: v.rental_count,
              revenue: Number(v.total_revenue || 0),
              rate: Math.min(100, Math.round((v.rental_count / 20) * 100)),
              type: v.vehicle_type === 'car' ? 'Ô tô' : 'Xe máy'
            }));
            TOP_VEHICLES.splice(0, TOP_VEHICLES.length, ...mappedVehicles);
            renderTopVehiclesTable();
          }
        }
      } catch (e) {
        console.warn('API Revenue Report chưa kết nối:', e);
      }

      // 2. NGUỒN 1: Lấy danh sách đơn xe thực tế từ Backend Database theo store_id
      let realOrdersFound = false;
      try {
        const storeQuery = storeId ? `&store_id=${encodeURIComponent(storeId)}` : '';
        const ordersRes = await fetch(`${API_BASE_URL}/bookings/store/orders?page=1&page_size=50${storeQuery}`, {
          method: 'GET',
          headers: headers,
          credentials: 'include'
        });
        if (ordersRes.ok) {
          const ordersData = await ordersRes.json();
          const apiList = Array.isArray(ordersData.orders) ? ordersData.orders : (Array.isArray(ordersData.items) ? ordersData.items : []);
          if (apiList.length > 0 || !_revIsDefaultStore()) {
            const realTransactions = apiList.map((o) => {
              const total = o.pricing?.total_amount || 0;
              const fee = calculatePlatformFee(total, PLATFORM_FEE_PERCENT);
              const net = total - fee;
              const st = (o.status || '').toLowerCase();
              const isCompleted = st === 'completed';

              const dt = new Date(o.created_at);
              const dateStr = !isNaN(dt.getTime())
                ? `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
                : 'Hôm nay';

              return {
                id: o.booking_code || `RH-${o.id}`,
                date: dateStr,
                vehicle: o.vehicle?.name || 'Xe điện RideHub',
                customer: o.customer?.full_name || 'Khách thuê',
                total: total,
                platformFee: fee,
                net: net,
                deposit: o.pricing?.deposit_amount ? `${Number(o.pricing.deposit_amount).toLocaleString('vi-VN')}đ (Đã hoàn)` : 'Miễn cọc eKYC',
                status: isCompleted ? 'settled' : 'pending_settle',
                statusText: isCompleted ? 'Đã giải ngân VietQR' : (o.status_label || 'Chờ đối soát')
              };
            });

            TRANSACTIONS = realTransactions;
            renderTransactionsTable();
            realOrdersFound = true;
          }
        }
      } catch (orderErr) {
        console.warn('Chưa thể tải đơn từ API:', orderErr);
      }

      // 3. NGUỒN 2: Tự động đồng bộ từ các trang liên quan (store-orders & customer booking)
      if (!realOrdersFound || TRANSACTIONS.length === 0) {
        const relatedOrders = loadTransactionsFromRelatedPages();
        if (relatedOrders && relatedOrders.length > 0) {
          TRANSACTIONS = relatedOrders;
          renderTransactionsTable();
          realOrdersFound = true;
        }
      }

      recomputeDashboardRealtime();
      renderRevenueChart();
      renderTopVehiclesTable();

      return true;

    } catch (error) {
      console.warn('Lỗi kết nối API Backend:', error);
      return false;
    }
  }
  // =========================================================================
  // 9. TIỆN ÍCH TOAST THÔNG BÁO
  // =========================================================================
  function showToast(message) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span>${message}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.25s ease';
      setTimeout(() => toast.remove(), 250);
    }, 3200);
  }

  global.showReceiptToast = function (orderId) {
    const tx = TRANSACTIONS.find((item) => item.id === orderId);
    if (!tx) return;
    showToast(`Biên lai ${tx.id}: Thực nhận ${Number(tx.net || 0).toLocaleString('vi-VN')}đ (${tx.statusText})`);
  };

  function parseLocalYMD(ymd) {
    const [y, m, d] = String(ymd || '').split('-').map(Number);
    return new Date(y || 2026, (m || 1) - 1, d || 1, 23, 59, 59);
  }

  // Tự động khởi chạy khi DOM sẵn sàng & Lắng nghe đồng bộ realtime
  function startRealtimeSync() {
    applyPlatformFeePercent(PLATFORM_FEE_PERCENT);
    initDashboard();
    loadRevenueDataFromBackend(null, currentViewMode);
    syncWithdrawalsFromBackend();

    const refreshAllRealtime = () => {
      recomputeDashboardRealtime();
      renderRevenueChart();
      renderTopVehiclesTable();
      renderTransactionsTable();
      renderWithdrawalHistoryTable();
    };

    // Lắng nghe thay đổi từ trang khác (đặt xe / duyệt đơn / kho xe / rút tiền) để cập nhật tức thì
    window.addEventListener('storage', (e) => {
      if (
        !e.key ||
        e.key === ORDERS_STORAGE_KEY ||
        e.key === 'ridehub_customer_bookings' ||
        e.key === 'ridehub_bookings_db' ||
        e.key === FLEET_STORAGE_KEY ||
        e.key === WITHDRAWAL_STORAGE_KEY ||
        e.key === BALANCE_STORAGE_KEY
      ) {
        refreshAllRealtime();
      }
    });

    // Cập nhật đồng hồ realtime mỗi giây
    setInterval(updateRealtimeClockBadge, 1000);

    // Định kỳ 3 giây làm mới phép tính & biểu đồ realtime
    setInterval(refreshAllRealtime, 3000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startRealtimeSync);
  } else {
    startRealtimeSync();
  }

})(window);