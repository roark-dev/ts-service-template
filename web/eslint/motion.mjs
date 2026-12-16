import { classRule } from './classes.mjs';

const number = (pattern, utility) => Number(pattern.exec(utility)?.[1]);
const transitions = ['transform', 'opacity', 'colors', 'none'].map((name) => `transition-${name}`);

function isStyle(node) {
  return (
    node?.type === 'MemberExpression' &&
    (node.computed ? node.property.value : node.property.name) === 'style'
  );
}
const noStyleWrites = {
  create(context) {
    const report = (node) =>
      context.report({ node, message: 'Do not write styles or CSS variables from JavaScript.' });
    return {
      AssignmentExpression(node) {
        if (isStyle(node.left) || isStyle(node.left.object)) report(node);
      },
      CallExpression(node) {
        const { callee } = node;
        if (
          callee.type === 'MemberExpression' &&
          callee.property.name === 'setProperty' &&
          isStyle(callee.object)
        )
          report(node);
      },
    };
  },
};

export const motion = {
  'no-ease-in': classRule(
    'Use ease-out or ease-in-out; ease-in feels laggy.',
    (utility) => utility === 'ease-in',
  ),
  'max-duration': classRule(
    'Keep UI motion at or under 300ms.',
    (utility) => number(/^(?:duration|delay)-(\d+)$/, utility) > 300,
  ),
  'min-scale': classRule(
    'Start scale animations at scale-95 or above.',
    (utility) => number(/^scale-(?:[xyz]-)?(\d+)$/, utility) < 95,
  ),
  'no-keyframes': classRule(
    'Use transitions, not keyframe animations (animate-spin excepted).',
    (utility) =>
      utility.startsWith('animate-') && !['animate-spin', 'animate-none'].includes(utility),
  ),
  'transition-properties': classRule(
    'Transition only transform, opacity or colors.',
    (utility) => /^transition(?:-|$)/.test(utility) && !transitions.includes(utility),
  ),
  'no-style-writes': noStyleWrites,
};
