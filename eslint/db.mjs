// @ts-check

// Every table records when each row was created: its columns must include
// `createdAt` (the created_at column). The columns are read through the type
// checker, so a column spread from a helper (`...dates()`) or returned by the
// callback form of pgTable counts. updated_at and deleted_at depend on whether
// the table is mutable, which lint cannot know: see src/infra/db/AGENTS.md.
/** @type {import('eslint').Rule.RuleModule} */
const createdAt = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      missing:
        'Every table needs a createdAt column (created_at). See src/infra/db/AGENTS.md for updated_at and deleted_at.',
    },
  },
  create(context) {
    // typescript-eslint's typed-linting services (parserOptions.project).
    const services = context.sourceCode.parserServices;
    const checker = services.program.getTypeChecker();
    // Local names pgTable is imported under, aliases included.
    const pgTable = new Set();
    return {
      ImportDeclaration(node) {
        if (node.source.value !== 'drizzle-orm/pg-core') return;
        for (const specifier of node.specifiers) {
          if (
            specifier.type === 'ImportSpecifier' &&
            specifier.imported.type === 'Identifier' &&
            specifier.imported.name === 'pgTable'
          ) {
            pgTable.add(specifier.local.name);
          }
        }
      },
      CallExpression(node) {
        const columns = node.arguments[1];
        if (node.callee.type !== 'Identifier' || !pgTable.has(node.callee.name) || !columns) return;
        const type = checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(columns));
        // The callback form: the columns are what the callback returns.
        const signatures = type.getCallSignatures();
        const shapes = signatures.length > 0 ? signatures.map((s) => s.getReturnType()) : [type];
        const hasCreatedAt = shapes.every(
          (shape) => checker.getPropertyOfType(shape, 'createdAt') !== undefined,
        );
        if (!hasCreatedAt) context.report({ node: columns, messageId: 'missing' });
      },
    };
  },
};

export const dbPlugin = { rules: { 'created-at': createdAt } };
