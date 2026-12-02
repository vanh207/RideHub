(function () {
  'use strict';

  // 1. Trạng thái ngày/tháng đang chọn (Dựa trên thời gian thực tế của hệ thống)
  const realNow = new Date();
  let calYear = realNow.getFullYear();
  let calMonth = realNow.getMonth(); // 0-indexed: 0 = Tháng 1, 10 = Tháng 11
  let calSelectedKey = `${calYear}-${pad2(calMonth + 1)}-${pad2(realNow.getDate())}`;
  const todayKey = `${calYear}-${pad2(calMonth + 1)}-${pad2(realNow.getDate())}`;
  let currentMode = 'month'; // 'month' hoặc 'week'

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function parseLocalDateKey(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function showToast(msg) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.style.cssText = 'background:#0f172a;color:#ffffff;padding:12px 20px;border-radius:12px;font-size:13.5px;font-weight:700;box-shadow:0 10px 25px rgba(0,0,0,0.2);margin-bottom:8px;display:flex;align-items:center;gap:8px;';
    toast.innerHTML = `<span>${msg}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.25s ease';
      setTimeout(() => toast.remove(), 250);
    }, 3200);
  }

  // Dữ liệu mẫu chuẩn trạm xe GreenRide
  const mockOrders = [
    {
      id: 'RH-8842',
      vehicle: 'VinFast Feliz S (Xe máy điện)',
      customer: 'Nguyễn Văn An',
      phone: '0901234567',
      schedule: '28/11/2026 08:00 → 30/11/2026 18:00 (2 ngày)',
      delivery: 'Giao xe tận nơi · 120 Nguyễn Huệ, Q.1',
      status: 'approved'
    },
    {
      id: 'RH-8845',
      vehicle: 'VinFast VF 5 Plus (Ô tô điện)',
      customer: 'Trần Thanh Bình',
      phone: '0901000002',
      schedule: '29/11/2026 09:00 → 01/12/2026 18:00 (2.5 ngày)',
      delivery: 'Nhận tại bãi xe · GreenRide Q.1',
      status: 'pending'
    },
    {
      id: 'RH-8835',
      vehicle: 'Dat Bike Weaver++ (Xe máy điện)',
      customer: 'Lê Kim Chi',
      phone: '0901000003',
      schedule: '27/11/2026 10:00 → 29/11/2026 12:00 (2 ngày)',
      delivery: 'Giao xe tận nơi · 45 Lê Lợi, Q.1',
      status: 'approved'
    },
    {
      id: 'RH-8820',
      vehicle: 'VinFast Klara S (Xe máy điện)',
      customer: 'Hoàng Minh Trí',
      phone: '0901000004',
      schedule: '29/11/2026 09:00 → 30/11/2026 09:00 (1 ngày)',
      delivery: 'Nhận tại cửa hàng · GreenRide Q.1',
      status: 'approved'
    }
  ];

  function _vsScopeKey(base) {
    return (window.AuthRBAC && typeof window.AuthRBAC.getStoreScopedKey === 'function')
      ? window.AuthRBAC.getStoreScopedKey(base)
      : base;
  }
  function _vsIsDefaultStore() {
    return (window.AuthRBAC && typeof window.AuthRBAC.isDefaultDemoStore === 'function')
      ? window.AuthRBAC.isDefaultDemoStore()
      : true;
  }
  function _vsStoreMatches(item) {
    if (!item) return false;
    const mySid = window.AuthRBAC?.getActiveStoreId?.();
    const bSid = item.store_id || item.storeId;
    if (bSid !== undefined && bSid !== null && String(bSid).trim() !== '') {
      return mySid ? Number(bSid) === Number(mySid) : (_vsIsDefaultStore() && Number(bSid) === 1);
    }
    return _vsIsDefaultStore();
  }

  // Thu thập toàn bộ đơn hàng thực tế từ các nguồn dữ liệu hệ thống (tách riêng từng cửa hàng)
  function getRealOrders() {
    let list = [];
    const scopedOrdersKey = _vsScopeKey('ridehub_store_orders_v1');

    // Nguồn 1: Quản lý đơn hàng cửa hàng
    try {
      const raw1 = localStorage.getItem(scopedOrdersKey) || (_vsIsDefaultStore() ? localStorage.getItem('ridehub_store_orders_v1') : null);
      if (raw1) {
        const p1 = JSON.parse(raw1);
        if (Array.isArray(p1)) list.push(...p1);
      }
    } catch (_) {}

    // Nguồn 2: Đơn đặt xe từ khách hàng (booking.html & vehicles.html) thuộc đúng cửa hàng này
    try {
      const raw2 = localStorage.getItem('ridehub_customer_bookings');
      if (raw2) {
        const p2 = JSON.parse(raw2);
        if (Array.isArray(p2)) {
          p2.forEach(item => {
            if (!_vsStoreMatches(item)) return;
            const id = item.order_code || item.id;
            if (!list.some(x => (x.id === id || x.order_code === id))) {
              list.push(item);
            }
          });
        }
      }
    } catch (_) {}

    // Nguồn 3: Đặt xe hệ thống DB mock thuộc đúng cửa hàng này
    try {
      const raw3 = localStorage.getItem('ridehub_bookings_db');
      if (raw3) {
        const p3 = JSON.parse(raw3);
        if (Array.isArray(p3)) {
          p3.forEach(item => {
            if (!_vsStoreMatches(item)) return;
            const id = item.booking_code || `RH-${item.id}`;
            if (!list.some(x => x.id === id)) list.push(item);
          });
        }
      }
    } catch (_) {}

    if (list.length === 0) return _vsIsDefaultStore() ? mockOrders : [];
    return list;
  }

  // 2. BẢN ĐỒ TỔNG HỢP SỰ KIỆN THEO NGÀY (Giao xe, Trả xe, Bảo dưỡng)
  function getCalendarEventsMap() {
    const map = {};
    const seenSourceKeys = new Set();
    const addEv = (dateKey, ev) => {
      if (!dateKey) return;
      if (ev.sourceKey) {
        const dedupe = dateKey + '|' + ev.sourceKey;
        if (seenSourceKeys.has(dedupe)) return;
        seenSourceKeys.add(dedupe);
      }
      if (!map[dateKey]) map[dateKey] = [];
      map[dateKey].push(ev);
    };

    const activeOrders = getRealOrders().filter((o) => {
      const st = String(o?.status || '').toLowerCase();
      return st !== 'cancelled' && st !== 'rejected';
    });
    activeOrders.forEach((o) => {
      const rawVeh = o.vehicle || o.vehicle_name || o.vehicleName || 'Xe RideHub';
      const vehShort = String(rawVeh).split('(')[0].trim() || 'Xe thuê';
      const code = o.order_code || o.id || 'RH-8800';
      const cust = o.customer || o.customerName || o.customer_name || 'Khách thuê';
      const phone = o.phone || '0909123456';
      const addr = o.delivery || o.deliveryAddress || o.delivery_address || o.pickupAddress || 'Tại cửa hàng';
      const stLower = String(o.status || '').toLowerCase();
      const isApproved = ['approved', 'paid', 'completed', 'in_progress', 'rented', 'handover_done'].includes(stLower);

      let startD = null;
      let endD = null;

      // 1. Phân tích từ start_time / end_time ISO
      if (o.start_time) {
        const dt = new Date(o.start_time);
        if (!isNaN(dt.getTime())) {
          startD = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
        }
      }
      if (o.end_time) {
        const dt = new Date(o.end_time);
        if (!isNaN(dt.getTime())) {
          endD = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
        }
      }

      // 2. Phân tích chuỗi schedule (hỗ trợ cả DD/MM/YYYY lẫn DD/MM)
      const sched = o.schedule || o.scheduleText || '';
      if (!startD || !endD) {
        const dateMatches = sched.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/g) || [];
        if (dateMatches[0]) {
          const parts = dateMatches[0].split('/');
          const d = pad2(parts[0]);
          const m = pad2(parts[1]);
          const y = parts[2] ? parts[2] : calYear;
          startD = `${y}-${m}-${d}`;
        }
        if (dateMatches[1]) {
          const parts = dateMatches[1].split('/');
          const d = pad2(parts[0]);
          const m = pad2(parts[1]);
          const y = parts[2] ? parts[2] : calYear;
          endD = `${y}-${m}-${d}`;
        }
      }

      // 3. Fallback createdAt
      if (!startD) {
        const cd = o.createdAtMs ? new Date(o.createdAtMs) : new Date();
        startD = `${cd.getFullYear()}-${pad2(cd.getMonth() + 1)}-${pad2(cd.getDate())}`;
      }
      if (!endD) {
        const ed = new Date(parseLocalDateKey(startD));
        ed.setDate(ed.getDate() + 2);
        endD = `${ed.getFullYear()}-${pad2(ed.getMonth() + 1)}-${pad2(ed.getDate())}`;
      }

      // Thêm sự kiện Giao xe
      addEv(startD, {
        type: 'pickup',
        vehicleKey: vehShort.toLowerCase(),
        label: `Giao: ${vehShort}`,
        title: `#${code} · Giao xe ${rawVeh}`,
        detail: `Khách: ${cust} (${phone}) · ${addr}`,
        time: '08:00 - 10:00',
        status: isApproved ? 'Đã duyệt' : 'Chờ duyệt'
      });

      // Thêm các ngày đang thuê xe giữa ngày giao & ngày trả
      const sdObj = parseLocalDateKey(startD);
      const edObj = parseLocalDateKey(endD);
      if (!isNaN(sdObj.getTime()) && !isNaN(edObj.getTime()) && edObj > sdObj) {
        const curDay = new Date(sdObj);
        curDay.setDate(curDay.getDate() + 1);
        let guard = 0;
        while (curDay < edObj && guard < 31) {
          guard++;
          const midKey = `${curDay.getFullYear()}-${pad2(curDay.getMonth() + 1)}-${pad2(curDay.getDate())}`;
          addEv(midKey, {
            type: 'renting',
            vehicleKey: vehShort.toLowerCase(),
            label: `Thuê: ${vehShort}`,
            title: `#${code} · Đang thuê ${rawVeh}`,
            detail: `Khách: ${cust} (${phone}) · Đang trong hành trình thuê`,
            time: 'Cả ngày',
            status: isApproved ? 'Đang thuê' : 'Giữ lịch'
          });
          curDay.setDate(curDay.getDate() + 1);
        }
      }

      // Thêm sự kiện Nhận lại xe
      addEv(endD, {
        type: 'return',
        vehicleKey: vehShort.toLowerCase(),
        label: `Trả: ${vehShort}`,
        title: `#${code} · Nhận lại ${rawVeh}`,
        detail: `Khách: ${cust} · Kiểm tra & hoàn tất đơn`,
        time: '18:00 - 20:00',
        status: isApproved ? 'Đã lên lịch' : 'Chờ duyệt'
      });
    });

    // Nạp lịch Bảo dưỡng & Rửa xe trực tiếp từ danh sách xe trong kho (ridehub_store_fleet_v2 theo cửa hàng)
    try {
      const scopedFleetKey = _vsScopeKey('ridehub_store_fleet_v2');
      const rawFleet = localStorage.getItem(scopedFleetKey) || (_vsIsDefaultStore() ? localStorage.getItem('ridehub_store_fleet_v2') : null);
      if (rawFleet) {
        const fleet = JSON.parse(rawFleet);
        if (Array.isArray(fleet)) {
          fleet.forEach((v) => {
            const vShort = String(v.name || 'Xe').split('(')[0].trim();
            const brandStr = v.brand ? `${v.brand} · ` : '';
            if (v.maintenanceSchedule && v.maintenanceSchedule.date) {
              addEv(v.maintenanceSchedule.date, {
                sourceKey: `fleet_${v.id}_maint`,
                vehicleKey: vShort.toLowerCase(),
                type: 'maint',
                label: `Bảo dưỡng: ${vShort}`,
                title: `Bảo dưỡng xe · ${brandStr}${v.name}`,
                detail: v.maintenanceSchedule.note || 'Bảo dưỡng kỹ thuật định kỳ',
                time: v.maintenanceSchedule.time || '09:00 - 11:30',
                status: 'Đã lên lịch'
              });
            }
            if (v.washSchedule && v.washSchedule.date) {
              addEv(v.washSchedule.date, {
                sourceKey: `fleet_${v.id}_wash`,
                vehicleKey: vShort.toLowerCase(),
                type: 'wash',
                label: `Rửa xe: ${vShort}`,
                title: `Rửa xe & Vệ sinh · ${brandStr}${v.name}`,
                detail: v.washSchedule.note || 'Rửa xe, vệ sinh nội thất & kiểm tra sạch sẽ',
                time: v.washSchedule.time || '14:00 - 15:30',
                status: 'Đã lên lịch'
              });
            }
          });
        }
      }
    } catch (_) {}

    // Nạp thêm các lịch bảo dưỡng / rửa xe / chặn xe lưu trong localStorage
    try {
      const scopedSchKey = _vsScopeKey('ridehub_custom_schedules');
      const customRaw = localStorage.getItem(scopedSchKey) || (_vsIsDefaultStore() ? localStorage.getItem('ridehub_custom_schedules') : null);
      if (customRaw) {
        const customList = JSON.parse(customRaw);
        if (Array.isArray(customList)) {
          customList.forEach(cs => {
            if (cs.dateKey) {
              addEv(cs.dateKey, {
                sourceKey: cs.sourceKey || undefined,
                vehicleKey: String(cs.title || cs.label || '').toLowerCase(),
                type: cs.type || 'maint',
                label: cs.label || (cs.type === 'wash' ? 'Rửa xe' : 'Bảo dưỡng'),
                title: cs.title || 'Lịch bảo dưỡng xe',
                detail: cs.detail || 'Kiểm tra kỹ thuật định kỳ',
                time: cs.time || '09:00 - 17:00',
                status: cs.status || 'Đã lên lịch'
              });
            }
          });
        }
      }
    } catch (_) {}

    // Nạp sự kiện từ Backend FastAPI (nếu đã kết nối)
    if (window.__backendScheduleEvents && Array.isArray(window.__backendScheduleEvents)) {
      window.__backendScheduleEvents.forEach(be => {
        if (be.start_time) {
          const dt = new Date(be.start_time);
          if (!isNaN(dt.getTime())) {
            const dKey = `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
            const sType = (be.schedule_type || 'maint').toLowerCase();
            addEv(dKey, {
              type: sType === 'rental' ? 'pickup' : sType === 'wash' ? 'wash' : 'maint',
              label: `${sType === 'rental' ? 'Giao' : sType === 'wash' ? 'Rửa xe' : 'Bảo dưỡng'}: ${be.vehicle_name || 'Xe'}`,
              title: be.title || `#${be.id} · ${be.vehicle_name}`,
              detail: be.description || 'Lịch trình hệ thống tự động đối soát',
              time: '09:00 - 12:00',
              status: be.status || 'Đã lên lịch'
            });
          }
        }
      });
    }

    return map;
  }

  // 3. RENDER LỊCH THÁNG (MONTH VIEW)
  function renderMonthView() {
    const grid = document.getElementById('calGrid');
    const titleEl = document.getElementById('calMonthTitle');
    const subTitleEl = document.getElementById('calSubTitle');
    if (!grid || !titleEl) return;

    titleEl.textContent = `Tháng ${calMonth + 1} / ${calYear}`;
    if (subTitleEl) subTitleEl.textContent = 'Theo dõi lịch giao xe, nhận lại xe và bảo dưỡng theo ngày';

    const evMap = getCalendarEventsMap();
    const firstDay = new Date(calYear, calMonth, 1).getDay(); // 0 = Chủ nhật, 1 = T2
    const offset = (firstDay + 6) % 7; // Mon = 0 .. Sun = 6
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();

    let html = '';
    for (let i = 0; i < offset; i++) {
      html += '<div class="rh-cal-cell is-empty"></div>';
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${calYear}-${pad2(calMonth + 1)}-${pad2(day)}`;
      const evs = evMap[key] || [];
      const pills = evs
        .slice(0, 2)
        .map((ev) => `<span class="rh-cal-pill rh-cal-pill--${ev.type}">${ev.label}</span>`)
        .join('');
      const more =
        evs.length > 2
          ? `<span class="rh-cal-more">+${evs.length - 2}</span>`
          : '';

      const isSel = key === calSelectedKey;
      const isTod = key === todayKey;

      html += `
        <button type="button" class="rh-cal-cell ${isSel ? 'is-selected' : ''} ${isTod ? 'is-today' : ''}" data-cal-date="${key}">
          <span class="rh-cal-day">${day}</span>
          <div class="rh-cal-dots">${pills}${more}</div>
        </button>
      `;
    }

    grid.innerHTML = html;
    grid.querySelectorAll('[data-cal-date]').forEach((cell) => {
      cell.addEventListener('click', () => {
        calSelectedKey = cell.dataset.calDate;
        renderMonthView();
      });
    });

    renderSelectedDayEvents(evMap);
    updateScheduleKpis(evMap);
  }

  // 4. RENDER LỊCH TUẦN (WEEK VIEW GRID - 7 NGÀY)
  function renderWeekView() {
    const weekGrid = document.getElementById('weekGrid');
    const titleEl = document.getElementById('calMonthTitle');
    const subTitleEl = document.getElementById('calSubTitle');
    if (!weekGrid || !titleEl) return;

    const selDate = parseLocalDateKey(calSelectedKey);
    const dayOfWeek = selDate.getDay();
    const diffToMon = (dayOfWeek + 6) % 7;
    const monDate = new Date(selDate);
    monDate.setDate(selDate.getDate() - diffToMon);

    const sunDate = new Date(monDate);
    sunDate.setDate(monDate.getDate() + 6);

    titleEl.textContent = `Tuần: ${pad2(monDate.getDate())}/${pad2(monDate.getMonth() + 1)} → ${pad2(sunDate.getDate())}/${pad2(sunDate.getMonth() + 1)}/${sunDate.getFullYear()}`;
    if (subTitleEl) subTitleEl.textContent = 'Theo dõi phân bổ lịch xe theo các ngày trong tuần';

    const evMap = getCalendarEventsMap();
    const weekdaysName = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

    let html = '';
    for (let i = 0; i < 7; i++) {
      const d = new Date(monDate);
      d.setDate(monDate.getDate() + i);
      const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      const evs = evMap[key] || [];
      const evsHtml = evs.length
        ? evs
            .map(
              (ev) => `
            <div class="week-ev-card ${ev.type}">
              <strong style="color:var(--text-primary);display:block;margin-bottom:2px;">${ev.label}</strong>
              <span style="font-size:10px;color:var(--text-muted);">${ev.time}</span>
            </div>
          `
            )
            .join('')
        : '<span style="font-size:11px;color:var(--text-muted);text-align:center;margin-top:24px;">Trống lịch</span>';

      const isSel = key === calSelectedKey;
      const isTod = key === todayKey;

      html += `
        <div class="week-day-col ${isSel ? 'is-active' : ''} ${isTod ? 'is-today' : ''}" data-week-date="${key}">
          <div class="week-day-header">
            <div class="week-day-title">${weekdaysName[i]}</div>
            <div class="week-day-num">${pad2(d.getDate())}</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;flex:1;">
            ${evsHtml}
          </div>
        </div>
      `;
    }

    weekGrid.innerHTML = html;
    weekGrid.querySelectorAll('[data-week-date]').forEach((col) => {
      col.addEventListener('click', () => {
        calSelectedKey = col.dataset.weekDate;
        renderWeekView();
      });
    });

    renderSelectedDayEvents(evMap);
    updateScheduleKpis(evMap);
  }

  // 5. RENDER CHI TIẾT CÁC LỊCH XE TRONG NGÀY (CỘT PHẢI)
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
      listEl.innerHTML =
        '<div style="text-align:center;padding:32px 14px;color:var(--text-muted);font-size:13px;background:var(--bg-surface-soft);border-radius:14px;">Không có lịch giao nhận hay bảo dưỡng nào trong ngày này.</div>';
      return;
    }

    listEl.innerHTML = evs
      .map(
        (ev) => `
        <div class="event-detail-card" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:10px;box-shadow:0 2px 8px rgba(0,0,0,0.03);">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;margin-bottom:4px;">
            <strong style="font-size:13.5px;color:var(--text-primary);min-width:0;overflow-wrap:anywhere;">${ev.title}</strong>
            <span class="rh-cal-pill rh-cal-pill--${ev.type}" style="flex-shrink:0;">${ev.status}</span>
          </div>
          <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.45;margin-bottom:6px;">${ev.detail}</div>
          <div style="font-size:11.5px;color:#16a34a;font-weight:700;">⏰ Thời gian dự kiến: ${ev.time}</div>
        </div>
      `
      )
      .join('');
  }

  // Cập nhật thanh KPI tổng quan theo dữ liệu thực tế
  function updateScheduleKpis(evMap) {
    const todayEvs = evMap[todayKey] || [];
    const pickupsToday = todayEvs.filter(e => e.type === 'pickup').length;
    const returnsToday = todayEvs.filter(e => e.type === 'return').length;

    // Đếm số ca bảo dưỡng + rửa xe và xung đột lịch trong tháng
    let totalMaintWash = 0;
    let totalConflicts = 0;
    const monthPrefix = `${calYear}-${pad2(calMonth + 1)}`;
    Object.keys(evMap).forEach(k => {
      if (k.startsWith(monthPrefix)) {
        const dayEvs = evMap[k];
        totalMaintWash += dayEvs.filter(e => e.type === 'maint' || e.type === 'wash').length;
        const rentalVehs = new Set(dayEvs.filter(e => e.type === 'pickup' || e.type === 'renting').map(e => e.vehicleKey).filter(Boolean));
        dayEvs.forEach(e => {
          if ((e.type === 'maint' || e.type === 'wash') && e.vehicleKey && rentalVehs.has(e.vehicleKey)) {
            totalConflicts++;
          }
        });
      }
    });

    const kpiVals = document.querySelectorAll('.kpi-metric-card .kpi-value');
    if (kpiVals.length >= 4) {
      kpiVals[0].textContent = `${pickupsToday} lượt`;
      kpiVals[1].textContent = `${returnsToday} lượt`;
      kpiVals[2].textContent = `${totalMaintWash} lịch`;
      kpiVals[3].textContent = `${totalConflicts}`;
    }
  }

  // Kết nối Backend FastAPI lấy lịch xe trực tiếp theo store_id đang đăng nhập
  async function fetchBackendSchedules() {
    try {
      const apiBase = (window.CONFIG && window.CONFIG.API_BASE_URL)
        ? window.CONFIG.API_BASE_URL.replace(/\/+$/, '')
        : 'http://127.0.0.1:8000/api';
      const token = window.AuthRBAC && typeof window.AuthRBAC.getToken === 'function' ? window.AuthRBAC.getToken() : '';
      const storeId = (window.AuthRBAC && typeof window.AuthRBAC.getActiveStoreId === 'function' ? window.AuthRBAC.getActiveStoreId() : null)
        || (_vsIsDefaultStore() ? 1 : 0);
      if (!storeId) return;
      const res = await fetch(`${apiBase}/vehicle-schedules?store_id=${storeId}&view_mode=${currentMode}`, {
        headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.events && Array.isArray(data.events) && data.events.length > 0) {
          window.__backendScheduleEvents = data.events;
          if (currentMode === 'month') renderMonthView();
          else renderWeekView();
        }
      }
    } catch (_) {}
  }

  // 6. GẮN SỰ KIỆN ĐIỀU HƯỚNG & MODAL
  function initCalendarEvents() {
    const prevBtn = document.getElementById('calPrevBtn');
    const nextBtn = document.getElementById('calNextBtn');
    const todayBtn = document.getElementById('calTodayBtn');
    const viewMonthBtn = document.getElementById('viewMonthBtn');
    const viewWeekBtn = document.getElementById('viewWeekBtn');
    const monthViewWrapper = document.getElementById('monthViewWrapper');
    const weekViewWrapper = document.getElementById('weekViewWrapper');

    function refreshView() {
      if (currentMode === 'month') {
        renderMonthView();
      } else {
        renderWeekView();
      }
    }

    // Nút lùi tháng / tuần
    prevBtn?.addEventListener('click', () => {
      if (currentMode === 'month') {
        calMonth -= 1;
        if (calMonth < 0) {
          calMonth = 11;
          calYear -= 1;
        }
      } else {
        const cur = parseLocalDateKey(calSelectedKey);
        cur.setDate(cur.getDate() - 7);
        calSelectedKey = `${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}-${pad2(cur.getDate())}`;
      }
      refreshView();
    });

    // Nút tiến tháng / tuần
    nextBtn?.addEventListener('click', () => {
      if (currentMode === 'month') {
        calMonth += 1;
        if (calMonth > 11) {
          calMonth = 0;
          calYear += 1;
        }
      } else {
        const cur = parseLocalDateKey(calSelectedKey);
        cur.setDate(cur.getDate() + 7);
        calSelectedKey = `${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}-${pad2(cur.getDate())}`;
      }
      refreshView();
    });

    // Nút về ngày hiện tại
    todayBtn?.addEventListener('click', () => {
      const n = new Date();
      calYear = n.getFullYear();
      calMonth = n.getMonth();
      calSelectedKey = `${calYear}-${pad2(calMonth + 1)}-${pad2(n.getDate())}`;
      refreshView();
    });

    // Chuyển sang chế độ Tháng
    viewMonthBtn?.addEventListener('click', () => {
      currentMode = 'month';
      viewMonthBtn.className = 'btn btn-primary';
      viewWeekBtn.className = 'btn btn-soft';
      monthViewWrapper.removeAttribute('hidden');
      weekViewWrapper.setAttribute('hidden', '');
      renderMonthView();
      fetchBackendSchedules();
    });

    // Chuyển sang chế độ Tuần
    viewWeekBtn?.addEventListener('click', () => {
      currentMode = 'week';
      viewWeekBtn.className = 'btn btn-primary';
      viewMonthBtn.className = 'btn btn-soft';
      weekViewWrapper.removeAttribute('hidden');
      monthViewWrapper.setAttribute('hidden', '');
      renderWeekView();
      fetchBackendSchedules();
    });

    // Modal Thêm lịch xe / Ca bảo dưỡng
    const openAddModalBtn = document.getElementById('openAddScheduleModalBtn');
    const closeAddModalBtn = document.getElementById('closeAddScheduleModalBtn');
    const cancelAddModalBtn = document.getElementById('btnCancelAddSch');
    const addModal = document.getElementById('addScheduleModal');
    const addForm = document.getElementById('addScheduleForm');
    const dateInput = document.getElementById('schDateInput');

    function populateModalVehicleSelect() {
      const sel = document.getElementById('schVehicleSelect');
      if (!sel) return;
      try {
        const scopedFleetKey = _vsScopeKey('ridehub_store_fleet_v2');
        const raw = localStorage.getItem(scopedFleetKey) || (_vsIsDefaultStore() ? localStorage.getItem('ridehub_store_fleet_v2') : null);
        if (raw) {
          const fleet = JSON.parse(raw);
          if (Array.isArray(fleet) && fleet.length > 0) {
            sel.innerHTML = fleet.map((v) => {
              const cat = v.category === 'car' ? 'Ô tô' : 'Xe máy';
              const brandPrefix = v.brand ? `${v.brand} · ` : '';
              const label = `${v.name} (${brandPrefix}${cat})`;
              return `<option value="${label.replace(/"/g, '&quot;')}">${label}</option>`;
            }).join('');
          }
        }
      } catch (_) {}
    }

    if (openAddModalBtn && addModal) {
      openAddModalBtn.addEventListener('click', () => {
        populateModalVehicleSelect();
        if (dateInput) dateInput.value = calSelectedKey;
        addModal.style.display = 'flex';
      });
    }

    const closeModal = () => { if (addModal) addModal.style.display = 'none'; };
    closeAddModalBtn?.addEventListener('click', closeModal);
    cancelAddModalBtn?.addEventListener('click', closeModal);

    addForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      const veh = document.getElementById('schVehicleSelect').value;
      const type = document.getElementById('schTypeSelect').value;
      const dateVal = document.getElementById('schDateInput').value;
      const timeVal = document.getElementById('schTimeInput').value.trim();
      const stVal = document.getElementById('schStatusSelect').value;
      const titleVal = document.getElementById('schTitleInput').value.trim();
      const typePrefix = type === 'pickup' ? 'Giao' : type === 'return' ? 'Trả' : type === 'wash' ? 'Rửa xe' : 'Bảo dưỡng';

      const newEv = {
        dateKey: dateVal,
        type: type,
        label: `${typePrefix}: ${veh.split('(')[0].trim()}`,
        title: `${titleVal} · ${veh}`,
        detail: `Lịch do trạm tạo: ${titleVal} · ${stVal}`,
        time: timeVal,
        status: stVal
      };

      try {
        const scopedSchKey = _vsScopeKey('ridehub_custom_schedules');
        const customRaw = localStorage.getItem(scopedSchKey);
        const customList = customRaw ? JSON.parse(customRaw) : [];
        customList.push(newEv);
        localStorage.setItem(scopedSchKey, JSON.stringify(customList));
      } catch (_) {}

      showToast(`Đã lưu lịch xe "${newEv.title}" vào ngày ${dateVal}!`);
      closeModal();
      calSelectedKey = dateVal;
      refreshView();
    });
  }

  // Khởi động khi tải xong trang
  function bootSchedule() {
    initCalendarEvents();
    renderMonthView();
    fetchBackendSchedules();
    window.addEventListener('storage', (ev) => {
      if (
        !ev.key ||
        ev.key === 'ridehub_store_fleet_v2' ||
        ev.key === 'ridehub_custom_schedules' ||
        ev.key === 'ridehub_store_orders_v1' ||
        ev.key === 'ridehub_customer_bookings' ||
        ev.key === 'ridehub_bookings_db'
      ) {
        if (currentMode === 'month') renderMonthView();
        else renderWeekView();
      }
    });
    window.addEventListener('focus', () => {
      if (currentMode === 'month') renderMonthView();
      else renderWeekView();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootSchedule);
  } else {
    bootSchedule();
  }
})();