import { transactionAPI } from '../lib/transactions';
import apiClient from '../lib/api';

jest.mock('../lib/api', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  apiClient: { get: jest.fn(), post: jest.fn() },
  authUtils: { clearAuth: jest.fn(), ensureAuthenticated: jest.fn() },
}));

const getMock = (apiClient as unknown as { get: jest.Mock }).get;

beforeEach(() => {
  jest.clearAllMocks();
  getMock.mockResolvedValue({
    data: {
      success: true,
      data: { transactions: [], summary: { total: 0, hasNext: false }, filters: {} },
    },
  });
});

test('history request includes the active status filter in the query string', async () => {
  await transactionAPI.getHistory({ status: 'processing', page: 1, limit: 5 });
  expect(getMock).toHaveBeenCalledWith('/transactions/history?page=1&limit=5&status=processing');
});

test.each(['completed', 'pending', 'failed'] as const)(
  'history request carries status=%s for the matching chip',
  async (status) => {
    await transactionAPI.getHistory({ status, page: 1, limit: 5 });
    const url: string = getMock.mock.calls[0][0];
    expect(url).toContain(`status=${status}`);
  },
);

test('history request omits status when the All chip is selected', async () => {
  await transactionAPI.getHistory({ page: 1, limit: 5 });
  expect(getMock).toHaveBeenCalledWith('/transactions/history?page=1&limit=5');
  expect(String(getMock.mock.calls[0][0])).not.toContain('status=');
});
