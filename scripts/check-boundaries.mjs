import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd(), web = path.resolve('apps/web/src');
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    ['node_modules', '.next', '.next-dev', 'dist', 'out'].includes(e.name) ? [] :
    e.isDirectory() ? walk(path.join(dir,e.name)) : /\.(tsx?|m?js)$/.test(e.name) ? [path.resolve(dir,e.name)] : []);
}
const files = [...walk('apps'), ...walk('packages')];
const graph = new Map(), browser = [], failures = [];
function resolve(file, spec) {
  const workspace = { '@ai-marketing-os/domain': 'packages/domain/src/index', '@ai-marketing-os/domain/client': 'packages/domain/src/client', '@ai-marketing-os/domain/server': 'packages/domain/src/server/index', '@ai-marketing-os/domain/capabilities': 'packages/domain/src/capabilities/index', '@ai-marketing-os/ai': 'packages/ai/src/index', '@ai-marketing-os/db': 'packages/db/src/index' };
  const base = workspace[spec] ? path.resolve(workspace[spec]) : spec.startsWith('@/') ? path.join(web,spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(file), spec) : null;
  if (!base) return null;
  const candidates = [base,base+'.ts',base+'.tsx',base+'.js',path.join(base,'index.ts'),path.join(base,'index.tsx')];
  if (base.endsWith('.js')) candidates.push(base.slice(0,-3)+'.ts');
  const found = candidates.find(p => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!found && !/\.(css|png|jpg|json)$/.test(spec)) failures.push(`${path.relative(root,file)}: missing import ${spec}`);
  return found;
}
for (const file of files) {
  const source = fs.readFileSync(file,'utf8');
  const ast = ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);
  if (ast.statements.some(n => ts.isExpressionStatement(n) && n.expression.text === 'use client')) browser.push(file);
  const edges = [];
  function visit(n) {
    let spec;
    if (ts.isImportDeclaration(n)) {
      if (n.importClause?.isTypeOnly || n.importClause?.namedBindings && ts.isNamedImports(n.importClause.namedBindings) && !n.importClause.name && n.importClause.namedBindings.elements.every(e => e.isTypeOnly)) return;
      spec = n.moduleSpecifier.text;
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && !n.isTypeOnly) spec = n.moduleSpecifier.text;
    else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(n.arguments[0])) spec = n.arguments[0].text;
    if (spec) edges.push(spec.startsWith('node:') ? spec : resolve(file,spec));
    ts.forEachChild(n,visit);
  }
  visit(ast); graph.set(file,edges.filter(Boolean));
}
for (const entry of browser) {
  const seen = new Set();
  function visit(file, chain) {
    if (seen.has(file)) return; seen.add(file);
    if (file.startsWith('node:') || file.includes(`${path.sep}server${path.sep}`) || file.includes(`${path.sep}packages${path.sep}db${path.sep}`) || file.includes(`${path.sep}packages${path.sep}ai${path.sep}`)) {
      failures.push(`Browser/server boundary: ${[...chain,file].map(p=>path.relative(root,p)).join(' -> ')}`); return;
    }
    for (const child of graph.get(file) ?? []) visit(child,[...chain,file]);
  }
  visit(entry,[]);
}
const done = new Set(), stack = [];
function cycles(file) {
  if (file.startsWith('node:') || done.has(file)) return;
  if (stack.includes(file)) { failures.push(`Import cycle: ${[...stack.slice(stack.indexOf(file)),file].map(p=>path.relative(root,p)).join(' -> ')}`); return; }
  stack.push(file); for (const child of graph.get(file) ?? []) cycles(child); stack.pop(); done.add(file);
}
for (const file of files.filter(p=>!p.endsWith('.test.ts'))) cycles(file);
for (const issue of new Set(failures)) console.error(issue);
console.log(`Checked ${files.length} modules and ${browser.length} browser entrypoints; ${new Set(failures).size} failures.`);
process.exitCode = failures.length ? 1 : 0;
