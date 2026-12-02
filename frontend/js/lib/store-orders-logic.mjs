const STATUS_INFO = Object.freeze({
  pass: { label: 'Đã xác thực', background: '#dcfce7', color: '#15803d' },
  pending: { label: 'Chờ duyệt', background: '#fef3c7', color: '#b45309' },
  fail: { label: 'Bị từ chối', background: '#fee2e2', color: '#b91c1c' },
  none: { label: 'Chưa xác thực', background: '#f1f5f9', color: '#64748b' },
});

export function normalizeEkycStatus(value) {
  const status = String(value ?? 'none').trim().toLowerCase();
  return Object.hasOwn(STATUS_INFO, status) ? status : 'none';
}

export function maskDocumentNumber(value) {
  const raw = String(value ?? '').trim();
  const suffix = raw.match(/\d{1,4}$/)?.[0] ?? '';
  const existingMaskLength = (raw.match(/[•*xX]/g) ?? []).length;
  const digits = raw.match(/\d/g) ?? [];
  if (digits.length === 0) return '';

  if (digits.length <= 4 && existingMaskLength === 0) {
    return '*'.repeat(digits.length);
  }
  const hiddenCount = Math.max(existingMaskLength, digits.length - suffix.length);
  return `${'*'.repeat(hiddenCount)}${suffix}`;
}

export function mapEkycCustomer(customer) {
  const ekycStatus = normalizeEkycStatus(customer?.ekyc_status ?? customer?.ekycStatus);
  return {
    ekycStatus,
    cccd: ekycStatus === 'pass' ? maskDocumentNumber(customer?.cccd) : '',
  };
}

export function getEkycInfo(order) {
  const { ekycStatus, cccd } = mapEkycCustomer(order);
  return {
    ...STATUS_INFO[ekycStatus],
    status: ekycStatus,
    cccd: ekycStatus === 'pass' && cccd ? cccd : 'Chưa cập nhật',
  };
}

export function normalizeStoreOrdersResponse(response) {
  if (!response || !Array.isArray(response.orders)) return [];
  return response.orders.filter((order) => order && typeof order === 'object');
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

export function safeMediaUrl(value) {
  const url = String(value ?? '').trim();
  return /^(https?:\/\/|blob:|\/|\.\/)/i.test(url) ? url : '';
}

export function formatStoreOrderAmount(value) {
  const amount = Number(value);
  return (Number.isFinite(amount) ? amount : 0).toLocaleString('vi-VN');
}
