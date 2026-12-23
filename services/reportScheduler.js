// services/reportScheduler.js
const cron = require('node-cron');
const fs = require('fs');
const { aggregate } = require('./reportAggregator');
const { renderReportPdf } = require('./reportPdf');
const emailTrigger = require('./emailTrigger');
const { runMisReport } = require('./misReportService');
const { getScheduleConfig, runDailyStockReport } = require('./dailyStockEmailService');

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
      period_start: agg.start.toISOString(),
      period_end: agg.end.toISOString(),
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

function startScheduler() {
  cron.schedule('0 6 * * 1', () => runReport('week').catch(() => {}), { timezone: TZ });
  cron.schedule('0 6 1 * *', () => {
    const previousMonth = new Date();
    previousMonth.setMonth(previousMonth.getMonth() - 1);
    runReport('month', previousMonth).catch(() => {});
  }, { timezone: TZ });
  cron.schedule('0 6 1 1 *', () => {
    const previousYear = new Date();
    previousYear.setFullYear(previousYear.getFullYear() - 1);
    runReport('year', previousYear).catch(() => {});
  }, { timezone: TZ });

  // Existing MIS schedules remain at 06:30 IST.
  cron.schedule('30 6 * * *', () => {
    const previousDay = new Date();
    previousDay.setDate(previousDay.getDate() - 1);
    runMisReport('daily', previousDay).catch(err => console.error('[MIS] daily email failed:', err.message));
  }, { timezone: TZ });
  cron.schedule('30 6 * * 1', () => {
    const previousWeek = new Date();
    previousWeek.setDate(previousWeek.getDate() - 7);
    runMisReport('week', previousWeek).catch(err => console.error('[MIS] weekly email failed:', err.message));
  }, { timezone: TZ });
  cron.schedule('30 6 1 * *', () => {
    const previousMonth = new Date();
    previousMonth.setMonth(previousMonth.getMonth() - 1);
    runMisReport('month', previousMonth).catch(err => console.error('[MIS] monthly email failed:', err.message));
  }, { timezone: TZ });
  cron.schedule('30 6 1 1 *', () => {
    const previousYear = new Date();
    previousYear.setFullYear(previousYear.getFullYear() - 1);
    runMisReport('year', previousYear).catch(err => console.error('[MIS] yearly email failed:', err.message));
  }, { timezone: TZ });

  // New daily stock emails are disabled by default; enabling is an explicit admin action.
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

module.exports = { startScheduler, runReport };
