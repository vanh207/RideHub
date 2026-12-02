/* ==========================================================================
   LOGIC XỬ LÝ ĐIỂM GIAO NHẬN & TÍNH PHÍ (DELIVERY.JS)
   ========================================================================== */

(function () {
  'use strict';

  function _delScopeKey(base) {
    return (window.AuthRBAC && typeof window.AuthRBAC.getStoreScopedKey === 'function')
      ? window.AuthRBAC.getStoreScopedKey(base)
      : base;
  }
  function _delIsDefaultStore() {
    return (window.AuthRBAC && typeof window.AuthRBAC.isDefaultDemoStore === 'function')
      ? window.AuthRBAC.isDefaultDemoStore()
      : true;
  }

  // Tọa độ cố định theo từng cửa hàng
  function resolveStationCoords() {
    const addr = (window.AuthRBAC && window.AuthRBAC.getStationAddress ? window.AuthRBAC.getStationAddress() : '') ||
      localStorage.getItem(_delScopeKey('ridehub_store_station_address')) ||
      (_delIsDefaultStore() ? localStorage.getItem('ridehub_store_station_address') : '') ||
      'Chưa cập nhật địa chỉ trạm';
    try {
      const raw = JSON.parse(localStorage.getItem(_delScopeKey('ridehub_store_station_coords')) || 'null');
      if (raw && raw.lat && raw.lng) {
        return { lat: Number(raw.lat), lng: Number(raw.lng), name: addr };
      }
    } catch (_) {}
    return { lat: 10.7769, lng: 106.7009, name: addr };
  }
  let STATION_COORDS = resolveStationCoords();

  // Lấy các phần tử DOM
  const btnSelf = document.getElementById('btnSelfPickup');
  const btnDel = document.getElementById('btnDelivery');
  const noteSelf = document.getElementById('pickupAddressNote');
  const wrapDel = document.getElementById('deliveryAddressWrap');
  const inputDel = document.getElementById('deliveryAddressInput');
  const chkNight = document.getElementById('chkNightDelivery');

  const cfgBaseFee = document.getElementById('cfgBaseFee');
  const cfgNightFee = document.getElementById('cfgNightFee');
  const cfgDefaultHub = document.getElementById('cfgDefaultHub');

  const dispMode = document.getElementById('dispMode');
  const dispAddress = document.getElementById('dispAddress');
  const dispTotalFee = document.getElementById('dispTotalFee');
  const storeViewDelivery = document.getElementById('storeViewDelivery');
  const storeViewFee = document.getElementById('storeViewFee');

  const btnSearchLoc = document.getElementById('btnSearchDeliveryLocation');
  const btnCurrentLoc = document.getElementById('btnCurrentDeliveryLocation');
  const resultsBox = document.getElementById('deliverySearchResults');
  const calcBox = document.getElementById('deliveryCalculationBox');
  const kmText = document.getElementById('deliveryKmText');
  const feeText = document.getElementById('deliveryFeeText');
  const btnConfirm = document.getElementById('btnConfirmDeliveryAddress');
  const mapIframe = document.getElementById('deliveryMapIframe');
  const extMapLink = document.getElementById('openGoogleMapsExternalLink');

  let calculatedRoadKm = 0;
  let calculatedDeliveryFee = 30000;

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

  function getStorePolicy() {
    try {
      const raw = localStorage.getItem(_delScopeKey('ridehub_store_delivery_policy'))
        || (_delIsDefaultStore() ? localStorage.getItem('ridehub_store_delivery_policy') : null);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { baseKm: 3, baseFee: 20000, perKm: 8000, maxRadius: 25 };
  }

  function calculateAndShowDeliveryFee(destLat, destLng, destAddr) {
    const straightKm = calcHaversineKm(STATION_COORDS.lat, STATION_COORDS.lng, destLat, destLng);
    const roadKm = Math.max(1, Math.round(straightKm * 1.35 * 10) / 10);
    const policy = getStorePolicy();

    let fee = policy.baseFee || Number(cfgBaseFee?.value) || 20000;
    if (roadKm > (policy.baseKm || 3)) {
      fee += Math.round((roadKm - (policy.baseKm || 3)) * (policy.perKm || 8000) / 1000) * 1000;
    }

    calculatedRoadKm = roadKm;
    calculatedDeliveryFee = fee;

    if (calcBox && kmText && feeText) {
      calcBox.style.display = 'block';
      kmText.textContent = roadKm + ' km';
      feeText.textContent = fee.toLocaleString('vi-VN') + 'đ';
    }

    updateMapPreview(destAddr || (destLat + ',' + destLng));
    updateCalculation();
  }

  function updateMapPreview(qVal) {
    if (mapIframe) {
      mapIframe.src = 'https://maps.google.com/maps?q=' + encodeURIComponent(qVal) + '&t=&z=15&ie=UTF8&iwloc=&output=embed';
    }
    if (extMapLink) {
      extMapLink.href = 'https://maps.google.com/?q=' + encodeURIComponent(qVal);
    }
  }

  // Tìm kiếm địa chỉ bằng Nominatim
  async function searchDeliveryLocation(query) {
    const q = (query || inputDel?.value || '').trim();
    if (!q) {
      if (window.showRideHubToast) window.showRideHubToast('Vui lòng nhập địa chỉ cần giao xe!', true);
      return;
    }

    const origText = btnSearchLoc ? btnSearchLoc.innerHTML : '';
    if (btnSearchLoc) {
      btnSearchLoc.disabled = true;
      btnSearchLoc.innerHTML = '<span>Đang tìm...</span>';
    }

    if (resultsBox) {
      resultsBox.style.display = 'block';
      resultsBox.innerHTML = '<div style="color:var(--text-muted);padding:8px;font-size:12px;">Đang tìm vị trí trên bản đồ...</div>';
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
        if (resultsBox) {
          resultsBox.innerHTML = '<div style="color:#ef4444;padding:8px;font-size:12px;">Không tìm thấy địa chỉ. Vui lòng ghi rõ tên đường, phường/quận, thành phố!</div>';
        }
        return;
      }

      if (resultsBox) {
        resultsBox.innerHTML = items.map((item, idx) => {
          const firstLine = item.display_name.split(',')[0];
          return '<div class="del-search-result-item" data-idx="' + idx + '" style="padding:7px 10px;border-radius:8px;cursor:pointer;margin-bottom:4px;border:1px solid #e2e8f0;background:#fff;transition:all .15s ease;">' +
            '<div style="font-weight:700;color:var(--text-primary);font-size:12.5px;">' + firstLine + '</div>' +
            '<div style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + item.display_name + '</div>' +
          '</div>';
        }).join('');

        resultsBox.querySelectorAll('.del-search-result-item').forEach(el => {
          el.addEventListener('click', () => {
            const idx = Number(el.dataset.idx);
            const chosen = items[idx];
            if (chosen) {
              if (inputDel) inputDel.value = chosen.display_name;
              resultsBox.style.display = 'none';
              calculateAndShowDeliveryFee(Number(chosen.lat), Number(chosen.lon), chosen.display_name);
              if (window.showRideHubToast) window.showRideHubToast('Đã chọn điểm giao: ' + chosen.display_name.split(',')[0]);
            }
          });
        });
      }

      const first = items[0];
      calculateAndShowDeliveryFee(Number(first.lat), Number(first.lon), first.display_name);

    } catch (err) {
      if (resultsBox) {
        resultsBox.innerHTML = '<div style="color:#ef4444;padding:8px;font-size:12px;">Lỗi kết nối bản đồ. Bạn vẫn có thể nhập địa chỉ thủ công.</div>';
      }
    } finally {
      if (btnSearchLoc) {
        btnSearchLoc.disabled = false;
        btnSearchLoc.innerHTML = origText;
      }
    }
  }

  // Định vị GPS hiện tại
  btnCurrentLoc?.addEventListener('click', () => {
    if (!navigator.geolocation) {
      if (window.showRideHubToast) window.showRideHubToast('Trình duyệt không hỗ trợ GPS', true);
      return;
    }
    if (window.showRideHubToast) window.showRideHubToast('Đang lấy tọa độ GPS của bạn...');
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const lat = pos.coords.latitude;
      const lon = pos.coords.longitude;
      try {
        const res = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=' + lat + '&lon=' + lon + '&accept-language=vi');
        if (res.ok) {
          const d = await res.json();
          if (d && d.display_name) {
            if (inputDel) inputDel.value = d.display_name;
            calculateAndShowDeliveryFee(lat, lon, d.display_name);
            return;
          }
        }
      } catch (_) {}
      const fallback = lat.toFixed(5) + ', ' + lon.toFixed(5);
      if (inputDel) inputDel.value = fallback;
      calculateAndShowDeliveryFee(lat, lon, fallback);
    }, () => {
      if (window.showRideHubToast) window.showRideHubToast('Không thể lấy tọa độ GPS. Vui lòng cho phép quyền vị trí.', true);
    });
  });

  btnSearchLoc?.addEventListener('click', () => searchDeliveryLocation());
  inputDel?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchDeliveryLocation();
    }
  });

  btnConfirm?.addEventListener('click', () => {
    if (resultsBox) resultsBox.style.display = 'none';
    updateCalculation();
    if (window.showRideHubToast) window.showRideHubToast('Đã áp dụng địa chỉ giao xe & tính phí thành công!');
  });

  // Hàm tính toán và cập nhật chi phí giao nhận lên giao diện
  function updateCalculation() {
    const isDelivery = btnDel && btnDel.classList.contains('btn-primary');
    const nightFeeVal = Number(cfgNightFee ? cfgNightFee.value : 25000) || 0;

    const deliveryFee = isDelivery ? (calculatedDeliveryFee || Number(cfgBaseFee?.value) || 30000) : 0;
    const nightFee = (chkNight && chkNight.checked) ? nightFeeVal : 0;
    const total = deliveryFee + nightFee;

    // 1. Cập nhật góc nhìn khách thuê
    if (dispMode) dispMode.textContent = isDelivery ? 'Giao xe tận nơi' : 'Tôi tự đến lấy xe';
    const currentAddr = isDelivery ? (inputDel?.value.trim() || '120 Nguyễn Huệ, Phường Bến Nghé, Quận 1') : STATION_COORDS.name;
    if (dispAddress) dispAddress.textContent = currentAddr;
    if (dispTotalFee) dispTotalFee.textContent = total.toLocaleString('vi-VN') + 'đ';

    // 2. Cập nhật mô phỏng sang góc nhìn cửa hàng đối soát
    if (storeViewDelivery) {
      storeViewDelivery.textContent = isDelivery ? ('Giao xe tận nơi · ' + currentAddr) : ('Nhận tại cửa hàng · ' + STATION_COORDS.name);
    }
    if (storeViewFee) {
      storeViewFee.textContent = total === 0 ? '0đ (Khách nhận tại trạm)' : (total.toLocaleString('vi-VN') + 'đ (Đã cộng vào tổng đơn)');
    }
  }

  // Sự kiện khi bấm "Tôi tự đến lấy xe"
  btnSelf?.addEventListener('click', () => {
    btnSelf.className = 'btn btn-primary';
    if (btnDel) btnDel.className = 'btn btn-soft';
    if (noteSelf) noteSelf.hidden = false;
    if (wrapDel) wrapDel.hidden = true;
    updateMapPreview(STATION_COORDS.name);
    updateCalculation();
  });

  // Sự kiện khi bấm "Giao xe tận nơi"
  btnDel?.addEventListener('click', () => {
    btnDel.className = 'btn btn-primary';
    if (btnSelf) btnSelf.className = 'btn btn-soft';
    if (noteSelf) noteSelf.hidden = true;
    if (wrapDel) wrapDel.hidden = false;
    const currentAddr = inputDel?.value.trim() || '120 Nguyễn Huệ, Phường Bến Nghé, Quận 1';
    updateMapPreview(currentAddr);
    updateCalculation();
  });

  inputDel?.addEventListener('input', updateCalculation);
  chkNight?.addEventListener('change', updateCalculation);
  cfgBaseFee?.addEventListener('input', updateCalculation);
  cfgNightFee?.addEventListener('input', updateCalculation);

  // Khôi phục cấu hình biểu phí đã lưu trước đó (theo từng cửa hàng)
  try {
    const saved = JSON.parse(
      localStorage.getItem(_delScopeKey('ridehub_delivery_fee_cfg'))
      || (_delIsDefaultStore() ? localStorage.getItem('ridehub_delivery_fee_cfg') : 'null')
      || 'null'
    );
    if (saved) {
      if (saved.baseFee !== undefined && cfgBaseFee) cfgBaseFee.value = saved.baseFee;
      if (saved.nightFee !== undefined && cfgNightFee) cfgNightFee.value = saved.nightFee;
    }
  } catch (_) {}

  // Địa chỉ trạm chính của cửa hàng
  if (cfgDefaultHub) {
    cfgDefaultHub.value = STATION_COORDS.name;
    cfgDefaultHub.readOnly = true;
  }
  if (noteSelf) {
    noteSelf.textContent = 'Bãi xe nhận miễn phí: ' + STATION_COORDS.name;
  }

  window.handleSaveConfig = function () {
    const payload = {
      baseFee: Number(cfgBaseFee?.value) || 0,
      nightFee: Number(cfgNightFee?.value) || 0,
      defaultHub: STATION_COORDS.name,
    };
    try {
      localStorage.setItem(_delScopeKey('ridehub_delivery_fee_cfg'), JSON.stringify(payload));
    } catch (_) {}
    if (window.RideHubUI && window.RideHubUI.Toast) {
      window.RideHubUI.Toast.show('Đã lưu cấu hình tham số biểu phí thành công!', 'success');
    } else if (window.showRideHubToast) {
      window.showRideHubToast('Đã lưu cấu hình tham số biểu phí thành công!');
    }
  };

  updateCalculation();
})();

  window.addEventListener('storage', (ev) => {
    if (ev.key === 'ridehub_store_station_address' || ev.key === 'ridehub_store_station_coords') {
      STATION_COORDS = resolveStationCoords();
      if (cfgDefaultHub) cfgDefaultHub.value = STATION_COORDS.name;
      if (noteSelf) noteSelf.textContent = 'Bãi xe nhận miễn phí: ' + STATION_COORDS.name;
      const lbl = document.getElementById('deliveryStationLabel');
      if (lbl) lbl.textContent = 'Khoảng cách từ trạm chính (' + STATION_COORDS.name.split(',')[0] + '):';
    }
  });
