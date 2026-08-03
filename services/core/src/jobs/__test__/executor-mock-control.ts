/** Shared control for vi.mock of runAgentExecutor in job runtime tests. */
export type ExecutorMockMode = 'instant' | 'hold';

export const executorMockControl: {
  mode: ExecutorMockMode;
} = {
  mode: 'instant',
};
