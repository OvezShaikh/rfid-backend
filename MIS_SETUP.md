# UnoTrace MIS Add-on

This is an additive MIS layer. It does not replace or change RFID scan, dispatch, receive, return, container tracking, or the existing report email workflow.

## What was added

- Protected API: `GET /api/mis/dashboard?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`
- Frontend page: `/mis` (Super Admin and Admin)
- Executive KPI cards, daily dispatch trend, current component stock by location, destination summary, recent challan register.
- Excel export with Executive Summary, Customer Summary, Location Stock, Daily Dispatch, and Challan Register sheets.
- Scheduled MIS Excel email reports: daily, weekly, monthly, yearly.
- Editable MIS email templates through the existing Email Settings page.

## One-time email template setup

After the backend branch is deployed and the backend environment has its normal database/SMTP settings, run this once from the backend project directory:

```bash
node scripts/seed-mis-email-templates.js
```

This creates or refreshes only the four MIS templates (`mis_daily`, `mis_week`, `mis_month`, `mis_year`). It updates the name, subject, HTML body, and plain-text body for those four MIS rows so the period-specific wording and layout are applied. It does not change non-MIS email templates, email groups, recipients, schedules, or email logs. Run it once after deploying a deliberate MIS template update; do not run it if you want to preserve custom edits to those four MIS templates.

MIS scheduled emails use the existing active email groups and legacy configured recipients, just like the existing report emails. If no matching active template or recipients exist, the email trigger skips sending.

## Schedule (Asia/Kolkata)

- Daily: 06:30, previous calendar day
- Weekly: Monday 06:30, previous Monday–Sunday
- Monthly: 1st day 06:30, previous calendar month
- Yearly: January 1st 06:30, previous calendar year

## Calculation definitions

- Challans and dispatched sets: challans created in the selected period and their linked `challan_sets` rows. A set dispatched more than once in the period is counted for each challan movement.
- Returned sets and average turnaround: containers whose status is `returned`, with `returned_at` in the selected period and a non-null `dispatch_time`.
- Outstanding sets: current count of containers whose status is `dispatched`.
- Exceptions: exception rows created in the selected period.
- Overdue challans: currently dispatched challans older than 24 hours, excluding same-location movements.
- Location stock: component rows grouped by their current location and component type.

The dashboard's stock and outstanding figures are current-state figures; the other period metrics use the selected date range.
