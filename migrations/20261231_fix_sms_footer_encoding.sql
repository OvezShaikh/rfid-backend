-- Normalize existing SMS template signatures to the plain ASCII footer "UnoTrace".
-- This is safe to re-run, does not activate templates, and does not send SMS.
-- HEX encodings avoid placing non-ASCII punctuation in this SQL file.

UPDATE sms_templates
SET body_text = TRIM(
  REPLACE(
    REPLACE(
      REPLACE(
        REPLACE(body_text, 'Unostar Value Chain', 'UnoTrace'),
        '??? UnoTrace', 'UnoTrace'
      ),
      '- UnoTrace', 'UnoTrace'
    ),
    CONVERT(0xE28094 USING utf8mb4), ''
  )
)
WHERE body_text LIKE '%Unostar Value Chain%'
   OR body_text LIKE '%UnoTrace%';
