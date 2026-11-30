-- ATURAN: activity_logs IMMUTABLE. Tidak ada UPDATE/DELETE, termasuk dari aplikasi.
-- Trigger di level database menjamin aturan ini walau ada bug di kode.
CREATE TRIGGER activity_logs_no_update BEFORE UPDATE ON activity_logs
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'activity_logs is immutable';

CREATE TRIGGER activity_logs_no_delete BEFORE DELETE ON activity_logs
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'activity_logs is immutable';
