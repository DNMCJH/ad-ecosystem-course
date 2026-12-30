const db = require('../db');

// The local replay owns one outer transaction. HTTP requests retain an immediate write lock.
function eventTransaction() {
  const nested = db.isTransaction;
  db.exec(nested ? 'SAVEPOINT delivery_event' : 'BEGIN IMMEDIATE');
  return {
    commit: () => db.exec(nested ? 'RELEASE delivery_event' : 'COMMIT'),
    rollback: () => db.exec(nested ? 'ROLLBACK TO delivery_event; RELEASE delivery_event' : 'ROLLBACK'),
  };
}

module.exports = eventTransaction;
