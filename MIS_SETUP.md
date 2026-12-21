# UnoTrace MIS Add-on

This is an additive MIS layer. It does not replace or change RFID scan, dispatch, receive, return, container tracking, or the existing report email workflow.

## What was added

- Protected API: `GET /api/mis/dashboard?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`
- Frontend page: `/mis` (Super Admin and Admin)
- Executive KPI cards, daily dispatch trend, current component stock by location, destination summary, recent challan register.
- Admin-only workbook download: `GET /api/mis/workbook?period=daily` (period may be `daily`, `week`, `month`, or `year`; optional `date=YYYY-MM-DD`).
- Workbook Executive Summary dashboard with KPI cards, detailed summaries of every data sheet, native pie/doughnut/bar/line charts, and five visible sheets: Executive Summary, Customer Summary, Location Stock, Daily Dispatch, and Challan Register. Chart Data is a hidden support sheet.
- Customer-specific scheduled MIS emails: daily, weekly, monthly, yearly. Each location receives only its own dispatches, returns, outstanding sets, component quantities, challans, acknowledgement status, and exceptions.
- Customer MIS emails use only active email groups assigned to that exact destination location. Global groups and legacy recipient settings are excluded from customer MIS sends.
- The all-location workbook is not attached to customer MIS emails. Admins and Super Admins can download the full workbook through the protected endpoint.

## One-time email template setup

After the backend branch is deployed and the backend environment has its normal database/SMTP settings, run this once from the backend project directory:

```bash
node scripts/seed-mis-email-templates.js
```

This creates or refreshes only the four MIS templates (`mis_daily`, `mis_week`, `mis_month`, `mis_year`). It updates the name, subject, HTML body, and plain-text body for those four MIS rows so the period-specific wording and layout are applied. It does not change non-MIS email templates, email groups, recipients, schedules, or email logs. Run it once after deploying a deliberate MIS template update; do not run it if you want to preserve custom edits to those four MIS templates.

Customer MIS scheduled emails are sent separately for each destination location, only to members of active email groups assigned to that exact location. They do not use global email groups, legacy recipient settings, recipient overrides, or workbook attachments. If a location has no active assigned group members or no active MIS template, that location's email is skipped. Other email events retain their existing recipient behaviour.

## Schedule (Asia/Kolkata)

- Daily: 06:30, previous calendar day
- Weekly: Monday 06:30, previous Monday–Sunday
- Monthly: 1st day 06:30, previous calendar month
- Yearly: January 1st 06:30, previous calendar year

## Calculation definitions

- Challans and dispatched sets: challans created in the selected period and their linked `challan_sets` rows. A set dispatched more than once in the period is counted for each challan movement.
- Customer returned sets and average turnaround: distinct set IDs recorded in `audit_logs` with action `RETURNED` during the period and `moved_from_location_id` matching the customer's destination location. Set-level turnaround is calculated once per returned set.
- Customer outstanding sets: current containers whose status is `dispatched` and whose current location is that customer destination. Workbook outstanding sets remain a global current-state total.
- Exceptions: exception rows created in the selected period.
- Overdue challans: currently dispatched challans older than 24 hours, excluding same-location movements.
- Component quantities in customer emails: pallets, sleeves, lids, inserts, and virtual layer pads are calculated per vehicle type. Insert requirements use `vehicle_configs.required_inserts`; layer pads use the application's configured Motorcycle=2 and Scooter=3 rules. Pallet, sleeve, and lid requirements are one each per set.
- Location stock: component rows grouped by their current location and component type; this all-location data is available only in the admin workbook.

The dashboard's stock and outstanding figures are current-state figures; the other period metrics use the selected date range.
