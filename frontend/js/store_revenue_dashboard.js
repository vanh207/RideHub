/* ==========================================================================
   RideHub / GreenRide — Dashboard Cửa Hàng & Báo Cáo Doanh Thu (JavaScript)
   Xử lý biểu đồ doanh thu theo Ngày/Tháng, thẻ KPI, bộ lọc, bảng đối soát
   và Tự động kết nối Backend FastAPI (/api/stores/{store_id}/revenue/report)
   ========================================================================== */

(function (global) {
  'use strict';

  // Cấu hình URL Backend FastAPI (tương thích port 8000 hoặc Live Server)
  const API_BASE_URL = window.CONFIG?.API_BASE_URL || 'http://127.0.0.1:8000/api';
  let PLATFORM_FEE_RATE = 0.10;
  let PLATFORM_FEE_PERCENT = 10;

  function applyPlatformFeePercent(percent) {
    const value = Number(percent);
    if (!Number.isFinite(value) || value < 0 || value > 100) return;
    PLATFORM_FEE_PERCENT = value;
    PLATFORM_FEE_RATE = value / 100;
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
  }

  // =========================================================================
  // DỮ LIỆU MẪU (MOCK DATA FALLBACK KHI CHƯA KẾT NỐI SERVER)
  // =========================================================================

  // 1. Doanh thu theo ngày (Tháng 11/2026)
  const DAILY_REVENUE_DATA = [
    { label: '01/11', day: 1, car: 1200000, scooter: 750000, trips: 3 },
    { label: '02/11', day: 2, car: 1800000, scooter: 920000, trips: 4 },
    { label: '03/11', day: 3, car: 1500000, scooter: 840000, trips: 3 },
    { label: '04/11', day: 4, car: 900000, scooter: 600000, trips: 2 },
    { label: '05/11', day: 5, car: 2100000, scooter: 1100000, trips: 5 },
    { label: '06/11', day: 6, car: 1650000, scooter: 890000, trips: 4 },
    { label: '07/11', day: 7, car: 2400000, scooter: 1350000, trips: 5 },
    { label: '08/11', day: 8, car: 2700000, scooter: 1500000, trips: 6 },
    { label: '09/11', day: 9, car: 1950000, scooter: 1050000, trips: 4 },
    { label: '10/11', day: 10, car: 1400000, scooter: 800000, trips: 3 },
    { label: '11/11', day: 11, car: 1850000, scooter: 980000, trips: 4 },
    { label: '12/11', day: 12, car: 2200000, scooter: 1150000, trips: 5 },
    { label: '13/11', day: 13, car: 2600000, scooter: 1400000, trips: 6 },
    { label: '14/11', day: 14, car: 3100000, scooter: 1650000, trips: 7 },
    { label: '15/11', day: 15, car: 2250000, scooter: 1400000, trips: 5 } // Hôm nay
  ];

  // 2. Doanh thu theo 12 tháng (Năm 2026)
  const MONTHLY_REVENUE_DATA = [
    { label: 'T1', month: 1, car: 18500000, scooter: 12000000, trips: 42 },
    { label: 'T2', month: 2, car: 22000000, scooter: 14500000, trips: 48 }, // Tết Nguyên đán
    { label: 'T3', month: 3, car: 19800000, scooter: 13200000, trips: 45 },
    { label: 'T4', month: 4, car: 25400000, scooter: 16800000, trips: 56 }, // Lễ 30/4
    { label: 'T5', month: 5, car: 23100000, scooter: 15400000, trips: 52 },
    { label: 'T6', month: 6, car: 28900000, scooter: 18600000, trips: 63 }, // Mùa hè
    { label: 'T7', month: 7, car: 31500000, scooter: 19800000, trips: 68 },
    { label: 'T8', month: 8, car: 27600000, scooter: 17200000, trips: 59 },
    { label: 'T9', month: 9, car: 24500000, scooter: 15800000, trips: 54 },
    { label: 'T10', month: 10, car: 26800000, scooter: 17000000, trips: 58 },
    { label: 'T11', month: 11, car: 28217000, scooter: 20433000, trips: 58 }, // Tháng hiện tại
    { label: 'T12', month: 12, car: 34000000, scooter: 22000000, trips: 75 }  // Dự phóng Tết dương
  ];

  // 3. Top 5 xe sinh lời nhất — biển số đồng bộ DEFAULT_FLEET trong store_operations.js
  const TOP_VEHICLES = [
    { name: 'VinFast VF 5 Plus',   plate: '51K-889.92', days: 18, revenue: 16500000, rate: 90, type: 'Ô tô'   },
    { name: 'VinFast Feliz S',     plate: '59A-123.45', days: 24, revenue: 9800000,  rate: 95, type: 'Xe máy' },
    { name: 'Dat Bike Weaver++',   plate: '59B-987.65', days: 20, revenue: 8650000,  rate: 86, type: 'Xe máy' },
    { name: 'VinFast Klara S',     plate: '59C-456.78', days: 18, revenue: 7200000,  rate: 78, type: 'Xe máy' },
    { name: 'Mazda 3 Luxury 2023', plate: '51H-998.11', days: 15, revenue: 5950000,  rate: 72, type: 'Ô tô'   }
  ];

  // 4. Danh sách giao dịch đối soát — đồng bộ hoàn toàn với DEFAULT_ORDERS (store-orders.js)
  // Phí nền tảng = 10% tổng; Net = 90% tổng
  let TRANSACTIONS = [
    // --- Đơn từ danh sách store-orders (đã duyệt / hoàn tất) ---
    {
      id: 'RH-8842',
      date: '14/11/2026 08:00',
      vehicle: 'VinFast Feliz S',
      customer: 'Nguyễn Văn An',
      total: 320000,
      platformFee: 32000,
      net: 288000,
      deposit: 'Miễn cọc eKYC',
      status: 'pending_settle',
      statusText: 'Chờ duyệt đơn'
    },
    {
      id: 'RH-8845',
      date: '15/11/2026 09:00',
      vehicle: 'VinFast VF 5 Plus',
      customer: 'Trần Thanh Bình',
      total: 1875000,
      platformFee: 187500,
      net: 1687500,
      deposit: '562.500đ (VietQR)',
      status: 'pending_settle',
      statusText: 'Chờ duyệt đơn'
    },
    {
      id: 'RH-8835',
      date: '13/11/2026 10:00',
      vehicle: 'Dat Bike Weaver++',
      customer: 'Lê Kim Chi',
      total: 240000,
      platformFee: 24000,
      net: 216000,
      deposit: '72.000đ (Đang giữ)',
      status: 'holding_deposit',
      statusText: 'Đang giữ cọc'
    },
    {
      id: 'RH-8820',
      date: '14/11/2026 09:00',
      vehicle: 'VinFast Klara S',
      customer: 'Hoàng Minh Trí',
      total: 180000,
      platformFee: 18000,
      net: 162000,
      deposit: 'Miễn cọc eKYC',
      status: 'settled',
      statusText: 'Đã giải ngân VietQR'
    },
    {
      id: 'RH-8812',
      date: '10/11/2026 07:00',
      vehicle: 'Mazda 3 Luxury 2023',
      customer: 'Phạm Quốc Hùng',
      total: 2250000,
      platformFee: 225000,
      net: 2025000,
      deposit: '5.000.000đ (Đã hoàn)',
      status: 'settled',
      statusText: 'Đã giải ngân VietQR'
    },
    // --- Lịch sử giao dịch trước đó ---
    {
      id: 'RH-8805',
      date: '12/11/2026 12:00',
      vehicle: 'VinFast VF 5 Plus',
      customer: 'Bùi Gia Huy',
      total: 1250000,
      platformFee: 125000,
      net: 1125000,
      deposit: '500.000đ (Đã hoàn)',
      status: 'settled',
      statusText: 'Đã giải ngân VietQR'
    },
    {
      id: 'RH-8810',
      date: '12/11/2026 16:40',
      vehicle: 'Dat Bike Weaver++',
      customer: 'Võ Thanh Tùng',
      total: 440000,
      platformFee: 44000,
      net: 396000,
      deposit: '300.000đ (Đã hoàn)',
      status: 'settled',
      statusText: 'Đã giải ngân VietQR'
    },
    {
      id: 'RH-8815',
      date: '13/11/2026 09:10',
      vehicle: 'VinFast Feliz S',
      customer: 'Đặng Tuấn Kiệt',
      total: 320000,
      platformFee: 32000,
      net: 288000,
      deposit: 'Miễn cọc eKYC',
      status: 'settled',
      statusText: 'Đã giải ngân VietQR'
    }
  ];

  // Trạng thái hiện tại của Dashboard
  let currentViewMode = 'daily'; // 'daily' hoặc 'monthly'
  let currentCategoryFilter = 'all'; // 'all', 'scooter', 'car'
  let currentSearchQuery = '';
  let currentPayoutFilter = 'all';

  // =========================================================================
  // SEED localStorage — đồng bộ dữ liệu mẫu ra localStorage để store_operations
  // và store-orders đọc cùng nguồn dữ liệu khi chưa có API
  // =========================================================================
  const ORDERS_STORAGE_KEY = 'ridehub_store_orders_v1';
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
    seedOrdersToLocalStorage(); // Đồng bộ dữ liệu mẫu trước khi render
    initCountUpAnimation();
    renderRevenueChart();
    renderTopVehiclesTable();
    renderTransactionsTable();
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
  function renderRevenueChart() {
    const svg = document.getElementById('revenueChartSvg');
    if (!svg) return;

    const data = currentViewMode === 'daily' ? DAILY_REVENUE_DATA : MONTHLY_REVENUE_DATA;
    const filter = currentCategoryFilter;

    // Cập nhật tiêu đề biểu đồ
    const titleEl = document.getElementById('chartTitle');
    const subtitleEl = document.getElementById('chartSubtitle');
    if (titleEl) {
      titleEl.textContent = currentViewMode === 'daily'
        ? 'Biểu đồ doanh thu theo Ngày — Tháng 11/2026'
        : 'Biểu đồ doanh thu 12 Tháng — Năm 2026';
    }
    if (subtitleEl) {
      subtitleEl.textContent = currentViewMode === 'daily'
        ? 'Rê chuột hoặc chạm vào từng cột/điểm để xem chi tiết doanh thu xe máy, ô tô điện và số cuốc hoàn tất.'
        : 'Phân tích xu hướng tăng trưởng doanh thu theo từng tháng trong năm 2026.';
    }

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
    const barWidth = Math.max(14, Math.min(36, stepX * 0.58));
    const trendPoints = [];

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

      // Nhãn trục X
      svgHtml += `
        <text x="${centerX}" y="${height - padding.bottom + 22}" fill="#475569" font-size="11.5" font-weight="700" text-anchor="middle" font-family="Plus Jakarta Sans">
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
      trendPoints.forEach((pt) => {
        svgHtml += `
          <circle class="chart-point" cx="${pt.x}" cy="${pt.y}" r="4" fill="#ffffff" stroke="#f59e0b" stroke-width="2.5" 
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
        <div>🚗 Ô tô: <strong>${car}</strong></div>
        <div>🛵 Xe máy: <strong>${scooter}</strong></div>
        <div style="margin-top:2px;color:#86efac;">💰 Tổng thu: <strong>${total}</strong></div>
        <div style="font-size:11px;color:#cbd5e1;">📋 Hoàn tất: <strong>${trips} cuốc</strong></div>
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

    let html = '';
    TOP_VEHICLES.forEach((v, index) => {
      html += `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="width:20px;height:20px;border-radius:50%;background:${index === 0 ? '#16a34a' : 'var(--bg-surface-soft)'};color:${index === 0 ? '#fff' : 'var(--text-secondary)'};font-weight:800;font-size:11px;display:grid;place-items:center;">
                ${index + 1}
              </span>
              <div>
                <strong style="color:var(--text-primary);display:block;">${v.name}</strong>
                <span style="font-size:11.5px;color:var(--text-muted);">${v.plate} • ${v.type}</span>
              </div>
            </div>
          </td>
          <td><strong>${v.days}</strong> ngày</td>
          <td><strong style="color:var(--green-700);">${v.revenue.toLocaleString('vi-VN')}đ</strong></td>
          <td>
            <span class="status-badge status-badge--available" style="font-size:11px;">
              ${v.rate}%
            </span>
          </td>
        </tr>
      `;
    });
    tbody.innerHTML = html;
  }

  // =========================================================================
  // 5. RENDER BẢNG GIAO DỊCH ĐỐI SOÁT PAYOS VIETQR
  // =========================================================================
  function renderTransactionsTable() {
    const tbody = document.getElementById('transactionTableBody');
    const countEl = document.getElementById('tableRecordCount');
    if (!tbody) return;

    let filtered = getFilteredTransactions();

    if (countEl) {
      countEl.innerHTML = `Hiển thị <strong>${filtered.length}</strong> trên tổng số <strong>${TRANSACTIONS.length}</strong> giao dịch`;
    }

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="10" style="text-align:center;padding:28px;color:var(--text-muted);">
            Không tìm thấy giao dịch đối soát nào phù hợp với bộ lọc.
          </td>
        </tr>
      `;
      return;
    }

    let html = '';
    filtered.forEach((t) => {
      let badgeClass = 'status-badge--settled';
      if (t.status === 'pending_settle') badgeClass = 'status-badge--pending';
      if (t.status === 'holding_deposit') badgeClass = 'status-badge--holding';

      html += `
        <tr>
          <td><strong style="color:var(--green-800);">${t.id}</strong></td>
          <td style="color:var(--text-secondary);font-size:12px;">${t.date}</td>
          <td><strong>${t.vehicle}</strong></td>
          <td>${t.customer}</td>
          <td>${t.total.toLocaleString('vi-VN')}đ</td>
          <td style="color:#dc2626;">-${t.platformFee.toLocaleString('vi-VN')}đ</td>
          <td><strong style="color:var(--green-700);">${t.net.toLocaleString('vi-VN')}đ</strong></td>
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
    });

    tbody.innerHTML = html;
  }

  // =========================================================================
  // 6. GẮN CÁC SỰ KIỆN TƯƠNG TÁC
  // =========================================================================
  function bindEventListeners() {
    // 1. Chuyển đổi chế độ xem: Theo Ngày vs Theo Tháng
    const dailyBtn = document.getElementById('viewDailyBtn');
    const monthlyBtn = document.getElementById('viewMonthlyBtn');

    if (dailyBtn && monthlyBtn) {
      dailyBtn.addEventListener('click', () => {
        currentViewMode = 'daily';
        dailyBtn.classList.add('is-active');
        monthlyBtn.classList.remove('is-active');
        renderRevenueChart();
        loadRevenueDataFromBackend(1, 'day');
      });

      monthlyBtn.addEventListener('click', () => {
        currentViewMode = 'monthly';
        monthlyBtn.classList.add('is-active');
        dailyBtn.classList.remove('is-active');
        renderRevenueChart();
        loadRevenueDataFromBackend(1, 'month');
      });
    }

    // 2. Lọc theo khoảng thời gian nhanh
    const quickFilters = document.querySelectorAll('#dateQuickFilters .btn');
    quickFilters.forEach((btn) => {
      btn.addEventListener('click', () => {
        quickFilters.forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        const range = btn.dataset.range;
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
        renderRevenueChart();
      });
    });

    // 3. Lọc theo loại phương tiện (Ô tô vs Xe máy)
    const catFilter = document.getElementById('vehicleCategoryFilter');
    if (catFilter) {
      catFilter.addEventListener('change', (e) => {
        currentCategoryFilter = e.target.value;
        renderRevenueChart();
      });
    }

    // 4. Tìm kiếm trong bảng giao dịch
    const searchInput = document.getElementById('transactionSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        currentSearchQuery = e.target.value.trim();
        renderTransactionsTable();
      });
    }

    // 5. Lọc trạng thái PayOS trong bảng
    const statusSelect = document.getElementById('payoutStatusFilter');
    if (statusSelect) {
      statusSelect.addEventListener('change', (e) => {
        currentPayoutFilter = e.target.value;
        renderTransactionsTable();
      });
    }

    // 6. Mở và đóng Modal Rút tiền PayOS
    const openPayoutBtn = document.getElementById('openPayoutModalBtn');
    const closePayoutBtn = document.getElementById('closePayoutModalBtn');
    const payoutModal = document.getElementById('payoutModal');
    const withdrawAllBtn = document.getElementById('withdrawAllBtn');
    const payoutInput = document.getElementById('payoutAmountInput');
    const confirmPayoutBtn = document.getElementById('confirmPayoutBtn');

    if (openPayoutBtn && payoutModal) {
      openPayoutBtn.addEventListener('click', () => {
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
        payoutInput.value = '43785000';
      });
    }

    if (confirmPayoutBtn && payoutModal) {
      confirmPayoutBtn.addEventListener('click', () => {
        const val = parseInt(payoutInput.value || '0', 10);
        if (val < 100000) {
          showToast('⚠️ Số tiền rút tối thiểu là 100.000 VNĐ.');
          return;
        }
        payoutModal.classList.remove('is-open');
        showToast(`✅ Đã gửi yêu cầu rút ${val.toLocaleString('vi-VN')}đ qua PayOS VietQR!`);
      });
    }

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
      // 1. Lọc theo trạng thái giải ngân
      if (currentPayoutFilter !== 'all' && t.status !== currentPayoutFilter) {
        return false;
      }
      // 2. Lọc theo từ khóa tìm kiếm (mã đơn, xe, tên khách)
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
      showToast('⚠️ Không có giao dịch nào phù hợp để xuất báo cáo!');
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

    showToast(`✅ Đã xuất báo cáo ${listToExport.length} giao dịch thành công!`);
  }

  // =========================================================================
  // 7.1 ĐỒNG BỘ DỮ LIỆU ĐƠN THỰC TẾ TỪ CÁC TRANG CÓ LIÊN QUAN (FALLBACK SYNC)
  // =========================================================================
  function loadTransactionsFromRelatedPages() {
    let collectedOrders = [];

    // Nguồn A: Trang Quản lý đơn hàng cửa hàng (store-orders.html)
    try {
      const rawStoreOrders = localStorage.getItem('ridehub_store_orders_v1');
      if (rawStoreOrders) {
        const storeOrders = JSON.parse(rawStoreOrders);
        if (Array.isArray(storeOrders) && storeOrders.length > 0) {
          storeOrders.forEach((o) => {
            const total = Number(o.total || 0);
            const fee = Math.round(total * PLATFORM_FEE_RATE);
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

            collectedOrders.push({
              id: o.id || `RH-${o.booking_id || '0001'}`,
              date: o.schedule ? o.schedule.split('→')[0].trim() : (o.created_at || 'Hôm nay'),
              vehicle: o.vehicle || (o.vehicleName || 'Xe điện RideHub'),
              customer: o.customer || (o.customerName || 'Khách thuê'),
              total: total,
              platformFee: fee,
              net: net,
              deposit: typeof o.deposit === 'number' ? `${o.deposit.toLocaleString('vi-VN')}đ` : (o.collateral || o.deposit || 'Miễn cọc eKYC'),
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
            const bId = b.booking_code || `RH-${b.id || '0001'}`;
            // Tránh trùng đơn đã lấy từ Nguồn A
            if (collectedOrders.some((item) => item.id === bId)) return;

            const total = Number(b.total_amount || b.total || b.pricing?.total_amount || 0);
            const fee = Math.round(total * PLATFORM_FEE_RATE);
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

    return collectedOrders.length > 0 ? collectedOrders : null;
  }

  // =========================================================================
  // 8. KẾT NỐI API BACKEND FASTAPI (TỰ ĐỘNG ĐỒNG BỘ DỮ LIỆU THẬT)
  // =========================================================================
  async function loadRevenueDataFromBackend(storeId = 1, period = 'day') {
    try {
      // Tự động nhận diện store_id của tài khoản chủ xe đang đăng nhập
      try {
        const userRaw = localStorage.getItem('ridehub_current_user') || localStorage.getItem('ridehub_user');
        if (userRaw) {
          const u = JSON.parse(userRaw);
          if (u.store_id) storeId = u.store_id;
          else if (u.storeId) storeId = u.storeId;
        }
      } catch (_) {}
      storeId = storeId || 1;

      const token = localStorage.getItem('ridehub_token') || localStorage.getItem('access_token');
      const headers = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      // 1. Gọi API Báo cáo Doanh thu tổng quan (KPI + Biểu đồ + Top xe)
      let backendReportLoaded = false;
      try {
        const response = await fetch(`${API_BASE_URL}/stores/${storeId}/revenue/report?period=${period}&limit_top_vehicles=5`, {
          method: 'GET',
          headers: headers
        });

        if (response.ok) {
          const resData = await response.json();
          console.log('✅ Đã nhận dữ liệu doanh thu từ Backend:', resData);

          // 1.1 Cập nhật các thẻ KPI tổng doanh thu, cuốc xe
          if (resData.summary) {
            applyPlatformFeePercent(resData.summary.platform_fee_percent);
            const gross = Number(resData.summary.total_revenue || 0);
            const fee = Number(
              resData.summary.platform_fee_amount ??
                Math.round(gross * PLATFORM_FEE_RATE)
            );
            const net = Number(
              resData.summary.net_revenue ?? (gross - fee)
            );

            const grossEl = document.getElementById('statGrossRevenue');
            if (grossEl) {
              grossEl.dataset.countupStopped = '1';
              grossEl.textContent = gross.toLocaleString('vi-VN') + 'đ';
            }

            const netRevEl = document.getElementById('statNetRevenue');
            if (netRevEl) {
              netRevEl.dataset.countupStopped = '1';
              netRevEl.textContent = net.toLocaleString('vi-VN') + 'đ';
            }

            const feeEl = document.getElementById('statPlatformFee');
            if (feeEl) feeEl.textContent = fee.toLocaleString('vi-VN') + 'đ';

            const ordersEl = document.getElementById('statCompletedTrips');
            if (ordersEl) {
              ordersEl.dataset.countupStopped = '1';
              ordersEl.textContent = (resData.summary.completed_orders || 0) + ' cuốc';
            }

            const avgEl = document.getElementById('statAov');
            if (avgEl) avgEl.textContent = Number(resData.summary.avg_order_value || 0).toLocaleString('vi-VN') + 'đ';
            backendReportLoaded = true;
          }

          // 1.2 Cập nhật Biểu đồ doanh thu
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

            if (period === 'day') {
              DAILY_REVENUE_DATA.splice(0, DAILY_REVENUE_DATA.length, ...mappedData);
            } else {
              MONTHLY_REVENUE_DATA.splice(0, MONTHLY_REVENUE_DATA.length, ...mappedData);
            }
            renderRevenueChart();
          }

          // 1.3 Cập nhật danh sách Top xe thuê nhiều nhất
          if (resData.top_vehicles && resData.top_vehicles.length > 0) {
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

      // 2. NGUỒN 1: Lấy danh sách đơn xe thực tế từ Backend Database
      let realOrdersFound = false;
      try {
        const ordersRes = await fetch(`${API_BASE_URL}/bookings/store/orders?page=1&page_size=50`, {
          method: 'GET',
          headers: headers
        });
        if (ordersRes.ok) {
          const ordersData = await ordersRes.json();
          if (ordersData.orders && ordersData.orders.length > 0) {
            const realTransactions = ordersData.orders.map((o) => {
              const total = o.pricing?.total_amount || 0;
              const fee = Math.round(total * PLATFORM_FEE_RATE);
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

      // 3. NGUỒN 2: Nếu Backend chưa có hoặc offline -> Tự động đồng bộ từ các trang liên quan (store-orders.html & booking.html)
      if (!realOrdersFound) {
        const relatedOrders = loadTransactionsFromRelatedPages();
        if (relatedOrders && relatedOrders.length > 0) {
          TRANSACTIONS = relatedOrders;
          renderTransactionsTable();
          realOrdersFound = true;

          // Nếu chưa có số liệu KPI từ API thì tính toán trực tiếp từ các đơn thực tế này
          if (!backendReportLoaded) {
            const validOrders = TRANSACTIONS.filter((t) => t.status === 'settled');
            const gross = validOrders.reduce((acc, t) => acc + (t.total || 0), 0);
            const fee = Math.round(gross * PLATFORM_FEE_RATE);
            const net = gross - fee;

            const grossEl = document.getElementById('statGrossRevenue');
            if (grossEl) {
              grossEl.dataset.countupStopped = '1';
              grossEl.textContent = gross.toLocaleString('vi-VN') + 'đ';
            }

            const netRevEl = document.getElementById('statNetRevenue');
            if (netRevEl) {
              netRevEl.dataset.countupStopped = '1';
              netRevEl.textContent = net.toLocaleString('vi-VN') + 'đ';
            }

            const feeEl = document.getElementById('statPlatformFee');
            if (feeEl) feeEl.textContent = fee.toLocaleString('vi-VN') + 'đ';

            const ordersEl = document.getElementById('statCompletedTrips');
            if (ordersEl) {
              ordersEl.dataset.countupStopped = '1';
              ordersEl.textContent = validOrders.length + ' cuốc';
            }

            const avgEl = document.getElementById('statAov');
            const avg = validOrders.length > 0 ? Math.round(gross / validOrders.length) : 0;
            if (avgEl) avgEl.textContent = avg.toLocaleString('vi-VN') + 'đ';
          }
        }
      }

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
    toast.innerHTML = `<span>🔔</span> <span>${message}</span>`;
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
    showToast(`🧾 Biên lai ${tx.id}: Thực nhận ${Number(tx.net || 0).toLocaleString('vi-VN')}đ (${tx.statusText})`);
  };

  // Tự động khởi chạy khi DOM sẵn sàng
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initDashboard();
      loadRevenueDataFromBackend(1, currentViewMode);
    });
  } else {
    initDashboard();
    loadRevenueDataFromBackend(1, currentViewMode);
  }

})(window);