-- Compact, rowid-ordered projection for literal substring scans, including 1-2 characters.
CREATE TABLE activity_search(id INTEGER PRIMARY KEY, body TEXT);
INSERT INTO activity_search SELECT id, lower(actor_name||' '||action||' '||ifnull(target_id,'')) FROM activity;
CREATE TRIGGER activity_insert AFTER INSERT ON activity BEGIN
  INSERT INTO activity_search VALUES(new.id,lower(new.actor_name||' '||new.action||' '||ifnull(new.target_id,'')));
END;
CREATE TRIGGER activity_delete AFTER DELETE ON activity BEGIN
  DELETE FROM activity_search WHERE id=old.id;
END;
CREATE TRIGGER activity_update AFTER UPDATE ON activity BEGIN
  UPDATE activity_search SET id=new.id,body=lower(new.actor_name||' '||new.action||' '||ifnull(new.target_id,'')) WHERE id=old.id;
END;
