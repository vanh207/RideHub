/* ==========================================================================
   RideHub - Giao diện Vận hành Cửa hàng: Đổi trạng thái, Lịch xe, Cảnh báo
   Đặc tả yêu cầu: FR-17 -> FR-21, FR-60 (SRS v2.2)
   ========================================================================== */
(function () {
  'use strict';

  // 1. DỮ LIỆU KHO XE & TRẠNG THÁI MẪU — đồng bộ với DEFAULT_ORDERS trong store-orders.js
  const DEFAULT_FLEET = [
    {
      id: 'v1', name: 'VinFast Feliz S', category: 'motorcycle',
      transmission: 'Xe tay ga', fuel: 'Điện', price: 160000,
      status: 'Sẵn sàng',
      alertText: '📋 Có đơn #RH-8842 chờ duyệt • Giao 14/11 08:00 (320.000đ/2 ngày)', conflict: false
    },
    {
      id: 'v2', name: 'VinFast VF 5 Plus', category: 'car',
      transmission: 'Số tự động', fuel: 'Điện', price: 750000,
      status: 'Sẵn sàng',
      alertText: '📋 Có đơn #RH-8845 chờ duyệt • Giao 15/11 09:00 (1.875.000đ/2.5 ngày)', conflict: false
    },
    {
      id: 'v3', name: 'Dat Bike Weaver++', category: 'motorcycle',
      transmission: 'Xe côn tay', fuel: 'Điện', price: 220000,
      status: 'Đang vệ sinh', alertText: 'Xung đột: Khách xin dời ngày trùng ca bảo dưỡng', conflict: true
    },
    {
      id: 'v4', name: 'Mazda 3 Luxury 2023', category: 'car',
      transmission: 'Số tự động', fuel: 'Xăng', price: 850000,
      status: 'Bảo dưỡng', alertText: 'Tới hạn bảo dưỡng · Đang ẩn khỏi tìm kiếm', conflict: false
    }
  ];

  const STATUS_CYCLE = ['Sẵn sàng', 'Đang thuê', 'Đang vệ sinh', 'Bảo dưỡng'];
  const STATUS_BADGE_MAP = {
    'Sẵn sàng': 'status-badge--available',
    'Đang thuê': 'status-badge--transit',
    'Đang vệ sinh': 'status-badge--cleaning',
    'Bảo dưỡng': 'status-badge--maintenance'
  };

  function _soScopeKey(base) {
    return (window.AuthRBAC && typeof window.AuthRBAC.getStoreScopedKey === 'function')
      ? window.AuthRBAC.getStoreScopedKey(base)
      : base;
  }
  function _soIsDefaultStore() {
    return (window.AuthRBAC && typeof window.AuthRBAC.isDefaultDemoStore === 'function')
      ? window.AuthRBAC.isDefaultDemoStore()
      : true;
  }
  const FLEET_STORAGE_KEY = _soScopeKey('ridehub_store_fleet_v2');
  const ORDERS_STORAGE_KEY = _soScopeKey('ridehub_store_orders_v1');
  const CUSTOM_SCH_STORAGE_KEY = _soScopeKey('ridehub_custom_schedules');
  // Version key để force reset khi DEFAULT_FLEET thay đổi
  const FLEET_DATA_VERSION = '3'; // v3: đồng bộ trạng thái xe theo đơn hàng thực tế

  // Tự động tải từ kho xe thực tế theo đúng cửa hàng đang đăng nhập
  function getRealFleetList() {
    try {
      const raw = localStorage.getItem(FLEET_STORAGE_KEY) || (_soIsDefaultStore() ? localStorage.getItem('ridehub_store_fleet_v2') : null);
      const ver = localStorage.getItem(FLEET_STORAGE_KEY + '_ver') || (_soIsDefaultStore() ? localStorage.getItem('ridehub_store_fleet_v2_ver') : null);
      if (raw && (ver === FLEET_DATA_VERSION || !_soIsDefaultStore())) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map((v) => ({
            id: v.id,
            name: `${v.brand || ''} ${v.name || v.model || ''}`.trim(),
            category: v.type === 'car' ? 'car' : 'motorcycle',
            transmission: v.transmission || 'Tự động',
            fuel: v.fuel || (v.type === 'moto' ? 'Điện' : 'Xăng/Điện'),
            price: Number(v.price || 0),
            status: v.status || 'Sẵn sàng',
            alertText: v.status === 'Bảo dưỡng' ? 'Đang bảo dưỡng' : (v.status === 'Đang thuê' ? 'Đang trong lịch thuê' : 'Trống lịch'),
            conflict: false
          }));
        }
      }
    } catch (e) {
      console.warn('Lỗi đọc kho xe thật:', e);
    }
    if (!_soIsDefaultStore()) {
      return [];
    }
    console.info('[RideHub] Reset kho xe về mặc định (v' + FLEET_DATA_VERSION + ')');
    const defaults = JSON.parse(JSON.stringify(DEFAULT_FLEET));
    try {
      localStorage.setItem(FLEET_STORAGE_KEY, JSON.stringify(defaults));
      localStorage.setItem(FLEET_STORAGE_KEY + '_ver', FLEET_DATA_VERSION);
    } catch (_) {}
    return defaults;
  }

  let fleetList = getRealFleetList();

  // 2. DỮ LIỆU ĐƠN THUÊ MẪU — đồng bộ hoàn toàn với DEFAULT_ORDERS trong store-orders.js
  // Key: id, vehicle, status, schedule, total, deposit phải khớp 2 chiều
  const mockOrders = [
    {
      id: 'RH-8842', vehicle: 'VinFast Feliz S', customer: 'Nguyễn Văn An', phone: '0901234567',
      schedule: '14/11/2026 08:00 → 16/11/2026 08:00 (2 ngày)',
      delivery: 'Giao xe tận nơi · 120 Nguyễn Huệ, Q.1', status: 'approved'
    },
    {
      id: 'RH-8845', vehicle: 'VinFast VF 5', customer: 'Trần Thanh Bình', phone: '0901000002',
      schedule: '15/11/2026 09:00 → 17/11/2026 18:00 (2.5 ngày)',
      delivery: 'Nhận tại bãi xe · GreenRide Q.1', status: 'pending'
    },
    {
      id: 'RH-8835', vehicle: 'Dat Bike Weaver++', customer: 'Lê Kim Chi', phone: '0901000003',
      schedule: '13/11/2026 10:00 → 14/11/2026 10:00 (1 ngày)',
      delivery: 'Giao xe tận nơi · 45 Lê Lợi, Q.1', status: 'approved',
      hasConflict: true, conflictReason: 'Khách xin dời sang 14/11 trùng ca bảo dưỡng/vệ sinh pin!'
    },
    {
      id: 'RH-8820', vehicle: 'VinFast Klara S', customer: 'Hoàng Minh Trí', phone: '0901000004',
      schedule: '14/11/2026 09:00 → 15/11/2026 09:00 (1 ngày)',
      delivery: 'Nhận tại cửa hàng · GreenRide Q.1', status: 'approved'
    }
  ];

  function getRealOrders() {
    try {
      const raw = localStorage.getItem(ORDERS_STORAGE_KEY) || (_soIsDefaultStore() ? localStorage.getItem('ridehub_store_orders_v1') : null);
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) return list;
      }
    } catch (_) {}
    return _soIsDefaultStore() ? mockOrders : [];
  }

  function normalizeVehicleName(name) {
    return String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  // Kiểm tra xem xe có đơn đặt nào đang hoạt động (chờ duyệt / đã duyệt / chưa hủy) hay không
  function findActiveOrderForVehicle(vehicleName) {
    const target = normalizeVehicleName(vehicleName);
    if (!target) return null;
    return getRealOrders().find(o => {
      const st = String(o.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'rejected' || st === 'completed') return false;
      return normalizeVehicleName(o.vehicle) === target;
    }) || null;
  }

  // 3. TOAST THÔNG BÁO
  function showRideHubToast(msg, isWarning = false) {
    if (window.RideHubUI && window.RideHubUI.Toast) {
      return window.RideHubUI.Toast.show(msg, isWarning ? 'warning' : 'success');
    }
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast toast-' + (isWarning ? 'warning' : 'success');
    const bg = isWarning ? '#d97706' : '#16a34a';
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
    `);
    toast.innerHTML = `<div style="flex:1;">${msg}</div><button type="button" style="background:none;border:none;cursor:pointer;color:rgba(255,255,255,0.85);font-size:18px;line-height:1;padding:0 4px;font-weight:bold;margin-left:8px;" onclick="this.parentElement.remove();">&times;</button>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 2800);
  }

  // 4. RENDER CHỈ SỐ THỐNG KÊ (KPIs)
  function renderStats() {
    const totalVeh = fleetList.length;
    const cleaningMaint = fleetList.filter(v => v.status === 'Đang vệ sinh' || v.status === 'Bảo dưỡng').length;

    const realOrders = getRealOrders();
    const pendingReschedules = realOrders.filter(o => o.hasConflict || o.rescheduleRequest?.status === 'pending_store').length;
    const conflicts = fleetList.filter(v => v.conflict).length + pendingReschedules;
    const elTot = document.getElementById('statTotalVeh');
    const elCl = document.getElementById('statCleaningMaint');
    const elCf = document.getElementById('statConflictCount');
    if (elTot) elTot.textContent = totalVeh;
    if (elCl) elCl.textContent = cleaningMaint;
    if (elCf) elCf.textContent = conflicts;
  }

  // 5. RENDER BẢNG KHO XE & ĐỔI TRẠNG THÁI
  function renderFleetTable() {
    const tbody = document.getElementById('fleetTableBody');
    if (!tbody) return;
    tbody.innerHTML = fleetList.map((v, idx) => {
      const isCar = v.category === 'car';
      const isRented = v.status === 'Đang thuê';
      const badgeClass = STATUS_BADGE_MAP[v.status] || 'status-badge--available';
      const hasPulse = v.status === 'Sẵn sàng' || v.status === 'Đang vệ sinh';
      const activeOrder = findActiveOrderForVehicle(v.name);
      const orderStatusLabel = activeOrder ? (activeOrder.status === 'approved' ? 'Đã duyệt' : 'Chờ duyệt') : '';
      return `
        <tr>
          <td>
            <strong>${v.name}</strong>
            ${v.conflict ? '<span class="alert-tag alert-tag--danger" style="margin-left:6px;">Xung đột</span>' : ''}
            ${activeOrder ? `<div class="veh-lock-note">🔒 Khóa theo đơn #${activeOrder.id} (${orderStatusLabel})</div>` : ''}
          </td>
          <td data-label="Phân loại">${isCar ? 'Ô tô' : 'Xe máy'} · ${v.transmission} · ${v.fuel}</td>
          <td data-label="Giá thuê/ngày"><strong>${Number(v.price).toLocaleString('vi-VN')}đ</strong></td>
          <td data-label="Trạng thái">
            <label class="status-badge ${badgeClass}" title="${isRented ? 'Xe đang trong đơn thuê — Trạng thái bị khóa tự động' : 'Bấm để chọn trạng thái xe'}" style="border:none !important;box-shadow:none !important;padding:3px 9px !important;font-size:11.5px !important;cursor:${isRented ? 'not-allowed' : 'pointer'};">
              ${isRented ? '' : `<span class="status-dot ${hasPulse ? 'status-dot-pulse' : ''}"></span>`}
              <select class="status-select" data-vehicle-idx="${idx}" ${isRented ? 'disabled' : ''} style="cursor:${isRented ? 'not-allowed' : 'pointer'};font-size:11.5px !important;">
                ${STATUS_CYCLE.map(opt => `<option value="${opt}" ${opt === v.status ? 'selected' : ''}>${opt}</option>`).join('')}
              </select>
              ${isRented ? '' : '<span style="font-size:10px;margin-left:-4px;pointer-events:none;">▾</span>'}
            </label>
          </td>
          <td data-label="Cảnh báo">
            <span style="${v.conflict ? 'color:#be123c;font-weight:700;' : v.status === 'Bảo dưỡng' ? 'color:#b45309;font-weight:600;' : 'color:var(--text-secondary);'}">
              ${v.alertText}
            </span>
          </td>
          <td data-label="Thao tác">
            ${isRented ? `
              <button type="button" class="btn btn-soft" disabled title="Xe đang trong đơn thuê, thao tác bị khóa" style="opacity:0.42;cursor:not-allowed;pointer-events:none;background:#f1f5f9;color:#94a3b8;font-size:11.5px;padding:2px 8px;min-height:26px;">
                Khóa (Đang thuê)
              </button>
            ` : `
              <button type="button" class="btn btn-soft" data-quick-toggle-idx="${idx}" style="font-size:11.5px;padding:2px 8px;min-height:26px;">
                Đổi nhanh
              </button>
            `}
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-vehicle-idx]').forEach(sel => {
      sel.addEventListener('change', () => {
        updateVehicleStatus(Number(sel.dataset.vehicleIdx), sel.value);
      });
    });

    tbody.querySelectorAll('[data-quick-toggle-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.quickToggleIdx);
        const curIdx = STATUS_CYCLE.indexOf(fleetList[idx].status);
        updateVehicleStatus(idx, STATUS_CYCLE[(curIdx + 1) % STATUS_CYCLE.length]);
      });
    });
  }

  function updateVehicleStatus(idx, newStatus) {
    const cur = fleetList[idx];
    if (!cur) return;
    if (cur.status === 'Đang thuê') {
      showToast(`Xe "${cur.name}" đang trong đơn thuê, không thể thay đổi trạng thái!`, true);
      renderFleetTable();
      return;
    }
    cur.status = newStatus;
    cur.conflict = (cur.conflict && newStatus !== 'Sẵn sàng'); // giữ conflict nếu chưa xử lý xong
    // Lưu ngược về localStorage kèm version để không bị reset lần sau
    try {
      const updatedFleet = fleetList.map(v => ({
        id: v.id, name: v.name, category: v.category,
        transmission: v.transmission, fuel: v.fuel, price: v.price,
        status: v.status, alertText: v.alertText, conflict: v.conflict
      }));
      localStorage.setItem(FLEET_STORAGE_KEY, JSON.stringify(updatedFleet));
      localStorage.setItem(FLEET_STORAGE_KEY + '_ver', FLEET_DATA_VERSION);
    } catch (_) {}
    // Gọi API backend cập nhật trạng thái xe nếu có dbId
    if (cur.dbId) {
      const apiBase = (window.CONFIG && window.CONFIG.API_BASE_URL)
        ? window.CONFIG.API_BASE_URL.replace(/\/+$/, '')
        : 'http://127.0.0.1:8000/api';
      const statusToApi = {
        'Sẵn sàng': 'AVAILABLE',
        'Đang thuê': 'RENTED',
        'Đang vệ sinh': 'CLEANING',
        'Bảo dưỡng': 'MAINTENANCE',
      };
      const apiStatus = statusToApi[newStatus] || 'AVAILABLE';
      const token = window.AuthRBAC ? window.AuthRBAC.getToken() : '';
      const curUser = window.AuthRBAC ? window.AuthRBAC.getCurrentUser() : null;
      fetch(`${apiBase}/vehicles/${cur.dbId}/status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({
          new_status: apiStatus,
          changed_by: curUser ? (curUser.email || curUser.name || 'store_owner') : 'store_owner',
          reason: `Chuyển trạng thái sang ${newStatus}`,
        }),
      }).catch(() => {});
    }

    if (newStatus === 'Bảo dưỡng') {
      cur.alertText = 'Đang bảo dưỡng · Đã ẩn khỏi tìm kiếm (FR-60)';
      showRideHubToast(`Xe "${cur.name}" chuyển sang BẢO DƯỠNG (đã ẩn xe khỏi tìm kiếm)`, true);
    } else if (newStatus === 'Đang vệ sinh') {
      cur.alertText = '⏱️ Đang vệ sinh pin & ngoại quan (trước 15:00)';
      showRideHubToast(`Xe "${cur.name}" chuyển sang ĐANG VỆ SINH`);
    } else if (newStatus === 'Đang thuê') {
      cur.alertText = 'Đang bàn giao cho khách thuê';
      showRideHubToast(`Xe "${cur.name}" chuyển sang ĐANG THUÊ`);
    } else {
      cur.alertText = 'Trống lịch, sẵn sàng nhận đơn mới';
      showRideHubToast(`Xe "${cur.name}" đã SẴN SÀNG đón khách`);
    }
    renderStats();
    renderFleetTable();
  }

  // 6. LOGIC LỊCH XE THEO NGÀY & TUẦN (Theo thời gian thực)
  const opsNow = new Date();
  let calYear = opsNow.getFullYear();
  let calMonth = opsNow.getMonth();
  const opsTodayKey = `${calYear}-${pad2(calMonth + 1)}-${pad2(opsNow.getDate())}`;
  let calSelectedKey = opsTodayKey;
  let currentViewMode = 'month';

  function pad2(n) { return String(n).padStart(2, '0'); }
  function parseLocalDateKey(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function getCalendarEventsMap() {
    const map = {};
    const addEv = (dateKey, ev) => {
      if (!map[dateKey]) map[dateKey] = [];
      map[dateKey].push(ev);
    };
    getRealOrders().forEach(o => {
      const matches = (o.schedule || '').match(/(\d{2})\/(\d{2})\/(\d{4})/g) || [];
      if (matches[0]) {
        const [d, m, y] = matches[0].split('/');
        addEv(`${y}-${m}-${d}`, {
          type: 'pickup', label: `Giao: ${o.vehicle.split('(')[0].trim()}`,
          title: `#${o.id} · Giao xe ${o.vehicle}`, detail: `Khách: ${o.customer} (${o.phone}) · ${o.delivery}`,
          time: '08:00 - 10:00', status: o.status === 'approved' ? 'Đã duyệt' : 'Chờ duyệt',
          conflict: o.hasConflict || false
        });
      }
      if (matches[1]) {
        const [d, m, y] = matches[1].split('/');
        addEv(`${y}-${m}-${d}`, {
          type: 'return', label: `Trả: ${o.vehicle.split('(')[0].trim()}`,
          title: `#${o.id} · Nhận lại ${o.vehicle}`, detail: `Khách: ${o.customer} · Kiểm tra & đối soát`,
          time: '18:00 - 20:00', status: o.status === 'approved' ? 'Đã lên lịch' : 'Chờ duyệt'
        });
      }
    });
    addEv('2026-11-12', {
      type: 'maint', label: 'Vệ sinh: Dat Bike', title: 'Vệ sinh & sạc pin · Dat Bike Weaver++',
      detail: 'Hoàn tất kiểm tra sạc pin trước 15:00 (FR-60)', time: '13:00 - 15:00', status: 'Đang thực hiện'
    });
    addEv('2026-11-14', {
      type: 'conflict', label: 'Xung đột lịch: Dat Bike', title: 'CẢNH BÁO XUNG ĐỘT LỊCH (FR-21)',
      detail: 'Đơn #RH-8835 xin dời ngày trùng ca bảo dưỡng/vệ sinh pin và đơn giao xe khác!',
      time: '10:00 - 12:00', status: 'Xung đột lịch'
    });
    try {
      const rawFleet = localStorage.getItem(FLEET_STORAGE_KEY);
      if (rawFleet) {
        const fleet = JSON.parse(rawFleet);
        if (Array.isArray(fleet)) {
          fleet.forEach((v) => {
            const vShort = String(v.name || 'Xe').split('(')[0].trim();
            if (v.maintenanceSchedule?.date) {
              addEv(v.maintenanceSchedule.date, {
                type: 'maint',
                label: `Bảo dưỡng: ${vShort}`,
                title: `Bảo dưỡng · ${v.name}`,
                detail: v.maintenanceSchedule.note || 'Bảo dưỡng định kỳ',
                time: v.maintenanceSchedule.time || '09:00 - 11:30',
                status: 'Đã lên lịch'
              });
            }
            if (v.washSchedule?.date) {
              addEv(v.washSchedule.date, {
                type: 'maint',
                label: `Rửa xe: ${vShort}`,
                title: `Rửa xe & Vệ sinh · ${v.name}`,
                detail: v.washSchedule.note || 'Rửa xe vệ sinh',
                time: v.washSchedule.time || '14:00 - 15:30',
                status: 'Đã lên lịch'
              });
            }
          });
        }
      }
      const customRaw = localStorage.getItem(CUSTOM_SCH_STORAGE_KEY) || (_soIsDefaultStore() ? localStorage.getItem('ridehub_custom_schedules') : null);
      if (customRaw) {
        const customList = JSON.parse(customRaw);
        if (Array.isArray(customList)) {
          customList.forEach((cs) => {
            if (cs.dateKey) {
              addEv(cs.dateKey, {
                type: cs.type === 'pickup' || cs.type === 'return' ? cs.type : 'maint',
                label: cs.label || 'Lịch xe',
                title: cs.title || 'Lịch trình xe',
                detail: cs.detail || '',
                time: cs.time || '09:00 - 17:00',
                status: cs.status || 'Đã lên lịch'
              });
            }
          });
        }
      }
    } catch (_) {}
    return map;
  }

  // 7. RENDER LỊCH THÁNG
  function renderMonthView() {
    const grid = document.getElementById('calGrid');
    const titleEl = document.getElementById('calMonthTitle');
    if (!grid || !titleEl) return;
    titleEl.textContent = `Tháng ${calMonth + 1} / ${calYear}`;
    const evMap = getCalendarEventsMap();
    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const offset = (firstDay + 6) % 7;
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const todayKey = opsTodayKey;
    let html = '';
    for (let i = 0; i < offset; i++) html += '<div class="rh-cal-cell is-empty"></div>';
    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${calYear}-${pad2(calMonth + 1)}-${pad2(day)}`;
      const evs = evMap[key] || [];
      const hasConflict = evs.some(e => e.type === 'conflict' || e.conflict);
      const pills = evs.slice(0, 2).map(ev => `<span class="rh-cal-pill rh-cal-pill--${ev.type}">${ev.label}</span>`).join('');
      const more = evs.length > 2 ? `<span class="rh-cal-more">+${evs.length - 2}</span>` : '';
      html += `
        <button type="button" class="rh-cal-cell ${key === calSelectedKey ? 'is-selected' : ''} ${key === todayKey ? 'is-today' : ''}" data-cal-date="${key}" style="${hasConflict ? 'border-color:#f43f5e;' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="rh-cal-day">${day}</span>
            
          </div>
          <div class="rh-cal-dots">${pills}${more}</div>
        </button>
      `;
    }
    grid.innerHTML = html;
    grid.querySelectorAll('[data-cal-date]').forEach(cell => {
      cell.addEventListener('click', () => {
        calSelectedKey = cell.dataset.calDate;
        renderMonthView();
      });
    });
    renderSelectedDayEvents(evMap);
  }

  // 8. RENDER LỊCH TUẦN
  function renderWeekView() {
    const weekGrid = document.getElementById('weekGrid');
    const titleEl = document.getElementById('calMonthTitle');
    if (!weekGrid || !titleEl) return;
    const selDate = parseLocalDateKey(calSelectedKey);
    const dayOfWeek = selDate.getDay();
    const monDate = new Date(selDate);
    monDate.setDate(selDate.getDate() - ((dayOfWeek + 6) % 7));
    const sunDate = new Date(monDate);
    sunDate.setDate(monDate.getDate() + 6);
    titleEl.textContent = `Tuần: ${pad2(monDate.getDate())}/${pad2(monDate.getMonth() + 1)} → ${pad2(sunDate.getDate())}/${pad2(sunDate.getMonth() + 1)}/${sunDate.getFullYear()}`;
    const evMap = getCalendarEventsMap();
    const weekdaysName = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];
    const todayKey = opsTodayKey;
    let html = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(monDate);
      d.setDate(monDate.getDate() + i);
      const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const evs = evMap[key] || [];
      const evsHtml = evs.length ? evs.map(ev => `
        <div class="week-ev-card ${ev.type}">
          <strong style="color:var(--text-primary);font-size:10.5px;">${ev.label}</strong>
          <span style="font-size:9.5px;color:var(--text-muted);">${ev.time}</span>
        </div>
      `).join('') : '<span style="font-size:10.5px;color:var(--text-muted);text-align:center;margin-top:20px;">Trống lịch</span>';
      html += `
        <div class="week-day-col ${key === calSelectedKey ? 'is-active' : ''} ${key === todayKey ? 'is-today' : ''}" data-week-date="${key}">
          <div class="week-day-header">
            <div class="week-day-title">${weekdaysName[i]}</div>
            <div class="week-day-num">${pad2(d.getDate())}</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:5px;flex:1;">${evsHtml}</div>
        </div>
      `;
    }
    weekGrid.innerHTML = html;
    weekGrid.querySelectorAll('[data-week-date]').forEach(col => {
      col.addEventListener('click', () => {
        calSelectedKey = col.dataset.weekDate;
        renderWeekView();
      });
    });
    renderSelectedDayEvents(evMap);
  }

  // 9. RENDER CHI TIẾT SỰ KIỆN TRONG NGÀY
  function renderSelectedDayEvents(evMap) {
    const listEl = document.getElementById('calDayEventsList');
    const titleEl = document.getElementById('calSelectedDateTitle');
    const badgeEl = document.getElementById('calDayCountBadge');
    if (!listEl || !titleEl) return;
    const [y, m, d] = calSelectedKey.split('-');
    titleEl.textContent = `Lịch ngày ${d}/${m}/${y}`;
    const evs = evMap[calSelectedKey] || [];
    if (badgeEl) badgeEl.textContent = `${evs.length} lịch`;
    if (!evs.length) {
      listEl.innerHTML = '<div style="text-align:center;padding:28px 12px;color:var(--text-muted);font-size:12.5px;background:var(--bg-surface-soft);border-radius:12px;">Không có ca giao nhận hay bảo dưỡng nào.</div>';
      return;
    }
    listEl.innerHTML = evs.map(ev => {
      const isConflict = ev.type === 'conflict' || ev.conflict;
      return `
        <div class="event-detail-card ${isConflict ? 'has-conflict' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:6px;">
            <strong style="font-size:12.5px;color:${isConflict ? '#9f1239' : 'var(--text-primary)'};min-width:0;overflow-wrap:anywhere;">${ev.title}</strong>
            <span class="rh-cal-pill rh-cal-pill--${ev.type}" style="flex-shrink:0;">${ev.status}</span>
          </div>
          <div style="font-size:12px;color:var(--text-secondary);line-height:1.4;">${ev.detail}</div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted);margin-top:2px;">
            <span>⏰ Khung giờ: <strong>${ev.time}</strong></span>
            ${isConflict ? '<span style="color:#be123c;font-weight:700;">Cần xử lý</span>' : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  // 10. GẮN SỰ KIỆN ĐIỀU HƯỚNG
  function initEvents() {
    const prevBtn = document.getElementById('calPrevBtn');
    const nextBtn = document.getElementById('calNextBtn');
    const todayBtn = document.getElementById('calTodayBtn');
    const viewMonthBtn = document.getElementById('viewMonthBtn');
    const viewWeekBtn = document.getElementById('viewWeekBtn');
    const monthViewWrapper = document.getElementById('monthViewWrapper');
    const weekViewWrapper = document.getElementById('weekViewWrapper');

    function refresh() {
      if (currentViewMode === 'month') renderMonthView();
      else renderWeekView();
    }

    prevBtn?.addEventListener('click', () => {
      if (currentViewMode === 'month') {
        calMonth -= 1;
        if (calMonth < 0) { calMonth = 11; calYear -= 1; }
      } else {
        const cur = parseLocalDateKey(calSelectedKey);
        cur.setDate(cur.getDate() - 7);
        calSelectedKey = `${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}-${pad2(cur.getDate())}`;
      }
      refresh();
    });

    nextBtn?.addEventListener('click', () => {
      if (currentViewMode === 'month') {
        calMonth += 1;
        if (calMonth > 11) { calMonth = 0; calYear += 1; }
      } else {
        const cur = parseLocalDateKey(calSelectedKey);
        cur.setDate(cur.getDate() + 7);
        calSelectedKey = `${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}-${pad2(cur.getDate())}`;
      }
      refresh();
    });

    todayBtn?.addEventListener('click', () => {
      const n = new Date();
      calYear = n.getFullYear(); calMonth = n.getMonth();
      calSelectedKey = `${calYear}-${pad2(calMonth + 1)}-${pad2(n.getDate())}`;
      refresh();
    });

    viewMonthBtn?.addEventListener('click', () => {
      currentViewMode = 'month';
      viewMonthBtn.className = 'btn btn-primary';
      viewWeekBtn.className = 'btn btn-soft';
      monthViewWrapper.removeAttribute('hidden');
      weekViewWrapper.setAttribute('hidden', '');
      renderMonthView();
    });

    viewWeekBtn?.addEventListener('click', () => {
      currentViewMode = 'week';
      viewWeekBtn.className = 'btn btn-primary';
      viewMonthBtn.className = 'btn btn-soft';
      weekViewWrapper.removeAttribute('hidden');
      monthViewWrapper.setAttribute('hidden', '');
      renderWeekView();
    });
  }

  async function syncStoreOperationsFromApi() {
    const apiBase = (window.CONFIG && window.CONFIG.API_BASE_URL)
      ? window.CONFIG.API_BASE_URL.replace(/\/+$/, '')
      : 'http://127.0.0.1:8000/api';
    const token = window.AuthRBAC ? window.AuthRBAC.getToken() : '';
    const headers = {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };

    const apiToStatus = {
      AVAILABLE: 'Sẵn sàng',
      RENTED: 'Đang thuê',
      CLEANING: 'Đang vệ sinh',
      MAINTENANCE: 'Bảo dưỡng',
    };

    try {
      const myStoreId = window.AuthRBAC?.getActiveStoreId?.();
      const vehEndpoint = token && !String(token).startsWith('demo_')
        ? `${apiBase}/vehicles?mine=true`
        : (myStoreId ? `${apiBase}/vehicles?store_id=${myStoreId}` : `${apiBase}/vehicles?store_id=1`);
      const vRes = await fetch(vehEndpoint, { headers, credentials: 'include' });
      if (vRes.ok) {
        const vehicles = await vRes.json();
        if (Array.isArray(vehicles) && (vehicles.length > 0 || !_soIsDefaultStore())) {
          fleetList = vehicles.map((v) => {
            const mappedStatus = apiToStatus[String(v.status || v.current_status || '').toUpperCase()] || 'Sẵn sàng';
            return {
              id: `db_${v.id}`,
              dbId: v.id,
              store_id: v.store_id,
              name: v.model ? `${v.brand || ''} ${v.model}`.trim() : (v.name || v.license_plate || `Xe #${v.id}`),
              category: String(v.vehicle_type || '').toUpperCase() === 'CAR' ? 'car' : 'motorcycle',
              transmission: v.transmission || 'Số tự động',
              fuel: v.fuel_type || 'Điện',
              price: Number(v.daily_price || v.price_per_day || 0),
              status: mappedStatus,
              alertText: mappedStatus === 'Bảo dưỡng'
                ? 'Đang bảo dưỡng · Đã ẩn khỏi tìm kiếm'
                : mappedStatus === 'Đang thuê'
                  ? 'Đang trong lịch thuê'
                  : 'Trống lịch, sẵn sàng nhận đơn mới',
              conflict: false,
            };
          });
          renderStats();
          renderFleetTable();
        }
      }
    } catch (_) {}

    try {
      const myStoreId = window.AuthRBAC?.getActiveStoreId?.();
      const storeQuery = myStoreId ? `&store_id=${encodeURIComponent(myStoreId)}` : '';
      const oRes = await fetch(`${apiBase}/bookings/store/orders?page_size=50${storeQuery}`, { headers, credentials: 'include' });
      if (oRes.ok) {
        const oData = await oRes.json();
        const items = Array.isArray(oData.items) ? oData.items : (Array.isArray(oData.orders) ? oData.orders : []);
        if (items.length || !_soIsDefaultStore()) {
          const mappedOrders = items.map((o) => ({
            id: o.booking_code || o.order_code || `RH-${o.id}`,
            vehicle: (o.vehicle && o.vehicle.name) || o.vehicle_name || `Xe #${o.vehicle_id}`,
            customer: (o.customer && o.customer.full_name) || o.customer_name || 'Khách thuê',
            schedule: o.schedule_text || o.schedule || '',
            status: o.status,
          }));
          localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(mappedOrders));
          renderMonthView();
        }
      }
    } catch (_) {}
  }

  document.addEventListener('DOMContentLoaded', () => {
    initEvents();
    renderStats();
    renderFleetTable();
    renderMonthView();
    syncStoreOperationsFromApi();
  });

  // Tự động đồng bộ khi trang Đơn thuê (store-orders) cập nhật đơn hàng ở tab khác
  window.addEventListener('storage', (e) => {
    if (e.key === 'ridehub_store_orders_v1' || e.key === FLEET_STORAGE_KEY) {
      fleetList = getRealFleetList();
      renderStats();
      renderFleetTable();
      if (currentViewMode === 'month') renderMonthView();
      else renderWeekView();
    }
  });
})();