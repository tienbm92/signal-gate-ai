/**
 * Jest setup — runs before each test suite.
 * Sets test-optimized env vars for integration tests that use retry loops.
 */
process.env.EXCHANGE_POSITION_RETRY_COUNT = '1';
process.env.EXCHANGE_RETRY_DELAY_MS = '1';