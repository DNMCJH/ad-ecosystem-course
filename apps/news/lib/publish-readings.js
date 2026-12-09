const readings = require('./readings.json');

module.exports = function publishReadings(db) {
  const addArticle = db.prepare(`
    INSERT INTO articles (slug, title, dek, body, category, author, image, featured, published_at)
    VALUES (?, ?, ?, ?, '外刊精读', ?, ?, 0, ?)
    ON CONFLICT(slug) DO NOTHING
  `);
  const findArticle = db.prepare('SELECT id FROM articles WHERE slug = ?');
  const addReading = db.prepare(`
    INSERT INTO article_readings (article_id, content) VALUES (?, ?)
    ON CONFLICT(article_id) DO NOTHING
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const reading of readings) {
      addArticle.run(reading.slug, reading.title, reading.dek,
        reading.passages.map(([, chinese]) => chinese).join('\n\n'),
        reading.shortSource, reading.image, reading.date + 'T12:00:00Z');
      addReading.run(findArticle.get(reading.slug).id, JSON.stringify(reading));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};
