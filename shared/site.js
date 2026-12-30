'use strict';
const path = require('node:path');

function databaseFile(directory, env = process.env) {
  const site = path.basename(directory);
  if (env.COURSE_SITE) {
    if (site !== env.COURSE_SITE || !path.isAbsolute(env.STATE_DIRECTORY || '')) {
      throw Error('Missing or mismatched site state directory');
    }
    return path.join(env.STATE_DIRECTORY, site + '.db');
  }
  const demo = env.COURSE_DEMO === '1' ? 'demo' : env.COURSE_DEMO === '5' ? 'demo-five' : '';
  return path.join(directory, 'data', demo, site + '.db');
}

function siteUrl(base, resource) {
  return new URL(resource.replace(/^\/+/, ''), base.replace(/\/+$/, '') + '/').href;
}

function configureSite(app, directory, ejs) {
  app.disable('x-powered-by');
  require('./assets')(app, directory);
  if (process.env.COURSE_SITE) require('../public')(app);
  app.locals.sitePath = process.env.COURSE_SITE ? process.env.PUBLIC_PATH : '';
  return require('./views').createViews(app, directory, ejs);
}

function errorMessage(error) {
  return process.env.COURSE_SITE || process.env.NODE_ENV === 'production'
    ? '请稍后重试' : error.message || '服务器内部错误';
}

module.exports = { databaseFile, siteUrl, configureSite, errorMessage };
