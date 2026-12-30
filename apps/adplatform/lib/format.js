function moneyFromCents(cents) {
  return '¥' + (Number(cents || 0) / 100).toFixed(2);
}

function moneyFromMicros(micros, digits) {
  const amount = Number(micros || 0) / 1000000;
  if (digits !== undefined) return '¥' + amount.toFixed(digits);
  return '¥' + amount.toFixed(6).replace(/(\.\d{2,}?)0+$/, '$1');
}

function compactNumber(value) {
  const n = Number(value || 0);
  if (n >= 100000000) return (n / 100000000).toFixed(1) + '亿';
  if (n >= 10000) return (n / 10000).toFixed(1) + '万';
  return String(n);
}

function percent(part, total, digits = 2) {
  if (!Number(total)) return '—';
  const p = Number(part) / Number(total) * 100;
  return p.toFixed(digits) + '%';
}

function shortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function dayLabel(value) {
  const d = new Date(value + 'T00:00:00');
  return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

const statusText = {
  active: '生效中', pending: '待审核', approved: '已通过', rejected: '已驳回',
  paused: '已暂停', ended: '已结束', draft: '草稿', served: '已请求',
  impressed: '已曝光', clicked: '已点击', suspended: '已停用',
};

module.exports = { moneyFromCents, moneyFromMicros, compactNumber, percent, shortDate, dayLabel, statusText };