(function (global) {
  'use strict';

  function isDemoMode(search) {
    return new URLSearchParams(String(search || '').replace(/^\?/, '')).get('demo') === '1';
  }

  function safeImageUrl(value) {
    if (!value) return null;
    try {
      const base = global.location?.origin || 'http://localhost';
      const url = new URL(String(value), base);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
    } catch {
      return null;
    }
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[character]);
  }

  function normalizeVehicle(item) {
    const type = String(item.vehicle_type || '').toUpperCase() === 'CAR' ? 'car' : 'moto';
    const transmission = {
      AUTOMATIC: 'Số tự động',
      MANUAL: 'Số sàn',
      SEMI_AUTOMATIC: 'Bán tự động',
    }[String(item.transmission_type || '').toUpperCase()] || item.transmission_type || 'Chưa cập nhật';
    const fuel = {
      GASOLINE: 'Xăng',
      PETROL: 'Xăng',
      DIESEL: 'Dầu',
      ELECTRIC: 'Điện',
      HYBRID: 'Hybrid',
    }[String(item.fuel_type || '').toUpperCase()] || item.fuel_type || 'Chưa cập nhật';
    const city = item.store?.city || item.city || '';
    const name = [item.brand, item.model].filter(Boolean).join(' ').trim();
    const image = safeImageUrl(item.primary_image_url);

    return {
      id: String(item.id),
      name: name || `Xe #${item.id}`,
      brand: item.brand || '',
      type,
      category: type === 'car' ? 'Ô tô' : 'Xe máy',
      transmission,
      fuel,
      seats: item.seats ? `${item.seats} chỗ` : 'Chưa cập nhật',
      price: Number(item.price_per_day) || 0,
      rating: '—',
      trips: '',
      address: city || 'Địa chỉ chưa được cung cấp',
      city,
      photos: image ? [image] : [],
      description: item.description || '',
      status: item.is_available === true
        ? 'Sẵn sàng'
        : item.is_available === false
          ? 'Không khả dụng'
          : 'Chưa kiểm tra lịch',
      is_available: item.is_available,
      storeId: item.store?.id || item.store_id || null,
    };
  }

  function formatScheduleTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (part) => String(part).padStart(2, '0');
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function scheduleRangeToIso(schedule, now = new Date()) {
    if (!schedule) return null;
    const parts = String(schedule).split('→').map((part) => part.trim());
    const pattern = /^(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})$/;
    const start = parts[0]?.match(pattern);
    const end = parts[1]?.match(pattern);
    if (parts.length !== 2 || !start || !end) {
      throw new Error('Lịch thuê không đúng định dạng. Vui lòng chọn lại bằng nút Lịch.');
    }

    const dateFor = (match, year) => {
      const [, day, month, hour, minute] = match;
      const date = new Date(year, Number(month) - 1, Number(day), Number(hour), Number(minute));
      if (
        date.getFullYear() !== year ||
        date.getMonth() !== Number(month) - 1 ||
        date.getDate() !== Number(day) ||
        date.getHours() !== Number(hour) ||
        date.getMinutes() !== Number(minute)
      ) {
        throw new Error('Ngày hoặc giờ thuê xe không hợp lệ.');
      }
      return date;
    };

    let startYear = now.getFullYear();
    let startDate = dateFor(start, startYear);
    if (startDate < now) {
      startYear += 1;
      startDate = dateFor(start, startYear);
    }

    let endYear = startYear;
    if (
      Number(end[2]) < Number(start[2]) ||
      (Number(end[2]) === Number(start[2]) && Number(end[1]) < Number(start[1]))
    ) {
      endYear += 1;
    }
    const endDate = dateFor(end, endYear);
    if (endDate <= startDate) {
      throw new Error('Thời gian trả xe phải sau thời gian nhận xe.');
    }

    const toLocalIso = (date) => {
      const pad = (value) => String(value).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
    };
    return { start_time: toLocalIso(startDate), end_time: toLocalIso(endDate) };
  }

  function mapBookingToTrip(booking, now = Date.now()) {
    const status = String(booking.status || '').toUpperCase();
    let phase = 'upcoming';
    if (['CANCELLED', 'CANCELED', 'REJECTED'].includes(status)) phase = 'cancelled';
    else if (['COMPLETED', 'SETTLED'].includes(status)) phase = 'completed';
    else if (['IN_PROGRESS', 'ACTIVE', 'HANDED_OVER', 'PENDING_SETTLEMENT'].includes(status)) phase = 'ongoing';

    const start = booking.start_time ? new Date(booking.start_time).getTime() : NaN;
    const end = booking.end_time ? new Date(booking.end_time).getTime() : NaN;
    const deadline = phase === 'upcoming' ? start : phase === 'ongoing' ? end : NaN;
    const remainingSec = Number.isFinite(deadline)
      ? Math.max(0, Math.floor((deadline - now) / 1000))
      : 0;
    const startText = formatScheduleTime(booking.start_time);
    const endText = formatScheduleTime(booking.end_time);

    return {
      id: String(booking.order_code || `RH-${booking.id}`),
      bookingId: Number(booking.id),
      vehicleId: String(booking.vehicle_id),
      vehicle: booking.vehicle_name || `Xe #${booking.vehicle_id}`,
      specs: booking.vehicle_specs || '',
      vehicleType: booking.vehicle_type || '',
      schedule: startText && endText ? `${startText} → ${endText}` : 'Lịch thuê chưa được cung cấp',
      deliveryMode: booking.delivery_mode || 'Chưa có thông tin giao nhận',
      address: booking.delivery_address || 'Địa chỉ chưa được cung cấp',
      totalNum: Number(booking.total_amount ?? booking.rental_amount) || 0,
      depositNum: Number(booking.deposit_amount) || 0,
      phase,
      status,
      remainingSec,
      cancelReason: booking.cancel_reason || '',
      settled: phase === 'completed',
      reviewed: Boolean(booking.reviewed),
    };
  }

  function getApiBase() {
    return global.CONFIG?.API_BASE_URL
      ? global.CONFIG.API_BASE_URL.replace(/\/+$/, '')
      : 'http://127.0.0.1:8000/api';
  }

  function getToken() {
    return global.AuthRBAC?.getToken?.() ||
      global.localStorage?.getItem('ridehub_token') ||
      global.localStorage?.getItem('ridehub_auth_token') ||
      '';
  }

  async function requestJson(path, options = {}) {
    const headers = new Headers(options.headers || {});
    headers.set('Accept', 'application/json');
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);

    const response = await global.fetch(`${getApiBase()}${path}`, {
      ...options,
      headers,
      credentials: 'include',
    });
    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        throw new Error(`API trả về dữ liệu không hợp lệ (HTTP ${response.status}).`);
      }
    }
    if (!response.ok) {
      const detail = payload?.detail || payload?.message;
      throw new Error(typeof detail === 'string' ? detail : `Yêu cầu API thất bại (HTTP ${response.status}).`);
    }
    return payload;
  }

  const apiData = {
    isDemoMode,
    mapSearchVehicle: normalizeVehicle,
    mapVehicleDetail: normalizeVehicle,
    mapBookingToTrip,
    scheduleRangeToIso,
    escapeHtml,
    getApiBase,
    requestJson,
  };
  global.RideHubApiData = apiData;
  if (typeof module !== 'undefined' && module.exports) module.exports = apiData;
})(typeof window !== 'undefined' ? window : globalThis);
