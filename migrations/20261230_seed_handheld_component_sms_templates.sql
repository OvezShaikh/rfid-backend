-- Handheld RFID component movement SMS templates and legacy SMS wording cleanup.
-- Additive: creates the three component movement templates inactive by default.
-- Existing template activation state is preserved; no SMS is sent by applying this file.
-- Back up the target database and review before applying manually.

UPDATE sms_templates
SET body_text = 'UnoTrace update: Delivery challan {{dc_number}} has been created.\nFrom: {{from_location}}\nTo: {{to_location}}\n\n— Unostar Value Chain'
WHERE event_key = 'dc_created';

UPDATE sms_templates
SET body_text = 'UnoTrace update: Delivery challan {{dc_number}} has been acknowledged.\nFrom: {{from_location}}\nTo: {{to_location}}\nAcknowledged by: {{acknowledged_by}}\n\n— Unostar Value Chain'
WHERE event_key = 'dc_acknowledged';

INSERT IGNORE INTO sms_templates (event_key, name, body_text, is_active)
VALUES
(
  'component_dispatch',
  'Handheld Component Dispatch',
  'UnoTrace update: DC {{dc_number}} dispatched from {{from_location}} to {{to_location}}.\nSets: {{set_ids}}\nScanned components ({{component_count}}): {{component_summary}}\n\n— Unostar Value Chain',
  0
),
(
  'component_received',
  'Handheld Component Received',
  'UnoTrace update: RFID components received at {{to_location}}.\nSets: {{set_ids}}\nScanned components ({{component_count}}): {{component_summary}}\n\n— Unostar Value Chain',
  0
),
(
  'component_returned',
  'Handheld Component Returned',
  'UnoTrace update: RFID components returned from {{from_location}} to {{to_location}}.\nSets: {{set_ids}}\nScanned components ({{component_count}}): {{component_summary}}\n\n— Unostar Value Chain',
  0
);
