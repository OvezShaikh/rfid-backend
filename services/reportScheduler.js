// services/reportScheduler.js
const cron = require('node-cron');
const fs = require('fs');
const { aggregate } = require('./reportAggregator');
const { renderReportPdf } = require('./reportPdf');
const emailTrigger = require('./emailTrigger');
const { runMisReport } = require('./misReportService');
const { getScheduleConfig, getMisScheduleConfig, getReportScheduleConfig, runDailyStockReport } = require('./dailyStockEmailService');

const TZ = 'Asia/Kolkata';
const EVENT_KEY = { week: 'report_weekly', month: 'report_monthly', year: 'report_yearly' };

async function runReport(period, referenceDate = new Date()) {
  const t0 = Date.now();
  try {
    console.log(`[report] generating ${period} report...`);
    const agg = await aggregate(period, referenceDate);
    const { filePath } = await renderReportPdf(agg);
    const result = await emailTrigger.trigger(EVENT_KEY[period], {
      period_label: agg.label,
      period_start: toIstIso(agg.start),
      period_end: toIstIso(agg.end),
      total_challans: agg.totals.challans,
      total_sets: agg.totals.sets,
      total_components: agg.totals.components,
      exceptions: agg.totals.exceptions,
      returned_sets: agg.totals.returnedSets,
      avg_turnaround_hours: agg.totals.avgTurnaroundHours,
    }, { attachments: [{ filename: `${period}-report-${agg.label}.pdf`, path: filePath }] });
    console.log(`[report] ${period} → ${JSON.stringify(result)} in ${Date.now() - t0}ms`);
    fs.unlink(filePath, () => {});
    return result;
  } catch (err) {
    console.error(`[report] ${period} FAILED:`, err.message);
    throw err;
  }
}

function toIstIso(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.${String(date.getUTCMilliseconds()).padStart(3, '0')}+05:30`;
}

function getIstCalendarDate(reference = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(reference);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  // UTC is used as a timezone-neutral calendar representation for report ranges.
  return new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)));
}

async function runScheduledTask(label, task) {
  try {
    const result = await task();
    console.log(`[scheduled-report] ${label} completed: ${JSON.stringify(result)}`);
  } catch (err) {
    // Isolate failures so one report cannot prevent the remaining due reports.
    console.error(`[scheduled-report] ${label} FAILED:`, err.message);
  }
}

async function runMidnightReports() {
  const today = getIstCalendarDate();
  const dayOfWeek = today.getUTCDay();
  const dayOfMonth = today.getUTCDate();
  const isMonday = dayOfWeek === 1;
  const isFirstOfMonth = dayOfMonth === 1;
  const isNewYear = today.getUTCMonth() === 0 && dayOfMonth === 1;

  const previousDay = new Date(today);
  previousDay.setUTCDate(previousDay.getUTCDate() - 1);

  // Daily MIS is controlled by its independent admin setting.
  try {
    const misConfig = await getMisScheduleConfig();
    if (misConfig.enabled) {
      await runScheduledTask('daily MIS', () => runMisReport('daily', previousDay));
    } else {
      console.log('[daily-mis] daily automation is paused; no report sent.');
    }
  } catch (err) {
    console.error('[daily-mis] could not read schedule setting:', err.message);
  }

  // Each periodic report has its own switch. A missing setting, malformed
  // value, or database read failure skips that report (fail closed).
  const runIfEnabled = async (scheduleKey, label, task) => {
    try {
      const config = await getReportScheduleConfig(scheduleKey);
      if (!config.enabled) {
        console.log(`[scheduled-report] ${label} automation is paused; no report sent.`);
        return;
      }
      await runScheduledTask(label, task);
    } catch (err) {
      console.error(`[scheduled-report] ${label} setting unavailable; skipped for safety:`, err.message);
    }
  };

  if (isMonday) {
    const previousWeek = new Date(today);
    previousWeek.setUTCDate(previousWeek.getUTCDate() - 7);
    await runIfEnabled('weekly_operational', 'weekly operational', () => runReport('week', previousWeek));
    await runIfEnabled('weekly_mis', 'weekly MIS', () => runMisReport('week', previousWeek));
  }

  if (isFirstOfMonth) {
    await runIfEnabled('monthly_operational', 'monthly operational', () => runReport('month', previousDay));
    await runIfEnabled('monthly_mis', 'monthly MIS', () => runMisReport('month', previousDay));
  }

  if (isNewYear) {
    await runIfEnabled('yearly_operational', 'yearly operational', () => runReport('year', previousDay));
    await runIfEnabled('yearly_mis', 'yearly MIS', () => runMisReport('year', previousDay));
  }
}

function startScheduler() {
  // All scheduled operational/MIS reports are dispatched from one midnight IST
  // cycle in sequence, with per-report error isolation.
  cron.schedule('0 0 * * *', () => {
    runMidnightReports().catch(err => console.error('[scheduled-report] midnight cycle failed:', err.message));
  }, { timezone: TZ });

  // Daily stock schedule remains unchanged and admin-controlled.
  cron.schedule('0 0 * * *', async () => {
    try {
      const config = await getScheduleConfig();
      if (!config.enabled) return;
      const result = await runDailyStockReport();
      console.log('[daily-stock] midnight report:', JSON.stringify(result));
    } catch (err) {
      console.error('[daily-stock] midnight report failed:', err.message);
    }
  }, { timezone: TZ });

  console.log(`[report] scheduler started (TZ: ${TZ})`);
}
module.exports = { startScheduler, runReport, runMidnightReports, getIstCalendarDate };
