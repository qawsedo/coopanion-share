'use strict';
const { parse } = require('@babel/parser');
const { lstatSync, readFileSync, realpathSync, readdirSync, statSync } = require('node:fs');
const { dirname, extname, isAbsolute, relative, resolve, sep, join } = require('node:path');

const MAX_FILES = 500;
const MAX_BYTES = 2 * 1024 * 1024;
const SOURCE_EXTENSIONS = new Set(['.js', '.cjs', '.mjs', '.jsx', '.ts', '.cts', '.mts', '.tsx']);
const OMIT_DIRS = new Set(['.git', 'node_modules', '.cache', 'coverage']);
const INSPECTED = new Set(['type', 'start', 'end', 'loc', 'leadingComments', 'trailingComments', 'innerComments', 'comments', 'tokens']);
const children = node => Object.entries(node ?? {}).filter(([key, value]) => !INSPECTED.has(key) && value && typeof value === 'object')
  .flatMap(([, value]) => Array.isArray(value) ? value.filter(item => item && typeof item.type === 'string')
    : typeof value.type === 'string' ? [value] : []);
const expressionText = (source, node) => source.slice(node.start, node.end);
function safeRelative(root, absolute) {
  const path = relative(root, absolute);
  return path && !path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path) ? path.split(sep).join('/') : null;
}
function literal(node) {
  if (node?.type === 'StringLiteral') return node.value;
  if (node?.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0]?.value?.cooked ?? null;
  return null;
}

function sourceFilesUnder(packageRoot) {
  const root = realpathSync(packageRoot);
  const result = [];
  const walk = directory => {
    if (result.length > MAX_FILES) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (result.length > MAX_FILES) return;
      if (entry.isSymbolicLink()) continue;
      const file = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!OMIT_DIRS.has(entry.name)) walk(file);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        const stat = lstatSync(file);
        result.push(file);
      }
    }
  };
  walk(root);
  return result.sort();
}

function collectPathEvidence({ extension, localContext, sourceFiles }) {
  const result = { paths: [], unresolved: [], complete: true };
  const unresolved = (file, node, reason) => result.unresolved.push({ file, line: node?.loc?.start?.line ?? node?.lineNumber ?? 1, reason });
  const roots = localContext?.bindings?.[extension?.name]?.roots ?? {};
  const packageRoot = resolve(extension?.packageRoot ?? localContext?.extensions?.[extension?.name]?.packageRoot ?? '');
  const files = [...new Set(sourceFiles ?? sourceFilesUnder(packageRoot))].sort();
  if (files.length > MAX_FILES) { result.complete = false; unresolved('', null, 'source_file_limit'); }
  let sourceBytes = 0;
  for (const input of files.slice(0, MAX_FILES)) {
    let file, relativeFile, source;
    try {
      file = realpathSync(input);
      const packageReal = realpathSync(packageRoot);
      relativeFile = safeRelative(packageReal, file);
      if (!relativeFile) { unresolved('', null, 'source_outside_package'); result.complete = false; continue; }
      const stat = statSync(file);
      if (!stat.isFile()) continue;
      if (stat.size > MAX_BYTES || sourceBytes + stat.size > MAX_BYTES) { unresolved(relativeFile, null, 'source_byte_limit'); result.complete = false; continue; }
      sourceBytes += stat.size;
      source = readFileSync(file, 'utf8');
    } catch { unresolved('', null, 'source_unavailable'); result.complete = false; continue; }
    let ast;
    try { ast = parse(source, { sourceType: 'unambiguous', plugins: ['typescript', 'jsx', 'decorators-legacy'] }); }
    catch (error) { unresolved(relativeFile, error, 'syntax_error'); result.complete = false; continue; }

    const helpers = new Map(); const pathObjects = new Set();
    for (const node of ast.program.body) {
      if (node.type !== 'ImportDeclaration' || !['path', 'node:path'].includes(node.source.value)) continue;
      for (const specifier of node.specifiers) {
        if (specifier.type === 'ImportSpecifier' && ['join', 'resolve'].includes(specifier.imported.name ?? specifier.imported.value)) helpers.set(specifier.local.name, specifier.imported.name ?? specifier.imported.value);
        else if (specifier.type === 'ImportNamespaceSpecifier' || specifier.type === 'ImportDefaultSpecifier') pathObjects.add(specifier.local.name);
      }
    }
    const mutated = new Set();
    const markMutation = node => {
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') mutated.add(node.left.name);
      if (node.type === 'UpdateExpression' && node.argument.type === 'Identifier') mutated.add(node.argument.name);
      for (const child of children(node)) markMutation(child);
    };
    markMutation(ast.program);

    const evaluate = (node, env, shadowed) => {
      const value = literal(node);
      if (value !== null) return { relativeRoot: value, evidence: null };
      if (node?.type === 'Identifier') {
        if (node.name === '__dirname') return { rootKind: 'package', baseRoot: packageRoot, absoluteRoot: dirname(file), relativeRoot: relative(packageRoot, dirname(file)).split(sep).join('/'),
          evidence: { file: relativeFile, line: node.loc.start.line, expression: node.name } };
        return !mutated.has(node.name) ? env.get(node.name) ?? null : null;
      }
      if (node?.type === 'MemberExpression' && node.object?.type === 'MetaProperty'
        && node.object.meta.name === 'import' && node.object.property.name === 'meta'
        && node.property?.name === 'dirname') return { rootKind: 'package', baseRoot: packageRoot, absoluteRoot: dirname(file), relativeRoot: relative(packageRoot, dirname(file)).split(sep).join('/'),
          evidence: { file: relativeFile, line: node.loc.start.line, expression: expressionText(source, node) } };
      if (node?.type === 'MemberExpression' && !node.computed && node.object.type === 'Identifier' && node.property.type === 'Identifier') {
        const binding = `${node.object.name}.${node.property.name}`;
        if (shadowed.has(node.object.name)) return { unbound: true };
        const mapping = !localContext?.bindings?.[extension?.name]?.module || localContext.bindings[extension.name].module === relativeFile ? roots[binding] : null;
        if (mapping && typeof mapping.absoluteRoot === 'string' && isAbsolute(mapping.absoluteRoot)) return {
          rootKind: mapping.rootKind, baseRoot: resolve(mapping.absoluteRoot), absoluteRoot: resolve(mapping.absoluteRoot), relativeRoot: '',
          evidence: { file: relativeFile, line: node.loc.start.line, expression: expressionText(source, node) },
        };
        return { unbound: true };
      }
      const helper = node?.type === 'CallExpression' ? node.callee.type === 'Identifier' ? helpers.get(node.callee.name)
        : node.callee.type === 'MemberExpression' && !node.callee.computed && ['join', 'resolve'].includes(node.callee.property.name)
          && (pathObjects.has(node.callee.object.name) || node.callee.object.type === 'CallExpression'
            && node.callee.object.callee?.name === 'require' && ['path', 'node:path'].includes(literal(node.callee.object.arguments?.[0])))
          ? node.callee.property.name : undefined : undefined;
      if (node?.type === 'CallExpression' && helper) {
        if (node.callee.type === 'Identifier' && mutated.has(node.callee.name)
          || node.callee.type === 'MemberExpression' && node.callee.object.type === 'Identifier' && mutated.has(node.callee.object.name)
          || node.arguments.some(arg => arg.type === 'SpreadElement')) return null;
        const args = node.arguments.map(arg => evaluate(arg, env, shadowed));
        if (args.some(arg => arg?.unbound)) return { unresolvedReason: 'unbound_context' };
        if (!args.length || args.some(arg => !arg)) return null;
        const first = args[0];
        if (!first.rootKind || !isAbsolute(first.absoluteRoot)) return null;
        const tail = args.slice(1).map(arg => arg.relativeRoot).join('/');
        const combined = resolve(first.absoluteRoot, ...args.slice(1).map(arg => arg.relativeRoot));
        const relativeRoot = safeRelative(first.baseRoot ?? first.absoluteRoot, combined);
        if (tail && !relativeRoot) return { invalid: true, evidence: first.evidence };
        return { ...first, absoluteRoot: combined, relativeRoot: relativeRoot ?? '',
          evidence: { file: relativeFile, line: node.loc.start.line, expression: expressionText(source, node) } };
      }
      return null;
    };

    const scan = (node, env = new Map(), shadowed = new Set()) => {
      if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
        const local = new Set(shadowed);
        for (const param of node.params) if (param.type === 'Identifier') local.add(param.name);
        if (node.id?.name) local.add(node.id.name);
        const body = node.body.type === 'BlockStatement' ? node.body.body : [node.body];
        const scoped = new Map(env);
        for (const statement of body) if (statement.type === 'VariableDeclaration') for (const declaration of statement.declarations) {
          if (declaration.id.type === 'Identifier') local.add(declaration.id.name);
        }
        for (const statement of body) scan(statement, scoped, local);
        return;
      }
      if (node.type === 'VariableDeclaration') {
        for (const declaration of node.declarations) {
          if (declaration.id.type !== 'Identifier' || !declaration.init) continue;
          const value = evaluate(declaration.init, env, shadowed);
          if (value?.invalid) unresolved(relativeFile, declaration.init, 'path_escape');
          else if (value?.unresolvedReason) unresolved(relativeFile, declaration.init, value.unresolvedReason);
          else if (value) {
            if (node.kind === 'const' && !mutated.has(declaration.id.name)) env.set(declaration.id.name, value);
            if (value.rootKind) {
              const path = { extensionName: extension.name, rootKind: value.rootKind, relativeRoot: value.relativeRoot,
                absoluteRoot: value.absoluteRoot, state: 'unavailable', evidence: value.evidence };
              const key = `${path.rootKind}:${path.relativeRoot}`;
              if (!result.paths.some(item => `${item.rootKind}:${item.relativeRoot}` === key)) result.paths.push(path);
            }
          } else if (declaration.init.type === 'CallExpression' && declaration.init.callee?.name === 'require'
            && ['path', 'node:path'].includes(literal(declaration.init.arguments?.[0]))) {
            pathObjects.add(declaration.id.name);
          } else if (declaration.init.type === 'CallExpression' && !helpers.has(declaration.init.callee?.name)) {
            unresolved(relativeFile, declaration.init, 'unbound_path_helper');
          } else if (declaration.init.type === 'CallExpression') unresolved(relativeFile, declaration.init, 'dynamic_path');
        }
      }
      for (const child of children(node)) if (child !== node.body || node.type !== 'VariableDeclaration') scan(child, env, shadowed);
    };
    scan(ast.program);
  }
  return result;
}

module.exports = { collectPathEvidence, MAX_FILES, MAX_BYTES };
