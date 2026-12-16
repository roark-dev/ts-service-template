import path from 'node:path';
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import { importX } from 'eslint-plugin-import-x';
import tseslint from 'typescript-eslint';
import { banEffects, mountOnly } from './eslint/effects.mjs';
import { elevation } from './eslint/elevation.mjs';
import { motion } from './eslint/motion.mjs';

const root = path.join(import.meta.dirname, 'src');
// Class-string rules, shared by src/ and the playground.
const classRules = { ...motion, ...elevation };
const errors = (names) => Object.fromEntries(names.map((name) => [`web/${name}`, 'error']));
const layers = {
  logic: ['logic'],
  stores: ['logic', 'stores'],
  hooks: ['logic', 'stores', 'hooks'],
  components: ['logic', 'components'],
};

function visitImports(check) {
  return {
    ImportDeclaration: check,
    ExportNamedDeclaration: check,
    ExportAllDeclaration: check,
    ImportExpression: check,
  };
}

const architecture = {
  create(context) {
    const file = path.relative(root, context.filename);
    const [folder, feature, layer] = file.split('/');
    const inFeature = folder === 'features';
    const report = (node, message) => context.report({ node, message });
    function check(node) {
      const name = node.source?.value;
      if (!name) return;
      const target = name.startsWith('.')
        ? path.relative(root, path.resolve(path.dirname(context.filename), name))
        : name;

      const types = node.importKind === 'type' || node.exportKind === 'type';
      if (
        target.startsWith('../') &&
        !/^\.\.\/\.\.\/src\/(domain\/task|shared\/(tasks|session))$/.test(target) &&
        !(types && file.startsWith('api/') && target === '../../src/infra/http/router')
      ) {
        report(
          node,
          'Only shared schemas, pure task rules and the API router type can cross into the web app.',
        );
      }
      checkFeature(node, target);
      checkLayer(node, target, types);
      checkAdapter(node, target, name);
    }
    function checkFeature(node, target) {
      const [targetFolder, other, targetLayer] = target.split('/');
      if (targetFolder === 'features') {
        if (!inFeature || feature !== other) {
          if (targetLayer) report(node, 'Use the public feature entry point.');
        } else if (layers[layer] && !layers[layer].includes(targetLayer)) {
          report(node, 'This feature layer cannot depend on that layer.');
        }
      }
    }
    function checkLayer(node, target, types) {
      if (inFeature && layer !== 'hooks' && /^lib\/useMountEffect(\.[jt]s)?$/.test(target)) {
        report(node, 'Use useMountEffect in feature hooks.');
      }
      if (
        inFeature &&
        ['stores', 'logic'].includes(layer) &&
        (/^(react|react-dom|react-hook-form|@tanstack|@trpc|better-auth|api|routes|components)(\/|$)/.test(
          target,
        ) ||
          (layer === 'stores' && target.includes('/shared/')))
      ) {
        report(node, 'Keep React, server data and I/O out of stores and pure logic.');
      }
      if (
        layer === 'components' &&
        !types &&
        /^(react|react-hook-form|@tanstack\/react-query|api|routes)(\/|$)/.test(target)
      ) {
        report(node, 'Feature components render props. Put state and data access in hooks.');
      }
    }
    function checkAdapter(node, target, name) {
      if (/^zustand(\/|$)/.test(name) && file !== 'lib/store.tsx')
        report(node, 'Use createUiStore.');
      if (target === 'lib/store' && layer !== 'stores')
        report(node, 'Declare stores in the stores layer.');
      if (/^(better-auth|@trpc)(\/|$)/.test(name) && folder !== 'api')
        report(node, 'Use the API adapter.');
      if (name.startsWith('@grafana/') && file !== 'lib/logger.ts') report(node, 'Use the logger.');
      if (name.startsWith('posthog-js') && file !== 'lib/analytics.ts')
        report(node, 'Use analytics.');
    }
    function checkFactory(node) {
      const [initialize] = node.arguments;
      if (
        layer !== 'stores' ||
        initialize?.type !== 'ArrowFunctionExpression' ||
        initialize.params[0]?.name !== 'set' ||
        initialize.body.type !== 'ObjectExpression'
      ) {
        report(
          node,
          'Return the state and named actions directly from createUiStore(set => ({ ... })).',
        );
      }
    }
    function checkAction(node) {
      const action = context.sourceCode
        .getAncestors(node)
        .findLast((parent) => parent.type === 'Property');
      if (
        layer !== 'stores' ||
        action?.key.type !== 'Identifier' ||
        !['ArrowFunctionExpression', 'FunctionExpression'].includes(action.value.type)
      )
        report(node, 'Call set only inside a named store action.');
    }
    return {
      ...visitImports(check),
      Program(node) {
        if (inFeature && !layers[layer] && layer !== 'index.ts')
          report(node, 'Choose a feature layer or its public index.');
        if (
          inFeature &&
          layer === 'index.ts' &&
          node.body.some((line) => !line.type.startsWith('Export') || !line.source)
        )
          report(node, 'Feature entry points only re-export modules.');
      },
      'Identifier[name="set"]'(node) {
        if (
          layer === 'stores' &&
          node.parent.type !== 'ArrowFunctionExpression' &&
          node.parent.callee !== node
        ) {
          report(node, 'Keep set private to named store actions.');
        }
      },
      MemberExpression(node) {
        const property = node.property.name ?? node.property.value;
        if (
          property === 'env' &&
          (node.object.name === 'process' || node.object.type === 'MetaProperty')
        )
          report(node, 'Use validated configuration.');
        if (property === 'setState') report(node, 'Use named actions.');
        if (property === 'fetch' && folder !== 'api') report(node, 'Use the API adapter.');
      },
      CallExpression(node) {
        const name = node.callee.name ?? node.callee.property?.name;
        if (name === 'fetch' && folder !== 'api') report(node, 'Use the API adapter.');
        if (name === 'useSelector') {
          const [selector] = node.arguments;
          if (
            !selector ||
            (selector.type === 'ArrowFunctionExpression' &&
              selector.body.name === selector.params[0]?.name)
          )
            report(node, 'Select a specific field.');
        }
        if (node.callee.name === 'set') checkAction(node);
        if (name === 'createUiStore') checkFactory(node);
      },
    };
  },
};
const tokens = {
  create(context) {
    function check(node, value) {
      if (
        typeof value === 'string' &&
        /(?:^|[\s:!])(?:[\w./-]+-(?:\[(?![\w-]+=)|\(--)|\[[\w-]+:)/.test(value)
      ) {
        context.report({ node, message: 'Use theme tokens instead of arbitrary Tailwind values.' });
      }
    }
    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
      'JSXAttribute[name.name="style"]'(node) {
        context.report({ node, message: 'Use Tailwind tokens instead of inline styles.' });
      },
    };
  },
};
const reasons = {
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (/\b(?:eslint|oxlint)-disable/.test(comment.value) && !/--\s+\S/.test(comment.value)) {
            context.report({ node: comment, message: 'Include a reason after --.' });
          }
        }
      },
    };
  },
};

export default [
  { ignores: ['dist/**', 'coverage/**', 'src/routeTree.gen.ts', '.tanstack/**'] },
  {
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: { parser: tseslint.parser },
    rules: { 'no-restricted-syntax': banEffects },
  },
  {
    files: ['src/lib/useMountEffect.ts'],
    rules: { 'no-restricted-syntax': mountOnly },
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'import-x': importX,
      web: { rules: { architecture, tokens, reasons, ...classRules } },
    },
    settings: {
      'import-x/extensions': ['.ts', '.tsx', '.js'],
      'import-x/resolver-next': [
        createTypeScriptImportResolver({
          project: path.join(import.meta.dirname, 'tsconfig.json'),
        }),
      ],
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'import-x/no-cycle': 'error',
      'import-x/no-extraneous-dependencies': 'error',
      'web/reasons': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: errors(['architecture', 'tokens', ...Object.keys(classRules)]),
  },
  {
    // The local design playground renders the real tokens and components, so it
    // follows the same class rules. It sits outside src/ and never ships.
    files: ['playground/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: errors(['tokens', ...Object.keys(classRules)]),
  },
];
