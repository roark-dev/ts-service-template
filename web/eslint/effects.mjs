// ESLint replaces same-rule options across blocks. Keep these restrictions in both.
const indirectAccess = {
  selector: [
    'ImportSpecifier[imported.name="useEffect"][local.name!="useEffect"]',
    'ImportSpecifier[imported.value="useEffect"]',
    'ExportSpecifier[local.name="useEffect"]',
    'ExportSpecifier[local.value="useEffect"]',
    'MemberExpression[property.name="useEffect"]',
    'MemberExpression[property.value="useEffect"]',
    'ObjectPattern > Property[key.name="useEffect"]',
    'ObjectPattern > Property[key.value="useEffect"]',
  ].join(', '),
  message: 'Do not alias or expose useEffect. Use useMountEffect for external setup on mount.',
};

export const banEffects = [
  'error',
  indirectAccess,
  {
    selector:
      'ImportSpecifier[imported.name="useEffect"][local.name="useEffect"], CallExpression[callee.name="useEffect"]',
    message:
      'Derive values during render, handle events or use TanStack Query. Use useMountEffect only for external setup on mount.',
  },
];

export const mountOnly = [
  'error',
  indirectAccess,
  {
    selector:
      'CallExpression[callee.name="useEffect"]:not([arguments.length=2][arguments.1.type="ArrayExpression"][arguments.1.elements.length=0])',
    message: 'useMountEffect must call useEffect with an empty dependency array.',
  },
];
