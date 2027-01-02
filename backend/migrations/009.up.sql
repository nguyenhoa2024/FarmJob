-- @addcolumn
ALTER TABLE pages ADD COLUMN note2 TEXT DEFAULT '';
-- @addcolumn
ALTER TABLE pages ADD COLUMN note3 TEXT DEFAULT '';

DROP TRIGGER IF EXISTS pages_search_au;
CREATE TRIGGER pages_search_au AFTER UPDATE OF uid,name,note,note2,note3 ON pages
BEGIN
  UPDATE pages SET search_text=lower(NEW.uid||' '||NEW.name||' '||ifnull(NEW.note,'')||' '||ifnull(NEW.note2,'')||' '||ifnull(NEW.note3,'')) WHERE id=NEW.id;
END;
