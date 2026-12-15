const fs = require('fs');
const yaml = require('js-yaml');
const ccxt = require('ccxt');

(async () => {
  try {
    const cfgRaw = fs.readFileSync('./config/my-settings.yaml', 'utf8');
    const cfg = yaml.load(cfgRaw);
    const exch = cfg.exchange || {};
    const name = (exch.name || 'binance').toLowerCase();

    // ─── DEBUG: hiển thị config đang dùng ───
    const apiKey = exch.api_key || exch.apiKey || '';
    const apiSecret = exch.api_secret || exch.apiSecret || '';
    const testnet = !!exch.testnet;

    console.log('═══════════════════════════════════════');
    console.log('  Signal Gate AI — Exchange Debug');
    console.log('═══════════════════════════════════════');
    console.log(`Exchange:    ${name}`);
    console.log(`Testnet:     ${testnet}`);
    console.log(`API Key:     ${apiKey.slice(0, 8)}...${apiKey.slice(-4)} (${apiKey.length} chars)`);
    console.log(`API Secret:  ${apiSecret.slice(0, 8)}...${apiSecret.slice(-4)} (${apiSecret.length} chars)`);
    console.log(`Key chars:   ${[...apiKey].map((c, i) => `${i}:${c}`).join(' ')}`);
    console.log(`Secret chars:${[...apiSecret].map((c, i) => `${i}:${c}`).join(' ')}`);
    console.log('───────────────────────────────────────');

    if (name !== 'binance') {
      console.log('Script currently supports only binance for quick check');
      process.exit(1);
    }

    const forceSandbox = process.env.FORCE_SANDBOX === 'true';
    const sandboxMode = forceSandbox ? true : testnet;
    console.log(`Sandbox:     ${sandboxMode}`);

    const exchange = new ccxt.binance({
      apiKey,
      secret: apiSecret,
      options: { defaultType: 'future', sandboxMode },
    });

    // Test 1: public endpoint (không cần auth)
    console.log('\n[1/3] Test public endpoint (fetchTicker)...');
    try {
      const ticker = await exchange.fetchTicker('BTC/USDT');
      console.log(`  ✅ BTC/USDT last price: ${ticker.last}`);
    } catch (err) {
      console.error(`  ❌ Public endpoint failed: ${err.message}`);
    }

    // Test 2: fetchBalance (cần auth)
    console.log('\n[2/3] Test fetchBalance (auth required)...');
    try {
      const bal = await exchange.fetchBalance();
      console.log('  ✅ fetchBalance OK');
      if (bal['USDT']) {
        console.log(`  USDT: total=${bal['USDT'].total} | free=${bal['USDT'].free} | used=${bal['USDT'].used}`);
      } else {
        console.log('  (no USDT balance found, keys:', Object.keys(bal).filter(k => bal[k]?.total > 0).join(', ') || 'all zero', ')');
      }
    } catch (err) {
      console.error(`  ❌ fetchBalance error: ${err.message}`);
      console.error(`  Error type: ${err.constructor?.name}`);
      if (err.message.includes('-2015')) {
        console.error('  → Key/Secret/IP/Permissions problem');
        console.error('  → Check: key + secret chính xác, Futures enabled, IP whitelisted');
      } else if (err.message.includes('-2008')) {
        console.error('  → API Key ID không tồn tại — key sai hoàn toàn');
      }
    }

    // Test 3: fetchOpenOrders (cần auth + futures permission)
    console.log('\n[3/3] Test fetchOpenOrders (futures permission)...');
    try {
      const orders = await exchange.fetchOpenOrders('BTC/USDT');
      console.log(`  ✅ fetchOpenOrders OK — ${orders.length} open orders`);
    } catch (err) {
      console.error(`  ❌ fetchOpenOrders error: ${err.message}`);
    }

    console.log('\n═══════════════════════════════════════');
    console.log('  Debug complete');
    console.log('═══════════════════════════════════════');

  } catch (err) {
    console.error('Script error:', err.message || err);
    process.exit(3);
  }
})();
