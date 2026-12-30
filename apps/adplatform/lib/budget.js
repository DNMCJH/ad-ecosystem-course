// Release one more 24th of the day's allowance each hour (China Standard Time).
function pacing(at) {
  const local = new Date(Date.parse(at) + 8 * 3600000);
  return { day: local.toISOString().slice(0,10), hours: local.getUTCHours() + 1 };
}

function billable(ad) {
  return Math.min(ad.bid_cents * (ad.billing_mode === 'cpm' ? 10 : 10000),
    Math.max(0,ad.budget_cents * 10000 - ad.spent_micros));
}

function released(ad, hours) {
  return !ad.daily_budget_cents ||
    ad.day_spent + billable(ad) <= Math.floor(ad.daily_budget_cents * 10000 * hours / 24);
}

module.exports = { pacing, released, billable };
