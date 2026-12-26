-- Correct SMS template footer text damaged by a non-UTF-8 MySQL client connection.
-- Safe to re-run; only replaces the literal three-question-mark footer separator.
-- Does not activate templates or send messages.

UPDATE sms_templates
SET body_text = REPLACE(body_text, '??? Unostar Value Chain', '- Unostar Value Chain')
WHERE body_text LIKE '%??? Unostar Value Chain%';
