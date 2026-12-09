const fs = require('node:fs');
const path = require('node:path');
const { marked } = require('marked');

const root = path.resolve(__dirname, '..');
const docs = path.join(root, 'docs');
const md = fs.readFileSync(path.join(docs, '项目报告.md'), 'utf8');
marked.setOptions({ gfm: true, breaks: false });
const body = marked.parse(md);

const css = `
@page { size: A4; margin: 18mm 18mm 17mm; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body {
  margin: 0; background: #fff; color: #1d1b18;
  font-family: "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
  font-size: 10.5pt; line-height: 1.75; letter-spacing: .01em;
}
.page { width: 210mm; min-height: 297mm; margin: 0 auto; background: #fff; padding: 18mm 18mm 17mm; }
@media print { .page { min-height: 0; padding: 0; } body { background: #fff !important; } }
h1 {
  font-family: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif;
  font-size: 25pt; line-height: 1.25; letter-spacing: -.04em; margin: 0 0 4mm;
  padding-bottom: 5mm; border-bottom: 2px solid #1d1b18;
}
h1 + p { color: #7c7468; font-size: 9pt; margin: 0 0 7mm; }
h2 {
  font-family: "Songti SC", "STSong", Georgia, serif;
  font-size: 16pt; line-height: 1.35; margin: 7mm 0 2.5mm; letter-spacing: -.02em;
  padding-bottom: 1.5mm; border-bottom: 1px solid #cfc7ba; break-after: avoid;
}
h2:first-of-type { margin-top: 0; }
h3 { font-size: 11.5pt; margin: 5mm 0 1.5mm; color: #2d2a25; break-after: avoid; }
p { margin: 0 0 2.4mm; text-align: justify; }
ul, ol { margin: 0 0 2.5mm 5mm; padding-left: 4mm; }
li { margin-bottom: .7mm; }
strong { color: #111; }
a { color: #1e4f9e; text-decoration: none; }
code {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font-size: 8.6pt; background: #f2f0eb; border: 1px solid #e5e0d7;
  border-radius: 2px; padding: .2mm 1mm;
}
pre {
  background: #f7f5f0; border: 1px solid #ddd7cc; border-left: 3px solid #8b6b4a;
  border-radius: 2px; padding: 3mm 4mm; margin: 2.5mm 0 3.5mm;
  font-size: 8.2pt; line-height: 1.55; overflow: hidden; white-space: pre-wrap; word-break: break-all;
}
pre code { background: transparent; border: 0; padding: 0; font-size: 8.2pt; }
table {
  width: 100%; border-collapse: collapse; margin: 2.5mm 0 4mm;
  font-size: 8.8pt; line-height: 1.55; break-inside: avoid;
}
thead th { background: #d9d9d9; font-weight: 600; text-align: left; }
th, td { border: 1px solid #c9c2b6; padding: 1.8mm 2mm; vertical-align: top; }
tbody tr:nth-child(even) { background: #f7f5f2; }
img { max-width: 100%; height: auto; display: block; margin: 2.5mm auto 1.5mm; }
p:has(> img) { break-inside: avoid; }
hr { border: 0; border-top: 1px solid #d8d1c6; margin: 5mm 0; }
blockquote { margin: 3mm 0; padding: 2mm 4mm; border-left: 3px solid #b9a894; color: #6c6357; background: #faf8f4; }
.cover-meta { display: flex; gap: 6mm; color: #7c7468; font-size: 9pt; }
`;

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>多站点广告精准投放生态圈的设计与实现</title>
<style>${css}</style>
</head>
<body><main class="page">${body}</main></body>
</html>`;

fs.writeFileSync(path.join(docs, '项目报告.html'), html, 'utf8');
console.log('wrote', path.join(docs, '项目报告.html'), html.length);