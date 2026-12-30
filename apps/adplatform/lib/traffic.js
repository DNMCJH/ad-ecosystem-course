'use strict';

// SQLite cannot extend a CHECK constraint in place. Preserve request rowids,
// existing indexes and triggers; refuse to commit a broken reference.
function migrate(db) {
  const sql=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='ad_requests'").get().sql;
  if(sql.includes("'test'")) return;
  const def=sql.replace(/'live','simulation','sample'/,"'live','simulation','sample','test'");
  if(def===sql) throw Error('Unrecognized ad_requests schema');
  const objects=db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name='ad_requests' AND type IN ('index','trigger') AND sql IS NOT NULL").all();
  const foreignKeys=db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
  try {
    db.exec(def.replace(/CREATE TABLE ["`]?ad_requests["`]?/i,'CREATE TABLE ad_requests_v2'));
    // Preserve original sequence numbers even if records were previously removed.
    const cols=db.prepare("PRAGMA table_info(ad_requests)").all().map(c=>'"'+c.name+'"').join(',');
    db.exec('INSERT INTO ad_requests_v2(rowid,'+cols+') SELECT rowid,'+cols+' FROM ad_requests');
    db.exec('DROP TABLE ad_requests; ALTER TABLE ad_requests_v2 RENAME TO ad_requests');
    for(const item of objects) db.exec(item.sql);
    if(db.prepare('PRAGMA foreign_key_check').get()) throw Error('Broken delivery reference');
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
  finally { if(foreignKeys)db.exec('PRAGMA foreign_keys=ON'); }
}
const source=uid=>/^anon_qa_[a-f0-9]{16}$/.test(uid)?'test':'live';
module.exports={migrate,source};
