// Theme tokens only: no arbitrary values such as `p-[3px]` or `bg-(--x)`, and no inline styles.
export const tokens = {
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
