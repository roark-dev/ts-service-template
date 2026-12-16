// Shared Tailwind class parsing for the motion rules. Each rule only decides
// which bare utilities it bans; reading class strings lives here.
const variants = /^(?:(?:[^\s:[\]]|\[[^\]\s]*\])+:)*/;
const helpers = ['cn', 'cva', 'clsx'];

// Split a class string into bare utilities: no variant prefixes
// (`hover:`, `data-[state=open]:`), no important `!` and no negative `-`.
export function classTokens(value) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.replace(variants, '').replace(/^!|!$/g, '').replace(/^-/, ''));
}

function inClassContext(context, node) {
  return context.sourceCode
    .getAncestors(node)
    .some(
      (parent) =>
        (parent.type === 'JSXAttribute' && parent.name.name === 'className') ||
        (parent.type === 'CallExpression' && helpers.includes(parent.callee.name)),
    );
}

// Every string is scanned, like web/tokens. A plain lowercase word such as
// `transition` is also prose, so it only counts as a class inside className,
// cn, cva or clsx. Template tokens cut by `${}` are not whole and are skipped.
export function classRule(message, banned) {
  return {
    create(context) {
      function check(node, text) {
        const classes = inClassContext(context, node)
          ? text
          : text.replace(/(?<!\S)[a-z]+(?!\S)/g, '');
        for (const utility of classTokens(classes)) {
          if (banned(utility)) context.report({ node, message });
        }
      }
      return {
        Literal(node) {
          if (typeof node.value === 'string') check(node, node.value);
        },
        TemplateElement(node) {
          let text = node.value.raw;
          if (node !== node.parent.quasis[0]) text = text.replace(/^\S+/, '');
          if (!node.tail) text = text.replace(/\S+$/, '');
          check(node, text);
        },
      };
    },
  };
}
