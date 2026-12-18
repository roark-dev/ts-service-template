/**
 * The agent run endpoint's typed errors, in a leaf file of their own so the
 * error registry (contract.ts) can name them without importing the route and,
 * through it, the agent runtime.
 */
export class UnauthenticatedError extends Error {
  constructor() {
    super('A signed-in session is required.');
    this.name = 'UnauthenticatedError';
  }
}

export class InvalidAgentRequestError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'InvalidAgentRequestError';
  }
}

/** No LLM is configured (OPENROUTER_API_KEY unset), so there is no agent. */
export class AgentUnavailableError extends Error {
  constructor() {
    super('The agent is not configured.');
    this.name = 'AgentUnavailableError';
  }
}
