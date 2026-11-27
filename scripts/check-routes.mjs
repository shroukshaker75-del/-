import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = `${directory}/${entry.name}`;
    return entry.isDirectory() ? files(path) : [path];
  });
}
const root = 'apps/web/src/app';
const pages = files(root).filter(path => /\/page\.tsx$/.test(path)).map(path => {
  const url = path.slice(root.length).replace(/\/page\.tsx$/, '').replace(/\/\([^/]+\)/g, '') || '/';
  return new RegExp(`^${url.replace(/\[\[?\.\.\.[^\]]+\]\]?/g, '.*').replace(/\[[^\]]+\]/g, '[^/]+')}/?$`);
});
let checked = 0; const missing = [];
for (const path of files('apps/web/src').filter(path => path.endsWith('.tsx'))) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function visit(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'href' && node.initializer && ts.isStringLiteral(node.initializer)) {
      const href = node.initializer.text.split(/[?#]/)[0];
      if (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/api/')) {
        checked++;
        if (!pages.some(pattern => pattern.test(href))) missing.push(`${path}:${source.getLineAndCharacterOfPosition(node.pos).line + 1}: ${href}`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
console.log(`Checked ${checked} literal navigation destinations; ${missing.length} missing.`);
for (const finding of missing) console.error(finding);
process.exitCode = missing.length ? 1 : 0;
