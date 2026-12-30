'use strict';
// Refresh the checked-in SVG subset from the existing Talent Agent dependency.
// Usage: node scripts/ui-icons.js <Talent Agent frontend directory>
const path = require('node:path');
const fs = require('node:fs');
const source = path.resolve(process.argv[2]);
const resolve = id => require.resolve(id, {paths:[source]});
const {createElement} = require(resolve('react'));
const {renderToStaticMarkup} = require(resolve('react-dom/server'));
const lucide = require(resolve('lucide-react'));
const dest = path.join(__dirname,'..','shared');
const names = new Set(fs.readFileSync(path.join(__dirname,'ui-icons.txt'),'utf8').trim().split(/\s+/));
const shapes = {};
for(const name of [...names].sort()){
  const key=name.split('-').map(w=>w[0].toUpperCase()+w.slice(1)).join('');
  if(!lucide[key]) throw Error('Unknown Lucide icon: '+name);
  const svg=renderToStaticMarkup(createElement(lucide[key]));
  shapes[name]=svg.slice(svg.indexOf('>')+1,-6);
}
fs.writeFileSync(path.join(dest,'icons.json'),JSON.stringify(shapes,null,2)+'\n');
fs.copyFileSync(path.join(source,'node_modules/lucide-react/LICENSE'),path.join(dest,'Lucide.LICENSE'));
console.log('SVG subset:', names.size);
