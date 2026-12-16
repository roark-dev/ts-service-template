import path from 'node:path';
import { classRule, classTokens } from './classes.mjs';

// The step of a fixed height or size utility: 12 for `h-12`, 7.5 for `size-7.5`.
// Keywords (`h-auto`, `size-full`, `h-px`), tokens (`h-control`) and
// `min-h-*`/`max-h-*` have none.
const step = (utility) => Number(/^(?:h|size)-(\d+(?:\.\d+)?)$/.exec(utility)?.[1] ?? Number.NaN);
const hasFixedSize = (value) => classTokens(value).some((utility) => !Number.isNaN(step(utility)));

// Shared controls take their height from the control tokens, so a density
// change in styles.css reaches every control. Steps below 7 are icons and dots.
const controlHeights = classRule(
  'Size controls with the control tokens (h-control, h-control-sm, size-control, px-control-x).',
  (utility) => step(utility) >= 7,
);

// Every string a className expression can produce, through cn(), ternaries,
// `&&`, template literals, arrays and object keys.
function classStrings(node) {
  switch (node?.type) {
    case 'Literal':
      return typeof node.value === 'string' ? [node.value] : [];
    case 'TemplateLiteral':
      return [
        ...node.quasis.map((quasi) => quasi.value.raw),
        ...node.expressions.flatMap(classStrings),
      ];
    case 'JSXExpressionContainer':
      return classStrings(node.expression);
    case 'CallExpression':
      return node.arguments.flatMap(classStrings);
    case 'ConditionalExpression':
      return [...classStrings(node.consequent), ...classStrings(node.alternate)];
    case 'LogicalExpression':
      return [...classStrings(node.left), ...classStrings(node.right)];
    case 'ArrayExpression':
      return node.elements.flatMap(classStrings);
    case 'ObjectExpression':
      return node.properties.flatMap((property) => classStrings(property.key));
    default:
      return [];
  }
}

// A shared component is anything this file imports from a components/ui file,
// by alias or relative path. Overriding its height bypasses its size variants.
const uiSizes = {
  create(context) {
    const shared = new Set();
    const fromUi = (source) =>
      /(?:^|\/)components\/ui\/[^/]+$/.test(
        source.startsWith('.') ? path.resolve(path.dirname(context.filename), source) : source,
      );
    return {
      ImportDeclaration(node) {
        if (!fromUi(node.source.value)) return;
        for (const specifier of node.specifiers) shared.add(specifier.local.name);
      },
      JSXOpeningElement(node) {
        let name = node.name;
        while (name.type === 'JSXMemberExpression') name = name.object;
        if (!shared.has(name.name)) return;
        const className = node.attributes.find(
          (attribute) => attribute.type === 'JSXAttribute' && attribute.name.name === 'className',
        );
        if (classStrings(className?.value).some(hasFixedSize)) {
          context.report({
            node: className,
            message: `Give ${context.sourceCode.getText(node.name)} a size variant instead of overriding its height or size, or add one to the component.`,
          });
        }
      },
    };
  },
};

export const sizes = { 'control-heights': controlHeights, 'ui-sizes': uiSizes };
