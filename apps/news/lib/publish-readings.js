const readings = [...require('./readings.json'), ...require('./features.json')];

module.exports = function publishReadings(db) {
  const addArticle = db.prepare(`
    INSERT INTO articles (slug, title, dek, body, category, author, image, featured, published_at)
    VALUES (?, ?, ?, ?, '外刊精读', ?, ?, 0, ?)
    ON CONFLICT(slug) DO UPDATE SET title=excluded.title,dek=excluded.dek,
      body=excluded.body,author=excluded.author,image=excluded.image,published_at=excluded.published_at
    WHERE articles.category='外刊精读' AND (articles.title<>excluded.title OR articles.body<>excluded.body
      OR articles.dek<>excluded.dek OR articles.author<>excluded.author OR articles.image<>excluded.image
      OR articles.published_at<>excluded.published_at)
  `);
  const findArticle = db.prepare('SELECT id FROM articles WHERE category=\'外刊精读\' AND slug = ?');
  const addReading = db.prepare(`
    INSERT INTO article_readings (article_id, content) VALUES (?, ?)
    ON CONFLICT(article_id) DO UPDATE SET content=excluded.content WHERE content<>excluded.content
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const reading of readings) {
      addArticle.run(reading.slug, reading.title, reading.dek,
        reading.passages.map(([, chinese]) => chinese).join('\n\n'),
        reading.shortSource, reading.image, reading.date + 'T12:00:00Z');
      const article=findArticle.get(reading.slug);
      if(article) addReading.run(article.id, JSON.stringify(reading));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};
