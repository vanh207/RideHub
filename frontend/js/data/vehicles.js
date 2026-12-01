(function (global) {
  'use strict';

  const VEHICLES = [
    { id: 'v1', name: 'VinFast Feliz S (2025)', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Điện', seats: '2 chỗ', price: 160000, rating: '4.9', trips: '142 chuyến', address: '45 Lý Tự Trọng, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7781, lng: 106.7018, ownerKey: 'moto' },
    { id: 'v2', name: 'Honda Vision Smartkey (2024)', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Xăng', seats: '2 chỗ', price: 140000, rating: '4.8', trips: '215 chuyến', address: '72 CMT8, Quận 3, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7765, lng: 106.6885, ownerKey: 'moto' },
    { id: 'v3', name: 'VinFast Evo200 Lite (2025)', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Điện', seats: '2 chỗ', price: 130000, rating: '4.9', trips: '98 chuyến', address: '120 Nguyễn Huệ, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7744, lng: 106.7035, ownerKey: 'moto' },
    { id: 'v4', name: 'Dat Bike Weaver++ (2024)', type: 'moto', category: 'Xe máy', transmission: 'Xe côn tay', fuel: 'Điện', seats: '2 chỗ', price: 220000, rating: '4.9', trips: '87 chuyến', address: '18 Nguyễn Thị Minh Khai, Q.1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7852, lng: 106.7012, ownerKey: 'moto' },
    { id: 'v5', name: 'Yamaha Grande Hybrid (2024)', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Xăng/Điện', seats: '2 chỗ', price: 170000, rating: '4.8', trips: '120 chuyến', address: '55 Hai Bà Trưng, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7772, lng: 106.7041, ownerKey: 'moto' },
    { id: 'v6', name: 'Honda Air Blade 160 (2025)', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Xăng', seats: '2 chỗ', price: 180000, rating: '4.9', trips: '164 chuyến', address: '102 Trần Hưng Đạo, Quận 5, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7554, lng: 106.6789, ownerKey: 'moto' },
    { id: 'v7', name: 'VinFast Klara S (2024)', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Điện', seats: '2 chỗ', price: 150000, rating: '4.7', trips: '76 chuyến', address: '34 Lê Duẩn, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7805, lng: 106.7005, ownerKey: 'moto' },
    { id: 'v8', name: 'Honda Wave Alpha (2024)', type: 'moto', category: 'Xe máy', transmission: 'Xe số', fuel: 'Xăng', seats: '2 chỗ', price: 100000, rating: '4.7', trips: '310 chuyến', address: '90 Hoàng Văn Thụ, Tân Bình, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7998, lng: 106.6665, ownerKey: 'moto' },
    { id: 'v9', name: 'Yamaha Exciter 155 VVA', type: 'moto', category: 'Xe máy', transmission: 'Xe côn tay', fuel: 'Xăng', seats: '2 chỗ', price: 190000, rating: '4.8', trips: '135 chuyến', address: '205 Điện Biên Phủ, Bình Thạnh, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.8012, lng: 106.7115, ownerKey: 'moto' },
    { id: 'v10', name: 'VinFast Vento S (2025)', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Điện', seats: '2 chỗ', price: 210000, rating: '4.9', trips: '62 chuyến', address: '45 Lý Tự Trọng, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7783, lng: 106.7020, ownerKey: 'moto' },
    { id: 'v11', name: 'Honda SH Mode 125 (2024)', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Xăng', seats: '2 chỗ', price: 240000, rating: '4.9', trips: '188 chuyến', address: '12 Nguyễn Trãi, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7709, lng: 106.6931, ownerKey: 'moto' },
    { id: 'v12', name: 'Yamaha Sirius Fi (2024)', type: 'moto', category: 'Xe máy', transmission: 'Xe số', fuel: 'Xăng', seats: '2 chỗ', price: 110000, rating: '4.7', trips: '145 chuyến', address: '88 Quang Trung, Gò Vấp, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.8312, lng: 106.6682, ownerKey: 'moto' },
    { id: 'v13', name: 'VinFast VF 5 Plus (2025)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Điện', seats: '5 chỗ', price: 750000, rating: '4.9', trips: '154 chuyến', address: '240 Võ Văn Ngân, Thủ Đức, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.8505, lng: 106.7718, ownerKey: 'car' },
    { id: 'v14', name: 'Mazda 3 Luxury Sedan (2024)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Xăng', seats: '5 chỗ', price: 850000, rating: '4.9', trips: '112 chuyến', address: '12 Tôn Đức Thắng, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7790, lng: 106.7068, ownerKey: 'car' },
    { id: 'v15', name: 'VinFast VF e34 (2024)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Điện', seats: '5 chỗ', price: 800000, rating: '4.8', trips: '95 chuyến', address: '68 Mai Chí Thọ, TP. Thủ Đức, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7865, lng: 106.7480, ownerKey: 'car' },
    { id: 'v16', name: 'Toyota Fortuner Legender (2024)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Dầu', seats: '7 chỗ', price: 1250000, rating: '4.9', trips: '88 chuyến', address: '240 Võ Văn Ngân, Thủ Đức, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.8508, lng: 106.7722, ownerKey: 'car' },
    { id: 'v17', name: 'Hyundai Accent AT (2024)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Xăng', seats: '5 chỗ', price: 650000, rating: '4.7', trips: '190 chuyến', address: '350 Cộng Hòa, Tân Bình, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.8018, lng: 106.6415, ownerKey: 'car' },
    { id: 'v18', name: 'Kia Carnival Signature (2024)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Dầu', seats: '7 chỗ', price: 1650000, rating: '5.0', trips: '72 chuyến', address: '15 Lê Duẩn, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7818, lng: 106.7024, ownerKey: 'car' },
    { id: 'v19', name: 'VinFast VF 8 Plus (2025)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Điện', seats: '5 chỗ', price: 1150000, rating: '4.9', trips: '104 chuyến', address: 'Landmark 81, Bình Thạnh, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7950, lng: 106.7218, ownerKey: 'car' },
    { id: 'v20', name: 'Honda City RS (2024)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Xăng', seats: '5 chỗ', price: 700000, rating: '4.8', trips: '140 chuyến', address: '180 Phan Đăng Lưu, Phú Nhuận, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7991, lng: 106.6838, ownerKey: 'car' },
    { id: 'v21', name: 'Mitsubishi Xpander Premium (2024)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Xăng', seats: '7 chỗ', price: 850000, rating: '4.8', trips: '220 chuyến', address: '42 Nguyễn Thị Thập, Quận 7, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7385, lng: 106.7172, ownerKey: 'car' },
    { id: 'v22', name: 'VinFast VF 6 Plus (2025)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Điện', seats: '5 chỗ', price: 890000, rating: '4.9', trips: '83 chuyến', address: '240 Võ Văn Ngân, Thủ Đức, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.8502, lng: 106.7712, ownerKey: 'car' },
    { id: 'v23', name: 'Toyota Corolla Cross Hybrid', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Xăng/Điện', seats: '5 chỗ', price: 950000, rating: '4.9', trips: '115 chuyến', address: '50 Bến Vân Đồn, Quận 4, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7652, lng: 106.7010, ownerKey: 'car' },
    { id: 'v24', name: 'VinFast VF 9 Plus (2025)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Điện', seats: '7 chỗ', price: 1850000, rating: '5.0', trips: '46 chuyến', address: '45 Lý Tự Trọng, Quận 1, TP.HCM', city: 'TP. Hồ Chí Minh', lat: 10.7780, lng: 106.7015, ownerKey: 'car' },
    { id: 'v25', name: 'VinFast Feliz S (2025) - HN', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Điện', seats: '2 chỗ', price: 155000, rating: '4.9', trips: '118 chuyến', address: '25 Tràng Tiền, Hoàn Kiếm, Hà Nội', city: 'Hà Nội', lat: 21.0245, lng: 105.8535, ownerKey: 'moto' },
    { id: 'v26', name: 'Honda Vision Smartkey (2024) - HN', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Xăng', seats: '2 chỗ', price: 135000, rating: '4.8', trips: '176 chuyến', address: '85 Cầu Giấy, Quận Cầu Giấy, Hà Nội', city: 'Hà Nội', lat: 21.0332, lng: 105.8015, ownerKey: 'moto' },
    { id: 'v27', name: 'Honda Wave RSX Fi (2024)', type: 'moto', category: 'Xe máy', transmission: 'Xe số', fuel: 'Xăng', seats: '2 chỗ', price: 105000, rating: '4.7', trips: '204 chuyến', address: '168 Xã Đàn, Đống Đa, Hà Nội', city: 'Hà Nội', lat: 21.0121, lng: 105.8348, ownerKey: 'moto' },
    { id: 'v28', name: 'VinFast Evo200 (2025) - Mỹ Đình', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Điện', seats: '2 chỗ', price: 140000, rating: '4.9', trips: '92 chuyến', address: '42 Tố Hữu, Nam Từ Liêm, Hà Nội', city: 'Hà Nội', lat: 20.9908, lng: 105.7812, ownerKey: 'moto' },
    { id: 'v29', name: 'VinFast VF 5 Plus (2025) - HN', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Điện', seats: '5 chỗ', price: 740000, rating: '4.9', trips: '132 chuyến', address: '120 Kim Mã, Ba Đình, Hà Nội', city: 'Hà Nội', lat: 21.0313, lng: 105.8195, ownerKey: 'car' },
    { id: 'v30', name: 'Mazda CX-5 Deluxe (2024)', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Xăng', seats: '5 chỗ', price: 980000, rating: '4.9', trips: '89 chuyến', address: '18 Phạm Hùng, Nam Từ Liêm, Hà Nội', city: 'Hà Nội', lat: 21.0288, lng: 105.7795, ownerKey: 'car' },
    { id: 'v31', name: 'Hyundai Accent AT (2024) - Hà Đông', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Xăng', seats: '5 chỗ', price: 640000, rating: '4.8', trips: '141 chuyến', address: '110 Trần Phú, Hà Đông, Hà Nội', city: 'Hà Nội', lat: 20.9795, lng: 105.7855, ownerKey: 'car' },
    { id: 'v32', name: 'VinFast VF e34 (2024) - Hòa Lạc', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Điện', seats: '5 chỗ', price: 780000, rating: '4.9', trips: '64 chuyến', address: 'Khu CNC Hòa Lạc, Thạch Thất, Hà Nội', city: 'Hà Nội', lat: 21.0135, lng: 105.5262, ownerKey: 'car' },
    { id: 'v33', name: 'VinFast Feliz S (2025) - ĐN', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Điện', seats: '2 chỗ', price: 145000, rating: '4.9', trips: '128 chuyến', address: '36 Bạch Đằng, Hải Châu, Đà Nẵng', city: 'Đà Nẵng', lat: 16.0678, lng: 108.2244, ownerKey: 'moto' },
    { id: 'v34', name: 'Honda Air Blade 160 (2024) - ĐN', type: 'moto', category: 'Xe máy', transmission: 'Số tự động', fuel: 'Xăng', seats: '2 chỗ', price: 165000, rating: '4.8', trips: '156 chuyến', address: '88 Võ Nguyên Giáp, Sơn Trà, Đà Nẵng', city: 'Đà Nẵng', lat: 16.0678, lng: 108.2445, ownerKey: 'moto' },
    { id: 'v35', name: 'VinFast VF 6 Plus (2025) - ĐN', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Điện', seats: '5 chỗ', price: 860000, rating: '4.9', trips: '74 chuyến', address: '150 Nguyễn Văn Linh, Hải Châu, Đà Nẵng', city: 'Đà Nẵng', lat: 16.0605, lng: 108.2165, ownerKey: 'car' },
    { id: 'v36', name: 'Mitsubishi Xpander AT (2024) - ĐN', type: 'car', category: 'Ô tô', transmission: 'Số tự động', fuel: 'Xăng', seats: '7 chỗ', price: 820000, rating: '4.8', trips: '112 chuyến', address: '22 Lê Văn Hiến, Ngũ Hành Sơn, Đà Nẵng', city: 'Đà Nẵng', lat: 16.0218, lng: 108.2512, ownerKey: 'car' }
  ];

  const OWNERS = {
    moto: {
      initials: 'GR',
      name: 'GreenRide Quận 1 (Anh Lê Hoàng Nam)',
      rating: '4.9',
      trips: '337 chuyến',
      response: 'Phản hồi 99% trong 5 phút',
      get addr() { return localStorage.getItem('ridehub_store_station_address') || '45 Lý Tự Trọng, Quận 1, TP.HCM'; },
      fleetIds: ['v1', 'v2', 'v3']
    },
    car: {
      initials: 'ED',
      name: 'EcoDrive Thủ Đức (Chị Nguyễn Thu Thảo)',
      rating: '4.8',
      trips: '150 chuyến',
      response: 'Phản hồi 98% trong 10 phút',
      addr: '240 Võ Văn Ngân, Thủ Đức, TP.HCM',
      fleetIds: ['v13', 'v16', 'v14']
    }
  };

  const FAVORITES_KEY = 'ridehub_favorite_vehicles';

  function formatCurrency(value) {
    return Number(value).toLocaleString('vi-VN') + 'đ';
  }

  function inferVehicleBrand(vehicle) {
    if (vehicle && vehicle.brand && String(vehicle.brand).trim()) {
      return String(vehicle.brand).trim();
    }
    const n = String((vehicle && vehicle.name) || '').toLowerCase();
    if (n.includes('vinfast') || /\bvf\s*[356789e]/i.test(n) || n.includes('feliz') || n.includes('klara') || n.includes('evo') || n.includes('vento')) return 'VinFast';
    if (n.includes('honda') || n.includes('vision') || n.includes('wave') || n.includes('air blade') || n.includes('sh mode') || n.includes('city')) return 'Honda';
    if (n.includes('yamaha') || n.includes('grande') || n.includes('exciter') || n.includes('sirius')) return 'Yamaha';
    if (n.includes('dat bike') || n.includes('weaver')) return 'Dat Bike';
    if (n.includes('mazda')) return 'Mazda';
    if (n.includes('toyota') || n.includes('fortuner') || n.includes('corolla') || n.includes('vios')) return 'Toyota';
    if (n.includes('hyundai') || n.includes('accent') || n.includes('tucson')) return 'Hyundai';
    if (n.includes('kia') || n.includes('carnival') || n.includes('seltos')) return 'Kia';
    if (n.includes('mitsubishi') || n.includes('xpander')) return 'Mitsubishi';
    if (n.includes('suzuki')) return 'Suzuki';
    if (n.includes('piaggio') || n.includes('vespa')) return 'Piaggio';
    if (n.includes('ford')) return 'Ford';
    return 'Khác';
  }

  function getCustomFleetList() {
    try {
      const rawFleet = localStorage.getItem('ridehub_store_fleet_v2');
      if (rawFleet) {
        const fleetList = JSON.parse(rawFleet);
        if (Array.isArray(fleetList)) {
          const storeAddr = localStorage.getItem('ridehub_store_station_address') || localStorage.getItem('ridehub_store_address') || '45 Lý Tự Trọng, Quận 1, TP.HCM';
          return fleetList.map(item => {
            const isCar = (item.category === 'Ô tô' || item.category === 'car' || item.type === 'car');
            return {
              id: String(item.id),
              name: item.name || 'Xe RideHub',
              brand: inferVehicleBrand(item),
              type: isCar ? 'car' : 'moto',
              category: item.category || (isCar ? 'Ô tô' : 'Xe máy'),
              transmission: item.transmission || 'Số tự động',
              fuel: item.fuel || 'Xăng',
              seats: item.seats || (isCar ? '5 chỗ' : '2 chỗ'),
              price: Number(item.price) || 150000,
              rating: item.rating || '4.9',
              trips: item.trips || '120 chuyến',
              address: item.address || storeAddr,
              ownerKey: isCar ? 'car' : 'moto',
              photos: Array.isArray(item.photos) ? item.photos : [],
              addons: Array.isArray(item.addons) ? item.addons : [],
              status: item.status || 'Sẵn sàng',
              desc: item.desc || '',
              collateral: item.collateral || '',
              terms: item.terms || '',
              surcharge: item.surcharge || '',
              cancelPolicy: item.cancelPolicy || '',
              maintenanceSchedule: item.maintenanceSchedule || null,
              washSchedule: item.washSchedule || null
            };
          });
        }
      }
    } catch (_) {}
    return [];
  }

  function getAllVehicles() {
    const baseWithBrand = VEHICLES.map(v => ({ ...v, brand: inferVehicleBrand(v) }));
    const custom = getCustomFleetList();
    if (!custom.length) return baseWithBrand;
    const customIds = new Set(custom.map(c => c.id));
    const defaultFiltered = baseWithBrand.filter(v => !customIds.has(v.id));
    return [...custom, ...defaultFiltered];
  }

  function getVehicleById(id) {
    if (!id) return null;
    const all = getAllVehicles();
    const found = all.find((vehicle) => String(vehicle.id) === String(id)) || null;
    if (!found) return null;
    try {
      const rawOv = sessionStorage.getItem('ridehub_local_branch_override');
      if (rawOv) {
        const ov = JSON.parse(rawOv);
        if (ov && String(ov.id) === String(id) && ov.address) {
          return { ...found, address: ov.address, lat: ov.lat || found.lat, lng: ov.lng || found.lng };
        }
      }
    } catch (_) {}
    return found;
  }

  function getOwnerForVehicle(vehicle) {
    return OWNERS[vehicle && vehicle.ownerKey] || OWNERS.moto;
  }

  function getOwnerFleet(owner) {
    return (owner.fleetIds || []).map(getVehicleById).filter(Boolean);
  }

  function getFavorites() {
    try {
      const raw = localStorage.getItem(FAVORITES_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (_) {
      return [];
    }
  }

  function saveFavorites(list) {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(list));
  }

  function isFavorite(vehicle) {
    return getFavorites().some((item) => item.id === vehicle.id || item.name === vehicle.name);
  }

  function toggleFavorite(vehicle) {
    let list = getFavorites();
    const exists = list.some((item) => item.id === vehicle.id || item.name === vehicle.name);
    if (exists) {
      list = list.filter((item) => item.id !== vehicle.id && item.name !== vehicle.name);
      saveFavorites(list);
      return false;
    }
    list.push({
      id: vehicle.id,
      name: vehicle.name,
      specs: `${vehicle.transmission} · ${vehicle.fuel} · ${vehicle.seats}`,
      address: vehicle.address,
      price: formatCurrency(vehicle.price) + '/ngày',
      svg: getVehicleSvg(vehicle)
    });
    saveFavorites(list);
    return true;
  }

  const MODEL_PRESETS = {
    vision: [
      'https://images.unsplash.com/photo-1558981403-c5f9899a28bc?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1568772585407-9361f9bf3a87?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1599819811279-d5ad9cccf838?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1591637333184-19aa84b3e01f?auto=format&fit=crop&w=800&q=80'
    ],
    feliz: [
      'https://images.unsplash.com/photo-1558981806-ec527fa84c39?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1558981403-c5f9899a28bc?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1558980664-3a031cf67ea8?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1558981285-6f0c94958bb6?auto=format&fit=crop&w=800&q=80'
    ],
    datbike: [
      'https://images.unsplash.com/photo-1558980664-769d59546b3d?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1558981403-c5f9899a28bc?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1558980664-3a031cf67ea8?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1558981806-ec527fa84c39?auto=format&fit=crop&w=800&q=80'
    ],
    vf5: [
      'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1542282088-72c9c27ed0cd?auto=format&fit=crop&w=800&q=80'
    ],
    mazda3: [
      'https://images.unsplash.com/photo-1542282088-72c9c27ed0cd?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80'
    ],
    car_default: [
      'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=800&q=80'
    ],
    moto_default: [
      'https://images.unsplash.com/photo-1558981403-c5f9899a28bc?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1568772585407-9361f9bf3a87?auto=format&fit=crop&w=800&q=80',
      'https://images.unsplash.com/photo-1599819811279-d5ad9cccf838?auto=format&fit=crop&w=800&q=80'
    ]
  };

  function getVehiclePhotos(vehicle) {
    const photos = [];
    if (vehicle && Array.isArray(vehicle.photos) && vehicle.photos.length) {
      vehicle.photos.forEach(p => { if (p && !photos.includes(p)) photos.push(p); });
    }
    try {
      const raw = localStorage.getItem('ridehub_store_fleet_v2');
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          const matched = list.find(item =>
            String(item.id) === String(vehicle.id) ||
            (item.name && vehicle.name && (vehicle.name.toLowerCase().includes(item.name.toLowerCase()) || item.name.toLowerCase().includes(vehicle.name.toLowerCase())))
          );
          if (matched && Array.isArray(matched.photos)) {
            matched.photos.forEach(p => { if (p && !photos.includes(p)) photos.push(p); });
          }
          if (matched && matched.image_url && !photos.includes(matched.image_url)) {
            photos.push(matched.image_url);
          }
        }
      }
    } catch (_) {}

    if (vehicle && vehicle.image_url && !photos.includes(vehicle.image_url)) {
      photos.unshift(vehicle.image_url);
    }

    if (!photos.length && vehicle) {
      const nameLower = (vehicle.name || '').toLowerCase();
      if (nameLower.includes('vision')) photos.push(...MODEL_PRESETS.vision);
      else if (nameLower.includes('feliz') || nameLower.includes('evo') || nameLower.includes('klara') || nameLower.includes('vento')) photos.push(...MODEL_PRESETS.feliz);
      else if (nameLower.includes('dat bike') || nameLower.includes('weaver') || nameLower.includes('exciter')) photos.push(...MODEL_PRESETS.datbike);
      else if (nameLower.includes('wave') || nameLower.includes('sirius') || nameLower.includes('air blade') || nameLower.includes('grande') || nameLower.includes('sh mode')) photos.push(...MODEL_PRESETS.moto_default);
      else if (nameLower.includes('vf 5') || nameLower.includes('vf5') || nameLower.includes('vf 6') || nameLower.includes('vf 8') || nameLower.includes('vf 9') || nameLower.includes('vf e34')) photos.push(...MODEL_PRESETS.vf5);
      else if (nameLower.includes('mazda') || nameLower.includes('sedan') || nameLower.includes('accent') || nameLower.includes('city') || nameLower.includes('corolla')) photos.push(...MODEL_PRESETS.mazda3);
      else if (nameLower.includes('fortuner') || nameLower.includes('carnival') || nameLower.includes('xpander')) photos.push(...MODEL_PRESETS.car_default);
      else if (vehicle.type === 'car' || (vehicle.category && String(vehicle.category).toLowerCase().includes('ô tô'))) photos.push(...MODEL_PRESETS.car_default);
      else photos.push(...MODEL_PRESETS.moto_default);
    }

    return photos;
  }

  function getVehicleSvg(vehicle) {
    const photos = getVehiclePhotos(vehicle);
    const fallbackUrl = vehicle && (vehicle.type === 'car' || (vehicle.category && String(vehicle.category).toLowerCase().includes('ô tô')))
      ? MODEL_PRESETS.car_default[0]
      : MODEL_PRESETS.moto_default[0];
    const imgSrc = photos.length > 0 ? photos[0] : fallbackUrl;
    return `<img src="${imgSrc}" alt="${(vehicle && vehicle.name) || 'Xe RideHub'}" style="width:100%;height:100%;min-height:130px;object-fit:cover;border-radius:12px;display:block;" onerror="this.onerror=null;this.src='${fallbackUrl}';" />`;
  }

  global.RideHubData = {
    VEHICLES,
    OWNERS,
    FAVORITES_KEY,
    formatCurrency,
    inferVehicleBrand,
    getAllVehicles,
    getVehicleById,
    getOwnerForVehicle,
    getOwnerFleet,
    getFavorites,
    saveFavorites,
    isFavorite,
    toggleFavorite,
    getVehiclePhotos,
    getVehicleSvg
  };
})(window);
