/**
 * PM2 ecosystem configuration — Signal Gate AI
 *
 * Usage:
 *   pm2 start ecosystem.config.js
 *   pm2 list
 *   pm2 logs signal-gate
 *   pm2 stop signal-gate
 *   pm2 restart signal-gate
 *   pm2 delete signal-gate
 */

module.exports = {
    apps: [{
        name: 'signal-gate',
        script: 'dist/index.js',
        cwd: __dirname,
        instances: 1,
        exec_mode: 'fork',
        autorestart: true,
        env: {
            NODE_ENV: 'production',
        },
        node_args: '--max-old-space-size=4096 --expose-gc',
        max_memory_restart: '3G',
        error_file: './logs/pm2-error.log',
        out_file: './logs/pm2-out.log',
        merge_logs: true,
        log_date_format: 'YYYY-MM-DD HH:mm:ss',
        restart_delay: 5000,
        exp_backoff_restart_delay: 10000,
        max_restarts: 10,
        min_uptime: '30s',
    }],
};
