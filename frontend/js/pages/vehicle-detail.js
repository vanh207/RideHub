(function () {
  'use strict';

  const data = window.RideHubData;
  if (!data) return;

  const params = new URLSearchParams(window.location.search);
  const vehicleId = params.get('id');
  const scheduleParam = params.get('schedule');
  const IS_DEMO_MODE = window.RideHubApiData.isDemoMode(window.location.search);
  let vehicle = IS_DEMO_MODE ? data.getVehicleById(vehicleId) : null;

  let picker = null;
  let owner = null;
  let deliveryFee = 0;
  let currentDays = 3;
  let selectedDepositType = 'CASH'; // 'CASH' | 'VEHICLE_PLEDGE'

  function byId(id) {
    return document.getElementById(id);
  }

  function toast(message, isError) {
    if (window.showRideHubToast) window.showRideHubToast(message, isError);
  }

  function getDescription(currentVehicle) {
    if (!IS_DEMO_MODE) return currentVehicle.description || 'Chủ xe chưa cung cấp mô tả phương tiện.';
    if (currentVehicle.type === 'car') {
      return 'Xe ô tô bảo dưỡng định kỳ chính hãng, nội thất sạch sẽ, vận hành êm ái phù hợp đi phố và đường dài.';
    }
    return 'Xe chạy êm, tiết kiệm năng lượng, đã kiểm tra phanh và lốp trước mỗi chuyến đi.';
  }

  function getAmenities(currentVehicle) {
    if (!IS_DEMO_MODE) return '';
    if (currentVehicle.type === 'car') {
      return '<span class="meta-chip">Bluetooth</span><span class="meta-chip">Camera lùi</span><span class="meta-chip">GPS</span><span class="meta-chip">Cổng USB</span>';
    }
    return '<span class="meta-chip">Cốp rộng</span><span class="meta-chip">2 nón bảo hiểm</span><span class="meta-chip">Áo mưa</span><span class="meta-chip">Khóa Smartkey</span>';
  }

  function getCollateral(currentVehicle) {
    if (!IS_DEMO_MODE) return 'Chi tiết tiền cọc và thế chấp sẽ được xác nhận trong bước đặt xe.';
    if (currentVehicle.type === 'car') {
      return '3.000.000đ tiền mặt hoặc xe máy kèm cà vẹt gốc (miễn nếu eKYC Đạt).';
    }
    return '500.000đ tiền cọc giữ xe (hoặc miễn thế chấp khi eKYC Đạt).';
  }

  function showNotFound() {
    byId('detailNotFound').hidden = false;
    byId('detailContent').hidden = true;
  }

  function renderDetailGallery(v) {
    const photos = IS_DEMO_MODE && data.getVehiclePhotos
      ? data.getVehiclePhotos(v)
      : (Array.isArray(v.photos) ? v.photos.slice() : []);
    if (!photos.length) photos.push('assets/logo-rh.png');
    const imgBox = byId('detailImageBox');
    const thumbStrip = byId('detailThumbnailsStrip');
    let currentIdx = 0;

    function updateActivePhoto(idx) {
      if (!photos.length) return;
      currentIdx = (idx + photos.length) % photos.length;
      const currentItem = photos[currentIdx];

      const mainImg = byId('detailMainImg');
      const counter = byId('detailPhotoCounter');
      if (mainImg) {
        mainImg.style.opacity = '0.3';
        setTimeout(() => {
          mainImg.src = currentItem;
          mainImg.style.opacity = '1';
        }, 80);
      }

      if (counter) {
        counter.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg> ${currentIdx + 1} / ${photos.length} ảnh`;
      }

      if (thumbStrip) {
        const thumbs = thumbStrip.querySelectorAll('.veh-thumb-item');
        thumbs.forEach((t, i) => {
          if (i === currentIdx) {
            t.classList.add('is-active');
            t.style.borderColor = '#16a34a';
            t.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
          } else {
            t.classList.remove('is-active');
            t.style.borderColor = 'transparent';
          }
        });
      }
    }

    const isMulti = photos.length > 1;
    const initialSrc = photos[0];

    imgBox.innerHTML = `
      <img id="detailMainImg" class="veh-gallery-main-img" src="${window.RideHubApiData.escapeHtml(initialSrc)}" alt="${window.RideHubApiData.escapeHtml(v.name)}" style="width:100%;height:100%;object-fit:cover;cursor:zoom-in;transition:opacity .2s ease;" onerror="this.onerror=null;this.src='assets/logo-rh.png';" />
      ${isMulti ? `
        <button type="button" id="detailPrevPhotoBtn" class="veh-gallery-nav-btn veh-gallery-prev" style="position:absolute;top:50%;left:12px;transform:translateY(-50%);width:38px;height:38px;border-radius:50%;background:rgba(255,255,255,0.92);border:none;box-shadow:0 4px 12px rgba(0,0,0,0.15);cursor:pointer;font-size:22px;display:flex;align-items:center;justify-content:center;z-index:5;" aria-label="Ảnh trước">‹</button>
        <button type="button" id="detailNextPhotoBtn" class="veh-gallery-nav-btn veh-gallery-next" style="position:absolute;top:50%;right:12px;transform:translateY(-50%);width:38px;height:38px;border-radius:50%;background:rgba(255,255,255,0.92);border:none;box-shadow:0 4px 12px rgba(0,0,0,0.15);cursor:pointer;font-size:22px;display:flex;align-items:center;justify-content:center;z-index:5;" aria-label="Ảnh kế tiếp">›</button>
      ` : ''}
      <div id="detailPhotoCounter" class="veh-photo-counter-badge" style="position:absolute;top:12px;right:12px;background:rgba(15,23,42,0.72);color:#fff;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;backdrop-filter:blur(4px);display:flex;align-items:center;gap:4px;">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
        1 / ${photos.length} ảnh
      </div>
    `;

    if (thumbStrip) {
      if (photos.length > 1) {
        thumbStrip.style.display = 'flex';
        thumbStrip.innerHTML = photos.map((p, idx) => `
          <div class="veh-thumb-item ${idx === 0 ? 'is-active' : ''}" data-thumb-idx="${idx}" style="flex:0 0 68px;height:54px;border-radius:10px;overflow:hidden;border:2px solid ${idx === 0 ? '#16a34a' : 'transparent'};cursor:pointer;position:relative;background:#e2e8f0;box-sizing:border-box;">
            <img src="${window.RideHubApiData.escapeHtml(p)}" alt="${window.RideHubApiData.escapeHtml(v.name)} #${idx + 1}" style="width:100%;height:100%;object-fit:cover;" onerror="this.onerror=null;this.src='assets/logo-rh.png';" />
            <span style="position:absolute;bottom:2px;right:2px;font-size:9px;padding:1px 3px;border-radius:3px;background:rgba(0,0,0,0.65);color:#fff;font-weight:700;">${idx + 1}</span>
          </div>
        `).join('');

        thumbStrip.querySelectorAll('[data-thumb-idx]').forEach(t => {
          t.addEventListener('click', (e) => {
            e.stopPropagation();
            const idx = Number(t.dataset.thumbIdx);
            updateActivePhoto(idx);
          });
        });
      } else {
        thumbStrip.style.display = 'none';
        thumbStrip.innerHTML = '';
      }
    }

    byId('detailPrevPhotoBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      updateActivePhoto(currentIdx - 1);
    });
    byId('detailNextPhotoBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      updateActivePhoto(currentIdx + 1);
    });
  }

  function renderVehicle() {
    owner = IS_DEMO_MODE
      ? data.getOwnerForVehicle(vehicle)
      : {
          initials: '—',
          name: 'Thông tin cửa hàng chưa được cung cấp',
          rating: '',
          trips: '',
          response: '',
          addr: vehicle.address,
          fleetIds: [],
        };
    document.title = `${vehicle.name} — RideHub`;
    byId('detailBreadcrumbName').textContent = vehicle.name;
    byId('detailTitle').textContent = vehicle.name;
    renderDetailGallery(vehicle);
    byId('detailChips').innerHTML = `
      <span class="meta-chip">${window.RideHubApiData.escapeHtml(vehicle.category === 'motorcycle' || vehicle.category === 'moto' ? 'Xe máy' : vehicle.category === 'car' ? 'Ô tô' : vehicle.category)}</span>
      <span class="meta-chip">${window.RideHubApiData.escapeHtml(vehicle.transmission)}</span>
      <span class="meta-chip">${window.RideHubApiData.escapeHtml(vehicle.fuel)}</span>
      <span class="meta-chip">${window.RideHubApiData.escapeHtml(vehicle.seats)}</span>
    `;
    byId('detailAddress').textContent = vehicle.address;
    byId('detailRating').textContent = IS_DEMO_MODE ? `★ ${vehicle.rating}` : 'Chưa có đánh giá';
    byId('detailTrips').textContent = IS_DEMO_MODE ? vehicle.trips : '';
    byId('detailBasePrice').textContent = data.formatCurrency(vehicle.price);
    byId('detailDesc').textContent = getDescription(vehicle);
    const amenities = getAmenities(vehicle);
    byId('detailAmenities').innerHTML = amenities;
    byId('detailAmenities').hidden = !amenities;
    byId('detailCollateral').textContent = getCollateral(vehicle);
    byId('detailOwnerAvatar').textContent = owner.initials;
    byId('detailOwnerInfo').textContent = owner.name;
    byId('detailOwnerStat').textContent = IS_DEMO_MODE ? `★ ${owner.rating} · ${owner.trips}` : '';
    if (!IS_DEMO_MODE) byId('btnDelivery').hidden = true;
    byId('pickupAddressNote').textContent = `Nhận tại: ${vehicle.address}`;
    renderVehicleAddons(vehicle);
    byId('detailContent').hidden = false;
    byId('detailNotFound').hidden = true;
    if (window.AuthRBAC && typeof window.AuthRBAC.syncGuestVehicleBlur === 'function') {
      window.AuthRBAC.syncGuestVehicleBlur();
    }
  }

  function updateSchedule(payload) {
    currentDays = payload.days;
    byId('detailScheduleInput').value = payload.rangeText;
    byId('detailDurationText').textContent = payload.durationText;
    recalcTotal();
  }

  function recalcTotal() {
    const days = Math.max(1, currentDays);
    let addons = 0;
    document.querySelectorAll('.addon-chk:checked').forEach((checkbox) => {
      const price = Number(checkbox.dataset.price || 0);
      addons += checkbox.dataset.perday === '1' ? price * days : price;
    });
    const total = vehicle.price * days + deliveryFee + addons;
    const deposit = Math.round(total * 0.3);
    byId('detailPriceBreakdown').textContent = `${data.formatCurrency(vehicle.price)} × ${days} ngày + Giao nhận ${data.formatCurrency(deliveryFee)} + Tiện ích ${data.formatCurrency(addons)}`;
    byId('detailTotalPrice').textContent = data.formatCurrency(total);
    byId('detailDeposit').textContent = `Đặt cọc giữ xe 30%: ${data.formatCurrency(deposit)} · Còn lại ${data.formatCurrency(total - deposit)}`;
  }

  // Cấu hình tính toán khoảng cách và phí giao xe theo km
  function getStationCoords() {
    const addr = (vehicle.address || '').toLowerCase();
    if (addr.includes('thủ đức') || addr.includes('võ văn ngân')) return { lat: 10.8510, lng: 106.7720 };
    if (addr.includes('quận 3') || addr.includes('cmt8')) return { lat: 10.7780, lng: 106.6880 };
    if (addr.includes('bình thạnh') || addr.includes('điện biên phủ')) return { lat: 10.8000, lng: 106.7100 };
    if (addr.includes('tân bình') || addr.includes('cộng hòa')) return { lat: 10.8020, lng: 106.6520 };
    return { lat: 10.7769, lng: 106.6996 }; // Mặc định Quận 1: 45 Lý Tự Trọng / 120 Nguyễn Huệ
  }

  function getStoreDeliveryPolicy() {
    try {
      const raw = localStorage.getItem('ridehub_store_delivery_policy');
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { baseKm: 3, baseFee: 20000, perKm: 8000, maxRadius: 25 };
  }

  function calcHaversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  let calculatedDeliveryDistanceKm = 0;
  let calculatedDeliveryFee = 30000;
  let selectedDeliveryAddress = '';

  function calculateAndShowDeliveryFee(destLat, destLng, destAddr) {
    const station = getStationCoords();
    const straightKm = calcHaversineKm(station.lat, station.lng, destLat, destLng);
    const roadKm = Math.max(1, Math.round(straightKm * 1.35 * 10) / 10);
    const policy = getStoreDeliveryPolicy();

    let fee = policy.baseFee || 20000;
    if (roadKm > (policy.baseKm || 3)) {
      fee += Math.round((roadKm - (policy.baseKm || 3)) * (policy.perKm || 8000) / 1000) * 1000;
    }

    calculatedDeliveryDistanceKm = roadKm;
    calculatedDeliveryFee = fee;
    if (destAddr) {
      selectedDeliveryAddress = destAddr;
      try { localStorage.setItem('ridehub_pickup_address', destAddr); } catch (_) {}
    }
    if (byId('btnDelivery')?.classList.contains('btn-primary')) {
      deliveryFee = fee;
      recalcTotal();
    }

    const calcBox = byId('deliveryCalculationBox');
    const kmText = byId('deliveryKmText');
    const feeText = byId('deliveryFeeText');

    if (calcBox && kmText && feeText) {
      calcBox.style.display = 'block';
      kmText.textContent = `${roadKm} km`;
      feeText.textContent = data.formatCurrency(fee);
    }

    // Cập nhật bản đồ nhúng
    const mapWrap = document.getElementById('rhBookingLocationMap');
    if (mapWrap) {
      const qVal = destAddr || (destLat + ',' + destLng);
      const iframe = mapWrap.querySelector('iframe');
      if (iframe) {
        iframe.src = `https://maps.google.com/maps?q=${encodeURIComponent(qVal)}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
      }
      const extLink = document.getElementById('openGoogleMapsExternalLink');
      if (extLink) {
        extLink.href = `https://maps.google.com/?q=${encodeURIComponent(qVal)}`;
      }
    }
  }

  async function searchDeliveryLocation(query) {
    const q = (query || byId('deliveryAddressInput')?.value || '').trim();
    if (!q) {
      toast('Vui lòng nhập địa chỉ cần giao xe!', true);
      return;
    }

    const btn = byId('btnSearchDeliveryLocation');
    const origText = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Đang tìm...'; }

    const resultsBox = byId('deliverySearchResults');
    if (resultsBox) {
      resultsBox.style.display = 'block';
      resultsBox.innerHTML = '<div style="color:var(--text-muted);padding:6px;">Đang tìm vị trí trên bản đồ...</div>';
    }

    try {
      let items = [];
      if (window.RideHubGeoMap && typeof window.RideHubGeoMap.searchVietnamAddress === 'function') {
        items = await window.RideHubGeoMap.searchVietnamAddress(q);
      } else {
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=vi&q=${encodeURIComponent(q)}&countrycodes=vn&limit=5`);
        if (res.ok) items = await res.json();
      }

      if (!items || !items.length) {
        if (resultsBox) resultsBox.innerHTML = '<div style="color:#ef4444;padding:6px;">Không tìm thấy địa chỉ. Vui lòng ghi rõ tên đường, quận, thành phố!</div>';
        return;
      }

      if (resultsBox) {
        resultsBox.innerHTML = items.map((item, idx) => `
          <div class="del-search-result-item" data-idx="${idx}" style="padding:7px 10px;border-radius:8px;cursor:pointer;margin-bottom:4px;border:1px solid #e2e8f0;background:#fff;transition:all .15s ease;">
            <div style="font-weight:700;color:var(--text-primary);font-size:12.5px;">📍 ${item.display_name.split(',')[0]}</div>
            <div style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${item.display_name}</div>
          </div>
        `).join('');

        resultsBox.querySelectorAll('.del-search-result-item').forEach(el => {
          el.addEventListener('click', () => {
            const idx = Number(el.dataset.idx);
            const chosen = items[idx];
            if (chosen) {
              byId('deliveryAddressInput').value = chosen.display_name;
              resultsBox.style.display = 'none';
              calculateAndShowDeliveryFee(Number(chosen.lat), Number(chosen.lon), chosen.display_name);
            }
          });
        });
      }

      const first = items[0];
      if (byId('deliveryAddressInput') && !byId('deliveryAddressInput').value.trim()) {
        byId('deliveryAddressInput').value = first.display_name;
      }
      selectedDeliveryAddress = first.display_name;
      calculateAndShowDeliveryFee(Number(first.lat), Number(first.lon), first.display_name);

    } catch (e) {
      if (resultsBox) resultsBox.innerHTML = '<div style="color:#ef4444;padding:6px;">Lỗi kết nối bản đồ. Bạn vẫn có thể nhập địa chỉ thủ công.</div>';
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = origText; }
    }
  }

  function renderVehicleAddons(v) {
    const addonsList = byId('detailAddonsList');
    const addonsBlock = document.getElementById('detailAddonsBlock');
    if (!addonsList) return;
    const items = (Array.isArray(v.addons) && v.addons.length) ? v.addons : [];

    if (items.length === 0) {
      if (addonsBlock) addonsBlock.style.display = 'none';
      addonsList.innerHTML = '';
      return;
    }

    if (addonsBlock) addonsBlock.style.display = 'block';
    addonsList.innerHTML = items.map((a) => {
      const isPerDay = Boolean(a.perday || a.unit === 'per_day');
      const unitLabel = isPerDay ? '/ngày' : '/chuyến';
      const priceNum = Number(String(a.price).replace(/\D/g, '')) || 0;
      return `
        <label class="pill-check">
          <input type="checkbox" class="addon-chk" data-price="${priceNum}" data-perday="${isPerDay ? '1' : '0'}" />
          <span>${a.name || a.label} (+${data.formatCurrency(priceNum)}${unitLabel})</span>
        </label>
      `;
    }).join('');

    addonsList.querySelectorAll('.addon-chk').forEach(c => c.addEventListener('change', recalcTotal));
  }

  function openOwnerModal() {
    byId('ownerModalAvatar').textContent = owner.initials;
    byId('ownerModalName').textContent = owner.name;
    byId('ownerModalStats').textContent = `★ ${owner.rating} · ${owner.trips} · ${owner.response}`;
    byId('ownerModalAddr').textContent = owner.addr;

    const chatBtn = byId('ownerChatLinkBtn');
    if (chatBtn) {
      chatBtn.href = `chat.html?partner=store_owner&owner=${encodeURIComponent(owner.name)}&initials=${encodeURIComponent(owner.initials)}&addr=${encodeURIComponent(owner.addr)}&vehicle=${encodeURIComponent(vehicle.name || '')}`;
      chatBtn.onclick = (ev) => {
        if (window.RideHubDirectChat && typeof window.RideHubDirectChat.openChatModal === 'function') {
          ev.preventDefault();
          window.RideHubDirectChat.openChatModal({
            targetRole: 'store_owner',
            ownerName: owner.name,
            ownerInitials: owner.initials,
            ownerAddr: owner.addr,
            vehicleName: vehicle.name || '',
          });
        }
      };
    }

    const fleet = data.getOwnerFleet(owner);
    byId('ownerFleetList').innerHTML = fleet.length
      ? fleet.map((item) => `
          <a href="vehicle-detail.html?id=${encodeURIComponent(item.id)}" class="panel-card" style="padding:14px;display:flex;flex-direction:column;gap:10px;border:1px solid var(--green-100);box-shadow:0 4px 14px rgba(15,23,42,0.04);text-decoration:none;color:inherit;box-sizing:border-box;">
            <div style="border-radius:12px;overflow:hidden;position:relative;background:#f0fdf4;">
              ${data.getVehicleSvg(item)}
              <span class="status-badge status-badge--available" style="position:absolute;top:8px;left:8px;font-size:11px;">Sẵn sàng</span>
            </div>
            <div style="flex:1;">
              <div style="font-weight:800;font-size:15px;color:var(--text-primary);margin-bottom:4px;">${item.name}</div>
              <div style="font-size:12.5px;color:var(--text-secondary);">${item.transmission} · ${item.fuel} · ${item.seats}</div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:10px;border-top:1px solid var(--green-100);">
              <span style="font-size:12px;color:var(--text-muted);">★ ${item.rating || '4.8'} · ${item.trips || '100+ chuyến'}</span>
              <strong style="color:var(--green-700);font-size:14.5px;white-space:nowrap;">${data.formatCurrency(item.price)}/ngày</strong>
            </div>
          </a>
        `).join('')
      : '<div class="detail-owner-fleet-specs">Chủ xe chưa có phương tiện khác.</div>';

    byId('ownerProfileModal').classList.add('is-open');
  }

  function setDelivery(mode) {
    const selfButton = byId('btnSelfPickup');
    const deliveryButton = byId('btnDelivery');
    const isDelivery = mode === 'delivery';
    deliveryFee = isDelivery ? (calculatedDeliveryFee || 30000) : 0;
    selfButton.className = isDelivery ? 'btn btn-soft detail-delivery-btn' : 'btn btn-primary detail-delivery-btn';
    deliveryButton.className = isDelivery ? 'btn btn-primary detail-delivery-btn' : 'btn btn-soft detail-delivery-btn';
    byId('pickupAddressNote').hidden = isDelivery;
    byId('deliveryAddressWrap').hidden = !isDelivery;
    if (isDelivery) {
      const addrIn = byId('deliveryAddressInput');
      if (addrIn && !addrIn.value.trim()) {
        const savedPickup = localStorage.getItem('ridehub_pickup_address') || '';
        if (savedPickup) {
          addrIn.value = savedPickup;
          selectedDeliveryAddress = savedPickup;
        }
      }
    }
    recalcTotal();
  }

  function getRentalStart() {
    const state = picker.getState();
    const pad = (value) => String(value).padStart(2, '0');
    return `${state.year}-${pad(state.month + 1)}-${pad(state.startDay)}T${state.pickupHour}:00`;
  }

  function toDateTime(year, month, day, time) {
    const pad = (value) => String(value).padStart(2, '0');
    const [hour, minute] = time.split(':').map(Number);
    const date = new Date(year, month, day, hour, minute, 0, 0);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:00`;
  }

  async function proceedBooking() {
    const button = byId('proceedBookingBtn');
    const vehTotal = byId('detailTotalPrice')?.textContent?.trim() || '';

    // 0. Kiểm tra đăng nhập và hồ sơ người dùng (SĐT, CCCD, BLX/GPLX)
    const currentUser = window.AuthRBAC ? window.AuthRBAC.getCurrentUser() : null;
    const hasToken = !!localStorage.getItem('ridehub_token');
    if (!currentUser && !hasToken) {
      if (window.AuthRBAC && typeof window.AuthRBAC.confirmAction === 'function') {
        window.AuthRBAC.confirmAction({
          title: 'Yêu cầu đăng nhập',
          message: 'Vui lòng đăng nhập tài khoản RideHub để tiến hành thuê xe!',
          confirmText: 'Đăng nhập ngay',
          cancelText: 'Để sau'
        }).then(ok => {
          if (ok) window.location.href = 'auth.html?redirect=' + encodeURIComponent(window.location.href);
        });
      } else {
        toast('Vui lòng đăng nhập tài khoản để thuê xe!', true);
      }
      return;
    }

    // Kiểm tra đủ 3 thông tin bắt buộc: Số điện thoại, CCCD, Bằng lái xe
    const userPhone = currentUser?.phone || localStorage.getItem('ridehub_user_phone') || '';
    const userCccd = currentUser?.cccdNumberMasked || currentUser?.cccdNumber || currentUser?.cccd ||
      (localStorage.getItem('ridehub_docs_submitted') === 'true') ||
      (localStorage.getItem('ridehub_kyc_data') ? JSON.parse(localStorage.getItem('ridehub_kyc_data')).cccdNumberMasked : '');
    const userGplx = currentUser?.gplxNumber || currentUser?.gplxClass || currentUser?.gplx || currentUser?.driverLicense ||
      (localStorage.getItem('ridehub_docs_submitted') === 'true') ||
      (localStorage.getItem('ridehub_gplx_data') ? JSON.parse(localStorage.getItem('ridehub_gplx_data')).number : '');

    const missingDocs = [];
    if (!userPhone) missingDocs.push('Số điện thoại');
    if (!userCccd) missingDocs.push('Căn cước công dân (CCCD)');
    if (!userGplx) missingDocs.push('Bằng lái xe (GPLX)');

    if (missingDocs.length > 0) {
      if (window.AuthRBAC && typeof window.AuthRBAC.confirmAction === 'function') {
        window.AuthRBAC.confirmAction({
          title: 'Hồ sơ chưa hoàn tất',
          message: `Tài khoản của bạn chưa cập nhật đầy đủ: <strong>${missingDocs.join(', ')}</strong>.<br/><br/>Theo quy định an toàn thuê xe, bạn cần bổ sung các thông tin này tại trang Cá nhân trước khi tiếp tục.`,
          confirmText: 'Cập nhật hồ sơ ngay',
          cancelText: 'Để sau'
        }).then(ok => {
          if (ok) window.location.href = 'profile.html#citizen-id';
        });
      } else {
        toast(`Vui lòng cập nhật ${missingDocs.join(', ')} tại trang Hồ sơ cá nhân trước khi thuê xe!`, true);
      }
      return;
    }

    if (window.AuthRBAC && typeof window.AuthRBAC.confirmAction === 'function') {
      const ok = await window.AuthRBAC.confirmAction({
        title: 'Xác nhận thuê xe',
        message: `Bạn có chắc chắn muốn đặt thuê <strong>${window.RideHubApiData.escapeHtml(vehicle.name)}</strong>${vehTotal ? ` (tổng dự kiến <strong>${window.RideHubApiData.escapeHtml(vehTotal)}</strong>)` : ''} không?`,
        confirmText: 'Xác nhận thuê xe',
        cancelText: 'Xem lại',
      });
      if (!ok) return;
    }
    const eligibilityMessage = byId('bookingEligibilityMessage');
    button.disabled = true;
    window.RideHubBookingEligibility.clearMessage(eligibilityMessage);
    try {
      const vehicleType = vehicle.type === 'car' ? 'CAR' : 'MOTORBIKE';
      const result = await window.RideHubBookingEligibility.check(vehicleType, getRentalStart());
      if (!result.eligible) {
        window.RideHubBookingEligibility.showReasons(eligibilityMessage, result.reasons);
        return;
      }
    } catch (error) {
      console.error('[RideHub] Không thể kiểm tra điều kiện thuê:', error);
      window.RideHubBookingEligibility.showError(
        eligibilityMessage,
        `Không thể kiểm tra điều kiện thuê: ${error.message}`
      );
      return;
    } finally {
      button.disabled = false;
    }

    const scheduleState = picker.getState();
    if (!scheduleState.endDay) {
      toast('Vui lòng chọn ngày trả xe trước khi tiếp tục.', true);
      return;
    }

    const specs = Array.from(document.querySelectorAll('#detailChips .meta-chip')).map((chip) => chip.textContent.trim()).join(' · ');
    const isDelivery = byId('btnDelivery').classList.contains('btn-primary');
    const typedAddr = (byId('deliveryAddressInput')?.value || '').trim() || selectedDeliveryAddress || (localStorage.getItem('ridehub_pickup_address') || '').trim();
    if (isDelivery && !typedAddr) {
      toast('Vui lòng nhập hoặc tìm vị trí nhận xe tận nơi trước khi đặt xe!', true);
      byId('deliveryAddressInput')?.focus();
      return;
    }
    const deliveryMode = isDelivery ? 'Giao xe tận nơi' : 'Nhận tại trạm';
    const deliveryAddress = isDelivery
      ? typedAddr
      : byId('pickupAddressNote').textContent.replace('Nhận tại:', '').trim();
    if (isDelivery && deliveryAddress) {
      try { localStorage.setItem('ridehub_pickup_address', deliveryAddress); } catch (_) {}
    }
    const deliveryDisplay = isDelivery
      ? `Giao xe tận nơi · ${deliveryAddress}`
      : `Nhận tại trạm · ${deliveryAddress}`;
    const addons = Array.from(document.querySelectorAll('.addon-chk:checked')).map((checkbox) => checkbox.parentElement.textContent.trim());
    const totalText = byId('detailTotalPrice').textContent;
    const totalNum = Number(totalText.replace(/\D/g, '')) || 0;
    const depositNum = Math.round(totalNum * 0.3);
    const startDt = new Date(scheduleState.year, scheduleState.month, scheduleState.startDay);
    const endDt = new Date(scheduleState.year, scheduleState.month, scheduleState.endDay);
    const durationDays = Math.max(1, Math.round((endDt - startDt) / 86400000) || 1);

    const draft = {
      orderCode: 'RH-' + Math.floor(100000 + Math.random() * 899999),
      vehicleId: vehicle.id,
      vehicle: vehicle.name,
      vehicleType: vehicle.type || 'moto',
      specs,
      schedule: byId('detailScheduleInput').value,
      durationDays,
      startTime: toDateTime(scheduleState.year, scheduleState.month, scheduleState.startDay, scheduleState.pickupHour),
      endTime: toDateTime(scheduleState.year, scheduleState.month, scheduleState.endDay, scheduleState.returnHour),
      isDelivery,
      deliveryMode,
      deliveryAddress,
      deliveryDisplay,
      deliveryDistanceKm: isDelivery ? calculatedDeliveryDistanceKm : 0,
      deliveryFee: isDelivery ? deliveryFee : 0,
      addons,
      breakdown: byId('detailPriceBreakdown').textContent,
      depositType: 'CASH',
      collateralInfo: '',
      totalNum,
      depositNum,
      remainNum: totalNum - depositNum,
      totalText,
      status: 'DRAFT',
      createdAtMs: Date.now(),
      holdExpiresAtMs: Date.now() + 30 * 60 * 1000,
      userInteracted: true
    };
    try { localStorage.removeItem('ridehub_released_vehicles'); } catch (_) {}
    // Lưu bản ghi Draft (giữ chỗ tối đa 30 phút) để sang trang booking.html xác nhận.
    localStorage.setItem('ridehub_checkout_draft', JSON.stringify(draft));
    window.location.href = 'booking.html?view=checkout';
  }

  async function loadVehicleReviews() {
    const listEl = byId('vehicleReviewsList');
    const avgEl = byId('vehicleReviewsAvg');
    if (!listEl) return;

    let apiReviews = [];
    const numericVehId = Number(String(vehicle.id || '').replace(/\D/g, ''));
    if (numericVehId) {
      try {
        const apiBase = (window.CONFIG && window.CONFIG.API_BASE_URL)
          ? window.CONFIG.API_BASE_URL.replace(/\/+$/, '')
          : 'http://127.0.0.1:8000/api';
        const res = await fetch(`${apiBase}/vehicles/${numericVehId}/reviews`);
        if (res.ok) {
          const d = await res.json();
          if (Array.isArray(d.items)) apiReviews = d.items;
        }
      } catch (_) {}
    }

    let localReviews = [];
    if (IS_DEMO_MODE) {
      try {
        const all = JSON.parse(localStorage.getItem('ridehub_vehicle_reviews') || '[]');
        if (Array.isArray(all)) {
          localReviews = all.filter((r) => String(r.vehicleId) === String(vehicle.id) || r.vehicleName === vehicle.name);
        }
      } catch (_) {}
    }

    const combined = [...localReviews, ...apiReviews];
    if (!combined.length) {
      listEl.innerHTML = '<div style="padding:14px;border-radius:12px;background:var(--bg-surface-soft);color:var(--text-muted);font-size:13px;">Chưa có đánh giá nào cho xe này. Hãy là người đầu tiên trải nghiệm!</div>';
      if (avgEl) avgEl.textContent = IS_DEMO_MODE ? `${vehicle.rating || '4.9'} / 5.0` : 'Chưa có đánh giá';
      return;
    }

    const avg = (combined.reduce((s, r) => s + Number(r.rating || 5), 0) / combined.length).toFixed(1);
    if (avgEl) avgEl.textContent = `${avg} / 5.0 (${combined.length} đánh giá)`;

    listEl.innerHTML = combined.map((r) => `
      <div style="padding:12px 14px;border-radius:12px;background:var(--bg-surface-soft);border:1px solid var(--green-100);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
          <strong style="font-size:13.5px;">${window.RideHubApiData.escapeHtml(r.reviewer_name || 'Khách thuê RideHub')}</strong>
          <span style="font-size:12.5px;font-weight:800;color:var(--green-700);">${Number.isFinite(Number(r.rating)) ? Number(r.rating) : 0}/5 sao</span>
        </div>
        <div style="font-size:13px;color:var(--text-secondary);">${window.RideHubApiData.escapeHtml(r.comment || '')}</div>
      </div>
    `).join('');
  }

  function bindEvents() {
    if (IS_DEMO_MODE) {
      byId('detailOwnerCard').addEventListener('click', openOwnerModal);
      byId('detailOwnerCard').addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        openOwnerModal();
      });
    } else {
      byId('detailOwnerCard').removeAttribute('tabindex');
      byId('detailOwnerCard').removeAttribute('role');
      byId('btnDirectOwnerChat').hidden = true;
    }
    byId('btnDirectOwnerChat')?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (window.RideHubDirectChat && typeof window.RideHubDirectChat.openChatModal === 'function') {
        window.RideHubDirectChat.openChatModal({
          targetRole: 'store_owner',
          ownerName: owner.name,
          ownerInitials: owner.initials,
          ownerAddr: owner.addr,
          vehicleName: vehicle.name || '',
        });
      } else {
        window.location.href = `chat.html?partner=store_owner&owner=${encodeURIComponent(owner.name)}&initials=${encodeURIComponent(owner.initials)}&addr=${encodeURIComponent(owner.addr)}&vehicle=${encodeURIComponent(vehicle.name || '')}`;
      }
    });
    byId('btnSelfPickup').addEventListener('click', () => setDelivery('self'));
    byId('btnDelivery').addEventListener('click', () => setDelivery('delivery'));

    // Gắn sự kiện tìm kiếm vị trí và tính khoảng cách giao xe
    byId('btnSearchDeliveryLocation')?.addEventListener('click', () => searchDeliveryLocation());
    byId('deliveryAddressInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        searchDeliveryLocation();
      }
    });

    byId('btnCurrentDeliveryLocation')?.addEventListener('click', () => {
      if (navigator.geolocation) {
        const btn = byId('btnCurrentDeliveryLocation');
        const labelSpan = btn ? btn.querySelector('span') : null;
        btn.disabled = true;
        if (labelSpan) labelSpan.textContent = 'Đang định vị...';
        navigator.geolocation.getCurrentPosition((pos) => {
          btn.disabled = false;
          if (labelSpan) labelSpan.textContent = 'Lấy vị trí của tôi';
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=vi`)
            .then(r => r.json())
            .then(data => {
              const addr = data.display_name || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
              byId('deliveryAddressInput').value = addr;
              calculateAndShowDeliveryFee(lat, lon, addr);
              toast('Đã định vị thành công vị trí hiện tại của bạn!');
            })
            .catch(() => {
              byId('deliveryAddressInput').value = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
              calculateAndShowDeliveryFee(lat, lon, '');
            });
        }, () => {
          btn.disabled = false;
          if (labelSpan) labelSpan.textContent = 'Lấy vị trí của tôi';
          toast('Không thể lấy vị trí GPS. Vui lòng nhập địa chỉ vào ô tìm kiếm.', true);
        });
      }
    });

    byId('btnConfirmDeliveryAddress')?.addEventListener('click', () => {
      deliveryFee = calculatedDeliveryFee;
      byId('btnDelivery').textContent = `Giao xe tận nơi (+${data.formatCurrency(deliveryFee)})`;
      recalcTotal();
      toast(`Đã xác nhận địa chỉ giao xe (${calculatedDeliveryDistanceKm} km: +${data.formatCurrency(deliveryFee)})`);
    });

    document.querySelectorAll('.addon-chk').forEach((checkbox) => checkbox.addEventListener('change', recalcTotal));
    byId('proceedBookingBtn').addEventListener('click', proceedBooking);

    byId('detailScheduleInput').addEventListener('input', (event) => {
      if (picker) picker.syncFromText(event.target.value);
    });
  }

  async function init() {
    if (!IS_DEMO_MODE) {
      const numericVehicleId = Number(vehicleId);
      if (!Number.isInteger(numericVehicleId) || numericVehicleId <= 0) {
        showNotFound();
        return;
      }
      try {
        const payload = await window.RideHubApiData.requestJson(`/vehicles/${numericVehicleId}`);
        if (!payload || Number(payload.id) !== numericVehicleId) {
          throw new Error('Dữ liệu phương tiện không hợp lệ.');
        }
        vehicle = window.RideHubApiData.mapVehicleDetail(payload);
      } catch (error) {
        showNotFound();
        toast(`Không thể tải thông tin phương tiện: ${error.message}`, true);
        return;
      }
    }

    if (!vehicle) {
      showNotFound();
      return;
    }

    renderVehicle();
    loadVehicleReviews();
    bindEvents();

    picker = window.RideHubDateTimePicker.mount({
      triggerIds: ['openDetailDateTimeBtn'],
      onChange: updateSchedule
    });

    if (scheduleParam && picker.syncFromText(scheduleParam)) {
      toast('Đã áp dụng khung thời gian từ trang tìm kiếm.');
    }

    recalcTotal();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
