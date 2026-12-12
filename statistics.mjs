import { db } from './store.mjs';

const DAY = 86400;
const UTC_OFFSET = 7 * 3600;
export const dayOf = seconds => new Date((seconds + UTC_OFFSET) * 1000).toISOString().slice(0, 10);

export function recordActivity(userId, event, quantity = 1, timestamp = Math.floor(Date.now() / 1000)) {
  db.prepare('INSERT INTO daily_activity(user_id, day, event, count) VALUES (?,?,?,?) ON CONFLICT(user_id, day, event) DO UPDATE SET count = count + excluded.count')
    .run(userId, dayOf(timestamp), event, quantity);
}

export function statistics(user, days, summary) {
  const now = Math.floor(Date.now() / 1000);
  const end = Math.floor((now + UTC_OFFSET) / DAY) * DAY - UTC_OFFSET + DAY;
  const start = end - days * DAY;
  const daily = Array.from({ length: days }, (_, i) => ({
    day: dayOf(start + i * DAY), created: 0, activated: 0, claimed: 0,
    opened: 0, started: 0, returned: 0, converted: 0, errors: 0, checks: 0
  }));
  const byDay = new Map(daily.map(row => [row.day, row]));
  for (const row of db.prepare("SELECT date(created,'unixepoch','+7 hours') AS day, sum(source = 'manual') AS created, sum(source = 'link') AS claimed FROM keys WHERE user_id = ? AND created >= ? AND created < ? GROUP BY 1").all(user.id, start, end)) {
    Object.assign(byDay.get(row.day), row);
  }
  for (const row of db.prepare("SELECT date(activated,'unixepoch','+7 hours') AS day, count(*) AS activated FROM keys WHERE user_id = ? AND activated >= ? AND activated < ? GROUP BY 1").all(user.id, start, end)) {
    byDay.get(row.day).activated = row.activated;
  }
  for (const row of db.prepare('SELECT day, event, count FROM daily_activity WHERE user_id = ? AND day >= ? AND day <= ?').all(user.id, daily[0].day, daily.at(-1).day)) {
    byDay.get(row.day)[row.event] = row.count;
  }
  const activity = { opened: 0, started: 0, returned: 0, converted: 0, claimed: 0, errors: 0 };
  for (const row of daily) for (const field of Object.keys(activity)) activity[field] += row[field];
  activity.rate = activity.started ? Math.round(activity.converted / activity.started * 1000) / 10 : 0;
  const trackingSince = Math.max(user.created, db.prepare('SELECT started FROM analytics_metadata WHERE id = 1').get().started);
  return { days, start, end, summary, daily, activity, recentChecks: daily.at(-1).checks,
    trackingSince, partialActivityHistory: trackingSince > start };
}

export function statisticsCsv(result) {
  const header = ['Ngày (UTC+7)', 'Key tạo thủ công', 'Kích hoạt lần đầu', 'Key nhận qua link', 'Mở trang', 'Bắt đầu', 'Quay về', 'Lỗi tạo link', 'Kiểm tra key'];
  const rows = result.daily.map(row => [row.day, row.created, row.activated, row.claimed, row.opened, row.started, row.returned, row.errors, row.checks]);
  return '\uFEFF' + [header, ...rows].map(row => row.join(',')).join('\r\n') + '\r\n';
}
