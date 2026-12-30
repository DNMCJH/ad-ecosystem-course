'use strict';

const path = require('node:path');
const shapes = require('./icons.json');

// Only the shape from the local Lucide catalogue is trusted markup.
// Colour, alignment and hover states belong to the calling site's stylesheet.
function icon(name, size = 18) {
  if (!Object.hasOwn(shapes, name)) throw new Error('Missing UI icon: ' + name);
  if (!Number.isInteger(size) || size < 1 || size > 128) throw new RangeError('Invalid icon size');
  return '<svg class="ui-icon" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" ' +
    'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true" focusable="false">' + shapes[name] + '</svg>';
}

// Each workspace owns its EJS dependency, templates and data. Layout, fragments,
// login and error pages all receive the same view helpers.
function createViews(app, root, ejs) {
  const views = path.join(root, 'views');
  app.set('views', views);
  app.set('view engine', 'ejs');
  app.set('view cache', true);
  app.locals.icon = icon;
  return async function render(res, name, locals) {
    const body = await ejs.renderFile(path.join(views, name + '.ejs'), {...locals, icon}, {cache:true});
    return res.render('layout', {...locals, body});
  };
}
module.exports = { icon, createViews };
