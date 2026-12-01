/* ==========================================================================
   RIDEHUB GOOGLE MAPS & GEOLOCATION COMPONENT (geo-map.js)
   - Nhúng Google Maps iframe vào các khu vực chọn địa điểm / giao nhận / hồ sơ
   - Hỗ trợ nút "Lấy vị trí hiện tại" qua navigator.geolocation + Reverse Geocoding
   ========================================================================== */
(function (global) {
  'use strict';

  const buildEmbedUrl = (query) => {
    const q = (query || 'TP. Hồ Chí Minh, Việt Nam').trim();
    return `https://maps.google.com/maps?q=${encodeURIComponent(q)}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
  };

  const notify = (msg, type = 'success') => {
    if (typeof global.showRideHubToast === 'function') {
      global.showRideHubToast(msg, type);
    }
  };

  function reverseGeocode(lat, lng) {
    const fallback = `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`;
    return fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&accept-language=vi`
    )
      .then((res) => {
        if (!res.ok) return fallback;
        return res.json().then((data) => (data && data.display_name ? data.display_name : fallback));
      })
      .catch(() => fallback);
  }

  function requestCurrentLocation(onSuccess, btnEl) {
    if (!navigator.geolocation) {
      notify('Trình duyệt của bạn không hỗ trợ định vị GPS.', 'error');
      return;
    }
    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'Đang lấy vị trí...';
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        reverseGeocode(lat, lng)
          .then((address) => {
            if (btnEl) {
              btnEl.disabled = false;
              btnEl.textContent = origText;
            }
            notify('Đã cập nhật vị trí hiện tại của bạn!');
            onSuccess({ lat, lng, address, coordsQuery: `${lat},${lng}` });
          })
          .catch(() => {
            if (btnEl) {
              btnEl.disabled = false;
              btnEl.textContent = origText;
            }
            onSuccess({
              lat,
              lng,
              address: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
              coordsQuery: `${lat},${lng}`,
            });
          });
      },
      (err) => {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.textContent = origText;
        }
        const msg =
          err && err.code === 1
            ? 'Vui lòng cấp quyền truy cập vị trí trên trình duyệt.'
            : 'Không thể xác định vị trí hiện tại. Vui lòng thử lại.';
        notify(msg, 'error');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  }

  function createMapContainer(id, initialQuery) {
    const wrap = document.createElement('div');
    wrap.id = id;
    wrap.style.cssText =
      'margin-top:10px;border-radius:12px;overflow:hidden;border:1px solid #bbf7d0;background:#f8fafc;';
    wrap.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 10px;background:#ecfdf5;border-bottom:1px solid #d1fae5;font-size:12px;color:#15803d;font-weight:700;">
        <span>Bản đồ Google Maps</span>
        <a class="rh-gmap-ext" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(initialQuery || 'TP. Hồ Chí Minh')}" target="_blank" rel="noopener" style="color:#15803d;text-decoration:none;">Mở Google Maps ↗</a>
      </div>
      <iframe
        title="Bản đồ vị trí RideHub"
        src="${buildEmbedUrl(initialQuery)}"
        style="width:100%;height:200px;border:0;display:block;"
        loading="lazy"
        referrerpolicy="no-referrer-when-downgrade"
      ></iframe>
    `;
    return wrap;
  }

  function updateMapContainer(wrap, query) {
    if (!wrap) return;
    const iframe = wrap.querySelector('iframe');
    const extLink = wrap.querySelector('.rh-gmap-ext');
    if (iframe) iframe.src = buildEmbedUrl(query);
    if (extLink) {
      extLink.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query || 'TP. Hồ Chí Minh')}`;
    }
  }

  function attachInputWithMap(inputEl, options = {}) {
    if (!inputEl || inputEl.dataset.rhGeoAttached === '1') return null;
    inputEl.dataset.rhGeoAttached = '1';

    // Đã bỏ 2 nút "Lấy vị trí hiện tại" và "Xem trên Google Maps"
    const mapWrap = createMapContainer(
      `rhMap_${inputEl.id || Math.random().toString(36).slice(2, 7)}`,
      inputEl.value.trim() || options.fallbackQuery || 'TP. Hồ Chí Minh'
    );
    mapWrap.hidden = !options.defaultMapOpen;

    const anchor = options.mountAfter || inputEl;
    anchor.insertAdjacentElement('afterend', mapWrap);

    let debounceTimer = null;
    inputEl.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        const q = inputEl.value.trim();
        if (q) updateMapContainer(mapWrap, q);
      }, 450);
    });

    return { mapWrap };
  }

  function initBookingPickupMap() {
    const pickupNote = document.getElementById('pickupAddressNote');
    const delWrap = document.getElementById('deliveryAddressWrap');
    const delInput = document.getElementById('deliveryAddressInput');
    if (!pickupNote || !delWrap || !delInput) return;

    if (!document.getElementById('rhBookingLocationMap')) {
      const initialAddr =
        pickupNote.textContent.replace('Nhận tại:', '').trim() || 'Quận 1, TP. Hồ Chí Minh';
      const mapWrap = createMapContainer('rhBookingLocationMap', initialAddr);
      delWrap.insertAdjacentElement('afterend', mapWrap);

      let timer = null;
      delInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const val = delInput.value.trim();
          if (val) updateMapContainer(mapWrap, val);
        }, 450);
      });

      document.getElementById('btnSelfPickup')?.addEventListener('click', () => {
        const addr = pickupNote.textContent.replace('Nhận tại:', '').trim() || 'TP. Hồ Chí Minh';
        updateMapContainer(mapWrap, addr);
      });
      document.getElementById('btnDelivery')?.addEventListener('click', () => {
        const val = delInput.value.trim();
        if (val) updateMapContainer(mapWrap, val);
      });

      const obs = new MutationObserver(() => {
        if (!pickupNote.hidden) {
          const addr = pickupNote.textContent.replace('Nhận tại:', '').trim();
          if (addr) updateMapContainer(mapWrap, addr);
        }
      });
      obs.observe(pickupNote, { childList: true, characterData: true, subtree: true });
    }
  }

  function initHeroSearchLocation() {
    const heroInput = document.getElementById('heroLocationInput');
    if (!heroInput || heroInput.dataset.rhGeoAttached === '1') return;
    heroInput.dataset.rhGeoAttached = '1';

    const fieldWrap = heroInput.closest('.search-field') || heroInput.parentElement;
    if (!fieldWrap) return;

    let timer = null;
    heroInput.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const val = heroInput.value.trim();
        const map = document.getElementById('rhHeroSearchMap');
        if (val && map) updateMapContainer(map, val);
      }, 450);
    });
  }

  function initProfileMaps() {
    // Địa chỉ trạm chính là cố định (45 Lý Tự Trọng, Q.1), không chèn nút lấy vị trí hay bản đồ tự sinh
  }

  function initAll() {
    initHeroSearchLocation();
    initBookingPickupMap();
    initProfileMaps();
  }

  const VN_FALLBACK_LOCATIONS = [
    { display_name: '45 Lý Tự Trọng, Phường Bến Nghé, Quận 1, Thành phố Hồ Chí Minh', lat: 10.7781, lon: 106.7018 },
    { display_name: '120 Nguyễn Huệ, Phường Bến Nghé, Quận 1, Thành phố Hồ Chí Minh', lat: 10.7744, lon: 106.7035 },
    { display_name: 'Chợ Bến Thành, Đường Lê Lợi, Phường Bến Thành, Quận 1, Thành phố Hồ Chí Minh', lat: 10.7725, lon: 106.6980 },
    { display_name: '45 Lê Duẩn, Phường Bến Nghé, Quận 1, Thành phố Hồ Chí Minh', lat: 10.7802, lon: 106.7011 },
    { display_name: 'Nhà thờ Đức Bà, Công xã Paris, Phường Bến Nghé, Quận 1, Thành phố Hồ Chí Minh', lat: 10.7798, lon: 106.6990 },
    { display_name: 'Sân bay Quốc tế Tân Sơn Nhất, Đường Trường Sơn, Phường 2, Quận Tân Bình, Thành phố Hồ Chí Minh', lat: 10.8185, lon: 106.6588 },
    { display_name: 'Landmark 81, 720A Điện Biên Phủ, Vinhomes Tân Cảng, Quận Bình Thạnh, Thành phố Hồ Chí Minh', lat: 10.7950, lon: 106.7218 },
    { display_name: 'Đường Pasteur, Phường Võ Thị Sáu, Quận 3, Thành phố Hồ Chí Minh', lat: 10.7835, lon: 106.6928 },
    { display_name: 'Đường Nguyễn Văn Linh, Phường Tân Phong, Quận 7, Thành phố Hồ Chí Minh', lat: 10.7295, lon: 106.7068 },
    { display_name: 'Xa lộ Hà Nội, Phường Thảo Điền, Thành phố Thủ Đức, Thành phố Hồ Chí Minh', lat: 10.8032, lon: 106.7398 },
    { display_name: 'Đường Phan Xích Long, Phường 2, Quận Phú Nhuận, Thành phố Hồ Chí Minh', lat: 10.7982, lon: 106.6889 },
    { display_name: 'Đường Quang Trung, Phường 10, Quận Gò Vấp, Thành phố Hồ Chí Minh', lat: 10.8326, lon: 106.6659 },
    { display_name: 'Hồ Hoàn Kiếm, Phường Hàng Trống, Quận Hoàn Kiếm, Thành phố Hà Nội', lat: 21.0285, lon: 105.8542 },
    { display_name: 'Đường Cầu Giấy, Phường Dịch Vọng, Quận Cầu Giấy, Thành phố Hà Nội', lat: 21.0358, lon: 105.7944 },
    { display_name: 'Đường Nguyễn Trãi, Phường Thượng Đình, Quận Thanh Xuân, Thành phố Hà Nội', lat: 20.9952, lon: 105.8089 },
    { display_name: 'Đường Đại Mỗ, Phường Đại Mỗ, Quận Nam Từ Liêm, Thành phố Hà Nội', lat: 20.9896, lon: 105.7615 },
    { display_name: 'Phố Tố Hữu, Phường Trung Văn, Quận Nam Từ Liêm, Thành phố Hà Nội', lat: 20.9908, lon: 105.7812 },
    { display_name: 'Phố Kim Mã, Phường Kim Mã, Quận Ba Đình, Thành phố Hà Nội', lat: 21.0313, lon: 105.8195 },
    { display_name: 'Phố Xã Đàn, Phường Phương Liên, Quận Đống Đa, Thành phố Hà Nội', lat: 21.0121, lon: 105.8348 },
    { display_name: 'Sân bay Quốc tế Nội Bài, Huyện Sóc Sơn, Thành phố Hà Nội', lat: 21.2187, lon: 105.8042 },
    { display_name: 'Cầu Rồng, Đường Nguyễn Văn Linh, Quận Hải Châu, Thành phố Đà Nẵng', lat: 16.0611, lon: 108.2270 },
    { display_name: 'Đường Võ Nguyên Giáp, Quận Sơn Trà, Thành phố Đà Nẵng', lat: 16.0678, lon: 108.2445 },
  ];

  function stripVietnameseAccents(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .trim();
  }

  function normalizeVietnamAddressQuery(raw) {
    let q = String(raw || '').trim();
    if (!q) return '';
    q = q
      .replace(/\bTP\.?\s*HCM\b/gi, 'Thành phố Hồ Chí Minh')
      .replace(/\bTPHCM\b/gi, 'Thành phố Hồ Chí Minh')
      .replace(/\bSài\s*Gòn\b/gi, 'Thành phố Hồ Chí Minh')
      .replace(/\bQ\.\s*(\d+)\b/gi, 'Quận $1')
      .replace(/\bQ(\d+)\b/gi, 'Quận $1')
      .replace(/\bQ\.\s*([A-Za-zÀ-ỹ]+)/g, 'Quận $1')
      .replace(/\bP\.\s*(\d+)\b/gi, 'Phường $1')
      .replace(/\bP\.\s*([A-Za-zÀ-ỹ]+)/g, 'Phường $1')
      .replace(/\bĐ\.\s+/g, 'Đường ')
      .replace(/\bHN\b/g, 'Hà Nội')
      .replace(/\bĐN\b/g, 'Đà Nẵng')
      .replace(/\s+/g, ' ')
      .trim();
    return q;
  }

  async function fetchJsonWithTimeout(url, timeoutMs = 5000) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      if (timer) clearTimeout(timer);
      return null;
    }
  }

  async function searchVietnamAddress(rawQuery) {
    const cleanRaw = String(rawQuery || '').trim();
    if (!cleanRaw) return [];

    const normQ = normalizeVietnamAddressQuery(cleanRaw);
    const houseMatch = normQ.match(/^(\d+[A-Za-z]?(?:[\/\-]\d+[A-Za-z]?)*)\s+(.+)$/);
    const houseNo = houseMatch ? houseMatch[1] : '';
    const streetOnlyQ = houseMatch ? houseMatch[2].trim() : '';

    const results = [];
    const seen = new Set();
    const pushItem = (displayName, lat, lon, prependHouse) => {
      if (!displayName) return;
      let finalName = String(displayName).trim();
      if (prependHouse && houseNo && !finalName.toLowerCase().startsWith(houseNo.toLowerCase() + ' ')) {
        finalName = `${houseNo} ${finalName}`;
      }
      const key = stripVietnameseAccents(finalName);
      if (seen.has(key)) return;
      seen.add(key);
      results.push({
        display_name: finalName,
        lat: Number(lat) || 10.7781,
        lon: Number(lon) || 106.7018,
      });
    };

    // 1. Thử Nominatim với câu truy vấn chuẩn hoá
    const nomUrl1 = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&accept-language=vi&countrycodes=vn&limit=6&q=${encodeURIComponent(normQ)}`;
    const nom1 = await fetchJsonWithTimeout(nomUrl1, 5000);
    if (Array.isArray(nom1) && nom1.length > 0) {
      nom1.forEach((it) => pushItem(it.display_name, it.lat, it.lon, false));
    }

    // 2. Nếu có số nhà đầu câu mà OSM chưa map số nhà, tìm theo tên đường + quận/thành phố rồi gắn số nhà lại
    if (results.length === 0 && streetOnlyQ) {
      const nomUrl2 = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&accept-language=vi&countrycodes=vn&limit=6&q=${encodeURIComponent(streetOnlyQ)}`;
      const nom2 = await fetchJsonWithTimeout(nomUrl2, 5000);
      if (Array.isArray(nom2) && nom2.length > 0) {
        nom2.forEach((it) => pushItem(it.display_name, it.lat, it.lon, true));
      }
    }

    // 3. Nếu vẫn rỗng (hoặc gõ không dấu / bị giới hạn tần suất), thử Photon Komoot Geocoder
    if (results.length === 0) {
      const photonQuery = streetOnlyQ || normQ;
      const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(photonQuery + ', Việt Nam')}&limit=8`;
      const photonData = await fetchJsonWithTimeout(photonUrl, 5000);
      if (photonData && Array.isArray(photonData.features)) {
        photonData.features.forEach((f) => {
          const coords = f.geometry && Array.isArray(f.geometry.coordinates) ? f.geometry.coordinates : null;
          if (!coords) return;
          const lon = Number(coords[0]);
          const lat = Number(coords[1]);
          if (lat < 8 || lat > 24 || lon < 102 || lon > 110) return;
          const p = f.properties || {};
          const parts = [
            p.housenumber && p.street ? `${p.housenumber} ${p.street}` : (p.name || p.street || ''),
            p.suburb || p.locality || p.district || '',
            p.city || p.county || p.state || '',
            'Việt Nam',
          ].filter(Boolean);
          const dedupParts = parts.filter((val, idx) => idx === 0 || val !== parts[idx - 1]);
          if (dedupParts.length > 1) {
            pushItem(dedupParts.join(', '), lat, lon, Boolean(houseNo && !p.housenumber));
          }
        });
      }
    }

    // 4. Bổ sung danh bạ địa điểm phổ biến tại Việt Nam nếu kết quả ít hoặc ngoại tuyến
    if (results.length < 3) {
      const tokens = stripVietnameseAccents(streetOnlyQ || normQ)
        .split(/[\s,]+/)
        .filter((t) => t.length >= 2);
      VN_FALLBACK_LOCATIONS.forEach((loc) => {
        const hay = stripVietnameseAccents(loc.display_name);
        if (tokens.length > 0 && tokens.every((tk) => hay.includes(tk))) {
          pushItem(loc.display_name, loc.lat, loc.lon, Boolean(houseNo));
        }
      });
      if (results.length === 0 && tokens.length > 0) {
        VN_FALLBACK_LOCATIONS.forEach((loc) => {
          const hay = stripVietnameseAccents(loc.display_name);
          const hitCount = tokens.filter((tk) => hay.includes(tk)).length;
          if (hitCount >= Math.max(1, Math.ceil(tokens.length * 0.5))) {
            pushItem(loc.display_name, loc.lat, loc.lon, Boolean(houseNo));
          }
        });
      }
    }

    // 5. Đảm bảo người dùng luôn chọn được đúng địa chỉ đã nhập để định vị Google Maps
    if (results.length === 0) {
      const isHn = stripVietnameseAccents(normQ).includes('ha noi');
      const isDn = stripVietnameseAccents(normQ).includes('da nang');
      pushItem(
        normQ,
        isHn ? 21.0285 : isDn ? 16.0544 : 10.7781,
        isHn ? 105.8542 : isDn ? 108.2022 : 106.7018,
        false
      );
    }

    return results.slice(0, 6);
  }

  function updateBookingMapQuery(q) {
    const wrap = document.getElementById('rhBookingLocationMap');
    if (wrap) updateMapContainer(wrap, q);
  }

  global.RideHubGeoMap = {
    initAll,
    attachInputWithMap,
    requestCurrentLocation,
    reverseGeocode,
    updateMapContainer,
    updateBookingMapQuery,
    searchVietnamAddress,
    normalizeVietnamAddressQuery,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAll);
  } else {
    initAll();
  }
})(window);
