/**
 * Auth bypass for test mode
 *
 * When TEST_MODE=true, skip Telegram init_data validation and use test user.
 * This allows pipeline testing without Telegram Mini App.
 */

const TEST_MODE = process.env.TEST_MODE === 'true';
const TEST_USER_ID = 'test-001';

export function isTestMode(): boolean {
  return TEST_MODE;
}

export function getTestUserId(): string {
  if (!TEST_MODE) {
    throw new Error('getTestUserId() called outside of test mode');
  }
  return TEST_USER_ID;
}

/**
 * Express middleware: bypass auth in test mode
 * In test mode, attaches test user to request without JWT validation
 */
export function testModeMiddleware(req: any, res: any, next: any): void {
  if (TEST_MODE) {
    req.user = {
      id: TEST_USER_ID,
      telegramUserId: 'test-user-001',
      role: 'admin',
      status: 'active',
      isTestUser: true,
    };
    return next();
  }
  next();
}
