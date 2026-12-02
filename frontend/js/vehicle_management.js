
(function () {
  'use strict';

  function _vmScopeKey(base) {
    return (window.AuthRBAC && typeof window.AuthRBAC.getStoreScopedKey === 'function')
      ? window.AuthRBAC.getStoreScopedKey(base)
      : base;
  }
  function _vmIsDefaultStore() {
    return (window.AuthRBAC && typeof window.AuthRBAC.isDefaultDemoStore === 'function')
      ? window.AuthRBAC.isDefaultDemoStore()
      : true;
  }
  const FLEET_KEY = _vmScopeKey('ridehub_store_fleet_v2');
  const CUSTOM_SCH_KEY = _vmScopeKey('ridehub_custom_schedules');
  const ORDERS_KEY = _vmScopeKey('ridehub_store_orders_v1');
  const STATION_ADDR_KEY = _vmScopeKey('ridehub_store_station_address');
  const SYSTEM_CANCEL_POLICY = 'Trước 24h: hoàn 100% cọc · Trong 2–24h: hoàn 70% cọc · Dưới 2h: không hoàn cọc.';
  const KNOWN_BRANDS = ['VinFast', 'Honda', 'Yamaha', 'Dat Bike', 'Mazda', 'Toyota', 'Hyundai', 'Kia', 'Mitsubishi', 'Suzuki', 'Piaggio', 'Ford'];

  function inferVehicleBrand(v) {
    if (v && v.brand && String(v.brand).trim()) return String(v.brand).trim();
    const n = String((v && v.name) || '').toLowerCase();
    if (n.includes('vinfast') || /\bvf\s*[356789e]/i.test(n) || n.includes('feliz') || n.includes('klara') || n.includes('evo') || n.includes('vento')) return 'VinFast';
    if (n.includes('honda') || n.includes('vision') || n.includes('wave') || n.includes('air blade') || n.includes('sh mode') || n.includes('city')) return 'Honda';
    if (n.includes('yamaha') || n.includes('grande') || n.includes('exciter') || n.includes('sirius')) return 'Yamaha';
    if (n.includes('dat bike') || n.includes('weaver')) return 'Dat Bike';
    if (n.includes('mazda')) return 'Mazda';
    if (n.includes('toyota') || n.includes('fortuner') || n.includes('corolla')) return 'Toyota';
    if (n.includes('hyundai') || n.includes('accent')) return 'Hyundai';
    if (n.includes('kia') || n.includes('carnival')) return 'Kia';
    if (n.includes('mitsubishi') || n.includes('xpander')) return 'Mitsubishi';
    if (n.includes('suzuki')) return 'Suzuki';
    if (n.includes('piaggio') || n.includes('vespa')) return 'Piaggio';
    if (n.includes('ford')) return 'Ford';
    return 'Khác';
  }

  function syncVehicleSchedulesToCalendar(veh) {
    if (!veh || !veh.id) return;
    try {
      const raw = localStorage.getItem(CUSTOM_SCH_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(parsed) ? parsed : [];
      const maintKey = `fleet_${veh.id}_maint`;
      const washKey = `fleet_${veh.id}_wash`;
      const filtered = list.filter((ev) => ev.sourceKey !== maintKey && ev.sourceKey !== washKey);

      const shortVeh = String(veh.name || 'Xe').split('(')[0].trim();
      const brandPrefix = veh.brand ? `${veh.brand} · ` : '';

      if (veh.maintenanceSchedule && veh.maintenanceSchedule.date) {
        filtered.push({
          sourceKey: maintKey,
          vehicleId: veh.id,
          dateKey: veh.maintenanceSchedule.date,
          type: 'maint',
          label: `Bảo dưỡng: ${shortVeh}`,
          title: `Bảo dưỡng xe · ${brandPrefix}${veh.name}`,
          detail: veh.maintenanceSchedule.note || 'Bảo dưỡng kỹ thuật định kỳ',
          time: veh.maintenanceSchedule.time || '09:00 - 11:30',
          status: 'Đã lên lịch'
        });
      }
      if (veh.washSchedule && veh.washSchedule.date) {
        filtered.push({
          sourceKey: washKey,
          vehicleId: veh.id,
          dateKey: veh.washSchedule.date,
          type: 'wash',
          label: `Rửa xe: ${shortVeh}`,
          title: `Rửa xe & Vệ sinh · ${brandPrefix}${veh.name}`,
          detail: veh.washSchedule.note || 'Rửa xe, vệ sinh nội thất & kiểm tra sạch sẽ',
          time: veh.washSchedule.time || '14:00 - 15:30',
          status: 'Đã lên lịch'
        });
      }
      localStorage.setItem(CUSTOM_SCH_KEY, JSON.stringify(filtered));
    } catch (_) {}
  }

  function removeVehicleSchedulesFromCalendar(vehId) {
    if (!vehId) return;
    try {
      const raw = localStorage.getItem(CUSTOM_SCH_KEY);
      if (!raw) return;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) return;
      const maintKey = `fleet_${vehId}_maint`;
      const washKey = `fleet_${vehId}_wash`;
      localStorage.setItem(
        CUSTOM_SCH_KEY,
        JSON.stringify(list.filter((ev) => ev.sourceKey !== maintKey && ev.sourceKey !== washKey && ev.vehicleId !== vehId))
      );
    } catch (_) {}
  }

  const DEFAULT_FLEET = [
    {
      id: 'v1', brand: 'VinFast', name: 'VinFast Feliz S', category: 'motorcycle',
      transmission: 'Xe tay ga', fuel: 'Điện', price: 160000,
      status: 'Sẵn sàng', alertText: 'Trống lịch 3 ngày tới',
      desc: 'Xe máy điện pin LFP đi được 198km/lần sạc, cốp 25L rộng rãi.',
      collateral: '500.000đ tiền cọc giữ xe (hoặc miễn thế chấp khi eKYC Đạt).',
      terms: 'Sử dụng đúng mục đích, không chở hàng cấm, tuân thủ luật giao thông.',
      surcharge: 'Vượt giới hạn 150km/ngày: 2.000đ/km · Trả trễ: 30.000đ/giờ · Vệ sinh: 30.000đ.',
      cancelMode: 'system', cancelPolicy: SYSTEM_CANCEL_POLICY, photos: []
    },
    {
      id: 'v2', brand: 'VinFast', name: 'VinFast VF 5', category: 'car',
      transmission: 'Số tự động', fuel: 'Điện', price: 750000,
      status: 'Đang thuê', alertText: 'Trả xe lúc 18:00 hôm nay',
      desc: 'Ô tô điện 4–5 chỗ nhỏ gọn, camera lùi, màn hình giải trí 8 inch.',
      collateral: '5.000.000đ tiền cọc hoặc xe máy chính chủ kèm cà vẹt gốc.',
      terms: 'Không hút thuốc trong xe, giữ gìn nội thất sạch sẽ, tuân thủ tốc độ.',
      surcharge: 'Vượt giới hạn 250km/ngày: 4.000đ/km · Trả trễ: 100.000đ/giờ.',
      cancelMode: 'system', cancelPolicy: SYSTEM_CANCEL_POLICY, photos: []
    },
    {
      id: 'v3', brand: 'Dat Bike', name: 'Dat Bike Weaver++', category: 'motorcycle',
      transmission: 'Xe côn tay', fuel: 'Điện', price: 220000,
      status: 'Đang vệ sinh', alertText: 'Sắp hết giờ vệ sinh xe',
      desc: 'Xe điện công suất mạnh mẽ, hỗ trợ sạc nhanh, phù hợp dạo phố.',
      collateral: '500.000đ tiền cọc giữ xe (hoặc miễn thế chấp khi eKYC Đạt).',
      terms: 'Không tự ý tháo pin hoặc can thiệp phần cứng xe.',
      surcharge: 'Trả trễ: 40.000đ/giờ · Vệ sinh: 40.000đ.',
      cancelMode: 'store', cancelPolicy: 'Hủy trước 48h: hoàn 100% cọc · Trong 48h: hoàn 50% cọc.', photos: []
    },
    {
      id: 'v4', brand: 'Mazda', name: 'Mazda 3 Sedan', category: 'car',
      transmission: 'Số tự động', fuel: 'Xăng', price: 850000,
      status: 'Bảo dưỡng', alertText: 'Đang ẩn khỏi tìm kiếm',
      desc: 'Sedan hạng C sang trọng, điều hòa 2 vùng, cruise control, cốp rộng.',
      collateral: '5.000.000đ tiền cọc giữ xe khi nhận xe.',
      terms: 'Đổ đúng xăng A95, không giao xe cho người khác điều khiển.',
      surcharge: 'Vượt 250km/ngày: 4.000đ/km · Trả trễ: 100.000đ/giờ.',
      cancelMode: 'system', cancelPolicy: SYSTEM_CANCEL_POLICY, photos: []
    }
  ];

  const STATUS_CYCLE = ['Sẵn sàng', 'Đang thuê', 'Đang vệ sinh', 'Bảo dưỡng'];
  const STATUS_BADGE_MAP = {
    'Sẵn sàng': 'status-badge--available',
    'Đang thuê': 'status-badge--transit',
    'Đang vệ sinh': 'status-badge--cleaning',
    'Bảo dưỡng': 'status-badge--maintenance'
  };

  function showToast(msg) {
    const box = document.getElementById('toastContainer');
    if (!box) return alert(msg);
    const t = document.createElement('div');
    t.style.cssText = 'background:#132a1c;color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;margin-bottom:8px;box-shadow:0 4px 12px rgba(0,0,0,0.15);';
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 2500);
  }

  function getFleet() {
    try {
      const raw = localStorage.getItem(FLEET_KEY);
      if (raw) return JSON.parse(raw);
      if (_vmIsDefaultStore()) {
        const legacy = localStorage.getItem('ridehub_store_fleet_v2');
        if (legacy) return JSON.parse(legacy);
      }
    } catch (_) {}
    if (_vmIsDefaultStore()) {
      localStorage.setItem(FLEET_KEY, JSON.stringify(DEFAULT_FLEET));
      return [...DEFAULT_FLEET];
    }
    return [];
  }

  let fleetList = getFleet();

  async function syncFleetFromBackend() {
    const apiBase = (window.CONFIG && window.CONFIG.API_BASE_URL)
      ? window.CONFIG.API_BASE_URL.replace(/\/+$/, '')
      : 'http://127.0.0.1:8000/api';
    const token = window.AuthRBAC && typeof window.AuthRBAC.getToken === 'function' ? window.AuthRBAC.getToken() : '';
    if (!token || String(token).startsWith('demo_')) return;
    try {
      const res = await fetch(`${apiBase}/vehicles?mine=true`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        credentials: 'include',
      });
      if (!res.ok) return;
      const rows = await res.json();
      if (!Array.isArray(rows)) return;
      const statusMap = { AVAILABLE: 'Sẵn sàng', RENTED: 'Đang thuê', CLEANING: 'Đang vệ sinh', MAINTENANCE: 'Bảo dưỡng' };
      const mapped = rows.map((v) => ({
        id: `db_${v.id}`,
        dbId: v.id,
        store_id: v.store_id,
        brand: v.brand || inferVehicleBrand({ name: v.model || v.name }),
        name: v.model ? `${v.brand || ''} ${v.model}`.trim() : (v.name || `Xe #${v.id}`),
        plate: v.plate_number || v.license_plate || '',
        category: String(v.vehicle_type || '').toUpperCase() === 'CAR' ? 'car' : 'motorcycle',
        transmission: v.transmission || 'Số tự động',
        fuel: v.fuel_type || 'Điện',
        price: Number(v.price_per_day || v.daily_price || 0),
        status: statusMap[String(v.current_status || v.status || 'AVAILABLE').toUpperCase()] || 'Sẵn sàng',
        alertText: 'Đồng bộ từ máy chủ cửa hàng',
        desc: v.description || '',
        photos: [],
      }));
      if (mapped.length > 0 || !_vmIsDefaultStore()) {
        // Giữ các xe tạo cục bộ chưa đồng bộ nếu có
        const dbPlates = new Set(mapped.map((m) => String(m.plate || '').toLowerCase()).filter(Boolean));
        const localExtras = fleetList.filter((l) => !l.dbId && (!l.plate || !dbPlates.has(String(l.plate).toLowerCase())));
        fleetList = [...mapped, ...localExtras];
        localStorage.setItem(FLEET_KEY, JSON.stringify(fleetList));
        if (typeof renderFleet === 'function') renderFleet();
      }
    } catch (_) {}
  }

  // Tự động định dạng dấu chấm phân cách hàng nghìn (cứ 3 số 0 có 1 dấu chấm)
  function formatCurrencyInput(el) {
    if (!el) return;
    const raw = el.value.replace(/\D/g, '');
    if (!raw) {
      el.value = '';
      return;
    }
    el.value = Number(raw).toLocaleString('vi-VN');
  }

  document.addEventListener('input', (e) => {
    if (e.target && e.target.classList.contains('currency-input')) {
      formatCurrencyInput(e.target);
    }
  });
  let editingVehicleIdx = null;
  let uploadedPhotoUrls = [];
  let sortAsc = true;
  let currentFleetPage = 1;
  const FLEET_PER_PAGE = 5;

  
  // Quản lý tiện ích bổ sung động do chủ cửa hàng tự thêm
  function createCustomAddonRow(addon = { name: '', price: '', unit: 'per_day' }) {
    const div = document.createElement('div');
    div.className = 'custom-addon-row';
    div.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;background:#ffffff;border-radius:10px;border:1px solid #e2e8f0;flex-wrap:wrap;';
    const priceFormatted = addon.price ? Number(String(addon.price).replace(/\D/g, '')).toLocaleString('vi-VN') : '';
    const isPerDay = addon.unit === 'per_day' || addon.perday === 1 || addon.perday === true;

    div.innerHTML = `
      <input type="text" class="float-input custom-addon-name" placeholder="Tên tiện ích (VD: Nón 3/4, Áo mưa đôi...)" value="${(addon.name || '').replace(/"/g, '&quot;')}" style="flex:1;min-width:140px;height:32px;font-size:12.5px;padding:4px 8px;" required />
      <div style="display:flex;align-items:center;gap:4px;">
        <input type="text" class="float-input currency-input custom-addon-price" placeholder="Giá (đ)" value="${priceFormatted}" style="width:95px;height:32px;font-size:12.5px;text-align:right;padding:4px 8px;" required />
        <select class="float-input custom-addon-unit" style="height:32px;font-size:11.5px;padding:2px 6px;">
          <option value="per_day" ${isPerDay ? 'selected' : ''}>đ/ngày</option>
          <option value="per_trip" ${!isPerDay ? 'selected' : ''}>đ/chuyến</option>
        </select>
        <button type="button" class="btn btn-soft btn-sm btn-remove-addon" style="height:32px;width:32px;padding:0;color:#ef4444;font-size:14px;font-weight:700;display:grid;place-items:center;border-radius:6px;" title="Xóa tiện ích này">✕</button>
      </div>
    `;

    div.querySelector('.btn-remove-addon')?.addEventListener('click', () => {
      div.remove();
      updateAddonsEmptyNotice();
    });

    const priceInput = div.querySelector('.custom-addon-price');
    if (priceInput) {
      priceInput.addEventListener('input', () => {
        const raw = priceInput.value.replace(/\D/g, '');
        priceInput.value = raw ? Number(raw).toLocaleString('vi-VN') : '';
      });
    }
    return div;
  }

  function updateAddonsEmptyNotice() {
    const grp = document.getElementById('addVehAddonsGroup');
    const notice = document.getElementById('addVehAddonsEmptyNotice');
    if (!grp || !notice) return;
    const count = grp.querySelectorAll('.custom-addon-row').length;
    notice.style.display = count === 0 ? 'block' : 'none';
  }

  document.getElementById('btnAddCustomAddonRow')?.addEventListener('click', () => {
    const grp = document.getElementById('addVehAddonsGroup');
    if (grp) {
      grp.appendChild(createCustomAddonRow());
      updateAddonsEmptyNotice();
    }
  });

  const tbody = document.getElementById('fleetTableBody');
  const addModal = document.getElementById('addVehicleModal');
  const detailModal = document.getElementById('vehicleDetailModal');

  // Đồng bộ địa chỉ trạm chính từ Profile
  const curStationAddr = (window.AuthRBAC && typeof window.AuthRBAC.getStationAddress === 'function')
    ? window.AuthRBAC.getStationAddress()
    : (localStorage.getItem(STATION_ADDR_KEY) || '');
  if (curStationAddr) {
    const el = document.getElementById('storeHeaderStationAddress');
    if (el) el.textContent = curStationAddr;
  }

  // Kiểm tra xe có đang trong hợp đồng / đơn thuê hoạt động hay không
  function isVehicleInActiveRental(v) {
    if (!v) return false;
    const st = String(v.status || '').trim();
    if (st === 'Đang thuê' || st === 'RENTED' || st === 'IN_PROGRESS') return true;

    try {
      const ordersRaw = localStorage.getItem(ORDERS_KEY) || (_vmIsDefaultStore() ? localStorage.getItem('ridehub_store_orders_v1') : null);
      if (ordersRaw) {
        const orders = JSON.parse(ordersRaw);
        if (Array.isArray(orders)) {
          return orders.some((o) => {
            const matchesVeh =
              (o.vehicle_id && o.vehicle_id == v.id) ||
              (o.vehicle && v.name && o.vehicle.toLowerCase().includes(v.name.toLowerCase())) ||
              (v.name && o.vehicle && v.name.toLowerCase().includes(o.vehicle.toLowerCase()));
            const activeStatuses = ['approved', 'confirmed', 'in_progress', 'rented', 'deposit_paid', 'booked'];
            const orderStatus = String(o.status || '').toLowerCase();
            return matchesVeh && activeStatuses.includes(orderStatus);
          });
        }
      }
    } catch (_) {}
    return false;
  }

  function updateFleetKpis() {
    const total = fleetList.length;
    let avail = 0;
    let rented = 0;
    let maintWash = 0;
    fleetList.forEach((v) => {
      const st = String(v.status || 'Sẵn sàng');
      if (isVehicleInActiveRental(v) || st === 'Đang thuê') rented++;
      else if (st === 'Bảo dưỡng' || st === 'Đang vệ sinh') maintWash++;
      else avail++;
    });
    const setKpi = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = `${val} xe`;
    };
    setKpi('kpiTotalVeh', total);
    setKpi('kpiAvailVeh', avail);
    setKpi('kpiRentedVeh', rented);
    setKpi('kpiMaintWashVeh', maintWash);
  }

  function formatSchAlert(v) {
    const parts = [];
    const fmtDate = (dStr) => {
      const m = String(dStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      return m ? `${m[3]}/${m[2]}` : dStr;
    };
    if (v.maintenanceSchedule && v.maintenanceSchedule.date) {
      parts.push(`Bảo dưỡng: ${fmtDate(v.maintenanceSchedule.date)}`);
    }
    if (v.washSchedule && v.washSchedule.date) {
      parts.push(`Rửa xe: ${fmtDate(v.washSchedule.date)}`);
    }
    if (parts.length) return parts.join(' · ');
    return v.alertText || 'Sẵn sàng';
  }

  // 1. RENDER BẢNG PHƯƠNG TIỆN
  function renderFleet() {
    updateFleetKpis();
    if (!tbody) return;
    tbody.innerHTML = fleetList.map((v, idx) => {
      const st = v.status || 'Sẵn sàng';
      const isRented = isVehicleInActiveRental(v);
      const catLabel = v.category === 'car' ? 'Ô tô' : 'Xe máy';
      const brandLabel = inferVehicleBrand(v);
      const badgeClass = STATUS_BADGE_MAP[st] || 'status-badge--available';
      const alertSummary = formatSchAlert(v);

      return `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:10px;">
              <div>
                <strong style="color:var(--text-primary);display:block;">${v.name}</strong>
                <span style="font-size:11px;color:var(--text-muted);">Hãng: <strong>${brandLabel}</strong> · ${v.photos?.length || 0} ảnh · ${v.id}</span>
              </div>
            </div>
          </td>
          <td data-label="Phân loại">${catLabel} · ${v.transmission} · ${v.fuel}</td>
          <td data-label="Giá/ngày"><strong style="color:var(--green-700);">${Number(v.price).toLocaleString('vi-VN')}đ</strong></td>
          <td data-label="Trạng thái">
            <label class="status-badge ${badgeClass} ${isRented ? 'is-locked' : ''}" 
                   title="${isRented ? 'Xe đang trong đơn thuê — Trạng thái bị khóa tự động' : 'Bấm để đổi trạng thái xe'}" 
                   style="cursor:${isRented ? 'not-allowed' : 'pointer'};display:inline-flex;align-items:center;gap:4px;border:none !important;box-shadow:none !important;padding:3px 9px !important;font-size:11.5px !important;border-radius:999px;">
              
              <select data-pick-status="${idx}" ${isRented ? 'disabled' : ''} style="background:transparent;border:0;color:inherit;font-weight:700;font-size:11.5px;cursor:${isRented ? 'not-allowed' : 'pointer'};outline:none;padding:0;box-shadow:none;">
                ${STATUS_CYCLE.map(opt => `<option value="${opt}" ${opt === st ? 'selected' : ''}>${opt}</option>`).join('')}
              </select>
            </label>
          </td>
          <td data-label="Cảnh báo" style="${st === 'Đang vệ sinh' ? 'color:#c2410c;font-weight:700;' : ''}">${alertSummary}</td>
          <td data-label="Thao tác">
            <div class="fleet-row-actions" style="display:flex;gap:6px;align-items:center;">
              <button class="btn btn-soft" style="min-height:26px;padding:2px 8px;font-size:11.5px;" type="button" data-view-veh="${idx}">Chi tiết</button>
              ${isRented ? `
                <button class="btn btn-soft is-locked-action" disabled title="Xe đang trong đơn thuê, không thể sửa" style="min-height:26px;padding:2px 8px;font-size:11.5px;opacity:0.42;cursor:not-allowed;pointer-events:none;background:#f1f5f9;color:#94a3b8;border-color:#e2e8f0;" type="button">Sửa</button>
                <button class="btn btn-soft is-locked-action" disabled title="Xe đang trong đơn thuê, không thể xóa" style="min-height:26px;padding:2px 8px;font-size:11.5px;opacity:0.42;cursor:not-allowed;pointer-events:none;background:#f1f5f9;color:#94a3b8;border-color:#e2e8f0;" type="button">Xóa</button>
              ` : `
                <button class="btn btn-soft" style="min-height:26px;padding:2px 8px;font-size:11.5px;" type="button" data-edit-veh="${idx}">Sửa</button>
                <button class="btn btn-soft" style="min-height:26px;padding:2px 8px;font-size:11.5px;color:#e11d48;" type="button" data-del-veh="${idx}">Xóa</button>
              `}
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-pick-status]').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const idx = Number(sel.dataset.pickStatus);
        const cur = fleetList[idx];
        if (isVehicleInActiveRental(cur)) {
          showToast(`Xe "${cur.name}" đang trong đơn thuê, trạng thái đã bị khóa!`);
          renderFleet();
          return;
        }
        cur.status = e.target.value;
        localStorage.setItem(FLEET_KEY, JSON.stringify(fleetList));
        renderFleet();
        showToast(`Xe ${cur.name} đã chuyển sang "${e.target.value}"`);
      });
    });

    tbody.querySelectorAll('[data-view-veh]').forEach(btn => {
      btn.addEventListener('click', () => openVehicleDetail(Number(btn.dataset.viewVeh)));
    });

    tbody.querySelectorAll('[data-edit-veh]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.editVeh);
        const cur = fleetList[idx];
        if (isVehicleInActiveRental(cur)) {
          showToast(`Xe "${cur.name}" đang trong đơn thuê, thao tác Sửa đã bị khóa!`);
          return;
        }
        openEditVehicleModal(idx);
      });
    });

    tbody.querySelectorAll('[data-del-veh]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const idx = Number(btn.dataset.delVeh);
        const cur = fleetList[idx];
        if (!cur) return;
        if (isVehicleInActiveRental(cur)) {
          showToast(`Xe "${cur.name}" đang trong đơn thuê, thao tác Xóa đã bị khóa!`);
          return;
        }
        const ok = window.AuthRBAC?.confirmAction
          ? await window.AuthRBAC.confirmAction({
              title: 'Xác nhận xóa phương tiện',
              message: `Bạn có chắc muốn xóa xe "${cur.name}" khỏi kho?`,
              confirmText: 'Xóa xe',
              cancelText: 'Hủy',
              danger: true,
            })
          : confirm(`Bạn có chắc muốn xóa xe "${cur.name}" khỏi kho?`);
        if (ok) {
          const removedId = cur.id;
          fleetList.splice(idx, 1);
          localStorage.setItem(FLEET_KEY, JSON.stringify(fleetList));
          removeVehicleSchedulesFromCalendar(removedId);
          renderFleet();
          showToast(`Đã xóa xe "${cur.name}" khỏi kho.`);
        }
      });
    });
  }

  // Sắp xếp theo giá
  document.getElementById('sortFleetTableBtn')?.addEventListener('click', () => {
    sortAsc = !sortAsc;
    fleetList.sort((a, b) => sortAsc ? a.price - b.price : b.price - a.price);
    renderFleet();
    showToast(sortAsc ? 'Đã sắp xếp giá: Thấp → Cao' : 'Đã sắp xếp giá: Cao → Thấp');
  });

  // 2. CHỌN HỘP SỐ THEO LOẠI XE
  const MOTORCYCLE_TRANSMISSIONS = ['Xe tay ga', 'Xe số', 'Xe côn tay', 'Xe điện'];
  const CAR_TRANSMISSIONS = ['Số tự động', 'Số sàn'];

  function updateTransmissionOptions(category, selectedVal) {
    const sel = document.getElementById('addVehTransmission');
    const lbl = document.getElementById('addVehTransmissionLabel');
    const motoLabel = document.getElementById('vehCatMotorcycleLabel');
    const carLabel = document.getElementById('vehCatCarLabel');
    if (!sel) return;

    if (category === 'car') {
      if (lbl) lbl.textContent = 'Loại hộp số ô tô';
      sel.innerHTML = CAR_TRANSMISSIONS.map(t => `<option value="${t}" ${t === selectedVal ? 'selected' : ''}>${t}</option>`).join('');
      if (motoLabel) { motoLabel.style.borderColor = '#e2e8f0'; motoLabel.style.background = '#fff'; motoLabel.style.color = 'var(--text-secondary)'; }
      if (carLabel) { carLabel.style.borderColor = 'var(--green-600)'; carLabel.style.background = 'var(--green-50)'; carLabel.style.color = 'var(--green-800)'; }
    } else {
      if (lbl) lbl.textContent = 'Loại xe máy';
      sel.innerHTML = MOTORCYCLE_TRANSMISSIONS.map(t => `<option value="${t}" ${t === selectedVal ? 'selected' : ''}>${t}</option>`).join('');
      if (motoLabel) { motoLabel.style.borderColor = 'var(--green-600)'; motoLabel.style.background = 'var(--green-50)'; motoLabel.style.color = 'var(--green-800)'; }
      if (carLabel) { carLabel.style.borderColor = '#e2e8f0'; carLabel.style.background = '#fff'; carLabel.style.color = 'var(--text-secondary)'; }
    }
  }

  document.querySelectorAll('input[name="addVehCategory"]').forEach(r => {
    r.addEventListener('change', () => updateTransmissionOptions(r.value));
  });

  // 3. XỬ LÝ TẢI ẢNH (Kéo thả + Preview)
  function renderPhotoPreviews() {
    const preview = document.getElementById('addVehPhotoPreview');
    const counter = document.getElementById('addVehPhotoCount');
    if (counter) counter.textContent = `${uploadedPhotoUrls.length} / 8 ảnh`;
    if (!preview) return;
    preview.innerHTML = uploadedPhotoUrls.map((src, idx) => `
      <div class="fleet-photo-item">
        <img src="${src}" alt="Ảnh xe ${idx + 1}" />
        <span class="fleet-photo-badge">${idx === 0 ? 'Ảnh bìa' : '#' + (idx + 1)}</span>
        <button type="button" class="fleet-photo-remove" data-remove-photo="${idx}">×</button>
      </div>
    `).join('');

    preview.querySelectorAll('[data-remove-photo]').forEach(btn => {
      btn.addEventListener('click', () => {
        uploadedPhotoUrls.splice(Number(btn.dataset.removePhoto), 1);
        renderPhotoPreviews();
      });
    });
  }

  function handlePhotoFiles(fileList) {
    const remaining = Math.max(0, 8 - uploadedPhotoUrls.length);
    const files = Array.from(fileList || []).filter(f => f.type.startsWith('image/')).slice(0, remaining);
    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string' && uploadedPhotoUrls.length < 8) {
          uploadedPhotoUrls.push(reader.result);
          renderPhotoPreviews();
        }
      };
      reader.readAsDataURL(file);
    });
  }

  const dropzone = document.getElementById('addVehDropzone');
  const photoInput = document.getElementById('addVehPhotos');
  photoInput?.addEventListener('change', (e) => {
    handlePhotoFiles(e.target.files);
    e.target.value = '';
  });
  dropzone?.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.style.borderColor = 'var(--green-600)'; });
  dropzone?.addEventListener('dragleave', () => { dropzone.style.borderColor = 'var(--green-400)'; });
  dropzone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.style.borderColor = 'var(--green-400)';
    handlePhotoFiles(e.dataTransfer?.files);
  });

  const brandSelectEl = document.getElementById('addVehBrand');
  const brandCustomEl = document.getElementById('addVehBrandCustom');
  brandSelectEl?.addEventListener('change', () => {
    if (!brandCustomEl) return;
    const isCustom = brandSelectEl.value === '__custom__';
    brandCustomEl.style.display = isCustom ? 'block' : 'none';
    brandCustomEl.required = isCustom;
    if (isCustom) brandCustomEl.focus();
    else brandCustomEl.value = '';
  });

  function setBrandInputs(brandStr) {
    if (!brandSelectEl) return;
    const val = String(brandStr || '').trim();
    if (!val) {
      brandSelectEl.value = '';
      if (brandCustomEl) {
        brandCustomEl.style.display = 'none';
        brandCustomEl.required = false;
        brandCustomEl.value = '';
      }
      return;
    }
    if (KNOWN_BRANDS.includes(val)) {
      brandSelectEl.value = val;
      if (brandCustomEl) {
        brandCustomEl.style.display = 'none';
        brandCustomEl.required = false;
        brandCustomEl.value = '';
      }
    } else {
      brandSelectEl.value = '__custom__';
      if (brandCustomEl) {
        brandCustomEl.style.display = 'block';
        brandCustomEl.required = true;
        brandCustomEl.value = val;
      }
    }
  }

  function setScheduleInputs(maintSch, washSch) {
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v || '';
    };
    setVal('addVehMaintDate', maintSch?.date);
    setVal('addVehMaintTime', maintSch?.time);
    setVal('addVehMaintNote', maintSch?.note);
    setVal('addVehWashDate', washSch?.date);
    setVal('addVehWashTime', washSch?.time);
    setVal('addVehWashNote', washSch?.note);
  }

  // 4. MỞ MODAL THÊM XE (Xóa sạch toàn bộ dữ liệu mẫu trong form)
  function prepareAddVehicleModal() {
    editingVehicleIdx = null;
    document.getElementById('addVehModalTitle').textContent = 'Thêm xe mới vào kho';
    const catRadio = document.querySelector('input[name="addVehCategory"][value="motorcycle"]');
    if (catRadio) catRadio.checked = true;
    updateTransmissionOptions('motorcycle', 'Xe tay ga');
    setBrandInputs('');
    document.getElementById('addVehName').value = '';
    document.getElementById('addVehPrice').value = '';
    document.getElementById('addVehDesc').value = '';
    document.getElementById('addVehCollateral').value = '';
    document.getElementById('addVehTerms').value = '';
    document.getElementById('addVehSurcharge').value = '';
    const customCancelEl = document.getElementById('addVehCustomCancel');
    if (customCancelEl) customCancelEl.value = '';
    setScheduleInputs(null, null);
    const statusSelect = document.getElementById('addVehStatus');
    if (statusSelect) statusSelect.value = 'Sẵn sàng';

    // Tiện ích bổ sung bắt đầu hoàn toàn trống để chủ cửa hàng tự thêm
    const addonsGrp = document.getElementById('addVehAddonsGroup');
    if (addonsGrp) addonsGrp.innerHTML = '';
    updateAddonsEmptyNotice();

    uploadedPhotoUrls = [];
    renderPhotoPreviews();
    addModal.classList.add('is-open');
  }

  // 5. MỞ MODAL SỬA XE
  function openEditVehicleModal(idx) {
    const v = fleetList[idx];
    if (!v) return;
    editingVehicleIdx = idx;
    const cat = v.category || 'motorcycle';
    const catRadio = document.querySelector(`input[name="addVehCategory"][value="${cat}"]`);
    if (catRadio) catRadio.checked = true;
    updateTransmissionOptions(cat, v.transmission);

    document.getElementById('addVehModalTitle').textContent = `Chỉnh sửa xe: ${v.name}`;
    setBrandInputs(inferVehicleBrand(v));
    document.getElementById('addVehName').value = v.name || '';
    document.getElementById('addVehTransmission').value = v.transmission || (cat === 'car' ? 'Số tự động' : 'Xe tay ga');
    document.getElementById('addVehFuel').value = v.fuel || 'Điện';
    document.getElementById('addVehPrice').value = v.price ? Number(v.price).toLocaleString('vi-VN') : '';
    setScheduleInputs(v.maintenanceSchedule, v.washSchedule);

    // Phục hồi các tiện ích bổ sung do chủ cửa hàng đã tự thêm cho xe này
    const addonsGrp = document.getElementById('addVehAddonsGroup');
    if (addonsGrp) {
      addonsGrp.innerHTML = '';
      const savedAddons = Array.isArray(v.addons) ? v.addons : [];
      savedAddons.forEach(a => {
        addonsGrp.appendChild(createCustomAddonRow(a));
      });
      updateAddonsEmptyNotice();
    }
    const statusSelect = document.getElementById('addVehStatus');
    if (statusSelect) statusSelect.value = v.status || 'Sẵn sàng';
    document.getElementById('addVehDesc').value = v.desc || '';
    document.getElementById('addVehCollateral').value = v.collateral || '';
    document.getElementById('addVehTerms').value = v.terms || '';
    document.getElementById('addVehSurcharge').value = v.surcharge || '';

    const mode = v.cancelMode === 'store' ? 'store' : 'system';
    const radio = document.querySelector(`input[name="cancelPolicyMode"][value="${mode}"]`);
    if (radio) radio.checked = true;
    document.getElementById('addVehSystemCancelPreview').hidden = mode === 'store';
    document.getElementById('addVehCustomCancelBox').hidden = mode !== 'store';
    if (mode === 'store') document.getElementById('addVehCustomCancel').value = v.cancelPolicy || '';

    uploadedPhotoUrls = Array.isArray(v.photos) ? [...v.photos] : [];
    renderPhotoPreviews();
    addModal.classList.add('is-open');
  }

  // 6. XEM CHI TIẾT XE
  function openVehicleDetail(idx) {
    const v = fleetList[idx];
    if (!v) return;
    const catLabel = v.category === 'car' ? 'Ô tô' : 'Xe máy';
    const brandLabel = inferVehicleBrand(v);
    document.getElementById('vdStatusBadge').textContent = v.status;
    document.getElementById('vdTitle').textContent = v.name;
    document.getElementById('vdMeta').textContent = `Hãng: ${brandLabel} · ${catLabel} · Giá: ${Number(v.price).toLocaleString('vi-VN')}đ/ngày`;
    const gallery = document.getElementById('vdGallery');
    if (v.photos && v.photos.length) {
      gallery.innerHTML = v.photos.map((src, i) => `<img src="${src}" alt="Ảnh ${i + 1}" style="width:100%;height:80px;object-fit:cover;border-radius:8px;" />`).join('');
    } else {
      gallery.innerHTML = '<span style="color:var(--text-muted);font-size:12px;">Chưa có ảnh tải lên</span>';
    }
    document.getElementById('vdSpecsRow').innerHTML = `
      <span class="status-badge status-badge--available">${brandLabel}</span>
      <span class="status-badge status-badge--available">${catLabel}</span>
      <span class="status-badge status-badge--transit">${v.transmission}</span>
      <span class="status-badge">${v.fuel}</span>
    `;
    document.getElementById('vdDesc').textContent = v.desc || 'Chưa có mô tả.';
    document.getElementById('vdCollateral').textContent = v.collateral || 'Theo quy định cửa hàng.';
    document.getElementById('vdCancel').textContent = v.cancelPolicy || SYSTEM_CANCEL_POLICY;
    const schBox = document.getElementById('vdSchedulesBox');
    if (schBox) {
      const lines = [];
      if (v.maintenanceSchedule?.date) {
        lines.push(`• Bảo dưỡng: ${v.maintenanceSchedule.date} (${v.maintenanceSchedule.time || '09:00 - 11:30'})${v.maintenanceSchedule.note ? ' — ' + v.maintenanceSchedule.note : ''}`);
      }
      if (v.washSchedule?.date) {
        lines.push(`• Rửa xe: ${v.washSchedule.date} (${v.washSchedule.time || '14:00 - 15:30'})${v.washSchedule.note ? ' — ' + v.washSchedule.note : ''}`);
      }
      schBox.innerHTML = lines.length ? lines.join('<br>') : 'Chưa thiết lập lịch bảo dưỡng hoặc rửa xe.';
    }
    detailModal.classList.add('is-open');
  }

  // 7. LƯU THÊM MỚI HOẶC CẬP NHẬT XE
  document.getElementById('addVehicleForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mode = document.querySelector('input[name="cancelPolicyMode"]:checked')?.value || 'system';
    const customPolicy = document.getElementById('addVehCustomCancel').value.trim();
    const category = document.querySelector('input[name="addVehCategory"]:checked')?.value || 'motorcycle';

    let brand = brandSelectEl ? brandSelectEl.value : '';
    if (brand === '__custom__') brand = (brandCustomEl?.value || '').trim();
    const vehName = document.getElementById('addVehName').value.trim();
    if (!brand) brand = inferVehicleBrand({ name: vehName });

    // Thu thập danh sách Tiện ích bổ sung được bật
    const addons = [];
    document.querySelectorAll('#addVehAddonsGroup .custom-addon-row').forEach(row => {
      const name = row.querySelector('.custom-addon-name')?.value.trim();
      const priceRaw = row.querySelector('.custom-addon-price')?.value.replace(/\D/g, '');
      const price = Number(priceRaw) || 0;
      const unit = row.querySelector('.custom-addon-unit')?.value || 'per_day';
      if (name && price > 0) {
        addons.push({
          name,
          price,
          unit,
          perday: unit === 'per_day' ? 1 : 0
        });
      }
    });

    const maintDate = document.getElementById('addVehMaintDate')?.value || '';
    const maintTime = document.getElementById('addVehMaintTime')?.value.trim() || '09:00 - 11:30';
    const maintNote = document.getElementById('addVehMaintNote')?.value.trim() || '';
    const washDate = document.getElementById('addVehWashDate')?.value || '';
    const washTime = document.getElementById('addVehWashTime')?.value.trim() || '14:00 - 15:30';
    const washNote = document.getElementById('addVehWashNote')?.value.trim() || '';

    const maintenanceSchedule = maintDate ? { date: maintDate, time: maintTime, note: maintNote } : null;
    const washSchedule = washDate ? { date: washDate, time: washTime, note: washNote } : null;

    const rawPriceStr = document.getElementById('addVehPrice').value;
    const priceNum = Number(rawPriceStr.replace(/\D/g, '')) || 0;

    const payload = {
      category,
      brand,
      name: vehName,
      status: document.getElementById('addVehStatus')?.value || 'Sẵn sàng',
      transmission: document.getElementById('addVehTransmission').value,
      fuel: document.getElementById('addVehFuel').value,
      price: priceNum,
      desc: document.getElementById('addVehDesc').value.trim(),
      collateral: document.getElementById('addVehCollateral').value.trim(),
      terms: document.getElementById('addVehTerms').value.trim(),
      surcharge: document.getElementById('addVehSurcharge').value.trim(),
      cancelMode: mode,
      cancelPolicy: mode === 'store' ? (customPolicy || SYSTEM_CANCEL_POLICY) : SYSTEM_CANCEL_POLICY,
      photos: [...uploadedPhotoUrls],
      addons,
      maintenanceSchedule,
      washSchedule
    };

    const existingVeh = editingVehicleIdx !== null && fleetList[editingVehicleIdx] ? fleetList[editingVehicleIdx] : null;
    const existingPlate = existingVeh?.plate || '';
    const platePrefix = category === 'car' ? '51K' : '59X3';
    const randomPlate = `${platePrefix}-${Math.floor(100 + Math.random() * 899)}.${Math.floor(10 + Math.random() * 89)}`;
    const plateForApi = existingPlate || randomPlate;

    // Đồng bộ lên Backend MySQL (POST /vehicles hoặc PATCH /vehicles/{dbId})
    let dbSyncedVeh = null;
    const apiBase = (window.CONFIG && window.CONFIG.API_BASE_URL)
      ? window.CONFIG.API_BASE_URL.replace(/\/+$/, '')
      : 'http://127.0.0.1:8000/api';
    const token = window.AuthRBAC && typeof window.AuthRBAC.getToken === 'function' ? window.AuthRBAC.getToken() : '';
    const activeStoreId = Number(
      (window.AuthRBAC && typeof window.AuthRBAC.getActiveStoreId === 'function' ? window.AuthRBAC.getActiveStoreId() : 0) ||
      existingVeh?.store_id ||
      1
    );
    const reverseStatusMap = { 'Sẵn sàng': 'AVAILABLE', 'Đang thuê': 'RENTED', 'Đang vệ sinh': 'CLEANING', 'Bảo dưỡng': 'MAINTENANCE' };

    if (token && !String(token).startsWith('demo_')) {
      try {
        const apiBody = {
          store_id: activeStoreId,
          vehicle_type: category === 'car' ? 'CAR' : 'MOTORBIKE',
          plate_number: plateForApi,
          brand: brand || 'RideHub',
          model: vehName,
          transmission_type: payload.transmission || 'Số tự động',
          fuel_type: payload.fuel || 'Điện',
          seats: category === 'car' ? 5 : 2,
          price_per_day: priceNum,
          current_status: reverseStatusMap[payload.status] || 'AVAILABLE',
          description: payload.desc || '',
          is_active: true,
        };
        const endpoint = existingVeh?.dbId ? `${apiBase}/vehicles/${existingVeh.dbId}` : `${apiBase}/vehicles`;
        const method = existingVeh?.dbId ? 'PATCH' : 'POST';
        const res = await fetch(endpoint, {
          method,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` },
          credentials: 'include',
          body: JSON.stringify(apiBody),
        });
        if (res.ok) {
          dbSyncedVeh = await res.json();
        }
      } catch (_) {}
    }

    let savedVeh = null;
    if (existingVeh) {
      fleetList[editingVehicleIdx] = {
        ...existingVeh,
        ...payload,
        ...(dbSyncedVeh?.id ? { dbId: dbSyncedVeh.id, store_id: dbSyncedVeh.store_id, plate: dbSyncedVeh.plate_number || plateForApi } : {}),
      };
      savedVeh = fleetList[editingVehicleIdx];
      showToast(`Đã cập nhật xe ${payload.name} (hãng ${brand})${dbSyncedVeh?.id ? ' lên DB' : ''} và đồng bộ lịch!`);
    } else {
      savedVeh = {
        id: dbSyncedVeh?.id ? `db_${dbSyncedVeh.id}` : ('v_' + Date.now()),
        ...(dbSyncedVeh?.id ? { dbId: dbSyncedVeh.id, store_id: dbSyncedVeh.store_id } : {}),
        plate: dbSyncedVeh?.plate_number || plateForApi,
        status: payload.status || 'Sẵn sàng',
        alertText: formatSchAlert(payload),
        ...payload
      };
      fleetList.unshift(savedVeh);
      showToast(`Đã thêm xe ${payload.name} (${brand})${dbSyncedVeh?.id ? ' vào DB' : ' vào kho'} và đồng bộ lịch!`);
    }

    syncVehicleSchedulesToCalendar(savedVeh);
    editingVehicleIdx = null;
    localStorage.setItem(FLEET_KEY, JSON.stringify(fleetList));
    renderFleet();
    addModal.classList.remove('is-open');
  });

  // Đóng mở modal
  document.getElementById('openAddVehicleBtn')?.addEventListener('click', prepareAddVehicleModal);
  document.getElementById('closeAddVehModalBtn')?.addEventListener('click', () => addModal.classList.remove('is-open'));
  document.getElementById('closeDetailModalBtn')?.addEventListener('click', () => detailModal.classList.remove('is-open'));

  // Đổi chế độ chính sách hủy
  document.querySelectorAll('input[name="cancelPolicyMode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const isStore = radio.value === 'store';
      document.getElementById('addVehSystemCancelPreview').hidden = isStore;
      document.getElementById('addVehCustomCancelBox').hidden = !isStore;
    });
  });

  // Khởi chạy hiển thị bảng lần đầu

  // ======================================================================
  // 8. CẤU HÌNH SỐ KM VƯỢT & GIAO XE TẬN NƠI CHO CHỦ CỬA HÀNG
  // ======================================================================
  const policyModal = document.getElementById('storePolicyModal');
  const POLICY_STORAGE_KEY = _vmScopeKey('ridehub_store_delivery_policy');

  function loadStorePolicy() {
    try {
      const raw = localStorage.getItem(POLICY_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      motoKmLimit: 150,
      motoOverKmFee: 2000,
      carKmLimit: 250,
      carOverKmFee: 3500,
      maxRadius: 25,
      baseKm: 3,
      baseFee: 20000,
      perKm: 8000
    };
  }

  function openStorePolicyModal() {
    const p = loadStorePolicy();
    document.getElementById('cfgMotoKmLimit').value = p.motoKmLimit || 150;
    document.getElementById('cfgMotoOverKmFee').value = Number(p.motoOverKmFee || 2000).toLocaleString('vi-VN');
    document.getElementById('cfgCarKmLimit').value = p.carKmLimit || 250;
    document.getElementById('cfgCarOverKmFee').value = Number(p.carOverKmFee || 3500).toLocaleString('vi-VN');
    document.getElementById('cfgMaxDeliveryRadius').value = p.maxRadius || 25;
    document.getElementById('cfgBaseDeliveryKm').value = p.baseKm || 3;
    document.getElementById('cfgBaseDeliveryFee').value = Number(p.baseFee || 20000).toLocaleString('vi-VN');
    document.getElementById('cfgDeliveryPerKm').value = Number(p.perKm || 8000).toLocaleString('vi-VN');
    policyModal?.classList.add('is-open');
  }

  document.getElementById('openStorePolicyModalBtn')?.addEventListener('click', openStorePolicyModal);
  document.getElementById('closeStorePolicyModalBtn')?.addEventListener('click', () => policyModal?.classList.remove('is-open'));
  document.getElementById('cancelStorePolicyBtn')?.addEventListener('click', () => policyModal?.classList.remove('is-open'));

  document.getElementById('storePolicyForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const policy = {
      motoKmLimit: Number(document.getElementById('cfgMotoKmLimit').value) || 150,
      motoOverKmFee: Number(document.getElementById('cfgMotoOverKmFee').value.replace(/\D/g, '')) || 2000,
      carKmLimit: Number(document.getElementById('cfgCarKmLimit').value) || 250,
      carOverKmFee: Number(document.getElementById('cfgCarOverKmFee').value.replace(/\D/g, '')) || 3500,
      maxRadius: Number(document.getElementById('cfgMaxDeliveryRadius').value) || 25,
      baseKm: Number(document.getElementById('cfgBaseDeliveryKm').value) || 3,
      baseFee: Number(document.getElementById('cfgBaseDeliveryFee').value.replace(/\D/g, '')) || 20000,
      perKm: Number(document.getElementById('cfgDeliveryPerKm').value.replace(/\D/g, '')) || 8000
    };

    localStorage.setItem(POLICY_STORAGE_KEY, JSON.stringify(policy));
    policyModal?.classList.remove('is-open');
    showToast('Đã lưu cấu hình Phí vượt KM & Biểu phí giao xe của cửa hàng thành công!');
  });

  // Đồng bộ cấu hình cửa hàng trực tiếp trên giao diện
  function initInlineStorePolicy() {
    const p = loadStorePolicy();
    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    setVal('inlineMotoKmLimit', p.motoKmLimit || 150);
    setVal('inlineMotoKmFee', Number(p.motoOverKmFee || 2000).toLocaleString('vi-VN'));
    setVal('inlineCarKmLimit', p.carKmLimit || 250);
    setVal('inlineCarKmFee', Number(p.carOverKmFee || 3500).toLocaleString('vi-VN'));
    setVal('inlineDeliveryRadius', p.maxRadius || 25);
    setVal('inlineDeliveryBaseFee', Number(p.baseFee || 20000).toLocaleString('vi-VN'));

    document.getElementById('saveInlineStorePolicyBtn')?.addEventListener('click', () => {
      const getNum = (id, def) => {
        const el = document.getElementById(id);
        return el ? (Number(String(el.value).replace(/\D/g, '')) || def) : def;
      };
      const policy = {
        motoKmLimit: getNum('inlineMotoKmLimit', 150),
        motoOverKmFee: getNum('inlineMotoKmFee', 2000),
        carKmLimit: getNum('inlineCarKmLimit', 250),
        carOverKmFee: getNum('inlineCarKmFee', 3500),
        maxRadius: getNum('inlineDeliveryRadius', 25),
        baseKm: 3,
        baseFee: getNum('inlineDeliveryBaseFee', 20000),
        perKm: 8000
      };
      localStorage.setItem(POLICY_STORAGE_KEY, JSON.stringify(policy));
      showToast('Đã lưu cấu hình Số KM vượt & Phí giao xe thành công!');
    });
  }

  initInlineStorePolicy();
  fleetList.forEach((v) => {
    if (v.maintenanceSchedule?.date || v.washSchedule?.date) {
      syncVehicleSchedulesToCalendar(v);
    }
  });
  renderFleet();
  syncFleetFromBackend();

  window.addEventListener('storage', (ev) => {
    if (!ev.key || ev.key === FLEET_KEY || ev.key === ORDERS_KEY) {
      fleetList = getFleet();
      renderFleet();
    }
  });
})();