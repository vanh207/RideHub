/* ==========================================================================
   RIDEHUB STORE MENU (store-sidebar.js)
   - Đồng bộ Menu Quản trị Cửa hàng dạng dọc across all 5 store pages
   - Sử dụng bộ icon riêng từ RHStoreIcons (store-icons.js)
   ========================================================================== */
(function () {
  'use strict';

  const isPagesDir = window.location.pathname.includes('/pages/');
  const chatHref = isPagesDir ? '../chat.html?as_role=store_owner' : 'chat.html?as_role=store_owner';
  const STORE_LINKS = [
    { href: 'store-orders.html', label: 'Duyệt / Hủy đơn thuê', icon: 'clipboard-check', hasPendingBadge: true },
    { href: 'store_revenue_dashboard.html', label: 'Báo cáo doanh thu', icon: 'chart-bar' },
    { href: 'vehicle_management.html', label: 'Quản lý kho xe', icon: 'car' },
    { href: 'vehicle_schedule.html', label: 'Lịch trình xe', icon: 'calendar' },
    { href: 'handover.html', label: 'Bàn giao & Nhận lại xe', icon: 'file-text' },
    { href: chatHref, label: 'Tin nhắn & CSKH', icon: 'message-square', hasChatUnreadBadge: true },
  ];

  function renderSidebarMarkup(currentFile) {
    return `
      <div class="store-side-card">
        <div class="store-side-brand">
          <div class="store-side-avatar">GR</div>
          <div style="min-width:0;flex:1;">
            <strong style="font-size:14.5px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#052e16;">GreenRide Q.1</strong>
            <span class="status-badge status-badge--available" style="font-size:10px;padding:1px 6px;">Cửa Hàng Xác Thực</span>
          </div>
        </div>
        <div class="store-side-section-label">MENU QUẢN TRỊ CỬA HÀNG</div>
        <div class="store-side-nav-list">
          ${STORE_LINKS.map((item) => {
            const isActive = currentFile === item.href;
            const badge = item.hasPendingBadge
              ? `<span id="sidebarPendingCount" style="margin-left:auto;background:#ef4444;color:#fff;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;">2</span>`
              : item.hasChatUnreadBadge
                ? `<span class="rh-chat-unread-badge" style="display:none;margin-left:auto;background:#ef4444;color:#fff;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;">0</span>`
                : '';
            return `<a href="${item.href}" class="side-nav-item${isActive ? ' is-active' : ''}">
              <span data-rh-icon="${item.icon}" data-size="16"></span>
              <span>${item.label}</span>
              ${badge}
            </a>`;
          }).join('')}
        </div>
        <div class="store-side-tip">
          <strong style="display:inline-flex;align-items:center;gap:5px;">
            <span data-rh-icon="bulb" data-size="14" data-color="#15803d"></span>
            Quy chuẩn BR-25:
          </strong>
          Khi duyệt đơn xe máy/ô tô, hệ thống tự động thẩm định eKYC. Khách đạt chuẩn sẽ được giảm hoặc miễn tiền cọc thế chấp.
        </div>
      </div>
    `;
  }

  function initStoreMenuCard() {
    const currentFile = window.location.pathname.split('/').pop() || '';
    const existingAside = document.querySelector('aside.store-side-menu[data-store-sidebar="auto"]');
    if (existingAside) {
      existingAside.innerHTML = renderSidebarMarkup(currentFile);
      if (window.RHStoreIcons) window.RHStoreIcons.hydrate(existingAside);
      return;
    }

    // Fallback cho trang chưa có sẵn layout 2 cột tĩnh
    if (document.querySelector('.store-side-menu') || document.getElementById('rhStoreCardLayout')) {
      if (window.RHStoreIcons) window.RHStoreIcons.hydrate(document);
      return;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStoreMenuCard);
  } else {
    initStoreMenuCard();
  }
})();
