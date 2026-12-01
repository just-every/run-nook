import {readdirSync, readFileSync} from 'node:fs';
import ts from 'typescript';

const tests = new URL('../tests/', import.meta.url);
const standaloneJourneys = [
  'notify-journey.mjs',
  'pilot-journey.mjs',
  'readme-journey.mjs',
  'workspaces-browser.mjs',
];

function countCases(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const runners = new Set();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== 'node:test') continue;
    const bindings = statement.importClause;
    if (bindings?.name) runners.add(bindings.name.text);
    if (bindings?.namedBindings && ts.isNamedImports(bindings.namedBindings)) {
      for (const binding of bindings.namedBindings.elements) {
        if ((binding.propertyName ?? binding.name).text === 'test') runners.add(binding.name.text);
      }
    }
  }

  let count = 0;
  const journeyNames = new Set();
  function visit(node, context) {
    if (ts.isCallExpression(node)) {
      const {expression, arguments: args} = node;
      const runner = ts.isIdentifier(expression) && runners.has(expression.text);
      const method = ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression);
      const variant = method && runners.has(expression.expression.text) && ['skip', 'only', 'todo'].includes(expression.name.text);
      const subtest = method && expression.expression.text === context && expression.name.text === 'test';
      // Nook's emitted-worker harness runs and reports each named check.
      if (ts.isIdentifier(expression) && expression.text === 'check' && args.length === 2
        && (ts.isArrowFunction(args[1]) || ts.isFunctionExpression(args[1]))) {
        if (ts.isStringLiteralLike(args[0])) journeyNames.add(args[0].text);
        else count++;
      }
      if (runner || variant || subtest) {
        count++;
        const callback = args.findLast(arg => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg));
        const parameter = callback?.parameters[0]?.name;
        ts.forEachChild(node, child => visit(child, child === callback && parameter && ts.isIdentifier(parameter) ? parameter.text : context));
        return;
      }
    }
    ts.forEachChild(node, child => visit(child, context));
  }
  visit(file);
  return count + journeyNames.size;
}

const files = readdirSync(tests, {recursive: true}).filter(path => path.endsWith('.mjs'));
for (const path of standaloneJourneys) {
  if (!files.includes(path)) throw new Error(`Missing standalone journey: ${path}`);
}
const count = files.reduce((total, path) => total + countCases(path, readFileSync(new URL(path, tests), 'utf8')),
  standaloneJourneys.length);

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--count') {
  console.log(count);
} else if (args.length === 0) {
  const {cap, count: recorded} = JSON.parse(readFileSync(new URL('../test-budget.json', import.meta.url), 'utf8'));
  console.log(`Nook test budget: ${count} cases, recorded ${recorded}, cap ${cap}`);
  if (!Number.isSafeInteger(cap) || cap < 1 || cap > 200 || count > cap || count !== recorded) {
    throw new Error('Test budget exceeded or stale. Run node scripts/test-budget.mjs --count and update test-budget.json.');
  }
} else {
  throw new Error('Usage: node scripts/test-budget.mjs [--count]');
}
