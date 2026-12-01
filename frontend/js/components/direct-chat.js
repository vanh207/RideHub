/* ==========================================================================
   RIDEHUB DIRECT MULTI-ROLE CHAT ENGINE & LIVE CHAT DRAWER (direct-chat.js)
   Kết nối thời gian thực 2 chiều giữa 3 vai trò:
   - Khách thuê (customer) <-> Chủ xe / Cửa hàng (store_owner)
   - Khách thuê (customer) <-> Quản trị viên (admin)
   - Chủ xe / Cửa hàng (store_owner) <-> Quản trị viên (admin)
   Đồng bộ kép: localStorage + BroadcastChannel + FastAPI /api/chat/direct/*
   ========================================================================== */
(function (global) {
  'use strict';

  if (global.RideHubDirectChat) return;

  const REGISTRY_KEY = 'ridehub_direct_threads_v2';
  const UNREAD_KEY_PREFIX = 'ridehub_direct_read_ts_';
  const BC_NAME = 'ridehub_direct_chat_v2';
  const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(BC_NAME) : null;

  function getApiBase() {
    if (typeof global.CONFIG !== 'undefined' && global.CONFIG.API_BASE_URL) {
      return global.CONFIG.API_BASE_URL.replace(/\/+$/, '') + '/chat/direct';
    }
    if (window.location.port === '8000' || window.location.port === '') {
      return '/api/chat/direct';
    }
    return 'http://127.0.0.1:8000/api/chat/direct';
  }

  function slugifyKey(str, fallback) {
    const raw = String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return (raw || fallback || 'default').slice(0, 36);
  }

  function resolveOwnerKey(ownerName) {
    const lower = String(ownerName || '').toLowerCase();
    if (!lower || lower.includes('greenride')) return 'greenride_q1';
    if (lower.includes('autocity')) return 'autocity_q7';
    return slugifyKey(ownerName, 'greenride_q1');
  }

  function getCurrentUserIdentity(overrideRole) {
    let cur = null;
    try {
      cur = (global.AuthRBAC && global.AuthRBAC.getCurrentUser()) ||
        JSON.parse(localStorage.getItem('ridehub_current_user') || localStorage.getItem('ridehub_user') || 'null');
    } catch (_) {}

    let role = overrideRole || (cur && cur.role) || 'customer';
    if (role === 'store_staff') role = 'store_owner';
    if (!['customer', 'store_owner', 'admin'].includes(role)) role = 'customer';

    if (role === 'store_owner') {
      const storeName = (cur && cur.role && cur.role.startsWith('store') && cur.storeName)
        ? cur.storeName
        : 'GreenRide Quận 1 (Chủ xe)';
      return {
        role: 'store_owner',
        key: resolveOwnerKey(storeName),
        name: (cur && (cur.role === 'store_owner' || cur.role === 'store_staff') && cur.name)
          ? `${storeName.split('(')[0].trim()} (${cur.name})`
          : storeName,
        initials: 'GR',
      };
    }

    if (role === 'admin') {
      return {
        role: 'admin',
        key: 'admin_hq',
        name: (cur && cur.role === 'admin' && cur.name)
          ? `${cur.name} (Admin RideHub)`
          : 'Ban Quản Trị RideHub (Admin)',
        initials: 'AD',
      };
    }

    // Customer
    const isRealCust = cur && (!cur.role || cur.role === 'customer');
    const custName = (isRealCust && (cur.name || cur.full_name)) ? (cur.name || cur.full_name) : 'Khách thuê RideHub';
    const rawId = (isRealCust && (cur.id || cur.email || cur.phone || cur.name))
      ? String(cur.id || cur.email || cur.phone || cur.name)
      : 'khach_thue';
    const custKey = slugifyKey(rawId, 'khach_thue');
    const initials = custName.trim().split(/\s+/).map((w) => w[0]).join('').slice(-2).toUpperCase() || 'KH';

    return {
      role: 'customer',
      key: custKey,
      name: custName,
      phone: (isRealCust && cur.phone) ? cur.phone : '',
      email: (isRealCust && cur.email) ? cur.email : '',
      initials,
    };
  }

  function buildStoreCustomerChannelId(ownerKey, customerKey) {
    return `dm__store__${slugifyKey(ownerKey, 'greenride_q1')}__cust__${slugifyKey(customerKey, 'khach_thue')}`;
  }

  function buildCustomerAdminChannelId(customerKey) {
    return `dm__cust__${slugifyKey(customerKey, 'khach_thue')}__admin`;
  }

  function buildStoreAdminChannelId(ownerKey) {
    return `dm__store__${slugifyKey(ownerKey, 'greenride_q1')}__admin`;
  }

  function getRegistry() {
    try {
      const raw = localStorage.getItem(REGISTRY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (_) {}
    return {};
  }

  function saveRegistry(reg) {
    try {
      localStorage.setItem(REGISTRY_KEY, JSON.stringify(reg));
    } catch (_) {}
  }

  function upsertThreadMeta(meta) {
    if (!meta || !meta.channelId) return;
    const reg = getRegistry();
    const prev = reg[meta.channelId] || {};
    reg[meta.channelId] = {
      ...prev,
      ...meta,
      updatedAt: Math.max(Number(meta.updatedAt || 0), Number(prev.updatedAt || 0), Date.now()),
    };
    saveRegistry(reg);
  }

  function getLocalChannelMessages(channelId) {
    if (!channelId) return [];
    try {
      const raw = localStorage.getItem(channelId);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (_) {}
    return [];
  }

  function saveLocalChannelMessages(channelId, list) {
    if (!channelId) return;
    try {
      localStorage.setItem(channelId, JSON.stringify(list));
    } catch (_) {}
  }

  function mergeMessagesIntoLocal(channelId, incomingList) {
    if (!channelId || !Array.isArray(incomingList) || !incomingList.length) {
      return getLocalChannelMessages(channelId);
    }
    const existing = getLocalChannelMessages(channelId);
    const seenIds = new Set(
      existing.map((m) => m.clientMsgId || `${m.senderRole}_${m.time}_${m.text}`)
    );
    let changed = false;
    incomingList.forEach((m) => {
      const key = m.clientMsgId || `${m.senderRole}_${m.time}_${m.text}`;
      if (!seenIds.has(key)) {
        seenIds.add(key);
        existing.push(m);
        changed = true;
      }
    });
    if (changed) {
      existing.sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
      saveLocalChannelMessages(channelId, existing);
    }
    return existing;
  }

  function markChannelRead(role, channelId) {
    if (!channelId) return;
    try {
      localStorage.setItem(`${UNREAD_KEY_PREFIX}${role}_${channelId}`, String(Date.now() + 500));
    } catch (_) {}
    updateNavBadges();
  }

  function getLastReadTs(role, channelId) {
    try {
      return Number(localStorage.getItem(`${UNREAD_KEY_PREFIX}${role}_${channelId}`) || 0);
    } catch (_) {
      return 0;
    }
  }

  function countChannelUnread(role, channelId) {
    const lastRead = getLastReadTs(role, channelId);
    const msgs = getLocalChannelMessages(channelId);
    return msgs.filter((m) => m.senderRole !== role && m.senderRole !== 'ai' && Number(m.time || 0) > lastRead).length;
  }

  async function syncChannelFromApi(channelId) {
    if (!channelId || !channelId.startsWith('dm_')) {
      return getLocalChannelMessages(channelId);
    }
    try {
      const res = await fetch(`${getApiBase()}/channels/${encodeURIComponent(channelId)}/messages`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.messages)) {
          const merged = mergeMessagesIntoLocal(channelId, data.messages);
          if (merged.length > 0) {
            const last = merged[merged.length - 1];
            upsertThreadMeta({
              channelId,
              customerKey: last.customerKey || '',
              customerName: last.customerName || '',
              ownerKey: last.ownerKey || '',
              ownerName: last.ownerName || '',
              ownerInitials: last.ownerInitials || '',
              ownerAddr: last.ownerAddr || '',
              vehicleName: last.vehicleName || '',
              lastMessage: last.text,
              lastSenderRole: last.senderRole,
              lastSenderName: last.senderName,
              updatedAt: last.time,
            });
          }
          return merged;
        }
      }
    } catch (_) {}
    return getLocalChannelMessages(channelId);
  }

  async function syncThreadsFromApi(role) {
    const me = getCurrentUserIdentity(role);
    try {
      const qs = new URLSearchParams({ role: me.role });
      if (me.role === 'customer') qs.set('customer_key', me.key);
      if (me.role === 'store_owner') qs.set('owner_key', me.key);
      const res = await fetch(`${getApiBase()}/threads?${qs.toString()}`, {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.threads)) {
          data.threads.forEach((t) => upsertThreadMeta(t));
          // Đồng bộ tin nhắn của các thread có cập nhật mới
          await Promise.all(
            data.threads.slice(0, 8).map((t) => syncChannelFromApi(t.channelId))
          );
        }
      }
    } catch (_) {}
    return buildThreadsForRole(me.role);
  }

  function buildThreadsForRole(role) {
    const me = getCurrentUserIdentity(role);
    const reg = getRegistry();
    const regValues = Object.values(reg);
    const threads = [];
    const addedChannels = new Set();

    const addThread = (item) => {
      if (!item || !item.channelId || addedChannels.has(item.channelId)) return;
      addedChannels.add(item.channelId);
      const msgs = getLocalChannelMessages(item.channelId);
      const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      const unread = item.type === 'ai' ? 0 : countChannelUnread(me.role, item.channelId);
      threads.push({
        ...item,
        preview: lastMsg ? `${lastMsg.senderRole === me.role ? 'Bạn: ' : ''}${lastMsg.text}` : (item.preview || 'Bắt đầu cuộc trò chuyện trực tiếp'),
        updatedAt: lastMsg ? Number(lastMsg.time || 0) : Number(item.updatedAt || 0),
        unreadCount: unread,
      });
    };

    if (me.role === 'customer') {
      // 1. Các chủ xe khách đã mở hội thoại hoặc chủ xe mặc định GreenRide Q.1
      const myStoreMetas = regValues
        .filter((m) => m.channelId && m.channelId.includes('__store__') && m.channelId.includes(`__cust__${me.key}`))
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));

      myStoreMetas.forEach((m) => {
        const oName = m.ownerName || 'GreenRide Quận 1 (Chủ xe)';
        addThread({
          id: `store_${m.ownerKey || resolveOwnerKey(oName)}`,
          type: 'store_owner',
          name: oName,
          initials: m.ownerInitials || 'GR',
          addr: m.vehicleName ? `Xe quan tâm: ${m.vehicleName} · ${m.ownerAddr || 'TP.HCM'}` : (m.ownerAddr || '45 Lý Tự Trọng, Quận 1, TP.HCM'),
          preview: m.lastMessage || 'Trao đổi trực tiếp với chủ xe về lịch nhận & giao xe',
          channelId: m.channelId,
          ownerKey: m.ownerKey || resolveOwnerKey(oName),
          ownerName: oName,
          ownerInitials: m.ownerInitials || 'GR',
          ownerAddr: m.ownerAddr || '45 Lý Tự Trọng, Quận 1, TP.HCM',
          customerKey: me.key,
          customerName: me.name,
          vehicleName: m.vehicleName || '',
          updatedAt: m.updatedAt || 100,
        });
      });

      const defaultStoreChan = buildStoreCustomerChannelId('greenride_q1', me.key);
      if (!addedChannels.has(defaultStoreChan)) {
        addThread({
          id: 'store_greenride_q1',
          type: 'store_owner',
          name: 'GreenRide Quận 1 (Chủ xe)',
          initials: 'GR',
          addr: '45 Lý Tự Trọng, Phường Bến Nghé, Quận 1, TP.HCM',
          preview: 'Trao đổi với chủ xe về nhận xe và giao tận nơi',
          channelId: defaultStoreChan,
          ownerKey: 'greenride_q1',
          ownerName: 'GreenRide Quận 1 (Chủ xe)',
          ownerInitials: 'GR',
          ownerAddr: '45 Lý Tự Trọng, Phường Bến Nghé, Quận 1, TP.HCM',
          customerKey: me.key,
          customerName: me.name,
          updatedAt: 90,
        });
      }

      // 2. Kênh Admin CSKH
      const custAdminChan = buildCustomerAdminChannelId(me.key);
      addThread({
        id: 'admin_cskh',
        type: 'admin',
        name: 'Ban Quản Trị & CSKH RideHub (Admin)',
        initials: 'AD',
        addr: 'Hỗ trợ khách hàng, xác thực eKYC & đối soát cọc 24/7',
        preview: 'Nhắn tin trực tiếp tới Quản trị viên hệ thống',
        channelId: custAdminChan,
        customerKey: me.key,
        customerName: me.name,
        updatedAt: 80,
      });

      // 3. Kênh Trợ lý AI
      addThread({
        id: 'ai_customer',
        type: 'ai',
        name: 'Trợ lý AI RideHub',
        initials: 'AI',
        addr: 'Tư vấn tự động 24/7',
        preview: 'Hỏi nhanh về giá thuê, cọc PayOS 30%, thủ tục nhận xe',
        channelId: `ai_customer_${me.key}`,
        updatedAt: 10,
      });

      return threads;
    }

    if (me.role === 'store_owner') {
      // 1. Động: tất cả khách hàng đã nhắn tin cho cửa hàng
      const storeCustMetas = regValues
        .filter((m) => m.channelId && m.channelId.includes('__store__') && m.channelId.includes('__cust__'))
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));

      storeCustMetas.forEach((m) => {
        const cName = m.customerName || 'Khách thuê RideHub';
        const cInit = cName.trim().split(/\s+/).map((w) => w[0]).join('').slice(-2).toUpperCase() || 'KH';
        addThread({
          id: `cust_${m.channelId}`,
          type: 'customer',
          name: `${cName} (Khách thuê)`,
          initials: cInit,
          addr: m.vehicleName
            ? `Quan tâm xe: ${m.vehicleName} · Trạm: ${m.ownerName || 'GreenRide Q.1'}`
            : `Khách hàng liên hệ thuê xe · ${m.ownerName || 'GreenRide Q.1'}`,
          preview: m.lastMessage || 'Khách thuê liên hệ trao đổi nhận xe',
          channelId: m.channelId,
          customerKey: m.customerKey || '',
          customerName: cName,
          ownerKey: m.ownerKey || 'greenride_q1',
          ownerName: m.ownerName || 'GreenRide Quận 1 (Chủ xe)',
          vehicleName: m.vehicleName || '',
          updatedAt: m.updatedAt || 100,
        });
      });

      // Nếu chưa có khách nào nhắn, hiển thị kênh khách mẫu sẵn sàng
      if (storeCustMetas.length === 0) {
        const sampleChan = buildStoreCustomerChannelId('greenride_q1', 'khach_thue');
        addThread({
          id: `cust_${sampleChan}`,
          type: 'customer',
          name: 'Khách thuê RideHub',
          initials: 'KH',
          addr: 'Kênh nhận tin nhắn trực tiếp từ khách xem xe & đặt xe',
          preview: ' Tin nhắn từ khách bấm "Chat với chủ xe" sẽ hiển thị tại đây',
          channelId: sampleChan,
          customerKey: 'khach_thue',
          customerName: 'Khách thuê RideHub',
          ownerKey: 'greenride_q1',
          ownerName: 'GreenRide Quận 1 (Chủ xe)',
          updatedAt: 90,
        });
      }

      // 2. Kênh làm việc với Admin
      const storeAdminChan = buildStoreAdminChannelId(me.key);
      addThread({
        id: 'store_to_admin',
        type: 'admin',
        name: 'Ban Quản Trị RideHub (Admin)',
        initials: 'AD',
        addr: 'Phòng Vận Hành, Duyệt Trạm & Quyết Toán PayOS',
        preview: 'Trao đổi trực tiếp với Quản trị viên sàn',
        channelId: storeAdminChan,
        ownerKey: me.key,
        ownerName: me.name,
        updatedAt: 80,
      });

      // 3. Trợ lý AI Vận hành
      addThread({
        id: 'ai_operator',
        type: 'ai',
        name: 'Trợ lý AI Vận Hành Cửa Hàng',
        initials: 'AI',
        addr: 'Hỗ trợ nghiệp vụ trạm xe 24/7',
        preview: 'Hỏi về quy trình duyệt 15p, cấu hình phí giao xe, eKYC',
        channelId: 'ai_operator_store',
        updatedAt: 10,
      });

      return threads;
    }

    // Role === 'admin'
    // 1. Tất cả khách hàng nhắn cho Admin
    const custAdminMetas = regValues
      .filter((m) => m.channelId && m.channelId.includes('__cust__') && m.channelId.endsWith('__admin'))
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));

    custAdminMetas.forEach((m) => {
      const cName = m.customerName || 'Khách thuê RideHub';
      const cInit = cName.trim().split(/\s+/).map((w) => w[0]).join('').slice(-2).toUpperCase() || 'KH';
      addThread({
        id: `adm_cust_${m.channelId}`,
        type: 'customer',
        name: `${cName} (Khách thuê)`,
        initials: cInit,
        addr: 'Hỗ trợ khách hàng · Xác thực eKYC & Khiếu nại cọc',
        preview: m.lastMessage || 'Khách hàng gửi yêu cầu hỗ trợ',
        channelId: m.channelId,
        customerKey: m.customerKey || '',
        customerName: cName,
        updatedAt: m.updatedAt || 100,
      });
    });

    if (custAdminMetas.length === 0) {
      const defaultCustAdmin = buildCustomerAdminChannelId('khach_thue');
      addThread({
        id: `adm_cust_${defaultCustAdmin}`,
        type: 'customer',
        name: 'Khách thuê RideHub (Hỗ trợ CSKH)',
        initials: 'KH',
        addr: 'Kênh tiếp nhận hỗ trợ khách thuê & thẩm định eKYC',
        preview: 'Tin nhắn khách hàng gửi Admin sẽ hiển thị tại đây',
        channelId: defaultCustAdmin,
        customerKey: 'khach_thue',
        customerName: 'Khách thuê RideHub',
        updatedAt: 95,
      });
    }

    // 2. Tất cả Chủ cửa hàng nhắn cho Admin
    const storeAdminMetas = regValues
      .filter((m) => m.channelId && m.channelId.includes('__store__') && m.channelId.endsWith('__admin'))
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));

    storeAdminMetas.forEach((m) => {
      const oName = m.ownerName || 'GreenRide Quận 1 (Chủ trạm)';
      addThread({
        id: `adm_store_${m.channelId}`,
        type: 'store_owner',
        name: oName.includes('Chủ') ? oName : `${oName} (Chủ trạm)`,
        initials: m.ownerInitials || 'GR',
        addr: m.ownerAddr || 'Đối tác trạm cho thuê xe trên hệ thống',
        preview: m.lastMessage || 'Chủ cửa hàng trao đổi vận hành & đối soát',
        channelId: m.channelId,
        ownerKey: m.ownerKey || 'greenride_q1',
        ownerName: oName,
        updatedAt: m.updatedAt || 92,
      });
    });

    const defaultStoreAdmin = buildStoreAdminChannelId('greenride_q1');
    if (!addedChannels.has(defaultStoreAdmin)) {
      addThread({
        id: 'adm_store_greenride_q1',
        type: 'store_owner',
        name: 'GreenRide Quận 1 (Chủ trạm)',
        initials: 'GR',
        addr: '45 Lý Tự Trọng, Quận 1 · Đối tác cửa hàng xác thực',
        preview: 'Kênh điều phối vận hành & quyết toán doanh thu với trạm',
        channelId: defaultStoreAdmin,
        ownerKey: 'greenride_q1',
        ownerName: 'GreenRide Quận 1 (Chủ trạm)',
        updatedAt: 90,
      });
    }

    // 3. Trợ lý AI Quản trị
    addThread({
      id: 'ai_admin',
      type: 'ai',
      name: 'Trợ lý AI Quản Trị Hệ Thống',
      initials: 'AI',
      addr: 'Giám sát vận hành toàn sàn',
      preview: 'Tra cứu nhanh chính sách duyệt trạm, đối soát PayOS & Audit',
      channelId: 'ai_admin_system',
      updatedAt: 10,
    });

    return threads;
  }

  async function sendDirectMessage(opts) {
    const senderRole = opts.senderRole || getCurrentUserIdentity().role;
    const me = getCurrentUserIdentity(senderRole);
    const text = String(opts.text || '').trim();
    if (!text || !opts.channelId) return null;

    const now = Date.now();
    const clientMsgId = `msg_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const msgObj = {
      clientMsgId,
      channelId: opts.channelId,
      senderRole: me.role,
      senderName: opts.senderName || me.name,
      targetRole: opts.targetRole || '',
      targetName: opts.targetName || '',
      customerKey: opts.customerKey || (me.role === 'customer' ? me.key : ''),
      customerName: opts.customerName || (me.role === 'customer' ? me.name : ''),
      ownerKey: opts.ownerKey || (me.role === 'store_owner' ? me.key : 'greenride_q1'),
      ownerName: opts.ownerName || (me.role === 'store_owner' ? me.name : 'GreenRide Quận 1 (Chủ xe)'),
      ownerInitials: opts.ownerInitials || 'GR',
      ownerAddr: opts.ownerAddr || '45 Lý Tự Trọng, Quận 1, TP.HCM',
      vehicleName: opts.vehicleName || '',
      text,
      time: now,
    };

    // 1. Lưu ngay vào localStorage + Registry để hiển thị tức thì (0ms latency)
    mergeMessagesIntoLocal(opts.channelId, [msgObj]);
    upsertThreadMeta({
      channelId: opts.channelId,
      customerKey: msgObj.customerKey,
      customerName: msgObj.customerName,
      ownerKey: msgObj.ownerKey,
      ownerName: msgObj.ownerName,
      ownerInitials: msgObj.ownerInitials,
      ownerAddr: msgObj.ownerAddr,
      vehicleName: msgObj.vehicleName,
      lastMessage: msgObj.text,
      lastSenderRole: msgObj.senderRole,
      lastSenderName: msgObj.senderName,
      updatedAt: now,
    });
    markChannelRead(me.role, opts.channelId);

    // 2. Phát sự kiện qua BroadcastChannel cho các tab đang mở cùng trình duyệt
    if (bc) {
      try {
        bc.postMessage({ type: 'DIRECT_CHAT_MSG', channelId: opts.channelId, message: msgObj });
      } catch (_) {}
    }

    // 3. Đẩy thông báo chuông (Bell Notification) cho đúng Role nhận tin
    if (global.AuthRBAC && typeof global.AuthRBAC.pushNotification === 'function') {
      const targetRoles = [];
      if (msgObj.targetRole === 'store_owner') targetRoles.push('store_owner', 'store_staff');
      else if (msgObj.targetRole === 'admin') targetRoles.push('admin');
      else if (msgObj.targetRole === 'customer') targetRoles.push('customer');

      if (targetRoles.length > 0) {
        const roleParam = msgObj.targetRole === 'store_owner' ? 'store_owner' : msgObj.targetRole;
        global.AuthRBAC.pushNotification({
          roles: targetRoles,
          type: 'system',
          title: `Tin nhắn mới từ ${msgObj.senderName}`,
          body: text.length > 90 ? text.slice(0, 90) + '...' : text,
          link: `chat.html?as_role=${roleParam}&channel=${encodeURIComponent(opts.channelId)}`,
        });
      }
    }

    // 4. Đồng bộ lên Backend API (/api/chat/direct/send) để các trình duyệt/phiên khác nhận được ngay
    if (opts.channelId.startsWith('dm_')) {
      try {
        const token = (global.AuthRBAC && global.AuthRBAC.getToken()) || localStorage.getItem('ridehub_token') || '';
        await fetch(`${getApiBase()}/send`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            channel_id: opts.channelId,
            message: text,
            sender_role: msgObj.senderRole,
            sender_name: msgObj.senderName,
            target_role: msgObj.targetRole || 'store_owner',
            target_name: msgObj.targetName || '',
            customer_key: msgObj.customerKey,
            customer_name: msgObj.customerName,
            owner_key: msgObj.ownerKey,
            owner_name: msgObj.ownerName,
            owner_initials: msgObj.ownerInitials,
            owner_addr: msgObj.ownerAddr,
            vehicle_name: msgObj.vehicleName,
            client_msg_id: clientMsgId,
            time_ms: now,
          }),
        });
      } catch (_) {}
    }

    updateNavBadges();
    return msgObj;
  }

  async function clearChannelHistory(channelId) {
    if (!channelId) return;
    try {
      localStorage.removeItem(channelId);
      const reg = getRegistry();
      if (reg[channelId]) {
        reg[channelId].lastMessage = '';
        saveRegistry(reg);
      }
    } catch (_) {}
    if (bc) {
      try {
        bc.postMessage({ type: 'DIRECT_CHAT_CLEAR', channelId });
      } catch (_) {}
    }
    if (channelId.startsWith('dm_')) {
      try {
        await fetch(`${getApiBase()}/channels/${encodeURIComponent(channelId)}`, { method: 'DELETE' });
      } catch (_) {}
    }
  }

  function registerOwnerConversationForCustomer(ownerInfo = {}) {
    const me = getCurrentUserIdentity('customer');
    const ownerName = ownerInfo.ownerName || ownerInfo.name || 'GreenRide Quận 1 (Chủ xe)';
    const ownerKey = ownerInfo.ownerKey || resolveOwnerKey(ownerName);
    const ownerInitials = ownerInfo.ownerInitials || ownerInfo.initials || 'GR';
    const ownerAddr = ownerInfo.ownerAddr || ownerInfo.addr || '45 Lý Tự Trọng, Quận 1, TP.HCM';
    const vehicleName = ownerInfo.vehicleName || '';
    const channelId = buildStoreCustomerChannelId(ownerKey, me.key);

    upsertThreadMeta({
      channelId,
      customerKey: me.key,
      customerName: me.name,
      ownerKey,
      ownerName,
      ownerInitials,
      ownerAddr,
      vehicleName,
    });

    return {
      channelId,
      ownerKey,
      ownerName,
      ownerInitials,
      ownerAddr,
      customerKey: me.key,
      customerName: me.name,
      vehicleName,
    };
  }

  function getTotalUnreadForCurrentRole() {
    const me = getCurrentUserIdentity();
    const threads = buildThreadsForRole(me.role);
    return threads.reduce((sum, t) => sum + Number(t.unreadCount || 0), 0);
  }

  function updateNavBadges() {
    const total = getTotalUnreadForCurrentRole();
    document.querySelectorAll('.rh-chat-unread-badge').forEach((el) => {
      if (total > 0) {
        el.textContent = total > 99 ? '99+' : String(total);
        el.style.display = 'inline-flex';
      } else {
        el.style.display = 'none';
      }
    });
  }

  // =========================================================================
  // KHUNG CHAT TRỰC TIẾP NỔI NGAY TRÊN TRANG (DIRECT CHAT DRAWER / MODAL)
  // Hiển thị ngay lập tức khi bấm "Chat với chủ xe" hoặc "Chat với Admin"
  // =========================================================================
  let drawerEl = null;
  let activeDrawerThread = null;
  let drawerPollTimer = null;

  function ensureDrawerDom() {
    if (drawerEl) return drawerEl;
    const style = document.createElement('style');
    style.textContent = `
      .rh-dchat-drawer {
        position: fixed;
        right: 24px;
        bottom: 24px;
        width: min(400px, calc(100vw - 24px));
        height: min(560px, calc(100vh - 40px));
        background: #ffffff;
        border-radius: 20px;
        border: 1.5px solid #bbf7d0;
        box-shadow: 0 22px 50px rgba(15, 23, 42, 0.22);
        z-index: 10050;
        display: none;
        flex-direction: column;
        overflow: hidden;
        font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
      }
      .rh-dchat-drawer.is-open {
        display: flex;
        animation: rhDchatSlideUp 0.22s ease-out;
      }
      @keyframes rhDchatSlideUp {
        from { opacity: 0; transform: translateY(16px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .rh-dchat-head {
        background: linear-gradient(135deg, #15803d 0%, #166534 100%);
        color: #ffffff;
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .rh-dchat-tabs {
        display: flex;
        gap: 6px;
        overflow-x: auto;
        padding-bottom: 2px;
      }
      .rh-dchat-tab {
        border: 1px solid rgba(255,255,255,0.28);
        background: rgba(255,255,255,0.12);
        color: #ffffff;
        font-size: 11.5px;
        font-weight: 700;
        padding: 4px 10px;
        border-radius: 999px;
        cursor: pointer;
        white-space: nowrap;
      }
      .rh-dchat-tab.is-active {
        background: #ffffff;
        color: #15803d;
        border-color: #ffffff;
      }
      .rh-dchat-body {
        flex: 1;
        background: #f8fafc;
        padding: 14px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .rh-dchat-bubble {
        max-width: 82%;
        padding: 9px 13px;
        border-radius: 14px;
        font-size: 13px;
        line-height: 1.45;
        word-break: break-word;
      }
      .rh-dchat-bubble.is-me {
        align-self: flex-end;
        background: #16a34a;
        color: #ffffff;
        border-bottom-right-radius: 4px;
      }
      .rh-dchat-bubble.is-other {
        align-self: flex-start;
        background: #ffffff;
        color: #0f172a;
        border: 1px solid #e2e8f0;
        border-bottom-left-radius: 4px;
      }
      .rh-dchat-chips {
        display: flex;
        gap: 6px;
        padding: 8px 12px;
        background: #ffffff;
        border-top: 1px solid #f1f5f9;
        overflow-x: auto;
      }
      .rh-dchat-chip {
        border: 1px solid #bbf7d0;
        background: #f0fdf4;
        color: #15803d;
        border-radius: 999px;
        padding: 4px 10px;
        font-size: 11.5px;
        font-weight: 600;
        white-space: nowrap;
        cursor: pointer;
      }
      .rh-dchat-form {
        display: flex;
        gap: 8px;
        padding: 10px 12px;
        background: #ffffff;
        border-top: 1px solid #e2e8f0;
      }
      .rh-dchat-input {
        flex: 1;
        min-height: 38px;
        padding: 7px 12px;
        border-radius: 10px;
        border: 1.5px solid #cbd5e1;
        font-size: 13px;
        outline: none;
      }
      .rh-dchat-input:focus {
        border-color: #16a34a;
      }
    `;
    document.head.appendChild(style);

    drawerEl = document.createElement('div');
    drawerEl.id = 'rhDirectChatDrawer';
    drawerEl.className = 'rh-dchat-drawer';
    drawerEl.setAttribute('role', 'dialog');
    drawerEl.setAttribute('aria-label', 'Khung chat trực tiếp RideHub');
    drawerEl.innerHTML = `
      <div class="rh-dchat-head">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <div id="rhDchatAvatar" style="width:36px;height:36px;border-radius:10px;background:rgba(255,255,255,0.22);border:1.5px solid rgba(255,255,255,0.5);display:grid;place-items:center;font-weight:800;font-size:13px;flex-shrink:0;">GR</div>
            <div style="min-width:0;">
              <div id="rhDchatTitle" style="font-weight:800;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">GreenRide Quận 1 (Chủ xe)</div>
              <div id="rhDchatSub" style="font-size:11px;opacity:0.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Kết nối trực tiếp thời gian thực</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <a id="rhDchatFullLink" href="chat.html" title="Mở trang Tin nhắn đầy đủ" style="color:#ffffff;background:rgba(255,255,255,0.18);padding:5px 8px;border-radius:8px;font-size:11px;font-weight:700;text-decoration:none;">Mở rộng ↗</a>
            <button id="rhDchatCloseBtn" type="button" aria-label="Đóng khung chat" style="border:none;background:rgba(255,255,255,0.2);color:#ffffff;width:28px;height:28px;border-radius:8px;cursor:pointer;font-weight:800;font-size:13px;">✕</button>
          </div>
        </div>
        <div id="rhDchatTabs" class="rh-dchat-tabs"></div>
      </div>
      <div id="rhDchatBody" class="rh-dchat-body"></div>
      <div id="rhDchatChips" class="rh-dchat-chips"></div>
      <form id="rhDchatForm" class="rh-dchat-form" autocomplete="off">
        <input id="rhDchatInput" class="rh-dchat-input" type="text" placeholder="Nhập tin nhắn gửi chủ xe..." required />
        <button type="submit" class="btn btn-primary" style="min-height:38px;padding:0 14px;font-size:12.5px;font-weight:700;border-radius:10px;">Gửi</button>
      </form>
    `;
    document.body.appendChild(drawerEl);

    drawerEl.querySelector('#rhDchatCloseBtn').addEventListener('click', closeChatModal);
    drawerEl.querySelector('#rhDchatForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = drawerEl.querySelector('#rhDchatInput');
      const val = (inp.value || '').trim();
      if (!val || !activeDrawerThread) return;
      inp.value = '';
      await sendFromActiveDrawer(val);
    });

    return drawerEl;
  }

  async function sendFromActiveDrawer(text) {
    if (!activeDrawerThread) return;
    const me = getCurrentUserIdentity();
    await sendDirectMessage({
      senderRole: me.role,
      channelId: activeDrawerThread.channelId,
      targetRole: activeDrawerThread.type,
      targetName: activeDrawerThread.name,
      customerKey: activeDrawerThread.customerKey || (me.role === 'customer' ? me.key : ''),
      customerName: activeDrawerThread.customerName || (me.role === 'customer' ? me.name : ''),
      ownerKey: activeDrawerThread.ownerKey || 'greenride_q1',
      ownerName: activeDrawerThread.ownerName || activeDrawerThread.name,
      ownerInitials: activeDrawerThread.ownerInitials || activeDrawerThread.initials || 'GR',
      ownerAddr: activeDrawerThread.ownerAddr || activeDrawerThread.addr || '',
      vehicleName: activeDrawerThread.vehicleName || '',
      text,
    });
    renderDrawerMessages();
  }

  function renderDrawerMessages() {
    if (!drawerEl || !activeDrawerThread) return;
    const me = getCurrentUserIdentity();
    const bodyEl = drawerEl.querySelector('#rhDchatBody');
    const titleEl = drawerEl.querySelector('#rhDchatTitle');
    const subEl = drawerEl.querySelector('#rhDchatSub');
    const avatarEl = drawerEl.querySelector('#rhDchatAvatar');
    const fullLink = drawerEl.querySelector('#rhDchatFullLink');
    const inputEl = drawerEl.querySelector('#rhDchatInput');
    const chipsEl = drawerEl.querySelector('#rhDchatChips');

    titleEl.textContent = activeDrawerThread.name;
    subEl.textContent = activeDrawerThread.addr || 'Trực tuyến · Đồng bộ thời gian thực';
    avatarEl.textContent = activeDrawerThread.initials || 'RH';

    const inPages = window.location.pathname.includes('/pages/');
    const chatBase = inPages ? '../chat.html' : 'chat.html';
    fullLink.href = `${chatBase}?as_role=${encodeURIComponent(me.role)}&channel=${encodeURIComponent(activeDrawerThread.channelId)}`;

    if (inputEl) {
      inputEl.placeholder = activeDrawerThread.type === 'store_owner'
        ? 'Nhập tin nhắn gửi chủ xe...'
        : activeDrawerThread.type === 'admin'
          ? 'Nhập tin nhắn gửi Admin RideHub...'
          : 'Nhập nội dung phản hồi khách hàng...';
    }

    const quickPrompts = activeDrawerThread.type === 'store_owner'
      ? [
          'Chào shop, xe này còn trống lịch không ạ?',
          'Shop có hỗ trợ giao xe tận nơi không ạ?',
          'Khi nhận xe mình cần chuẩn bị giấy tờ gì ạ?',
        ]
      : activeDrawerThread.type === 'admin'
        ? [
            'Nhờ Admin kiểm tra duyệt hồ sơ eKYC giúp mình ạ',
            'Hỗ trợ kiểm tra giao dịch thanh toán cọc PayOS',
          ]
        : [
            'Chào bạn, xe đã sẵn sàng và sạc đầy 100% nhé!',
            'Bạn nhớ mang CCCD gốc & GPLX khi nhận xe nhé.',
          ];

    chipsEl.innerHTML = quickPrompts
      .map((p) => `<button type="button" class="rh-dchat-chip">${p}</button>`)
      .join('');
    chipsEl.querySelectorAll('.rh-dchat-chip').forEach((btn) => {
      btn.addEventListener('click', () => sendFromActiveDrawer(btn.textContent));
    });

    const msgs = getLocalChannelMessages(activeDrawerThread.channelId);
    markChannelRead(me.role, activeDrawerThread.channelId);

    if (!msgs.length) {
      bodyEl.innerHTML = `
        <div style="margin:auto 0;text-align:center;padding:20px 14px;background:#ffffff;border:1px dashed #cbd5e1;border-radius:14px;color:#64748b;font-size:12.5px;">
          <strong style="display:block;color:#0f172a;font-size:13.5px;margin-bottom:4px;">Kết nối trực tiếp với ${activeDrawerThread.name}</strong>
          <div>Tin nhắn của bạn được gửi thẳng tới ${activeDrawerThread.type === 'admin' ? 'Ban Quản Trị Admin' : activeDrawerThread.type === 'store_owner' ? 'Chủ cửa hàng' : 'Khách hàng'} theo thời gian thực.</div>
        </div>
      `;
      return;
    }

    bodyEl.innerHTML = msgs
      .map((m) => {
        const isMe = m.senderRole === me.role;
        const tStr = m.time ? new Date(m.time).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '';
        const sLabel = isMe ? 'Bạn' : (m.senderName || activeDrawerThread.name);
        return `
          <div class="rh-dchat-bubble ${isMe ? 'is-me' : 'is-other'}">
            <div style="font-size:10px;font-weight:700;opacity:0.8;margin-bottom:2px;display:flex;justify-content:space-between;gap:8px;">
              <span>${sLabel}</span>
              <span>${tStr}</span>
            </div>
            <div>${String(m.text || '').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
          </div>
        `;
      })
      .join('');
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function renderDrawerTabs() {
    if (!drawerEl) return;
    const me = getCurrentUserIdentity();
    const allThreads = buildThreadsForRole(me.role).filter((t) => t.type !== 'ai');
    const tabsEl = drawerEl.querySelector('#rhDchatTabs');
    tabsEl.innerHTML = allThreads
      .map((t) => {
        const active = activeDrawerThread && activeDrawerThread.channelId === t.channelId;
        const badge = t.unreadCount > 0 ? ` (${t.unreadCount})` : '';
        const shortName = t.type === 'admin' ? 'Admin Hỗ trợ' : t.name.split('(')[0].trim();
        return `<button type="button" class="rh-dchat-tab${active ? ' is-active' : ''}" data-chan="${t.channelId}">${shortName}${badge}</button>`;
      })
      .join('');

    tabsEl.querySelectorAll('.rh-dchat-tab').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const found = allThreads.find((x) => x.channelId === btn.dataset.chan);
        if (found) {
          activeDrawerThread = found;
          renderDrawerTabs();
          renderDrawerMessages();
          await syncChannelFromApi(found.channelId);
          renderDrawerMessages();
        }
      });
    });
  }

  async function openChatModal(options = {}) {
    const el = ensureDrawerDom();
    // Đóng chatbot AI nổi nếu đang mở để tránh chồng chéo 2 cửa sổ
    document.getElementById('chatWindow')?.classList.remove('is-open');
    document.getElementById('ownerProfileModal')?.classList.remove('is-open');

    const me = getCurrentUserIdentity();
    await syncThreadsFromApi(me.role);

    if (options.targetRole === 'admin') {
      const threads = buildThreadsForRole(me.role);
      activeDrawerThread = threads.find((t) => t.type === 'admin') || threads[0];
    } else if (me.role === 'customer') {
      const regInfo = registerOwnerConversationForCustomer({
        ownerName: options.ownerName || 'GreenRide Quận 1 (Chủ xe)',
        ownerInitials: options.ownerInitials || 'GR',
        ownerAddr: options.ownerAddr || '45 Lý Tự Trọng, Quận 1, TP.HCM',
        vehicleName: options.vehicleName || '',
      });
      const threads = buildThreadsForRole('customer');
      activeDrawerThread = threads.find((t) => t.channelId === regInfo.channelId) || threads[0];
    } else {
      const threads = buildThreadsForRole(me.role).filter((t) => t.type !== 'ai');
      if (options.channelId) {
        activeDrawerThread = threads.find((t) => t.channelId === options.channelId) || threads[0];
      } else {
        activeDrawerThread = threads[0];
      }
    }

    el.classList.add('is-open');
    renderDrawerTabs();
    renderDrawerMessages();
    el.querySelector('#rhDchatInput')?.focus();

    if (activeDrawerThread) {
      await syncChannelFromApi(activeDrawerThread.channelId);
      renderDrawerMessages();
    }

    clearInterval(drawerPollTimer);
    drawerPollTimer = setInterval(async () => {
      if (!el.classList.contains('is-open') || !activeDrawerThread) return;
      await syncThreadsFromApi(getCurrentUserIdentity().role);
      await syncChannelFromApi(activeDrawerThread.channelId);
      renderDrawerTabs();
      renderDrawerMessages();
    }, 2500);
  }

  function closeChatModal() {
    if (drawerEl) drawerEl.classList.remove('is-open');
    clearInterval(drawerPollTimer);
  }

  // Đồng bộ sự kiện tức thì khi có tin nhắn mới từ tab khác
  function handleIncomingRealtimeEvent(channelId) {
    updateNavBadges();
    if (drawerEl && drawerEl.classList.contains('is-open')) {
      renderDrawerTabs();
      if (activeDrawerThread && (!channelId || activeDrawerThread.channelId === channelId)) {
        renderDrawerMessages();
      }
    }
    window.dispatchEvent(new CustomEvent('ridehub:direct-chat-updated', { detail: { channelId } }));
  }

  if (bc) {
    bc.addEventListener('message', (ev) => {
      if (ev.data && (ev.data.type === 'DIRECT_CHAT_MSG' || ev.data.type === 'DIRECT_CHAT_CLEAR')) {
        handleIncomingRealtimeEvent(ev.data.channelId);
      }
    });
  }

  window.addEventListener('storage', (e) => {
    if (!e.key) return;
    if (e.key === REGISTRY_KEY || e.key.startsWith('dm__')) {
      handleIncomingRealtimeEvent(e.key.startsWith('dm__') ? e.key : '');
    }
  });

  // Bắt sự kiện tự động cho mọi nút [data-open-owner-chat] hoặc [data-open-admin-chat] trên toàn hệ thống
  document.addEventListener('click', (e) => {
    const ownerTrigger = e.target.closest('[data-open-owner-chat]');
    if (ownerTrigger) {
      e.preventDefault();
      e.stopPropagation();
      openChatModal({
        targetRole: 'store_owner',
        ownerName: ownerTrigger.dataset.ownerName || 'GreenRide Quận 1 (Chủ xe)',
        ownerInitials: ownerTrigger.dataset.ownerInitials || 'GR',
        ownerAddr: ownerTrigger.dataset.ownerAddr || '45 Lý Tự Trọng, Quận 1, TP.HCM',
        vehicleName: ownerTrigger.dataset.vehicleName || '',
      });
      return;
    }

    const adminTrigger = e.target.closest('[data-open-admin-chat]');
    if (adminTrigger) {
      e.preventDefault();
      e.stopPropagation();
      openChatModal({ targetRole: 'admin' });
    }
  });

  // Poll nhẹ ở nền cho Chủ xe & Admin để cập nhật huy hiệu tin nhắn chưa đọc ngay cả khi đến từ trình duyệt khác
  if (window.location.pathname.indexOf('chat.html') === -1) {
    setTimeout(() => {
      syncThreadsFromApi().then(updateNavBadges);
    }, 600);
    setInterval(() => {
      const role = getCurrentUserIdentity().role;
      if (role === 'store_owner' || role === 'admin' || (drawerEl && drawerEl.classList.contains('is-open'))) {
        syncThreadsFromApi(role).then(updateNavBadges);
      }
    }, 5000);
  }

  global.RideHubDirectChat = {
    getCurrentUserIdentity,
    resolveOwnerKey,
    buildStoreCustomerChannelId,
    buildCustomerAdminChannelId,
    buildStoreAdminChannelId,
    registerOwnerConversationForCustomer,
    buildThreadsForRole,
    syncThreadsFromApi,
    syncChannelFromApi,
    getLocalChannelMessages,
    sendDirectMessage,
    clearChannelHistory,
    markChannelRead,
    countChannelUnread,
    getTotalUnreadForCurrentRole,
    updateNavBadges,
    openChatModal,
    closeChatModal,
  };
})(window);
