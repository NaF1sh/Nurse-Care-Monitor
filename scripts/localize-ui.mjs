// One-off source migration: only presentation strings; never enum values or stored data.
import ts from 'typescript';
import { readFileSync, writeFileSync } from 'node:fs';
const files = ['src/components/app-shell.tsx','src/routes/capacity.tsx','src/routes/feed.tsx','src/routes/bands.tsx','src/routes/request.tsx','src/routes/settings.tsx','src/routes/notifications.tsx','src/components/action-form.tsx','src/components/live-alerts.tsx'];
const collected = new Set();
for (const file of files) {
  const source = readFileSync(file,'utf8');
  const tree = ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  function visit(node) {
    if (ts.isJsxText(node)) {
      const s = node.text.replace(/\s+/g,' ').trim();
      if (/[A-Za-z]/.test(s)) collected.add(s);
    }
    if (ts.isStringLiteral(node)) {
      const p = node.parent;
      if (ts.isJsxAttribute(p) && ['title','placeholder','aria-label'].includes(p.name.getText(tree))) collected.add(node.text);
      if (ts.isPropertyAssignment(p) && ['label','title','description'].includes(p.name.getText(tree))) collected.add(node.text);
    }
    ts.forEachChild(node,visit);
  }
  visit(tree);
}
writeFileSync('validation/ui-strings.local',JSON.stringify([...collected],null,2));
console.log([...collected].map((x,i)=>`${i}: ${x}`).join('\n'));
if (process.argv.includes('--apply')) {
  const translated = JSON.parse(readFileSync('validation/bangla-copy.local','utf8'));
  const pairs = [...collected].map((s,i) => {
    if (!translated[i]) throw new Error(`Missing translation ${i}`);
    return [s,translated[i]];
  });
  writeFileSync('src/lib/ui-copy.ts', '// Fixed interface copy only. Never use this dictionary to translate patient/staff-entered content.\nexport const uiBangla: Record<string, string> = '+JSON.stringify(Object.fromEntries(pairs),null,2)+';\n');
  const known = new Set(pairs.map(([s])=>s));
  for (const file of files) {
    let source = readFileSync(file,'utf8');
    const tree = ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
    const edits = [];
    const components = new Set();
    function component(node) {
      for (let p=node.parent;p;p=p.parent) if (ts.isFunctionDeclaration(p) && p.name && /^[A-Z]/.test(p.name.text)) return p;
    }
    function replace(node,text,owner) {
      edits.push([node.getStart(tree),node.end,text]); components.add(owner);
    }
    function visible(node,owner) {
      if (ts.isStringLiteral(node) && known.has(node.text)) replace(node,`ui(${node.getText(tree)})`,owner);
      else if (ts.isConditionalExpression(node)) { visible(node.whenTrue,owner); visible(node.whenFalse,owner); }
      else if (ts.isBinaryExpression(node) && [ts.SyntaxKind.AmpersandAmpersandToken,ts.SyntaxKind.BarBarToken,ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) visible(node.right,owner);
      else if (ts.isPropertyAccessExpression(node) && node.name.text === 'label') replace(node,`ui(${node.getText(tree)})`,owner);
      else if (['sec.title'].includes(node.getText(tree)) || (file.endsWith('app-shell.tsx') && node.getText(tree)==='title')) replace(node,`ui(${node.getText(tree)})`,owner);
    }
    function visit(node) {
      const owner=component(node);
      if (owner && ts.isJsxText(node)) {
        const text=node.text.replace(/\s+/g,' ');
        if (known.has(text.trim())) { edits.push([node.pos,node.end,`{ui(${JSON.stringify(text)})}`]); components.add(owner); }
      }
      if (owner && ts.isJsxAttribute(node) && ['title','placeholder','aria-label','label'].includes(node.name.getText(tree)) && node.initializer && ts.isStringLiteral(node.initializer) && known.has(node.initializer.text)) replace(node.initializer,`{ui(${JSON.stringify(node.initializer.text)})}`,owner);
      if (owner && ts.isJsxExpression(node) && node.expression && (!ts.isJsxAttribute(node.parent) || ['title','placeholder','aria-label','label'].includes(node.parent.name.getText(tree)))) visible(node.expression,owner);
      ts.forEachChild(node,visit);
    }
    visit(tree);
    for (const comp of components) edits.push([comp.body.getStart(tree)+1,comp.body.getStart(tree)+1,'\n  const ui = useUiText();']);
    if (!edits.length) continue;
    for (const [start,end,text] of edits.sort((a,b)=>b[0]-a[0])) source=source.slice(0,start)+text+source.slice(end);
    source='import { useUiText } from "@/lib/i18n";\n'+source;
    writeFileSync(file,source);
  }
}
